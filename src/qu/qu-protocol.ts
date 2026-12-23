// Allen & Heath Qu Classic MIDI Protocol V1.9+ ISS.2, pp.3,5,10,13.
// Ported from oscarkflin/Qu-24_Simple_Sound (sound-ui/lib/qu-protocol.ts).
export const QU_PORT = 51325;
export const QU_IDS = [
  ...Array.from({ length: 24 }, (_, i) => `ch${i + 1}`),
  ...Array.from({ length: 3 }, (_, i) => `st${i + 1}`),
  ...Array.from({ length: 4 }, (_, i) => `fx${i + 1}`),
];

export function address(id: string): number {
  if (/^ch([1-9]|1\d|2[0-4])$/.test(id)) return 0x20 + Number(id.slice(2)) - 1;
  if (/^st[1-3]$/.test(id)) return 0x40 + Number(id.slice(2)) - 1;
  if (/^fx[1-4]$/.test(id)) return 0x08 + Number(id.slice(2)) - 1;
  throw new Error('Unsupported Qu-24 input.');
}

export const idForAddress = (value: number) =>
  QU_IDS.find((id) => address(id) === value);

function checkMidi(n: number) {
  if (!Number.isInteger(n) || n < 0 || n > 15)
    throw new Error('Invalid negotiated MIDI channel.');
}

export const stateRequest = () => [
  0xf0, 0, 0, 0x1a, 0x50, 0x11, 1, 0, 0x7f, 0x10, 0, 0xf7,
];

export function meterRequest(on: boolean, n: number) {
  checkMidi(n);
  return [240, 0, 0, 26, 80, 17, 1, 0, n, 18, on ? 1 : 0, 247];
}

// Qu-24 only: 830 big-endian 7Q8/0x8000-offset meters, pp.11–12.
export function decodeQu24Meters(packed: number[]) {
  const bytes: number[] = [];
  for (let i = 0; i < packed.length; ) {
    const mask = packed[i++];
    const count = Math.min(7, packed.length - i);
    if (!count || mask & ((1 << (7 - count)) - 1)) return null;
    for (let j = 0; j < count; j++)
      bytes.push(packed[i++] | (((mask >> (6 - j)) & 1) << 7));
  }
  if (bytes.length !== 1660) return null;
  const values = Array.from(
    { length: 830 },
    (_, i) => (bytes[i * 2] * 256 + bytes[i * 2 + 1] - 32768) / 256,
  );
  const inputs: Record<string, number> = {};
  const preamps: number[] = [];
  for (let i = 0; i < 24; i++) {
    inputs[`ch${i + 1}`] = values[i * 10 + 3];
    preamps.push(values[i * 10]);
  }
  for (let i = 0; i < 3; i++) {
    const offset = 240 + i * 20;
    inputs[`st${i + 1}`] = Math.max(values[offset + 3], values[offset + 13]);
    preamps.push(values[offset], values[offset + 10]);
  }
  return { inputs, peak: Math.max(...preamps, values[687], values[688]) };
}

// Helper for simulator/tests: encode a Qu-24 meter SysEx frame.
export function encodeQu24Meters(
  levels: Record<string, number>,
  peak = -24,
  midi = 3,
): number[] {
  const values = Array<number>(830).fill(-60);
  for (let i = 0; i < 24; i++) {
    const v = levels[`ch${i + 1}`] ?? -60;
    values[i * 10 + 3] = v;
  }
  for (let i = 0; i < 3; i++) {
    const v = levels[`st${i + 1}`] ?? -60;
    values[240 + i * 20 + 3] = v;
    values[240 + i * 20 + 13] = v;
  }
  values[687] = peak;
  values[688] = peak;
  const bytes: number[] = [];
  for (const db of values) {
    const raw = Math.max(0, Math.min(65535, Math.round(db * 256 + 32768)));
    bytes.push(raw >>> 8, raw & 255);
  }
  const packed: number[] = [];
  for (let i = 0; i < bytes.length; i += 7) {
    const group = bytes.slice(i, i + 7);
    let mask = 0;
    for (let j = 0; j < group.length; j++) {
      mask |= (group[j] >>> 7) << (6 - j);
    }
    packed.push(mask);
    for (const b of group) packed.push(b & 127);
  }
  return [240, 0, 0, 26, 80, 17, 1, 0, midi, 19, ...packed, 247];
}

export function muteBytes(id: string, muted: boolean, n: number) {
  checkMidi(n);
  const ch = address(id);
  return [0x90 + n, ch, muted ? 0x7f : 0x3f, 0x90 + n, ch, 0];
}

export function faderBytes(id: string, raw: number, n: number) {
  checkMidi(n);
  if (!Number.isInteger(raw) || raw < 0 || raw > 127)
    throw new Error('Invalid fader byte.');
  return [
    0xb0 + n,
    0x63,
    address(id),
    0xb0 + n,
    0x62,
    0x17,
    0xb0 + n,
    0x06,
    raw,
    0xb0 + n,
    0x26,
    0x07,
  ];
}

const anchors: [number, number][] = [
  [-45, 12],
  [-40, 16],
  [-35, 23],
  [-30, 31],
  [-25, 39],
  [-20, 47],
  [-15, 54],
  [-10, 63],
  [-5, 79],
  [0, 98],
  [5, 114],
  [10, 127],
];

export function rawDb(raw: number): number | null {
  if (raw < 12 || raw > 127) return null;
  for (let i = 1; i < anchors.length; i++) {
    const [db, code] = anchors[i];
    const [prev, old] = anchors[i - 1];
    if (raw <= code) return prev + ((raw - old) * (db - prev)) / (code - old);
  }
  return null;
}

export function adjustedRaw(raw: number, delta: number): number {
  const db = rawDb(raw);
  if (db === null || db < -45 || db > 0)
    throw new Error(
      'Use the desk for faders outside −45 to 0 dB before adjusting here.',
    );
  if (!Number.isFinite(delta) || Math.abs(delta) > 2)
    throw new Error('Adjustment is too large.');
  const target = Math.max(-45, Math.min(0, db + delta));
  let best = raw;
  let error = Infinity;
  for (let r = 12; r <= 98; r++) {
    const distance = Math.abs(rawDb(r)! - target);
    if (distance < error) {
      best = r;
      error = distance;
    }
  }
  return best;
}

export type QuEvent =
  | {
      type: 'identity';
      midi: number;
      model: number;
      major: number;
      minor: number;
    }
  | { type: 'sync-end'; midi: number }
  | { type: 'mute'; midi: number; id: string; muted: boolean }
  | { type: 'fader'; midi: number; id: string; raw: number }
  | {
      type: 'meters';
      midi: number;
      inputs: Record<string, number>;
      peak: number;
    }
  | { type: 'parse-warning'; message: string };

export class QuParser {
  private status = 0;
  private data: number[] = [];
  private sysex: number[] | null = null;
  private nrpn = Array.from({ length: 16 }, () => ({
    channel: -1,
    param: -1,
    value: -1,
  }));
  private emit: (event: QuEvent) => void;

  constructor(emit: (event: QuEvent) => void) {
    this.emit = emit;
  }

  feed(bytes: number[]) {
    for (const byte of bytes) {
      if (byte >= 0xf8) continue; // Real-time bytes may be interleaved inside any message.
      if (byte === 0xf0) {
        this.sysex = [byte];
        this.status = 0;
        this.data = [];
        continue;
      }
      if (this.sysex) {
        if (byte === 0xf7) {
          this.sysex.push(byte);
          this.onSysex(this.sysex);
          this.sysex = null;
        } else if (byte >= 0x80) {
          this.sysex = null;
          this.emit({ type: 'parse-warning', message: 'Interrupted SysEx' });
        } else {
          this.sysex.push(byte);
          if (this.sysex.length > 65536) {
            this.sysex = null;
            this.emit({
              type: 'parse-warning',
              message: 'SysEx exceeds limit',
            });
          }
        }
        continue;
      }
      if (byte >= 0x80) {
        this.status = byte < 0xf0 ? byte : 0;
        this.data = [];
        continue;
      }
      if (!this.status) continue;
      this.data.push(byte);
      const type = this.status & 0xf0;
      if (this.data.length === (type === 0xc0 || type === 0xd0 ? 1 : 2)) {
        this.onMessage(this.status, this.data);
        this.data = [];
      }
    }
  }

  private onSysex(b: number[]) {
    const h = [0xf0, 0, 0, 0x1a, 0x50, 0x11, 1, 0];
    if (!h.every((v, i) => b[i] === v) || b[8] > 15) return;
    if (b[9] === 0x13) {
      const meters = decodeQu24Meters(b.slice(10, -1));
      this.emit(
        meters
          ? { type: 'meters', midi: b[8], ...meters }
          : { type: 'parse-warning', message: 'Invalid Qu-24 meter frame' },
      );
    }
    if (b[9] === 0x11 && b.length === 14)
      this.emit({
        type: 'identity',
        midi: b[8],
        model: b[10],
        major: b[11],
        minor: b[12],
      });
    if (b[9] === 0x14 && b.length === 11)
      this.emit({ type: 'sync-end', midi: b[8] });
  }

  private onMessage(status: number, data: number[]) {
    const midi = status & 15;
    const type = status & 0xf0;
    const [a, b] = data;
    const id = idForAddress(a);
    if (type === 0x90 && b > 0 && id)
      this.emit({ type: 'mute', midi, id, muted: b >= 0x40 });
    if (type !== 0xb0) return;
    const p = this.nrpn[midi];
    if (a === 0x63) {
      p.channel = b;
      p.param = -1;
      p.value = -1;
    } else if (a === 0x62) {
      p.param = b;
      p.value = -1;
    } else if (a === 6) p.value = b;
    else if (a === 0x26 && p.param === 0x17 && p.value >= 0 && b === 7) {
      const input = idForAddress(p.channel);
      if (input) this.emit({ type: 'fader', midi, id: input, raw: p.value });
      p.value = -1;
    }
  }
}
