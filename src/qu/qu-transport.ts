import net from 'node:net';
import { QU_PORT } from './qu-protocol.ts';

export type TransportDataEvent = {
  bytes: number[];
  receivedAt: number;
};

export type TransportStatusEvent = {
  state: 'socket-open' | 'disconnected';
  reason: string;
};

export interface QuTransport {
  readonly kind: 'simulator' | 'tcp';
  connect(host: string, port?: number): Promise<void>;
  disconnect(): Promise<void>;
  send(bytes: number[]): Promise<void>;
  onData(listener: (event: TransportDataEvent) => void): () => void;
  onStatus(listener: (event: TransportStatusEvent) => void): () => void;
}

/**
 * Direct TCP MIDI transport for Allen & Heath Qu-24 (default port 51325).
 * Remember: the Qu-24 allows only ONE TCP MIDI control client at a time.
 */
export class QuTcpTransport implements QuTransport {
  readonly kind = 'tcp' as const;
  private socket: net.Socket | null = null;
  private dataListeners = new Set<(event: TransportDataEvent) => void>();
  private statusListeners = new Set<(event: TransportStatusEvent) => void>();

  onData(listener: (event: TransportDataEvent) => void): () => void {
    this.dataListeners.add(listener);
    return () => this.dataListeners.delete(listener);
  }

  onStatus(listener: (event: TransportStatusEvent) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  private emitStatus(state: TransportStatusEvent['state'], reason: string) {
    for (const fn of this.statusListeners) fn({ state, reason });
  }

  async connect(host: string, port = QU_PORT): Promise<void> {
    await this.disconnect();
    await new Promise<void>((resolve, reject) => {
      const sock = net.createConnection({ host, port });
      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          sock.destroy();
          reject(new Error(`Timed out connecting to Qu-24 at ${host}:${port}`));
        }
      }, 5000);

      sock.on('connect', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        this.socket = sock;
        sock.setNoDelay(true);
        this.emitStatus('socket-open', `Connected to Qu-24 at ${host}:${port}`);
        resolve();
      });

      sock.on('data', (chunk) => {
        const bytes = Array.from(chunk.values());
        const receivedAt = Date.now();
        for (const fn of this.dataListeners) fn({ bytes, receivedAt });
      });

      sock.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(err);
        } else {
          this.emitStatus('disconnected', `Socket error: ${err.message}`);
        }
      });

      sock.on('close', () => {
        if (this.socket === sock) {
          this.socket = null;
          this.emitStatus('disconnected', 'Qu-24 TCP connection closed');
        }
      });
    });
  }

  async disconnect(): Promise<void> {
    const sock = this.socket;
    this.socket = null;
    if (sock) {
      sock.destroy();
      this.emitStatus('disconnected', 'Disconnected by user');
    }
  }

  async send(bytes: number[]): Promise<void> {
    if (!this.socket || this.socket.destroyed) {
      throw new Error('Qu-24 TCP socket is not connected.');
    }
    await new Promise<void>((resolve, reject) => {
      this.socket!.write(Uint8Array.from(bytes), (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }
}
