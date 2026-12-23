import {
  QU_IDS,
  address,
  encodeQu24Meters,
  faderBytes,
  muteBytes,
} from './qu-protocol.ts';
import type {
  QuTransport,
  TransportDataEvent,
  TransportStatusEvent,
} from './qu-transport.ts';

export type SimScenario =
  | 'worship'
  | 'sermon'
  | 'pastor-muted-talking'
  | 'pastor-quiet'
  | 'vocal-buried'
  | 'clipping-alert';

export type SimChannelState = {
  muted: boolean;
  raw: number;
};

/**
 * Full byte-level Qu-24 simulator implementing QuTransport.
 * Speaks real Qu-24 SysEx identity, sync, mute/fader readback, and 830-meter frames.
 */
export class QuSimulatorTransport implements QuTransport {
  readonly kind = 'simulator' as const;
  private dataListeners = new Set<(event: TransportDataEvent) => void>();
  private statusListeners = new Set<(event: TransportStatusEvent) => void>();
  private meterTimer: ReturnType<typeof setInterval> | undefined;
  private connected = false;
  private midi = 3;
  private scenario: SimScenario = 'worship';
  private tick = 0;

  // Test hooks (compatible with byte-level Qu-24 tests)
  model = 2; // 2 = Qu-24
  major = 1;
  minor = 97;
  echo = true;
  missingFx4 = false;
  linkedStereo = true;
  sent: number[][] = [];
  board: Record<string, SimChannelState>;

  constructor() {
    this.board = this.createDefaultBoard();
  }

  private createDefaultBoard(): Record<string, SimChannelState> {
    // Matches typical Sunday worship starting state
    const unmuted = new Set([
      'ch2', // Lead Vocal
      'ch3', // Vocal 2
      'ch4', // Vocal 3
      'ch9', // Keys L
      'ch10', // Keys R
      'ch11', // Acoustic Guitar
      'ch13', // Drums L
      'ch14', // Drums R
      'fx1',
      'fx2',
    ]);
    const defaultRaw: Record<string, number> = {
      ch1: 79, // Pastor (-5 dB)
      ch2: 79, // Lead Vocal (-5 dB)
      ch3: 68, // Vocal 2
      ch4: 68, // Vocal 3
      ch9: 63, // Keys L (-10 dB)
      ch10: 63, // Keys R (-10 dB)
      ch11: 63, // Acoustic (-10 dB)
      ch13: 58, // Drums L
      ch14: 58, // Drums R
    };
    return Object.fromEntries(
      QU_IDS.map((id) => [
        id,
        {
          muted: !unmuted.has(id),
          raw: defaultRaw[id] ?? 63,
        },
      ]),
    );
  }

  getScenario(): SimScenario {
    return this.scenario;
  }

  setScenario(scenario: SimScenario) {
    this.scenario = scenario;
    if (scenario === 'sermon') {
      this.applyPhysicalMute('ch1', false);
      for (const id of ['ch2', 'ch3', 'ch4', 'ch9', 'ch10', 'ch11', 'ch13', 'ch14']) {
        this.applyPhysicalMute(id, true);
      }
    } else if (scenario === 'worship') {
      this.applyPhysicalMute('ch1', true);
      for (const id of ['ch2', 'ch3', 'ch4', 'ch9', 'ch10', 'ch11', 'ch13', 'ch14']) {
        this.applyPhysicalMute(id, false);
      }
    } else if (scenario === 'pastor-muted-talking') {
      // Classic church booth mishap: pastor starts talking while ch1 is still muted!
      this.applyPhysicalMute('ch1', true);
      for (const id of ['ch2', 'ch3', 'ch4', 'ch9', 'ch10', 'ch11', 'ch13', 'ch14']) {
        this.applyPhysicalMute(id, true);
      }
    } else if (scenario === 'pastor-quiet') {
      this.applyPhysicalMute('ch1', false);
      for (const id of ['ch2', 'ch3', 'ch4', 'ch9', 'ch10', 'ch11', 'ch13', 'ch14']) {
        this.applyPhysicalMute(id, true);
      }
    } else if (scenario === 'vocal-buried') {
      this.applyPhysicalMute('ch1', true);
      for (const id of ['ch2', 'ch9', 'ch10', 'ch11', 'ch13', 'ch14']) {
        this.applyPhysicalMute(id, false);
      }
    }
  }

  private applyPhysicalMute(id: string, muted: boolean) {
    if (!this.board[id] || this.board[id].muted === muted) return;
    this.board[id].muted = muted;
    if (this.connected) {
      this.emitData(muteBytes(id, muted, this.midi));
    }
  }

  /** Simulate someone physically moving a fader or mute on the Qu-24 desk */
  simulateDeskChange(id: string, patch: { muted?: boolean; raw?: number }) {
    if (!this.board[id]) return;
    if (typeof patch.muted === 'boolean') {
      this.board[id].muted = patch.muted;
      if (this.connected) this.emitData(muteBytes(id, patch.muted, this.midi));
    }
    if (typeof patch.raw === 'number') {
      this.board[id].raw = patch.raw;
      if (this.connected) this.emitData(faderBytes(id, patch.raw, this.midi));
    }
  }

  onData(listener: (event: TransportDataEvent) => void): () => void {
    this.dataListeners.add(listener);
    return () => this.dataListeners.delete(listener);
  }

  onStatus(listener: (event: TransportStatusEvent) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  emitData(bytes: number[]) {
    const receivedAt = Date.now();
    for (const fn of this.dataListeners) fn({ bytes, receivedAt });
  }

  private emitStatus(state: TransportStatusEvent['state'], reason: string) {
    for (const fn of this.statusListeners) fn({ state, reason });
  }

  async connect(_host: string): Promise<void> {
    this.connected = true;
    this.emitStatus('socket-open', 'Connected to Qu-24 Simulator (firmware 1.97)');
  }

  async disconnect(): Promise<void> {
    this.stopMeters();
    if (this.connected) {
      this.connected = false;
      this.emitStatus('disconnected', 'Simulator disconnected');
    }
  }

  private startMeters() {
    this.stopMeters();
    this.meterTimer = setInterval(() => {
      if (!this.connected) return;
      this.tick++;
      const { levels, peak } = this.generateMeters();
      this.emitData(encodeQu24Meters(levels, peak, this.midi));
    }, 250);
  }

  private stopMeters() {
    if (this.meterTimer) {
      clearInterval(this.meterTimer);
      this.meterTimer = undefined;
    }
  }

  private generateMeters(): { levels: Record<string, number>; peak: number } {
    const wave = (phase: number, amp = 2.5) => Math.sin(this.tick * 0.45 + phase) * amp;
    const levels: Record<string, number> = {};
    for (const id of QU_IDS) levels[id] = -60;

    let peak = -22;

    if (this.scenario === 'worship') {
      levels.ch1 = -58;
      levels.ch2 = -16 + wave(0, 3);
      levels.ch3 = -21 + wave(1.1, 2.5);
      levels.ch4 = -22 + wave(2.0, 2.5);
      levels.ch9 = -18 + wave(0.7, 2);
      levels.ch10 = -18 + wave(0.8, 2);
      levels.ch11 = -20 + wave(1.6, 2.5);
      levels.ch13 = -17 + wave(2.4, 3);
      levels.ch14 = -17 + wave(2.5, 3);
      peak = -11 + wave(0.3, 2);
    } else if (this.scenario === 'sermon') {
      levels.ch1 = -16 + wave(0.2, 3.5);
      peak = -14 + wave(0.2, 2);
    } else if (this.scenario === 'pastor-muted-talking') {
      // Pre-fader meter shows pastor speaking loudly even though ch1 is muted!
      levels.ch1 = -15 + wave(0.3, 3);
      peak = -50;
    } else if (this.scenario === 'pastor-quiet') {
      // Pastor stepped away from mic: speaking, but weak (-35 dB)
      levels.ch1 = -35 + wave(0.4, 2);
      peak = -32;
    } else if (this.scenario === 'vocal-buried') {
      // Lead vocal is very soft compared to Keys & Drums
      levels.ch2 = -31 + wave(0.1, 2);
      levels.ch9 = -12 + wave(0.7, 2);
      levels.ch10 = -12 + wave(0.8, 2);
      levels.ch11 = -15 + wave(1.5, 2);
      levels.ch13 = -11 + wave(2.1, 2.5);
      levels.ch14 = -11 + wave(2.2, 2.5);
      peak = -8 + wave(0.5, 1.5);
    } else if (this.scenario === 'clipping-alert') {
      levels.ch2 = -1.5 + wave(0.2, 0.8);
      levels.ch9 = -14;
      levels.ch10 = -14;
      peak = -1.2;
    }

    return { levels, peak };
  }

  async send(bytes: number[]): Promise<void> {
    this.sent.push(bytes);
    if (!this.connected) throw new Error('Simulator not connected');

    // Meter toggle SysEx: [240, 0, 0, 26, 80, 17, 1, 0, n, 18, on/off, 247]
    if (bytes[0] === 0xf0 && bytes[9] === 18) {
      if (bytes[10] === 1) this.startMeters();
      else this.stopMeters();
      return;
    }

    // State sync request SysEx
    if (bytes[0] === 0xf0 && bytes[9] === 0x10) {
      this.emitData([
        0xf0, 0, 0, 0x1a, 0x50, 0x11, 1, 0, this.midi, 0x11,
        this.model, this.major, this.minor, 0xf7,
      ]);
      for (const id of QU_IDS) {
        this.emitData(muteBytes(id, this.board[id].muted, this.midi));
        if (!(this.missingFx4 && id === 'fx4')) {
          this.emitData(faderBytes(id, this.board[id].raw, this.midi));
        }
      }
      this.emitData([0xf0, 0, 0, 0x1a, 0x50, 0x11, 1, 0, this.midi, 0x14, 0xf7]);
      return;
    }

    const id = QU_IDS.find(
      (candidate) => address(candidate) === bytes[bytes.length === 6 ? 1 : 2],
    );
    if (!id) return;

    if (bytes.length === 6) {
      this.board[id].muted = bytes[2] >= 0x40;
    } else if (bytes.length === 12) {
      this.board[id].raw = bytes[8];
    }

    // Linked stereo pair behavior (ch9/ch10 Keys, ch13/ch14 Drums)
    if (this.linkedStereo && bytes.length === 12) {
      const pair: Record<string, string> = {
        ch9: 'ch10',
        ch10: 'ch9',
        ch13: 'ch14',
        ch14: 'ch13',
      };
      const other = pair[id];
      if (other) {
        this.board[other].raw = bytes[8];
        if (this.echo) this.emitData(faderBytes(other, bytes[8], this.midi));
      }
    }

    if (this.echo) this.emitData(bytes);
  }
}
