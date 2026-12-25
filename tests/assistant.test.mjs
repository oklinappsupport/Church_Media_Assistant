import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {
  extractWakeCommand,
  parseVoiceCommand,
} from '../src/assistant/voice-intent.ts';
import { extractEmbeddedAction } from '../src/assistant/question-hub.ts';
import { validateChannelMap } from '../src/assistant/channel-map.ts';
import { AssistantEngine } from '../src/assistant/assistant-engine.ts';
import { BackgroundBalanceMonitor } from '../src/qu/balance-monitor.ts';

// 1. Wake word extraction ("音控執事" + homophones + English fallback)
{
  const r1 = extractWakeCommand('音控執事，打開牧師麥克風');
  assert.equal(r1.triggered, true);
  assert.equal(r1.commandText, '打開牧師麥克風');

  const r2 = extractWakeCommand('銀控執事 鋼琴小聲一點');
  assert.equal(r2.triggered, true);
  assert.equal(r2.commandText, '鋼琴小聲一點');

  const r3 = extractWakeCommand('Hey Deacon unmute pastor');
  assert.equal(r3.triggered, true);
  assert.equal(r3.commandText, 'unmute pastor');

  const r4 = extractWakeCommand('大家請翻開聖經詩篇二十三篇');
  assert.equal(r4.triggered, false);
}

// 2. Bilingual intent parsing, questions, & safety guard hard-blocks
{
  const unmute = parseVoiceCommand('打開牧師麥克風');
  assert.equal(unmute.kind, 'action');
  assert.equal(unmute.decision.allowed, true);
  assert.equal(unmute.decision.action.type, 'mute');
  assert.deepEqual(unmute.decision.action.ids, ['ch1']);
  assert.equal(unmute.decision.action.muted, false);

  const nudge = parseVoiceCommand('鋼琴小聲一點');
  assert.equal(nudge.kind, 'action');
  assert.equal(nudge.decision.allowed, true);
  assert.equal(nudge.decision.action.type, 'nudge_fader');
  assert.deepEqual(nudge.decision.action.ids, ['ch9', 'ch10']);
  assert.equal(nudge.decision.action.deltaDb, -2);

  // Questions route to Question Hub instead of failing as unknown
  const q1 = parseVoiceCommand('現在哪幾軌沒靜音？');
  assert.equal(q1.kind, 'question');
  const q2 = parseVoiceCommand('為什麼不能調 Gain？');
  assert.equal(q2.kind, 'question');

  // Embedded safe action extraction from LLM replies
  const extracted = extractEmbeddedAction(
    '已幫你微調鋼琴音量 -2 dB。\n<ACTION>{"type":"nudge_fader","ids":["ch9","ch10"],"deltaDb":-2,"labelEn":"Keys -2 dB","labelZh":"鋼琴 -2 dB"}</ACTION>',
  );
  assert.equal(extracted.cleanText, '已幫你微調鋼琴音量 -2 dB。');
  assert.equal(extracted.action?.type, 'nudge_fader');
  assert.deepEqual(extracted.action?.ids, ['ch9', 'ch10']);

  // Hard-blocked desk-only actions (CLAUDE.md safety rules)
  for (const dangerous of [
    '把牧師的 Gain 調高',
    '打開幻象電源 +48V',
    '幫我調一下主領的 EQ',
    'mute all channels',
    '全部靜音',
    '把主輸出拉高',
    '牧師大聲 6 dB',
  ]) {
    const res = parseVoiceCommand(dangerous);
    assert.equal(res.kind, 'action', `Expected action/decision for: ${dangerous}`);
    assert.equal(res.decision.allowed, false, `Must block: ${dangerous}`);
  }
}

// 3. Channel Map validation (supports shorthand numbers, blocks duplicates)
{
  const valid = validateChannelMap([
    {
      labelZh: '林牧師',
      labelEn: 'Pastor Lin',
      ids: '5',
      group: 'speech',
      aliases: '林牧師, 講台',
    },
    {
      labelZh: '電鋼琴',
      labelEn: 'Electric Piano',
      ids: '9, 10',
      group: 'instruments',
      aliases: '電鋼琴, piano',
    },
  ]);
  assert.deepEqual(valid[0].ids, ['ch5']);
  assert.deepEqual(valid[1].ids, ['ch9', 'ch10']);

  assert.throws(
    () =>
      validateChannelMap([
        { labelZh: 'A', labelEn: 'A', ids: '1', group: 'speech', aliases: '' },
        { labelZh: 'B', labelEn: 'B', ids: 'ch1', group: 'vocals', aliases: '' },
      ]),
    /assigned more than once/i,
  );
}

// 4. Background Balance Monitor detections
{
  const mon = new BackgroundBalanceMonitor();
  const observed = {
    ch1: { muted: true, raw: 79 },
    ch2: { muted: false, raw: 79 },
    ch9: { muted: false, raw: 63 },
  };
  for (let i = 0; i < 5; i++) {
    mon.ingest(
      { inputs: { ch1: -15, ch2: -50, ch9: -50 }, peak: -40, at: 1000 + i * 250 },
      observed,
    );
  }
  const alerts = mon.getAlerts();
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].kind, 'muted_talking');
  assert.equal(alerts[0].proposedAction?.type, 'mute');
  assert.equal(alerts[0].proposedAction?.muted, false);
}

// 5. End-to-end AssistantEngine: wake-word, custom channel map, Q&A hub, readback, Undo
{
  const tmpMap = path.join(os.tmpdir(), `cma-channels-${Date.now()}.json`);
  const tmpLight = path.join(os.tmpdir(), `cma-lights-${Date.now()}.json`);
  const tmpPreset = path.join(os.tmpdir(), `cma-sunday-${Date.now()}.json`);
  const tmpLogs = path.join(os.tmpdir(), `cma-logs-${Date.now()}`);
  const engine = new AssistantEngine({
    channelMapPath: tmpMap,
    lightingConfigPath: tmpLight,
    sundayPresetPath: tmpPreset,
    logsDir: tmpLogs,
  });
  await engine.initSimulator();
  assert.equal(engine.getSnapshot().wakeWord, '音控執事');
  assert.equal(engine.simulator.board.ch1.muted, true);

  // Ignored without wake word when requireWakeWord=true
  const ignored = await engine.handleVoiceTranscript('打開牧師麥克風', true);
  assert.equal(ignored.triggered, false);
  assert.equal(engine.simulator.board.ch1.muted, true);

  // Triggered with "音控執事"
  const unmuted = await engine.handleVoiceTranscript('音控執事，打開牧師麥克風', true);
  assert.equal(unmuted.ok, true);
  assert.equal(engine.simulator.board.ch1.muted, false);

  // Ask a live desk question via Question Hub
  const qaLive = await engine.handleVoiceTranscript('現在哪幾軌沒靜音？', false, 'text');
  assert.equal(qaLive.ok, true);
  assert.equal(qaLive.kind, 'question');
  assert.match(qaLive.replyZh, /牧師麥克風/);

  // Ask a booth troubleshooting question
  const qaStream = await engine.handleVoiceTranscript('直播聲音太小怎麼辦？', false, 'text');
  assert.equal(qaStream.ok, true);
  assert.match(qaStream.replyZh, /Post-Fader/);

  // QLC+ Lighting voice control + Undo
  const lightPrayer = await engine.handleVoiceTranscript('音控執事，禱告燈光', true);
  assert.equal(lightPrayer.ok, true);
  assert.equal(engine.lighting.state.activeSceneKey, 'prayer');

  const lightUndo = await engine.handleVoiceTranscript('音控執事，還原燈光', true);
  assert.equal(lightUndo.ok, true);
  assert.equal(engine.lighting.state.activeSceneKey, 'worship');

  // Sound + Lighting linked cue ("切換講道模式" flips Qu-24 + QLC+ sermon scene)
  const sermonCue = await engine.handleVoiceTranscript('音控執事，切換講道模式', true);
  assert.equal(sermonCue.ok, true);
  assert.equal(engine.simulator.board.ch1.muted, false);
  assert.equal(engine.simulator.board.ch2.muted, true);
  assert.equal(engine.lighting.state.activeSceneKey, 'sermon');

  // 10-fixture Floor Plan controls (2 COLORado + 4 Washer + 4 Moving Head) + Zoom + Aim Point
  assert.equal(engine.lighting.state.fixtures.length, 10);
  await engine.lighting.updateFixtureValues(['mover-1', 'mover-2'], {
    dimmer: 85,
    pan: 160,
    tilt: 170,
    zoom: 220,
  });
  const m1 = engine.lighting.state.fixtures.find((f) => f.id === 'mover-1');
  assert.equal(m1.values.dimmer, 85);
  assert.equal(m1.values.pan, 160);
  assert.equal(m1.values.zoom, 220);

  await engine.lighting.aimMoversAtPoint(['mover-1', 'mover-4'], 50, 75);
  const m1After = engine.lighting.state.fixtures.find((f) => f.id === 'mover-1');
  const m4After = engine.lighting.state.fixtures.find((f) => f.id === 'mover-4');
  // mover-1 (left side) pans right (>128), mover-4 (right side) pans left (<128) toward center pulpit
  assert.ok(m1After.values.pan > 128);
  assert.ok(m4After.values.pan < 128);

  await engine.lighting.updateFixtureConfig('colorado-1', { x: 22, y: 80, dmxStart: 15 });
  const c1 = engine.lighting.state.fixtures.find((f) => f.id === 'colorado-1');
  assert.equal(c1.dmxStart, 15);
  assert.equal(c1.x, 22);

  // Sunday Default sound preset save & load
  const savedPreset = await engine.saveSundayPreset('Sunday Service');
  assert.equal(savedPreset.channels.ch1.muted, false);
  await engine.session.setMute(['ch1'], true, 'Mute pastor temporarily');
  assert.equal(engine.simulator.board.ch1.muted, true);
  const loaded = await engine.loadSundayPreset();
  assert.equal(loaded.ok, true);
  assert.equal(engine.simulator.board.ch1.muted, false);

  // Update channel patch & test custom alias voice command on ch5
  await engine.updateChannelMap([
    {
      labelZh: '林牧師',
      labelEn: 'Pastor Lin',
      ids: '5',
      group: 'speech',
      aliases: '林牧師, 牧師',
    },
  ]);
  const openCh5 = await engine.handleVoiceTranscript('音控執事，打開林牧師', true);
  assert.equal(openCh5.ok, true);
  assert.equal(engine.simulator.board.ch5.muted, false);

  // Undo restores ch5 mute
  const undone = await engine.handleVoiceTranscript('音控執事，還原', true);
  assert.equal(undone.ok, true);
  assert.equal(engine.simulator.board.ch5.muted, true);

  // Diagnostic session logger & report export (scrubbed)
  const exported = await engine.exportDiagnosticReport('Test note with sk-ant-secret123');
  assert.match(exported.relativePath, /^logs\/reports\/report-.*\.json$/);
  assert.ok(!String(exported.report.note).includes('sk-ant-secret123'));
  assert.ok(Array.isArray(exported.report.events) && exported.report.events.length > 0);

  await engine.session.disconnect();
}

console.log(
  'PASS: 音控執事 wake-word, custom channel map, Q&A hub, safety guard, monitor, and engine tests',
);
