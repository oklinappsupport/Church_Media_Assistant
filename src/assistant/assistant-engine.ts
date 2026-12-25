import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CHANNEL_MAP,
  loadChannelMap,
  saveChannelMap,
  validateChannelMap,
  type ChannelTarget,
} from './channel-map.ts';
import {
  validateAction,
  type ApprovedAction,
} from './safety-guard.ts';
import {
  DEFAULT_ASSISTANT_NAME,
  DEFAULT_WAKE_WORDS,
  extractWakeCommand,
  parseVoiceCommand,
} from './voice-intent.ts';
import { answerBoothQuestion } from './question-hub.ts';
import { SessionLogger } from './session-logger.ts';
import {
  QlcLightingController,
  type LightingState,
} from '../lighting/qlc-controller.ts';
import {
  BackgroundBalanceMonitor,
  type MonitorAlert,
} from '../qu/balance-monitor.ts';
import { QuSession, type QuSessionState } from '../qu/qu-session.ts';
import {
  QuSimulatorTransport,
  type SimScenario,
} from '../qu/qu-simulator.ts';
import { QuTcpTransport } from '../qu/qu-transport.ts';
import { rawDb } from '../qu/qu-protocol.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CHANNEL_MAP_PATH = path.resolve(
  __dirname,
  '../../data/channel-map.json',
);
const DEFAULT_LIGHTING_CONFIG_PATH = path.resolve(
  __dirname,
  '../../data/lighting-config.json',
);
const DEFAULT_SUNDAY_PRESET_PATH = path.resolve(
  __dirname,
  '../../data/sunday-default.json',
);
const DEFAULT_LOGS_DIR = path.resolve(__dirname, '../../logs');

export type ActivityItem = {
  id: string;
  at: string;
  source: 'voice' | 'ui' | 'monitor' | 'system';
  status: 'ok' | 'blocked' | 'info' | 'error';
  textEn: string;
  textZh: string;
};

export type ChatMessage = {
  id: string;
  at: string;
  role: 'user' | 'assistant';
  via: 'voice' | 'text' | 'monitor';
  status?: 'ok' | 'blocked' | 'info' | 'question' | 'error';
  textEn: string;
  textZh: string;
};

export type CommandResponse = {
  ok: boolean;
  blocked?: boolean;
  kind?: 'action' | 'question' | 'wake_only' | 'unknown';
  replyEn: string;
  replyZh: string;
  action?: ApprovedAction;
};

export type SundaySoundPreset = {
  savedAt: string;
  name: string;
  channels: Record<string, { muted: boolean; raw: number | null; db: number | null }>;
};

export type AssistantSnapshot = {
  qu: QuSessionState;
  scenario: SimScenario;
  hold: boolean;
  monitorEnabled: boolean;
  wakeWord: string;
  aiOnlineHint: boolean;
  channelConfig: ChannelTarget[];
  sundayPreset: SundaySoundPreset | null;
  channels: {
    key: string;
    labelEn: string;
    labelZh: string;
    group: string;
    ids: string[];
    aliases: string[];
    muted: boolean;
    db: number | null;
    meterDb: number;
  }[];
  alerts: MonitorAlert[];
  lighting: LightingState;
  messages: ChatMessage[];
  activity: ActivityItem[];
  diagnostics: {
    sessionFile: string;
    eventCount: number;
  };
};

export class AssistantEngine {
  readonly simulator = new QuSimulatorTransport();
  readonly tcp = new QuTcpTransport();
  readonly session: QuSession;
  readonly monitor: BackgroundBalanceMonitor;
  readonly lighting: QlcLightingController;
  readonly logger: SessionLogger;
  private channelMapPath: string;
  private sundayPresetPath: string;
  private sundayPreset: SundaySoundPreset | null = null;
  private lastMeterLogAt = 0;
  channelMap: ChannelTarget[] = structuredClone(DEFAULT_CHANNEL_MAP);

  private hold = false;
  private wakeWord = DEFAULT_ASSISTANT_NAME;
  private activity: ActivityItem[] = [];
  private messages: ChatMessage[] = [
    {
      id: 'welcome',
      at: new Date().toISOString(),
      role: 'assistant',
      via: 'text',
      status: 'info',
      textEn:
        'Hi! I am the Sound Deacon (音控執事). Use the talkback mic or type here to control safe Qu-24 mutes/nudges or ask booth troubleshooting questions.',
      textZh:
        '平安！我是「音控執事」。你可以用 Talkback 語音或直接在這裡打字下控台指令（靜音、±2 dB 微調、還原），也可以問我任何音控問題（例如「現在哪幾軌沒靜音？」、「直播聲音太小怎麼辦？」）。',
    },
  ];
  private listeners = new Set<(snapshot: AssistantSnapshot) => void>();
  private broadcastTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(options?: {
    channelMapPath?: string;
    lightingConfigPath?: string;
    sundayPresetPath?: string;
    logsDir?: string;
    persistLogs?: boolean;
  }) {
    this.channelMapPath = options?.channelMapPath ?? DEFAULT_CHANNEL_MAP_PATH;
    this.sundayPresetPath =
      options?.sundayPresetPath ?? DEFAULT_SUNDAY_PRESET_PATH;
    this.logger = new SessionLogger(options?.logsDir ?? DEFAULT_LOGS_DIR, {
      persist: options?.persistLogs ?? true,
    });
    this.session = new QuSession(this.simulator);
    this.monitor = new BackgroundBalanceMonitor(this.channelMap);
    this.lighting = new QlcLightingController(
      options?.lightingConfigPath ?? DEFAULT_LIGHTING_CONFIG_PATH,
    );
    this.lighting.onChange(() => this.scheduleBroadcast());

    this.logger.record('system', 'session.created', {
      wakeWord: this.wakeWord,
      node: process.version,
      platform: process.platform,
    });

    this.session.onChange(() => this.scheduleBroadcast());
    this.session.onMeters((frame) => {
      if (frame.at - this.lastMeterLogAt >= 5000) {
        this.lastMeterLogAt = frame.at;
        const tracked: Record<string, number> = {};
        for (const ch of this.channelMap) {
          for (const id of ch.ids) {
            if (typeof frame.inputs[id] === 'number') {
              tracked[id] = Number(frame.inputs[id].toFixed(1));
            }
          }
        }
        this.logger.record('qu', 'meters.sample', {
          peak: Number(frame.peak.toFixed(1)),
          channels: tracked,
        });
      }
      if (this.hold) return;
      const raised = this.monitor.ingest(frame, this.session.state.observed);
      for (const alert of raised) {
        this.logger.record('monitor', 'alert.raised', {
          id: alert.id,
          kind: alert.kind,
          severity: alert.severity,
          titleEn: alert.titleEn,
        }, alert.severity === 'urgent' ? 'warn' : 'info');
        this.addActivity('monitor', 'info', alert.titleEn, alert.titleZh);
      }
    });
  }

  async initSimulator() {
    this.channelMap = await loadChannelMap(this.channelMapPath);
    this.monitor.setChannelMap(this.channelMap);
    try {
      this.sundayPreset = JSON.parse(
        await fs.readFile(this.sundayPresetPath, 'utf8'),
      ) as SundaySoundPreset;
    } catch {
      this.sundayPreset = null;
    }
    await this.lighting.init();
    await this.session.connect('simulator');
    this.session.enableLive();
    await this.session.startMeters();
    this.addActivity(
      'system',
      'info',
      'Qu-24 Simulator connected (31/31 synced, live readback active).',
      'Qu-24 模擬器已連線（31 軌同步完成，讀回確認運作中）。',
    );
  }

  onSnapshot(listener: (snapshot: AssistantSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private scheduleBroadcast() {
    if (this.broadcastTimer) return;
    this.broadcastTimer = setTimeout(() => {
      this.broadcastTimer = undefined;
      const snap = this.getSnapshot();
      for (const fn of this.listeners) fn(snap);
    }, 80);
  }

  private addActivity(
    source: ActivityItem['source'],
    status: ActivityItem['status'],
    textEn: string,
    textZh: string,
  ) {
    this.activity.unshift({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      at: new Date().toISOString(),
      source,
      status,
      textEn,
      textZh,
    });
    if (this.activity.length > 50) this.activity.length = 50;
    const category =
      status === 'blocked'
        ? 'safety'
        : source === 'voice'
          ? 'voice'
          : source === 'monitor'
            ? 'monitor'
            : source === 'ui'
              ? 'ui'
              : 'system';
    this.logger.record(
      category,
      `activity.${status}`,
      { source, textEn, textZh },
      status === 'error' ? 'error' : status === 'blocked' ? 'warn' : 'info',
    );
    this.scheduleBroadcast();
  }

  private addMessage(msg: Omit<ChatMessage, 'id' | 'at'>) {
    this.messages.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      at: new Date().toISOString(),
      ...msg,
    });
    if (this.messages.length > 40) {
      this.messages.splice(0, this.messages.length - 40);
    }
    this.scheduleBroadcast();
  }

  getSnapshot(): AssistantSnapshot {
    const { observed, meters } = this.session.state;
    const channels = this.channelMap.map((ch) => {
      const firstId = ch.ids[0];
      const obs = observed[firstId];
      const meterDb = Math.max(...ch.ids.map((id) => meters[id] ?? -60));
      return {
        key: ch.key,
        labelEn: ch.labelEn,
        labelZh: ch.labelZh,
        group: ch.group,
        ids: ch.ids,
        aliases: ch.aliases,
        muted: obs?.muted ?? true,
        db: typeof obs?.raw === 'number' ? rawDb(obs.raw) : null,
        meterDb,
      };
    });

    return {
      qu: this.session.state,
      scenario: this.simulator.getScenario(),
      hold: this.hold,
      monitorEnabled: this.monitor.enabled,
      wakeWord: this.wakeWord,
      aiOnlineHint: Boolean(
        process.env.GEMINI_API_KEY ||
          process.env.OLLAMA_MODEL ||
          process.env.ANTHROPIC_API_KEY,
      ),
      channelConfig: this.channelMap,
      sundayPreset: this.sundayPreset,
      channels,
      alerts: this.monitor.getAlerts(),
      lighting: this.lighting.state,
      messages: this.messages.slice(-25),
      activity: this.activity.slice(0, 20),
      diagnostics: this.logger.getSummary(),
    };
  }

  async exportDiagnosticReport(note = '') {
    const exported = await this.logger.exportReport({
      note,
      snapshot: this.getSnapshot(),
      quLogs: this.session.getLogs(),
    });
    this.addActivity(
      'system',
      'ok',
      `Saved diagnostic report: ${exported.relativePath}`,
      `已儲存診斷報告：${exported.relativePath}`,
    );
    return exported;
  }

  async updateChannelMap(rawChannels: unknown, persist = true) {
    const validated = persist
      ? await saveChannelMap(this.channelMapPath, validateChannelMap(rawChannels))
      : validateChannelMap(rawChannels);
    this.channelMap = validated;
    this.monitor.setChannelMap(validated);
    this.addActivity(
      'ui',
      'ok',
      `Saved channel patch (${validated.length} sources).`,
      `已儲存頻道設定（共 ${validated.length} 組來源），語音與監控已同步更新。`,
    );
    this.scheduleBroadcast();
    return validated;
  }

  async resetChannelMap(persist = true) {
    return this.updateChannelMap(structuredClone(DEFAULT_CHANNEL_MAP), persist);
  }

  /**
   * Saves current Qu-24 mutes & fader dB positions as the church's Sunday Default Preset.
   */
  async saveSundayPreset(name = 'Sunday Default') {
    const channels: SundaySoundPreset['channels'] = {};
    for (const ch of this.channelMap) {
      for (const id of ch.ids) {
        const obs = this.session.state.observed[id];
        if (!obs) continue;
        channels[id] = {
          muted: Boolean(obs.muted),
          raw: typeof obs.raw === 'number' ? obs.raw : null,
          db: typeof obs.raw === 'number' ? rawDb(obs.raw) : null,
        };
      }
    }
    const preset: SundaySoundPreset = {
      savedAt: new Date().toISOString(),
      name: name.trim() || 'Sunday Default',
      channels,
    };
    this.sundayPreset = preset;
    await fs.mkdir(path.dirname(this.sundayPresetPath), { recursive: true });
    await fs.writeFile(
      this.sundayPresetPath,
      JSON.stringify(preset, null, 2) + '\n',
      'utf8',
    );
    this.addActivity(
      'ui',
      'ok',
      `Saved Sunday Default preset (${Object.keys(channels).length} channels).`,
      `已儲存「主日預設音控設定」（共 ${Object.keys(channels).length} 軌，含靜音與目標 dB）。`,
    );
    this.scheduleBroadcast();
    return preset;
  }

  /**
   * Safely loads the Sunday Default preset's mute states via readback-verified QuSession.
   * Never blindly slams physical faders; instead shows target dB markers on each strip.
   */
  async loadSundayPreset(): Promise<CommandResponse> {
    if (!this.sundayPreset) {
      return {
        ok: false,
        replyEn: 'No Sunday Default preset saved yet.',
        replyZh: '尚未儲存主日預設設定，請先在控台調好後點「存為主日預設」。',
      };
    }
    const toMute: string[] = [];
    const toUnmute: string[] = [];
    for (const [id, target] of Object.entries(this.sundayPreset.channels)) {
      if (target.muted) toMute.push(id);
      else toUnmute.push(id);
    }
    if (toMute.length) {
      await this.session.setMute(toMute, true, 'Sunday Default: mute inactive');
    }
    if (toUnmute.length) {
      await this.session.setMute(toUnmute, false, 'Sunday Default: unmute active');
    }
    const replyEn = `Loaded Sunday Default mutes (${this.sundayPreset.name}). Check target dB tags on each strip.`;
    const replyZh = `已套用「${this.sundayPreset.name}」主日預設靜音狀態！推桿目標 dB 已標註於各軌卡片（基於安全不自動大幅拉動實體推桿）。`;
    this.addActivity('ui', 'ok', replyEn, replyZh);
    return { ok: true, replyEn, replyZh };
  }

  setWakeWord(word: string) {
    const trimmed = word.trim();
    if (trimmed) {
      this.wakeWord = trimmed;
      this.scheduleBroadcast();
    }
  }

  setMonitorEnabled(enabled: boolean) {
    this.monitor.enabled = enabled;
    if (!enabled) this.monitor.reset();
    this.addActivity(
      'ui',
      'info',
      `Background balance monitor ${enabled ? 'enabled' : 'paused'}.`,
      `背景聲音平衡監控已${enabled ? '開啟' : '暫停'}。`,
    );
  }

  setScenario(scenario: SimScenario) {
    this.monitor.reset();
    this.simulator.setScenario(scenario);
    this.addActivity(
      'system',
      'info',
      `Simulator scenario set to: ${scenario}`,
      `模擬器情境切換為：${scenario}`,
    );
  }

  async connectMode(mode: 'simulator' | 'tcp', host?: string) {
    this.monitor.reset();
    if (mode === 'simulator') {
      await this.session.switchTransport(this.simulator);
      await this.session.connect('simulator');
      this.session.enableLive();
      await this.session.startMeters();
      this.addActivity(
        'system',
        'info',
        'Switched to Qu-24 Simulator.',
        '已切換至 Qu-24 模擬器模式。',
      );
    } else {
      const targetHost = (host || '').trim();
      await this.session.switchTransport(this.tcp);
      await this.session.connect(targetHost);
      this.addActivity(
        'system',
        'info',
        `Connected to real Qu-24 at ${targetHost} (read-only until enabled).`,
        `已連線至實體 Qu-24 (${targetHost})，目前為唯讀狀態，請確認後再啟用控制。`,
      );
    }
  }

  enableLiveControl() {
    this.session.enableLive();
    this.addActivity(
      'ui',
      'ok',
      'Live Qu-24 control enabled.',
      '已啟用 Qu-24 即時控制。',
    );
  }

  dismissAlert(alertId: string) {
    this.monitor.dismiss(alertId);
    this.scheduleBroadcast();
  }

  async acceptAlert(alertId: string): Promise<CommandResponse> {
    const alert = this.monitor.getAlerts().find((a) => a.id === alertId);
    if (!alert?.proposedAction) {
      return {
        ok: false,
        replyEn: 'Alert has no automated action.',
        replyZh: '此提醒沒有可自動執行的操作，請直接在控台處理。',
      };
    }
    const res = await this.executeAction(alert.proposedAction, 'monitor');
    if (res.ok) this.monitor.dismiss(alertId);
    return res;
  }

  async handleVoiceTranscript(
    transcript: string,
    requireWakeWord = false,
    via: 'voice' | 'text' = 'voice',
  ): Promise<CommandResponse & { triggered: boolean }> {
    const rawText = transcript.trim();
    let commandText = rawText;
    if (requireWakeWord) {
      const wakeWords = [this.wakeWord, ...DEFAULT_WAKE_WORDS];
      const extracted = extractWakeCommand(rawText, wakeWords);
      if (!extracted.triggered) {
        return {
          ok: false,
          triggered: false,
          replyEn: '',
          replyZh: '',
        };
      }
      commandText = extracted.commandText;
    } else {
      // Even in PTT or text chat, strip leading wake word if user said/typed it
      const extracted = extractWakeCommand(rawText, [
        this.wakeWord,
        ...DEFAULT_WAKE_WORDS,
      ]);
      if (extracted.triggered) {
        commandText = extracted.commandText;
      }
    }

    this.addMessage({
      role: 'user',
      via,
      textEn: rawText,
      textZh: rawText,
    });

    const parsed = parseVoiceCommand(
      commandText,
      this.channelMap,
      this.lighting.state.scenes,
    );

    if (parsed.kind === 'wake_only') {
      this.addActivity('voice', 'info', 'Wake word heard', `收到喚醒詞「${this.wakeWord}」`);
      this.addMessage({
        role: 'assistant',
        via,
        status: 'info',
        textEn: parsed.replyEn,
        textZh: parsed.replyZh,
      });
      return {
        ok: true,
        kind: 'wake_only',
        triggered: true,
        replyEn: parsed.replyEn,
        replyZh: parsed.replyZh,
      };
    }

    if (parsed.kind === 'question') {
      const qa = await answerBoothQuestion(parsed.questionText, {
        qu: this.session.state,
        channels: this.channelMap,
        alerts: this.monitor.getAlerts(),
        hold: this.hold,
      });

      // If Gemini proposed a safe whitelisted action, run it through safety-guard + QuSession readback!
      let finalEn = qa.answerEn;
      let finalZh = qa.answerZh;
      let actionStatus: ChatMessage['status'] = 'question';
      if (qa.proposedAction) {
        const execRes = await this.executeAction(
          qa.proposedAction,
          via === 'voice' ? 'voice' : 'ui',
        );
        actionStatus = execRes.ok ? 'ok' : execRes.blocked ? 'blocked' : 'error';
        finalEn = `${qa.answerEn}\n\n[Executed] ${execRes.replyEn}`;
        finalZh = `${qa.answerZh}\n\n【已同步執行】${execRes.replyZh}`;
      }

      this.addActivity(
        via === 'voice' ? 'voice' : 'ui',
        'info',
        `Q&A (${qa.source}): ${parsed.questionText}`,
        `問答 (${qa.source})：${parsed.questionText}`,
      );
      this.addMessage({
        role: 'assistant',
        via,
        status: actionStatus,
        textEn: finalEn,
        textZh: finalZh,
      });
      return {
        ok: true,
        kind: 'question',
        triggered: true,
        replyEn: finalEn,
        replyZh: finalZh,
        action: qa.proposedAction,
      };
    }

    if (parsed.kind === 'unknown') {
      this.addActivity('voice', 'info', parsed.replyEn, parsed.replyZh);
      this.addMessage({
        role: 'assistant',
        via,
        status: 'info',
        textEn: parsed.replyEn,
        textZh: parsed.replyZh,
      });
      return {
        ok: false,
        kind: 'unknown',
        triggered: true,
        replyEn: parsed.replyEn,
        replyZh: parsed.replyZh,
      };
    }

    if (!parsed.decision.allowed) {
      this.addActivity(
        via === 'voice' ? 'voice' : 'ui',
        'blocked',
        parsed.decision.reasonEn,
        parsed.decision.reasonZh,
      );
      this.addMessage({
        role: 'assistant',
        via,
        status: 'blocked',
        textEn: parsed.decision.reasonEn,
        textZh: parsed.decision.reasonZh,
      });
      return {
        ok: false,
        blocked: true,
        kind: 'action',
        triggered: true,
        replyEn: parsed.decision.reasonEn,
        replyZh: parsed.decision.reasonZh,
      };
    }

    const res = await this.executeAction(
      parsed.decision.action,
      via === 'voice' ? 'voice' : 'ui',
    );
    this.addMessage({
      role: 'assistant',
      via,
      status: res.ok ? 'ok' : 'error',
      textEn: res.replyEn,
      textZh: res.replyZh,
    });
    return { ...res, kind: 'action', triggered: true };
  }

  async executeAction(
    action: ApprovedAction,
    source: ActivityItem['source'] = 'ui',
  ): Promise<CommandResponse> {
    const check = validateAction(action);
    if (!check.allowed) {
      this.addActivity(source, 'blocked', check.reasonEn, check.reasonZh);
      return {
        ok: false,
        blocked: true,
        replyEn: check.reasonEn,
        replyZh: check.reasonZh,
      };
    }

    try {
      if (action.type === 'hold') {
        this.hold = action.active;
        const replyEn = action.active
          ? 'Hold active. Background alerts paused.'
          : 'Resumed background monitoring.';
        const replyZh = action.active
          ? '已暫停背景監控 (Hold)。'
          : '已恢復背景監控。';
        this.addActivity(source, 'ok', replyEn, replyZh);
        return { ok: true, replyEn, replyZh, action };
      }

      if (action.type === 'status') {
        const alerts = this.monitor.getAlerts();
        const replyEn = alerts.length
          ? `${alerts.length} active alert: ${alerts[0].titleEn}`
          : 'All monitored channels look balanced.';
        const replyZh = alerts.length
          ? `目前有 ${alerts.length} 個提醒：${alerts[0].titleZh}`
          : '目前聲音平衡正常，沒有異常提醒。';
        this.addActivity(source, 'info', replyEn, replyZh);
        return { ok: true, replyEn, replyZh, action };
      }

      if (action.type === 'undo') {
        const undone = await this.session.undo();
        const replyEn = `Undone: ${undone}`;
        const replyZh = `已還原上一步操作：${undone}`;
        this.addActivity(source, 'ok', replyEn, replyZh);
        return { ok: true, replyEn, replyZh, action };
      }

      if (action.type === 'mute') {
        await this.session.setMute(action.ids, action.muted, action.labelEn);
        const replyEn = `Done: ${action.labelEn}. Say "undo" to revert.`;
        const replyZh = `已完成：${action.labelZh}。說「還原」可退回。`;
        this.addActivity(source, 'ok', replyEn, replyZh);
        return { ok: true, replyEn, replyZh, action };
      }

      if (action.type === 'nudge_fader') {
        const changes = await this.session.nudgeFader(
          action.ids,
          action.deltaDb,
          action.labelEn,
        );
        if (!changes.length) {
          const replyEn = `Skipped ${action.labelEn} (channel is muted or already at limit).`;
          const replyZh = `未調整 ${action.labelZh}（頻道目前為靜音或已達安全上下限）。`;
          this.addActivity(source, 'info', replyEn, replyZh);
          return { ok: false, replyEn, replyZh, action };
        }
        const replyEn = `Done: ${action.labelEn}. Say "undo" to revert.`;
        const replyZh = `已微調：${action.labelZh}。說「還原」可退回。`;
        this.addActivity(source, 'ok', replyEn, replyZh);
        return { ok: true, replyEn, replyZh, action };
      }

      if (action.type === 'light_scene') {
        const scene = await this.lighting.activateScene(action.sceneKey);
        this.logger.record('lighting', 'qlc.scene.activated', {
          key: scene.key,
          functionId: scene.qlcFunctionId,
          mode: this.lighting.state.mode,
        });
        const replyEn = `Lighting set to ${scene.labelEn}.`;
        const replyZh = `已切換燈光：${scene.labelZh}。`;
        this.addActivity(source, 'ok', replyEn, replyZh);
        return { ok: true, replyEn, replyZh, action };
      }

      if (action.type === 'light_undo') {
        const scene = await this.lighting.undoScene();
        this.logger.record('lighting', 'qlc.scene.undone', {
          key: scene.key,
          functionId: scene.qlcFunctionId,
        });
        const replyEn = `Lighting restored to ${scene.labelEn}.`;
        const replyZh = `已還原燈光：${scene.labelZh}。`;
        this.addActivity(source, 'ok', replyEn, replyZh);
        return { ok: true, replyEn, replyZh, action };
      }

      if (action.type === 'scene_cue') {
        const speechIds = this.channelMap
          .filter((c) => c.group === 'speech')
          .flatMap((c) => c.ids);
        const worshipIds = this.channelMap
          .filter((c) => c.group === 'vocals' || c.group === 'instruments')
          .flatMap((c) => c.ids);
        if (action.cue === 'sermon') {
          if (worshipIds.length) {
            await this.session.setMute(worshipIds, true, 'Mute worship for sermon');
          }
          if (speechIds.length) {
            await this.session.setMute(speechIds, false, 'Unmute speech for sermon');
          }
        } else {
          if (speechIds.length) {
            await this.session.setMute(speechIds, true, 'Mute speech for worship');
          }
          if (worshipIds.length) {
            await this.session.setMute(worshipIds, false, 'Unmute worship team');
          }
        }

        let lightSuffixEn = '';
        let lightSuffixZh = '';
        if (this.lighting.state.linkWithSound) {
          const linked = this.lighting.findLinkedScene(action.cue);
          if (linked && this.lighting.state.connected) {
            await this.lighting.activateScene(linked.key);
            this.logger.record('lighting', 'qlc.scene.linked', {
              cue: action.cue,
              key: linked.key,
              functionId: linked.qlcFunctionId,
            });
            lightSuffixEn = ` + ${linked.labelEn}`;
            lightSuffixZh = ` ＋ ${linked.labelZh}`;
          }
        }

        const replyEn = `Switched to ${action.labelEn}${lightSuffixEn}.`;
        const replyZh = `已切換為：${action.labelZh}${lightSuffixZh}。`;
        this.addActivity(source, 'ok', replyEn, replyZh);
        return { ok: true, replyEn, replyZh, action };
      }

      return {
        ok: false,
        replyEn: 'Unsupported action.',
        replyZh: '不支援的操作。',
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.addActivity(source, 'error', msg, `操作失敗：${msg}`);
      return {
        ok: false,
        replyEn: msg,
        replyZh: `操作失敗：${msg}`,
      };
    }
  }
}
