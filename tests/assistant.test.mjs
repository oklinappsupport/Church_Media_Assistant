import assert from 'node:assert/strict';
import {
  extractWakeCommand,
  parseVoiceCommand,
} from '../src/assistant/voice-intent.ts';
import { AssistantEngine } from '../src/assistant/assistant-engine.ts';
import { BackgroundBalanceMonitor } from '../src/qu/balance-monitor.ts';

// 1. Wake word extraction ("音控小哥" + homophones + English fallback)
{
  const r1 = extractWakeCommand('音控小哥，打開牧師麥克風');
  assert.equal(r1.triggered, true);
  assert.equal(r1.commandText, '打開牧師麥克風');

  const r2 = extractWakeCommand('銀控小哥 鋼琴小聲一點');
  assert.equal(r2.triggered, true);
  assert.equal(r2.commandText, '鋼琴小聲一點');

  const r3 = extractWakeCommand('Hey Sound unmute pastor');
  assert.equal(r3.triggered, true);
  assert.equal(r3.commandText, 'unmute pastor');

  const r4 = extractWakeCommand('大家請翻開聖經詩篇二十三篇');
  assert.equal(r4.triggered, false);
}

// 2. Bilingual intent parsing & safety guard hard-blocks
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

// 3. Background Balance Monitor detections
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

// 4. End-to-end AssistantEngine voice -> readback -> Undo
{
  const engine = new AssistantEngine();
  await engine.initSimulator();
  assert.equal(engine.simulator.board.ch1.muted, true);

  // Ignored without wake word when requireWakeWord=true
  const ignored = await engine.handleVoiceTranscript('打開牧師麥克風', true);
  assert.equal(ignored.triggered, false);
  assert.equal(engine.simulator.board.ch1.muted, true);

  // Triggered with "音控小哥"
  const unmuted = await engine.handleVoiceTranscript('音控小哥，打開牧師麥克風', true);
  assert.equal(unmuted.ok, true);
  assert.equal(engine.simulator.board.ch1.muted, false);

  // Blocked Gain command does not touch mixer
  const blocked = await engine.handleVoiceTranscript('音控小哥，把牧師的 Gain 調高', true);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.blocked, true);

  // Undo restores pastor mute
  const undone = await engine.handleVoiceTranscript('音控小哥，還原', true);
  assert.equal(undone.ok, true);
  assert.equal(engine.simulator.board.ch1.muted, true);

  await engine.session.disconnect();
}

console.log('PASS: voice wake-word (音控小哥), safety guard, monitor, and engine tests');
