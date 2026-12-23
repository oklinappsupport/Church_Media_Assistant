import {
  QU_IDS,
  QuParser,
  adjustedRaw,
  faderBytes,
  meterRequest,
  muteBytes,
  rawDb,
  stateRequest,
  type QuEvent,
} from './qu-protocol.ts';
import type { QuTransport } from './qu-transport.ts';

export type ObservedChannel = {
  muted?: boolean;
  raw?: number;
};

export type QuChange = {
  id: string;
  field: 'muted' | 'raw';
  before: number | boolean;
  after: number | boolean;
};

export type QuSessionPhase =
  | 'disconnected'
  | 'connecting'
  | 'syncing'
  | 'readonly'
  | 'live'
  | 'error';

export type QuSessionState = {
  phase: QuSessionPhase;
  transportKind: 'simulator' | 'tcp';
  host: string;
  message: string;
  identity?: { model: number; major: number; minor: number; midi: number };
  observed: Record<string, ObservedChannel>;
  meters: Record<string, number>;
  peak: number;
  metersActive: boolean;
  lastMeterAt: number;
  busy: boolean;
  canUndo: boolean;
  lastActionLabel?: string;
  revision: number;
};

export type SessionLogEntry = {
  at: string;
  level: 'info' | 'warn' | 'error';
  event: string;
  details: Record<string, unknown>;
};

/**
 * Node-native port of QuSession from Qu-24_Simple_Sound.
 * Enforces:
 * - Complete 31-input sync before live control can be enabled.
 * - Readback confirmation on every mute/fader write (a socket write is not proof).
 * - Atomic Undo that refuses to run if someone touched the physical desk since.
 */
export class QuSession {
  state: QuSessionState;
  private transport: QuTransport;
  private parser: QuParser;
  private unsubs: (() => void)[] = [];
  private syncEnd = false;
  private syncTimer: ReturnType<typeof setTimeout> | undefined;
  private waiting = new Set<{
    id: string;
    field: 'muted' | 'raw';
    value: number | boolean;
    resolve: () => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }>();
  private undoStack: { label: string; changes: QuChange[] }[] = [];
  private listeners = new Set<(state: QuSessionState) => void>();
  private meterListeners = new Set<
    (frame: { inputs: Record<string, number>; peak: number; at: number }) => void
  >();
  private logs: SessionLogEntry[] = [];

  constructor(transport: QuTransport) {
    this.transport = transport;
    this.parser = new QuParser((event) => this.handleEvent(event));
    this.state = {
      phase: 'disconnected',
      transportKind: transport.kind,
      host: '',
      message: 'Disconnected',
      observed: {},
      meters: {},
      peak: -60,
      metersActive: false,
      lastMeterAt: 0,
      busy: false,
      canUndo: false,
      revision: 0,
    };
    this.bindTransport(transport);
  }

  private bindTransport(transport: QuTransport) {
    for (const unsub of this.unsubs) unsub();
    this.unsubs = [
      transport.onData(({ bytes }) => {
        this.parser.feed(bytes);
      }),
      transport.onStatus(({ state, reason }) => {
        this.log('info', 'qu.transport', { state, reason });
        if (state === 'disconnected') {
          clearTimeout(this.syncTimer);
          this.rejectWaiting('Mixer disconnected');
          this.undoStack = [];
          this.state = {
            ...this.state,
            phase: 'disconnected',
            busy: false,
            metersActive: false,
            message: reason,
            observed: {},
            identity: undefined,
          };
          this.publish();
        }
      }),
    ];
  }

  onChange(listener: (state: QuSessionState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onMeters(
    listener: (frame: {
      inputs: Record<string, number>;
      peak: number;
      at: number;
    }) => void,
  ): () => void {
    this.meterListeners.add(listener);
    return () => this.meterListeners.delete(listener);
  }

  getLogs(): SessionLogEntry[] {
    return this.logs.slice(-200);
  }

  private log(
    level: SessionLogEntry['level'],
    event: string,
    details: Record<string, unknown> = {},
  ) {
    this.logs.push({
      at: new Date().toISOString(),
      level,
      event,
      details,
    });
    if (this.logs.length > 500) this.logs.splice(0, this.logs.length - 500);
  }

  private publish() {
    this.state = {
      ...this.state,
      observed: { ...this.state.observed },
      canUndo: this.undoStack.length > 0,
      lastActionLabel: this.undoStack.at(-1)?.label,
      revision: this.state.revision + 1,
    };
    for (const fn of this.listeners) fn(this.state);
  }

  async switchTransport(newTransport: QuTransport) {
    await this.disconnect();
    this.transport = newTransport;
    this.state = {
      ...this.state,
      transportKind: newTransport.kind,
    };
    this.bindTransport(newTransport);
    this.publish();
  }

  muteCount() {
    return QU_IDS.filter(
      (id) => typeof this.state.observed[id]?.muted === 'boolean',
    ).length;
  }

  faderCount() {
    return QU_IDS.filter((id) => Number.isInteger(this.state.observed[id]?.raw))
      .length;
  }

  complete() {
    return (
      !!this.state.identity &&
      this.syncEnd &&
      this.muteCount() === 31 &&
      this.faderCount() === 31
    );
  }

  async connect(host: string) {
    if (
      this.transport.kind === 'tcp' &&
      (!/^(\d{1,3}\.){3}\d{1,3}$/.test(host) ||
        host.split('.').some((p) => Number(p) > 255))
    ) {
      throw new Error('Enter a valid Qu-24 IPv4 address.');
    }
    this.undoStack = [];
    this.rejectWaiting('New connection');
    this.parser = new QuParser((event) => this.handleEvent(event));
    this.syncEnd = false;
    this.state = {
      ...this.state,
      phase: 'connecting',
      host,
      message: `Connecting to ${host}…`,
      observed: {},
      meters: {},
      metersActive: false,
      busy: false,
      identity: undefined,
    };
    this.publish();

    try {
      await this.transport.connect(host);
      this.state = {
        ...this.state,
        phase: 'syncing',
        message: 'Reading Qu-24 identity and all 31 input channels…',
      };
      this.publish();
      await this.transport.send(stateRequest());
      this.log('info', 'qu.sync.requested', { host });

      if (this.state.phase === 'syncing') {
        this.syncTimer = setTimeout(() => {
          if (this.state.phase !== 'syncing') return;
          this.state = {
            ...this.state,
            phase: this.state.identity ? 'readonly' : 'error',
            message: this.state.identity
              ? 'Sync incomplete. Live control stays locked.'
              : 'No supported Qu-24 identity received.',
          };
          this.log('error', 'qu.sync.timeout', {
            mutes: this.muteCount(),
            faders: this.faderCount(),
          });
          this.publish();
        }, 10000);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.state = {
        ...this.state,
        phase: 'error',
        message: msg,
      };
      this.log('error', 'qu.connect.failed', { message: msg });
      this.publish();
      throw e;
    }
  }

  async disconnect() {
    clearTimeout(this.syncTimer);
    this.rejectWaiting('Disconnected');
    if (this.state.metersActive && this.state.identity) {
      await this.transport
        .send(meterRequest(false, this.state.identity.midi))
        .catch(() => {});
    }
    await this.transport.disconnect();
  }

  enableLive() {
    if (
      this.state.phase !== 'readonly' ||
      !this.complete() ||
      this.state.busy
    ) {
      throw new Error(
        'Cannot enable live control until all 31 Qu-24 inputs are synced and idle.',
      );
    }
    this.state = {
      ...this.state,
      phase: 'live',
      message: 'Live control enabled (readback verified)',
    };
    this.log('info', 'qu.live.enabled');
    this.publish();
  }

  async startMeters() {
    if (!this.state.identity) throw new Error('Qu-24 is not connected.');
    await this.transport.send(meterRequest(true, this.state.identity.midi));
    this.state = { ...this.state, metersActive: true };
    this.log('info', 'qu.meters.started');
    this.publish();
  }

  async stopMeters() {
    if (!this.state.identity) return;
    await this.transport.send(meterRequest(false, this.state.identity.midi));
    this.state = { ...this.state, metersActive: false };
    this.log('info', 'qu.meters.stopped');
    this.publish();
  }

  private handleEvent(event: QuEvent) {
    if (event.type === 'parse-warning') {
      this.log('warn', 'qu.parser.warning', { message: event.message });
      return;
    }

    if (event.type === 'identity') {
      if (
        event.model !== 2 ||
        event.major < 1 ||
        (event.major === 1 && event.minor < 9)
      ) {
        this.state = {
          ...this.state,
          phase: 'error',
          message: 'Requires an Allen & Heath Qu-24 with firmware 1.9 or later.',
        };
        this.log('error', 'qu.identity.unsupported', { ...event });
        this.publish();
        return;
      }
      this.state = {
        ...this.state,
        identity: {
          model: event.model,
          major: event.major,
          minor: event.minor,
          midi: event.midi,
        },
      };
      this.log('info', 'qu.identity', {
        firmware: `${event.major}.${event.minor}`,
        midiChannel: event.midi + 1,
      });
      this.publish();
      return;
    }

    if (!this.state.identity || event.midi !== this.state.identity.midi) return;

    if (event.type === 'meters') {
      const at = Date.now();
      this.state = {
        ...this.state,
        meters: event.inputs,
        peak: event.peak,
        lastMeterAt: at,
      };
      for (const fn of this.meterListeners) {
        fn({ inputs: event.inputs, peak: event.peak, at });
      }
      this.publish();
      return;
    }

    if (event.type === 'sync-end') {
      this.syncEnd = true;
      clearTimeout(this.syncTimer);
      if (this.state.phase === 'syncing') {
        this.state = {
          ...this.state,
          phase: 'readonly',
          message: this.complete()
            ? 'Qu-24 synced (31/31 channels). Ready to enable control.'
            : 'Sync incomplete. Live control stays locked.',
        };
      }
      this.log('info', 'qu.sync.finished', {
        mutes: this.muteCount(),
        faders: this.faderCount(),
        complete: this.complete(),
      });
      this.publish();
      return;
    }

    const old = this.state.observed[event.id] ?? {};
    this.state.observed[event.id] = {
      ...old,
      ...(event.type === 'mute' ? { muted: event.muted } : { raw: event.raw }),
    };

    for (const waiter of this.waiting) {
      if (
        waiter.id === event.id &&
        this.state.observed[event.id][waiter.field] === waiter.value
      ) {
        clearTimeout(waiter.timer);
        this.waiting.delete(waiter);
        waiter.resolve();
      }
    }
    this.publish();
  }

  private rejectWaiting(reason: string) {
    for (const waiter of this.waiting) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error(reason));
    }
    this.waiting.clear();
  }

  private async sendAndConfirm(change: QuChange) {
    if (this.state.phase !== 'live') {
      throw new Error('Live control is not enabled.');
    }
    if (this.state.observed[change.id]?.[change.field] === change.after) {
      return;
    }
    if (this.state.observed[change.id]?.[change.field] !== change.before) {
      throw new Error('The desk changed while applying this command.');
    }
    const n = this.state.identity!.midi;
    const packet =
      change.field === 'muted'
        ? muteBytes(change.id, change.after as boolean, n)
        : faderBytes(change.id, change.after as number, n);

    let wait!: {
      id: string;
      field: 'muted' | 'raw';
      value: number | boolean;
      resolve: () => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    };

    const confirmation = new Promise<void>((resolve, reject) => {
      wait = {
        id: change.id,
        field: change.field,
        value: change.after,
        resolve,
        reject,
        timer: setTimeout(() => {
          this.waiting.delete(wait);
          reject(
            new Error(
              `No ${change.field} readback for ${change.id}. Check the desk.`,
            ),
          );
        }, 2000),
      };
      this.waiting.add(wait);
    });
    void confirmation.catch(() => {});

    try {
      this.log('info', 'qu.command.attempt', { ...change });
      await this.transport.send(packet);
      await confirmation;
      this.log('info', 'qu.command.confirmed', {
        id: change.id,
        field: change.field,
        value: change.after,
      });
    } catch (e) {
      clearTimeout(wait.timer);
      this.waiting.delete(wait);
      throw e;
    }
  }

  private async applyBatch(changes: QuChange[], label?: string) {
    if (this.state.phase !== 'live' || !this.complete() || this.state.busy) {
      throw new Error('Mixer is not ready or is busy.');
    }
    if (!changes.length) return;

    this.state = { ...this.state, busy: true };
    this.publish();
    let confirmed = 0;
    try {
      for (const change of changes) {
        await this.sendAndConfirm(change);
        confirmed++;
      }
      if (label) {
        this.undoStack.push({ label, changes });
        if (this.undoStack.length > 20) this.undoStack.shift();
      }
    } catch (e) {
      this.undoStack = [];
      this.syncEnd = false;
      const msg = `${confirmed}/${changes.length} confirmed. ${
        e instanceof Error ? e.message : String(e)
      } Reconnect to re-sync.`;
      this.log('error', 'qu.batch.failed', {
        confirmed,
        total: changes.length,
        message: msg,
      });
      if (this.state.phase === 'live') {
        this.state = { ...this.state, phase: 'readonly', message: msg };
      }
      throw new Error(msg);
    } finally {
      this.state = { ...this.state, busy: false };
      this.publish();
    }
  }

  async setMute(ids: string[], muted: boolean, label: string) {
    const changes: QuChange[] = [];
    for (const id of ids) {
      if (!QU_IDS.includes(id)) throw new Error(`Unsupported channel: ${id}`);
      const obs = this.state.observed[id];
      if (!obs || typeof obs.muted !== 'boolean') {
        throw new Error(`Channel ${id} mute state unknown.`);
      }
      if (obs.muted !== muted) {
        changes.push({ id, field: 'muted', before: obs.muted, after: muted });
      }
    }
    await this.applyBatch(changes, label);
    return changes;
  }

  async nudgeFader(ids: string[], deltaDb: number, label: string) {
    const changes: QuChange[] = [];
    for (const id of ids) {
      if (!QU_IDS.includes(id)) throw new Error(`Unsupported channel: ${id}`);
      const obs = this.state.observed[id];
      if (!obs || typeof obs.raw !== 'number') {
        throw new Error(`Channel ${id} fader state unknown.`);
      }
      if (obs.muted) continue; // Do not silently push muted channels
      const nextRaw = adjustedRaw(obs.raw, deltaDb);
      if (nextRaw !== obs.raw) {
        changes.push({ id, field: 'raw', before: obs.raw, after: nextRaw });
      }
    }
    await this.applyBatch(changes, label);
    return changes;
  }

  async undo(): Promise<string> {
    const record = this.undoStack.at(-1);
    if (!record || this.state.phase !== 'live' || this.state.busy) {
      throw new Error('No recent adjustment to undo.');
    }
    for (const c of record.changes) {
      if (this.state.observed[c.id]?.[c.field] !== c.after) {
        throw new Error(
          'The desk changed since this action. Undo is blocked for safety.',
        );
      }
    }
    const reverse: QuChange[] = [...record.changes].reverse().map((c) => ({
      id: c.id,
      field: c.field,
      before: c.after,
      after: c.before,
    }));
    this.undoStack.pop();
    await this.applyBatch(reverse);
    this.publish();
    return record.label;
  }

  getChannelDb(id: string): number | null {
    const raw = this.state.observed[id]?.raw;
    return typeof raw === 'number' ? rawDb(raw) : null;
  }
}
