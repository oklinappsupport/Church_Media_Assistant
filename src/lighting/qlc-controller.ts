import fs from 'node:fs/promises';
import path from 'node:path';

export type LightCueLink = 'none' | 'worship' | 'sermon';

export type FixtureType = 'colorado' | 'washer' | 'moving_head';

export type FixtureChannelOffsets = {
  dimmer?: number;
  r?: number;
  g?: number;
  b?: number;
  w?: number;
  pan?: number;
  tilt?: number;
  zoom?: number;
};

export type FixtureValues = {
  dimmer: number; // 0..100 (%)
  r: number; // 0..255
  g: number; // 0..255
  b: number; // 0..255
  w: number; // 0..255
  pan: number; // 0..255 (0..540 deg, 128 = center)
  tilt: number; // 0..255 (0..270 deg, 128 = center)
  zoom: number; // 0..255 (0 = narrow spot, 255 = wide wash)
};

export type LightFixtureConfig = {
  id: string;
  nameZh: string;
  nameEn: string;
  type: FixtureType;
  x: number; // 0..100 (% across stage width)
  y: number; // 0..100 (% from back wall to front edge)
  dmxStart: number; // 1..512
  offsets: FixtureChannelOffsets;
  values: FixtureValues;
};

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

export type LightingPersistedFile = {
  version: 2;
  host: string;
  port: number;
  scenes: LightSceneConfig[];
  fixtures: LightFixtureConfig[];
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
  fixtures: LightFixtureConfig[];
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

/**
 * Default church rig: 2x COLORado + 4x Washer + 4x Moving Head.
 * DMX start addresses and offsets are editable right in the web UI.
 */
export const DEFAULT_FIXTURES: LightFixtureConfig[] = [
  // 2x COLORado (Front Key Wash — snapped to 5% grid)
  {
    id: 'colorado-1',
    nameZh: 'COLORado 左',
    nameEn: 'COLORado L',
    type: 'colorado',
    x: 25,
    y: 80,
    dmxStart: 1,
    offsets: { dimmer: 0, r: 1, g: 2, b: 3, w: 4 },
    values: { dimmer: 75, r: 255, g: 220, b: 170, w: 200, pan: 128, tilt: 128, zoom: 128 },
  },
  {
    id: 'colorado-2',
    nameZh: 'COLORado 右',
    nameEn: 'COLORado R',
    type: 'colorado',
    x: 75,
    y: 80,
    dmxStart: 11,
    offsets: { dimmer: 0, r: 1, g: 2, b: 3, w: 4 },
    values: { dimmer: 75, r: 255, g: 220, b: 170, w: 200, pan: 128, tilt: 128, zoom: 128 },
  },
  // 4x Washers (Back / Stage Wash — snapped to 5% grid)
  {
    id: 'washer-1',
    nameZh: 'Washer 1',
    nameEn: 'Washer 1',
    type: 'washer',
    x: 20,
    y: 20,
    dmxStart: 21,
    offsets: { dimmer: 0, r: 1, g: 2, b: 3, w: 4 },
    values: { dimmer: 80, r: 50, g: 100, b: 255, w: 0, pan: 128, tilt: 128, zoom: 128 },
  },
  {
    id: 'washer-2',
    nameZh: 'Washer 2',
    nameEn: 'Washer 2',
    type: 'washer',
    x: 40,
    y: 20,
    dmxStart: 31,
    offsets: { dimmer: 0, r: 1, g: 2, b: 3, w: 4 },
    values: { dimmer: 80, r: 50, g: 100, b: 255, w: 0, pan: 128, tilt: 128, zoom: 128 },
  },
  {
    id: 'washer-3',
    nameZh: 'Washer 3',
    nameEn: 'Washer 3',
    type: 'washer',
    x: 60,
    y: 20,
    dmxStart: 41,
    offsets: { dimmer: 0, r: 1, g: 2, b: 3, w: 4 },
    values: { dimmer: 80, r: 50, g: 100, b: 255, w: 0, pan: 128, tilt: 128, zoom: 128 },
  },
  {
    id: 'washer-4',
    nameZh: 'Washer 4',
    nameEn: 'Washer 4',
    type: 'washer',
    x: 80,
    y: 20,
    dmxStart: 51,
    offsets: { dimmer: 0, r: 1, g: 2, b: 3, w: 4 },
    values: { dimmer: 80, r: 50, g: 100, b: 255, w: 0, pan: 128, tilt: 128, zoom: 128 },
  },
  // 4x Moving Heads (Mid/Back Truss — snapped to 5% grid)
  {
    id: 'mover-1',
    nameZh: 'Moving Head 1',
    nameEn: 'Moving Head 1',
    type: 'moving_head',
    x: 15,
    y: 45,
    dmxStart: 61,
    offsets: { pan: 0, tilt: 1, dimmer: 2, r: 3, g: 4, b: 5, w: 6, zoom: 7 },
    values: { dimmer: 70, r: 165, g: 70, b: 255, w: 0, pan: 145, tilt: 150, zoom: 110 },
  },
  {
    id: 'mover-2',
    nameZh: 'Moving Head 2',
    nameEn: 'Moving Head 2',
    type: 'moving_head',
    x: 35,
    y: 45,
    dmxStart: 81,
    offsets: { pan: 0, tilt: 1, dimmer: 2, r: 3, g: 4, b: 5, w: 6, zoom: 7 },
    values: { dimmer: 70, r: 165, g: 70, b: 255, w: 0, pan: 135, tilt: 150, zoom: 110 },
  },
  {
    id: 'mover-3',
    nameZh: 'Moving Head 3',
    nameEn: 'Moving Head 3',
    type: 'moving_head',
    x: 65,
    y: 45,
    dmxStart: 101,
    offsets: { pan: 0, tilt: 1, dimmer: 2, r: 3, g: 4, b: 5, w: 6, zoom: 7 },
    values: { dimmer: 70, r: 165, g: 70, b: 255, w: 0, pan: 120, tilt: 150, zoom: 110 },
  },
  {
    id: 'mover-4',
    nameZh: 'Moving Head 4',
    nameEn: 'Moving Head 4',
    type: 'moving_head',
    x: 85,
    y: 45,
    dmxStart: 121,
    offsets: { pan: 0, tilt: 1, dimmer: 2, r: 3, g: 4, b: 5, w: 6, zoom: 7 },
    values: { dimmer: 70, r: 165, g: 70, b: 255, w: 0, pan: 110, tilt: 150, zoom: 110 },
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

const clamp = (n: number, min: number, max: number) =>
  Math.max(min, Math.min(max, Math.round(n)));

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
 * QLC+ WebSocket controller + 10-Fixture Stage Floor Plan Simulator.
 * Supports:
 *  - Saved QLC+ IP/Port (ws://<host>:<port>/qlcplusWS, start QLC+ with -w)
 *  - High-level QLC+ Function triggering (QLC+API|setFunctionStatus|<id>|1)
 *  - Per-fixture direct DMX control (CH|<dmxAddress>|<0..255>)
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
      message: 'QLC+ Simulator ready (2 COLORado · 4 Washer · 4 Moving Head)',
      linkWithSound: true,
      activeSceneKey: 'worship',
      previousSceneKey: null,
      discoveredFunctions: structuredClone(SIM_FUNCTIONS),
      scenes: structuredClone(DEFAULT_LIGHT_SCENES),
      fixtures: structuredClone(DEFAULT_FIXTURES),
    };
  }

  async init() {
    try {
      const raw = JSON.parse(await fs.readFile(this.configPath, 'utf8'));
      if (Array.isArray(raw)) {
        // Legacy v1 array of scenes
        this.state.scenes = validateLightScenes(raw);
      } else if (raw && typeof raw === 'object') {
        const cfg = raw as Partial<LightingPersistedFile>;
        if (typeof cfg.host === 'string' && cfg.host.trim()) {
          this.state.host = cfg.host.trim();
        }
        if (typeof cfg.port === 'number' && cfg.port > 0) {
          this.state.port = cfg.port;
        }
        if (Array.isArray(cfg.scenes) && cfg.scenes.length) {
          this.state.scenes = validateLightScenes(cfg.scenes);
        }
        if (Array.isArray(cfg.fixtures) && cfg.fixtures.length) {
          this.state.fixtures = cfg.fixtures;
        }
      }
    } catch {
      // Use defaults
    }
    this.publish();
  }

  private async persistConfig() {
    const payload: LightingPersistedFile = {
      version: 2,
      host: this.state.host,
      port: this.state.port,
      scenes: this.state.scenes,
      fixtures: this.state.fixtures,
    };
    await fs.mkdir(path.dirname(this.configPath), { recursive: true });
    await fs.writeFile(
      this.configPath,
      JSON.stringify(payload, null, 2) + '\n',
      'utf8',
    );
  }

  onChange(listener: (state: LightingState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private publish() {
    const snap: LightingState = {
      ...this.state,
      scenes: [...this.state.scenes],
      fixtures: this.state.fixtures.map((f) => ({
        ...f,
        offsets: { ...f.offsets },
        values: { ...f.values },
      })),
      discoveredFunctions: [...this.state.discoveredFunctions],
    };
    for (const fn of this.listeners) fn(snap);
  }

  setLinkWithSound(enabled: boolean) {
    this.state.linkWithSound = enabled;
    this.publish();
  }

  async updateScenes(rawScenes: unknown, persist = true) {
    const validated = validateLightScenes(rawScenes);
    this.state.scenes = validated;
    if (persist) await this.persistConfig();
    this.publish();
    return validated;
  }

  async resetScenes(persist = true) {
    return this.updateScenes(structuredClone(DEFAULT_LIGHT_SCENES), persist);
  }

  async resetFixtures(persist = true) {
    this.state.fixtures = structuredClone(DEFAULT_FIXTURES);
    if (persist) await this.persistConfig();
    this.publish();
    return this.state.fixtures;
  }

  /**
   * Update live DMX values (dimmer, RGBW, pan, tilt) for one or more fixtures.
   * Dispatches real QLC+ `CH|<addr>|<val>` frames when connected to QLC+.
   */
  async updateFixtureValues(
    fixtureIds: string[],
    patch: Partial<FixtureValues>,
  ) {
    const updated: LightFixtureConfig[] = [];
    for (const id of fixtureIds) {
      const fx = this.state.fixtures.find((f) => f.id === id);
      if (!fx) continue;

      if (typeof patch.dimmer === 'number') {
        fx.values.dimmer = clamp(patch.dimmer, 0, 100);
        this.sendDmxChannel(
          fx.dmxStart,
          fx.offsets.dimmer,
          Math.round((fx.values.dimmer / 100) * 255),
        );
      }
      if (typeof patch.r === 'number') {
        fx.values.r = clamp(patch.r, 0, 255);
        this.sendDmxChannel(fx.dmxStart, fx.offsets.r, fx.values.r);
      }
      if (typeof patch.g === 'number') {
        fx.values.g = clamp(patch.g, 0, 255);
        this.sendDmxChannel(fx.dmxStart, fx.offsets.g, fx.values.g);
      }
      if (typeof patch.b === 'number') {
        fx.values.b = clamp(patch.b, 0, 255);
        this.sendDmxChannel(fx.dmxStart, fx.offsets.b, fx.values.b);
      }
      if (typeof patch.w === 'number') {
        fx.values.w = clamp(patch.w, 0, 255);
        this.sendDmxChannel(fx.dmxStart, fx.offsets.w, fx.values.w);
      }
      if (typeof patch.pan === 'number' && fx.type === 'moving_head') {
        fx.values.pan = clamp(patch.pan, 0, 255);
        this.sendDmxChannel(fx.dmxStart, fx.offsets.pan, fx.values.pan);
      }
      if (typeof patch.tilt === 'number' && fx.type === 'moving_head') {
        fx.values.tilt = clamp(patch.tilt, 0, 255);
        this.sendDmxChannel(fx.dmxStart, fx.offsets.tilt, fx.values.tilt);
      }
      if (typeof patch.zoom === 'number' && fx.type === 'moving_head') {
        fx.values.zoom = clamp(patch.zoom, 0, 255);
        this.sendDmxChannel(fx.dmxStart, fx.offsets.zoom, fx.values.zoom);
      }
      updated.push(fx);
    }
    this.publish();
    return updated;
  }

  /**
   * Aim one or more Moving Heads onto a single stage focal point (targetX, targetY in 0..100%).
   * Computes each fixture's individual Pan & Tilt from its floor-plan position to the target spot.
   */
  async aimMoversAtPoint(fixtureIds: string[], targetX: number, targetY: number) {
    const updated: LightFixtureConfig[] = [];
    for (const id of fixtureIds) {
      const fx = this.state.fixtures.find(
        (f) => f.id === id && f.type === 'moving_head',
      );
      if (!fx) continue;
      const dx = targetX - fx.x; // -100..+100 (right is positive)
      const dy = targetY - fx.y; // -100..+100 (toward audience/front is positive)
      // Angle relative to straight-forward (+Y): -90..+90 deg maps into Pan 64..192 around center 128
      const angleRad = Math.atan2(dx, Math.max(8, Math.abs(dy)));
      const angleDeg = (angleRad * 180) / Math.PI;
      const pan = clamp(128 + (angleDeg / 90) * 64, 0, 255);
      // Forward/backward distance maps to Tilt (128 = straight down/center, higher = forward toward pulpit)
      const tilt = clamp(128 + (dy / 65) * 90, 20, 235);
      fx.values.pan = pan;
      fx.values.tilt = tilt;
      this.sendDmxChannel(fx.dmxStart, fx.offsets.pan, pan);
      this.sendDmxChannel(fx.dmxStart, fx.offsets.tilt, tilt);
      updated.push(fx);
    }
    this.publish();
    return updated;
  }

  /**
   * Update fixture floor-plan position (x, y) or DMX patch config and save to disk.
   */
  async updateFixtureConfig(
    id: string,
    patch: {
      nameZh?: string;
      nameEn?: string;
      x?: number;
      y?: number;
      dmxStart?: number;
      offsets?: Partial<FixtureChannelOffsets>;
    },
    persist = true,
  ) {
    const fx = this.state.fixtures.find((f) => f.id === id);
    if (!fx) throw new Error(`Fixture "${id}" not found.`);

    if (typeof patch.nameZh === 'string' && patch.nameZh.trim()) {
      fx.nameZh = patch.nameZh.trim();
    }
    if (typeof patch.nameEn === 'string' && patch.nameEn.trim()) {
      fx.nameEn = patch.nameEn.trim();
    }
    if (typeof patch.x === 'number') {
      fx.x = Math.max(4, Math.min(96, Math.round(patch.x * 2) / 2));
    }
    if (typeof patch.y === 'number') {
      fx.y = Math.max(6, Math.min(94, Math.round(patch.y * 2) / 2));
    }
    if (typeof patch.dmxStart === 'number') {
      if (!Number.isInteger(patch.dmxStart) || patch.dmxStart < 1 || patch.dmxStart > 512) {
        throw new Error('DMX start address must be between 1 and 512.');
      }
      fx.dmxStart = patch.dmxStart;
    }
    if (patch.offsets && typeof patch.offsets === 'object') {
      const nextOffsets: FixtureChannelOffsets = { ...fx.offsets };
      for (const k of ['dimmer', 'r', 'g', 'b', 'w', 'pan', 'tilt', 'zoom'] as const) {
        const val = patch.offsets[k];
        if (val === undefined || val === null || Number.isNaN(Number(val))) {
          continue;
        }
        nextOffsets[k] = clamp(Number(val), 0, 32);
      }
      fx.offsets = nextOffsets;
    }

    if (persist) await this.persistConfig();
    this.publish();
    return fx;
  }

  private sendDmxChannel(
    dmxStart: number,
    offset: number | undefined,
    value: number,
  ) {
    if (offset === undefined || this.state.mode !== 'qlc') return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const absAddr = dmxStart + offset;
    if (absAddr < 1 || absAddr > 512) return;
    this.ws.send(`CH|${absAddr}|${clamp(value, 0, 255)}`);
  }

  async connectSimulator() {
    this.closeSocket();
    this.state = {
      ...this.state,
      mode: 'simulator',
      connected: true,
      message: 'QLC+ Simulator ready (2 COLORado · 4 Washer · 4 Moving Head)',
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
    await this.persistConfig().catch(() => {});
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

  private applyVisualSceneToFixtures(sceneKey: string) {
    for (const fx of this.state.fixtures) {
      if (sceneKey === 'worship') {
        if (fx.type === 'colorado') {
          fx.values = { ...fx.values, dimmer: 70, r: 255, g: 215, b: 170, w: 180 };
        } else if (fx.type === 'washer') {
          fx.values = { ...fx.values, dimmer: 85, r: 70, g: 90, b: 255, w: 0 };
        } else {
          fx.values = { ...fx.values, dimmer: 75, r: 145, g: 85, b: 255, w: 0 };
        }
      } else if (sceneKey === 'sermon') {
        if (fx.type === 'colorado') {
          fx.values = { ...fx.values, dimmer: 90, r: 255, g: 235, b: 200, w: 230 };
        } else if (fx.type === 'washer') {
          fx.values = { ...fx.values, dimmer: 35, r: 255, g: 180, b: 90, w: 40 };
        } else {
          fx.values = { ...fx.values, dimmer: 25, r: 255, g: 220, b: 160, w: 100, pan: 128, tilt: 160 };
        }
      } else if (sceneKey === 'prayer') {
        if (fx.type === 'colorado') {
          fx.values = { ...fx.values, dimmer: 30, r: 255, g: 170, b: 90, w: 40 };
        } else if (fx.type === 'washer') {
          fx.values = { ...fx.values, dimmer: 45, r: 160, g: 70, b: 255, w: 0 };
        } else {
          fx.values = { ...fx.values, dimmer: 20, r: 140, g: 60, b: 240, w: 0 };
        }
      } else if (sceneKey === 'house') {
        fx.values = { ...fx.values, dimmer: 100, r: 255, g: 245, b: 225, w: 255 };
      } else if (sceneKey === 'blackout') {
        fx.values = { ...fx.values, dimmer: 0 };
      }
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

    this.applyVisualSceneToFixtures(scene.key);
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
