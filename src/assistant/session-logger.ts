import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export type DiagnosticEvent = {
  at: string;
  level: 'info' | 'warn' | 'error';
  category: 'system' | 'qu' | 'lighting' | 'voice' | 'monitor' | 'ui' | 'safety';
  event: string;
  details: Record<string, unknown>;
};

export function scrub(value: unknown): string {
  return String(value)
    .slice(0, 2000)
    .replace(/https?:\/\/[^\s)]+/g, '[url]')
    .replace(/(?:[A-Za-z]:\\|\/Users\/|\/home\/)[^\n\r\s]+/g, '[path]')
    .replace(
      /(token|password|authorization|secret|api[_-]?key|sk-ant-[^\s]+|AIza[A-Za-z0-9_-]+|AQ\.[A-Za-z0-9._-]+)/gi,
      '[redacted]',
    );
}

function scrubDetails(details: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(details)) {
    if (typeof v === 'string') out[k] = scrub(v);
    else if (v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = scrubDetails(v as Record<string, unknown>);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function timestampSlug(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/**
 * Persists a scrubbed JSONL session log under logs/ and exports
 * shareable JSON diagnostic reports under logs/reports/ for GitHub push-back.
 */
export class SessionLogger {
  readonly logsDir: string;
  readonly reportsDir: string;
  readonly sessionFile: string;
  readonly sessionFileName: string;
  private events: DiagnosticEvent[] = [];
  private persist: boolean;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(logsDir: string, options?: { persist?: boolean }) {
    this.logsDir = logsDir;
    this.reportsDir = path.join(logsDir, 'reports');
    this.persist = options?.persist ?? true;
    this.sessionFileName = `session-${timestampSlug()}.jsonl`;
    this.sessionFile = path.join(this.logsDir, this.sessionFileName);
  }

  record(
    category: DiagnosticEvent['category'],
    event: string,
    details: Record<string, unknown> = {},
    level: DiagnosticEvent['level'] = 'info',
  ) {
    const entry: DiagnosticEvent = {
      at: new Date().toISOString(),
      level,
      category,
      event,
      details: scrubDetails(details),
    };
    this.events.push(entry);
    if (this.events.length > 2000) {
      this.events.splice(0, this.events.length - 2000);
    }

    if (this.persist) {
      const line = JSON.stringify(entry) + '\n';
      this.writeQueue = this.writeQueue
        .then(async () => {
          await fs.mkdir(this.logsDir, { recursive: true });
          await fs.appendFile(this.sessionFile, line, 'utf8');
        })
        .catch(() => {
          // Never crash live booth operation on a disk logging error.
        });
    }
  }

  getEvents(): DiagnosticEvent[] {
    return this.events;
  }

  getSummary() {
    return {
      sessionFile: this.sessionFileName,
      eventCount: this.events.length,
    };
  }

  async flush() {
    await this.writeQueue;
  }

  async exportReport(payload: {
    note?: string;
    snapshot: unknown;
    quLogs: unknown[];
  }): Promise<{ fileName: string; relativePath: string; report: Record<string, unknown> }> {
    await this.flush();
    const fileName = `report-${timestampSlug()}.json`;
    const report = {
      schemaVersion: 1,
      app: 'church-media-assistant',
      createdAt: new Date().toISOString(),
      environment: {
        platform: process.platform,
        arch: process.arch,
        nodeVersion: process.version,
        osRelease: os.release(),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
      note: scrub(payload.note || ''),
      sessionFile: this.sessionFileName,
      snapshot: payload.snapshot,
      quLogs: payload.quLogs,
      events: this.events,
    };

    if (this.persist) {
      await fs.mkdir(this.reportsDir, { recursive: true });
      await fs.writeFile(
        path.join(this.reportsDir, fileName),
        JSON.stringify(report, null, 2) + '\n',
        'utf8',
      );
    }

    return {
      fileName,
      relativePath: `logs/reports/${fileName}`,
      report,
    };
  }
}
