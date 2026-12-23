import fs from 'node:fs/promises';
import path from 'node:path';

export type LightCueLink = 'none' | 'worship' | 'sermon';

export type LightSceneConfig = {
  key: string;
  labelZh: string;
  labelEn: string;
  color: string;
  qlcFunctionId: number;
  linkedCue: LightCueLink;
  aliases: string[];
};

export type QlcDiscoveredFunction = {
  id: number;
  name: string;
};

export type LightingState = {
  mode: 'simulator' | 'qlc';
  connected: boolean;
  host: string;
  port: number;
  message: string;
  linkWithSound: boolean;
  activeSceneKey: string | null;
  previousSceneKey: string | null;
  discoveredFunctions: QlcDiscoveredFunction[];
  scenes: LightSceneConfig[];
};

export const DEFAULT_LIGHT_SCENES: LightSceneConfig[] = [
  {
    key: 'worship',
    labelZh: '敬拜燈光',
    labelEn: 'Worship Lights',
    color: '#6366f1',
    qlcFunctionId: 0,
    linkedCue: 'worship',
    aliases: ['敬拜燈', '敬拜燈光', '詩歌燈', 'worship lights', 'worship light'],
  },
  {
    key: 'sermon',
    labelZh: '講道燈光',
    labelEn: 'Sermon Lights',
    color: '#f59e0b',
    qlcFunctionId: 1,
    linkedCue: 'sermon',
    aliases: ['講道燈', '講道燈光', '講台燈', 'sermon lights', 'sermon light'],
  },
  {
    key: 'prayer',
    labelZh: '禱告燈光',
    labelEn: 'Prayer Lights',
    color: '#8b5cf6',
    qlcFunctionId: 2,
    linkedCue: 'none',
    aliases: ['禱告燈', '禱告燈光', '回應燈', 'prayer lights', 'prayer light'],
  },
  {
    key: 'house',
    labelZh: '會堂全亮',
    labelEn: 'House Lights',
    color: '#fde68a',
    qlcFunctionId: 3,
    linkedCue: 'none',
    aliases: ['會堂全亮', '全亮', '開燈', '散會燈', 'house lights', 'lights on'],
  },
  {
    key: 'blackout',
    labelZh: '暗場',
    labelEn: 'Blackout',
    color: '#334155',
    qlcFunctionId: 4,
    linkedCue: 'none',
    aliases: ['暗場', '關燈', '全暗', '黑場', 'blackout', 'lights off'],
  },
];

const SIM_FUNCTIONS: QlcDiscoveredFunction[] = [
  { id: 0, name: 'Worship - Blue/Purple Wash' },
  { id: 1, name: 'Sermon - Warm Pulpit Spot' },
  { id: 2, name: 'Prayer - Dim Amber' },
  { id: 3, name: 'House - Full Warm White' },
  { id: 4, name: 'Blackout - All Off' },
  { id: 5, name: 'Countdown / Pre-Service' },
  { id: 6, name: 'Stage Front Only' },
];

export function validateLightScenes(input: unknown): LightSceneConfig[] {
  if (!Array.isArray(input) || input.length === 0) {
    throw new Error('At least one lighting scene is required.');
  }
  const usedKeys = new Set<string>();
  return input.map((raw, idx) => {
    const item = raw as Partial<LightSceneConfig> & { aliases?: string | string[] };
    const labelZh = String(item.labelZh || '').trim();
    const labelEn = String(item.labelEn || '').trim();
    if (!labelZh && !labelEn) {
      throw new Error(`Lighting scene ${idx + 1}: name is required.`);
    }
    const fnId = Number(item.qlcFunctionId);
    if (!Number.isInteger(fnId) || fnId < 0 || fnId > 65535) {
      throw new Error(`"${labelZh || labelEn}": invalid QLC+ Function ID.`);
    }
    const linkedCue: LightCueLink =
      item.linkedCue === 'worship' || item.linkedCue === 'sermon'
        ? item.linkedCue
        : 'none';
    const color =
      typeof item.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(item.color)
        ? item.color
        : '#6366f1';

    const baseKey =
      String(item.key || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, '_') || `light_${idx + 1}`;
    let key = baseKey;
    let suffix = 2;
    while (usedKeys.has(key)) key = `${baseKey}_${suffix++}`;
    usedKeys.add(key);

    const aliasList = Array.isArray(item.aliases)
      ? item.aliases
      : String(item.aliases || '')
          .split(/[,，、\n]+/)
          .filter(Boolean);
    const aliases = [
      ...new Set(
        [
          ...aliasList.map((a) => String(a).trim()).filter(Boolean),
          ...(labelZh ? [labelZh] : []),
          ...(labelEn ? [labelEn] : []),
        ].filter(Boolean),
      ),
    ];

    return {
      key,
      labelZh: labelZh || labelEn,
      labelEn: labelEn || labelZh,
      color,
      qlcFunctionId: fnId,
      linkedCue,
      aliases,
    };
  });
}

export async function loadLightScenes(
  filePath: string,
): Promise<LightSceneConfig[]> {
  try {
    const text = await fs.readFile(filePath, 'utf8');
    return validateLightScenes(JSON.parse(text));
  } catch {
    return structuredClone(DEFAULT_LIGHT_SCENES);
  }
}

export async function saveLightScenes(
  filePath: string,
  scenes: LightSceneConfig[],
): Promise<LightSceneConfig[]> {
  const validated = validateLightScenes(scenes);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(validated, null, 2) + '\n', 'utf8');
  return validated;
}

export function findLightSceneByText(
  text: string,
  scenes: LightSceneConfig[],
): LightSceneConfig | null {
  const lower = text.toLowerCase();
  const candidates: { alias: string; scene: LightSceneConfig }[] = [];
  for (const scene of scenes) {
    for (const alias of scene.aliases) {
      candidates.push({ alias: alias.toLowerCase(), scene });
    }
  }
  candidates.sort((a, b) => b.alias.length - a.alias.length);
  for (const c of candidates) {
    if (lower.includes(c.alias)) return c.scene;
  }
  return null;
}

/**
 * QLC+ WebSocket controller + Simulator.
 * Connects to QLC+ started with `-w` (default ws://<host>:9999/qlcplusWS).
 */
export class QlcLightingController {
  state: LightingState;
  private configPath: string;
  private ws: WebSocket | null = null;
  private listeners = new Set<(state: LightingState) => void>();

  constructor(configPath: string) {
    this.configPath = configPath;
    this.state = {
      mode: 'simulator',
      connected: true,
      host: '127.0.0.1',
      port: 9999,
      message: 'QLC+ Simulator ready',
      linkWithSound: true,
      activeSceneKey: 'worship',
      previousSceneKey: null,
      discoveredFunctions: structuredClone(SIM_FUNCTIONS),
      scenes: structuredClone(DEFAULT_LIGHT_SCENES),
    };
  }

  async init() {
    this.state.scenes = await loadLightScenes(this.configPath);
    this.publish();
  }

  onChange(listener: (state: LightingState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private publish() {
    const snap: LightingState = {
      ...this.state,
      scenes: [...this.state.scenes],
      discoveredFunctions: [...this.state.discoveredFunctions],
    };
    for (const fn of this.listeners) fn(snap);
  }

  setLinkWithSound(enabled: boolean) {
    this.state.linkWithSound = enabled;
    this.publish();
  }

  async updateScenes(rawScenes: unknown, persist = true) {
    const validated = persist
      ? await saveLightScenes(this.configPath, validateLightScenes(rawScenes))
      : validateLightScenes(rawScenes);
    this.state.scenes = validated;
    this.publish();
    return validated;
  }

  async resetScenes(persist = true) {
    return this.updateScenes(structuredClone(DEFAULT_LIGHT_SCENES), persist);
  }

  async connectSimulator() {
    this.closeSocket();
    this.state = {
      ...this.state,
      mode: 'simulator',
      connected: true,
      message: 'QLC+ Simulator ready',
      discoveredFunctions: structuredClone(SIM_FUNCTIONS),
    };
    this.publish();
  }

  async connectQlc(host: string, port = 9999): Promise<void> {
    this.closeSocket();
    const cleanHost = host.trim() || '127.0.0.1';
    const cleanPort = Number.isInteger(port) && port > 0 ? port : 9999;
    const url = `ws://${cleanHost}:${cleanPort}/qlcplusWS`;

    this.state = {
      ...this.state,
      mode: 'qlc',
      connected: false,
      host: cleanHost,
      port: cleanPort,
      message: `Connecting to QLC+ at ${url}…`,
    };
    this.publish();

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(url);
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            ws.close();
          } catch {}
          this.state.connected = false;
          this.state.message = `Timed out connecting to QLC+ (${cleanHost}:${cleanPort}). Start QLC+ with -w.`;
          this.publish();
          reject(new Error(this.state.message));
        }
      }, 4000);

      ws.addEventListener('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        this.ws = ws;
        this.state.connected = true;
        this.state.message = `Connected to QLC+ (${cleanHost}:${cleanPort})`;
        this.publish();
        ws.send('QLC+API|getFunctionsList');
        resolve();
      });

      ws.addEventListener('message', (event) => {
        this.handleQlcMessage(String(event.data || ''));
      });

      ws.addEventListener('error', () => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          this.state.connected = false;
          this.state.message = `Could not connect to QLC+ at ${url}. Make sure QLC+ is running with -w.`;
          this.publish();
          reject(new Error(this.state.message));
        }
      });

      ws.addEventListener('close', () => {
        if (this.ws === ws) {
          this.ws = null;
          this.state.connected = false;
          this.state.message = 'QLC+ WebSocket disconnected';
          this.publish();
        }
      });
    });
  }

  private closeSocket() {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
      this.ws = null;
    }
  }

  private handleQlcMessage(raw: string) {
    // Format: QLC+API|getFunctionsList|0|Worship|1|Sermon|...
    const parts = raw.split('|');
    if (parts[0] === 'QLC+API' && parts[1] === 'getFunctionsList') {
      const list: QlcDiscoveredFunction[] = [];
      for (let i = 2; i + 1 < parts.length; i += 2) {
        const id = Number(parts[i]);
        const name = parts[i + 1];
        if (Number.isInteger(id) && name) list.push({ id, name });
      }
      this.state.discoveredFunctions = list;
      this.state.message = `Connected to QLC+ (${list.length} functions discovered)`;
      this.publish();
    }
  }

  async activateScene(sceneKey: string): Promise<LightSceneConfig> {
    const scene = this.state.scenes.find((s) => s.key === sceneKey);
    if (!scene) {
      throw new Error(`Lighting scene "${sceneKey}" not found.`);
    }

    const prevKey = this.state.activeSceneKey;
    const prevScene = prevKey
      ? this.state.scenes.find((s) => s.key === prevKey)
      : null;

    if (this.state.mode === 'qlc') {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        throw new Error('QLC+ WebSocket is not connected.');
      }
      if (prevScene && prevScene.qlcFunctionId !== scene.qlcFunctionId) {
        this.ws.send(`QLC+API|setFunctionStatus|${prevScene.qlcFunctionId}|0`);
      }
      this.ws.send(`QLC+API|setFunctionStatus|${scene.qlcFunctionId}|1`);
    }

    if (prevKey && prevKey !== scene.key) {
      this.state.previousSceneKey = prevKey;
    }
    this.state.activeSceneKey = scene.key;
    this.publish();
    return scene;
  }

  async undoScene(): Promise<LightSceneConfig> {
    if (!this.state.previousSceneKey) {
      throw new Error('No previous lighting scene to restore.');
    }
    const target = this.state.previousSceneKey;
    this.state.previousSceneKey = null;
    return this.activateScene(target);
  }

  findLinkedScene(cue: 'worship' | 'sermon'): LightSceneConfig | null {
    return this.state.scenes.find((s) => s.linkedCue === cue) ?? null;
  }

  disconnect() {
    this.closeSocket();
  }
}
