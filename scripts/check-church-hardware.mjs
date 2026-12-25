/**
 * First-thing church booth hardware check for MacBook / Mac mini (read-only, zero mixer writes).
 *
 * Usage:
 *   npm run check:hardware -- --qu 192.168.1.24 --qlc 127.0.0.1
 *   npm run check:hardware -- 192.168.1.24
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { QuTcpTransport } from '../src/qu/qu-transport.ts';
import { QuSession } from '../src/qu/qu-session.ts';
import { rawDb } from '../src/qu/qu-protocol.ts';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPORTS_DIR = path.resolve(__dirname, '../logs/reports');

function parseArgs(argv) {
  let quHost = '';
  let qlcHost = '127.0.0.1';
  let qlcPort = 9999;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--qu' && argv[i + 1]) quHost = argv[++i];
    else if (a === '--qlc' && argv[i + 1]) qlcHost = argv[++i];
    else if (a === '--qlc-port' && argv[i + 1]) qlcPort = Number(argv[++i]);
    else if (/^(\d{1,3}\.){3}\d{1,3}$/.test(a) && !quHost) quHost = a;
  }
  return { quHost, qlcHost, qlcPort };
}

async function checkMacUsbAudio() {
  if (process.platform !== 'darwin') {
    return {
      supported: false,
      note: `Skipped macOS CoreAudio check (current OS: ${process.platform}). Run on MacBook/Mac mini at church.`,
      qu24UsbFound: false,
      devices: [],
    };
  }
  try {
    const { stdout } = await execFileAsync('system_profiler', [
      'SPAudioDataType',
      '-json',
    ]);
    const parsed = JSON.parse(stdout);
    const items = parsed?.SPAudioDataType?.[0]?._items || [];
    const devices = items.map((d) => ({
      name: d._name,
      inputs: d.coreaudio_device_input ?? 0,
      outputs: d.coreaudio_device_output ?? 0,
      transport: d.coreaudio_device_transport || '',
      defaultInput: Boolean(d.coreaudio_default_audio_input_device),
      defaultOutput: Boolean(d.coreaudio_default_audio_output_device),
    }));
    const qu24 = devices.find((d) => /qu-?24|allen\s*&?\s*heath/i.test(d.name || ''));
    return {
      supported: true,
      qu24UsbFound: Boolean(qu24),
      qu24Device: qu24 || null,
      devices,
    };
  } catch (err) {
    return {
      supported: true,
      qu24UsbFound: false,
      error: err instanceof Error ? err.message : String(err),
      devices: [],
    };
  }
}

async function checkQu24Tcp(host) {
  if (!host) {
    return {
      skipped: true,
      note: 'No Qu-24 IP passed. Run: npm run check:hardware -- 192.168.1.24',
    };
  }
  const tcp = new QuTcpTransport();
  const session = new QuSession(tcp);
  const startedAt = Date.now();
  try {
    await session.connect(host);
    // Wait up to 6s for full 31-input sync
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline && !session.complete() && session.state.phase === 'syncing') {
      await new Promise((r) => setTimeout(r, 100));
    }
    const elapsedMs = Date.now() - startedAt;
    const summary = {
      ok: session.complete(),
      host,
      elapsedMs,
      phase: session.state.phase,
      message: session.state.message,
      identity: session.state.identity || null,
      mutesSynced: session.muteCount(),
      fadersSynced: session.faderCount(),
      sampleChannels: ['ch1', 'ch2', 'ch9', 'ch10', 'ch11', 'ch13', 'ch14'].map((id) => ({
        id,
        muted: session.state.observed[id]?.muted ?? null,
        db:
          typeof session.state.observed[id]?.raw === 'number'
            ? rawDb(session.state.observed[id].raw)
            : null,
      })),
    };
    await session.disconnect();
    return summary;
  } catch (err) {
    await session.disconnect().catch(() => {});
    return {
      ok: false,
      host,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function checkQlcWs(host, port) {
  const url = `ws://${host}:${port}/qlcplusWS`;
  return await new Promise((resolve) => {
    let settled = false;
    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { ws.close(); } catch {}
        resolve({ ok: false, url, note: 'Timed out (start QLC+ with -w to enable WebSocket)' });
      }
    }, 2500);

    ws.addEventListener('open', () => {
      ws.send('QLC+API|getFunctionsList');
    });

    ws.addEventListener('message', (event) => {
      const parts = String(event.data || '').split('|');
      if (parts[0] === 'QLC+API' && parts[1] === 'getFunctionsList' && !settled) {
        settled = true;
        clearTimeout(timer);
        const functions = [];
        for (let i = 2; i + 1 < parts.length; i += 2) {
          functions.push({ id: Number(parts[i]), name: parts[i + 1] });
        }
        try { ws.close(); } catch {}
        resolve({ ok: true, url, functionCount: functions.length, functions });
      }
    });

    ws.addEventListener('error', () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ ok: false, url, note: 'Not reachable (QLC+ not running with -w or wrong IP)' });
      }
    });
  });
}

const args = parseArgs(process.argv.slice(2));
console.log('=== Church Booth Hardware Check (Read-Only, Zero Mixer Writes) ===');

const usbAudio = await checkMacUsbAudio();
console.log('\n[1/3] macOS USB Audio (Qu-24 USB-B):', JSON.stringify(usbAudio, null, 2));

const qu24 = await checkQu24Tcp(args.quHost);
console.log('\n[2/3] Qu-24 TCP MIDI (port 51325):', JSON.stringify(qu24, null, 2));

const qlc = await checkQlcWs(args.qlcHost, args.qlcPort);
console.log('\n[3/3] QLC+ WebSocket:', JSON.stringify(qlc, null, 2));

const report = {
  schemaVersion: 1,
  kind: 'hardware-check',
  createdAt: new Date().toISOString(),
  platform: process.platform,
  nodeVersion: process.version,
  usbAudio,
  qu24,
  qlc,
};

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const outName = `hardware-check-${stamp}.json`;
await fs.mkdir(REPORTS_DIR, { recursive: true });
await fs.writeFile(
  path.join(REPORTS_DIR, outName),
  JSON.stringify(report, null, 2) + '\n',
  'utf8',
);
console.log(`\nSaved hardware check report to: logs/reports/${outName}`);
