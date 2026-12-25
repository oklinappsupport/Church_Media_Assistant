import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AssistantEngine } from './assistant/assistant-engine.ts';
import type { ApprovedAction } from './assistant/safety-guard.ts';
import type { SimScenario } from './qu/qu-simulator.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');
const ENV_PATH = path.resolve(__dirname, '../.env');

// Load local git-ignored .env if present (for GEMINI_API_KEY / OLLAMA_MODEL / ANTHROPIC_API_KEY)
try {
  const envText = await fs.readFile(ENV_PATH, 'utf8');
  for (const line of envText.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
} catch {
  // No .env file — runs cleanly in offline mode
}

const PORT = Number(process.env.PORT || 3456);
const HOST = process.env.HOST || '127.0.0.1';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

async function readJson(req: http.IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function sendJson(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

export async function startServer(port = PORT, host = HOST) {
  const engine = new AssistantEngine();
  await engine.initSimulator();

  const sseClients = new Set<http.ServerResponse>();
  engine.onSnapshot((snapshot) => {
    const payload = `data: ${JSON.stringify(snapshot)}\n\n`;
    for (const res of sseClients) {
      res.write(payload);
    }
  });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    try {
      // Live state stream (SSE)
      if (req.method === 'GET' && url.pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        res.write(`data: ${JSON.stringify(engine.getSnapshot())}\n\n`);
        sseClients.add(res);
        req.on('close', () => sseClients.delete(res));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/state') {
        return sendJson(res, 200, engine.getSnapshot());
      }

      if (req.method === 'POST' && url.pathname === '/api/voice') {
        const body = await readJson(req);
        const result = await engine.handleVoiceTranscript(
          String(body.transcript || ''),
          Boolean(body.requireWakeWord),
          body.via === 'text' ? 'text' : 'voice',
        );
        return sendJson(res, 200, result);
      }

      if (req.method === 'POST' && url.pathname === '/api/chat') {
        const body = await readJson(req);
        const result = await engine.handleVoiceTranscript(
          String(body.text || ''),
          false,
          'text',
        );
        return sendJson(res, 200, result);
      }

      if (req.method === 'PUT' && url.pathname === '/api/channels') {
        const body = await readJson(req);
        const channels = await engine.updateChannelMap(body.channels);
        return sendJson(res, 200, { ok: true, channels });
      }

      if (req.method === 'POST' && url.pathname === '/api/channels/reset') {
        const channels = await engine.resetChannelMap();
        return sendJson(res, 200, { ok: true, channels });
      }

      if (req.method === 'POST' && url.pathname === '/api/action') {
        const body = await readJson(req);
        const result = await engine.executeAction(body.action as ApprovedAction, 'ui');
        return sendJson(res, 200, result);
      }

      if (req.method === 'POST' && url.pathname === '/api/scenario') {
        const body = await readJson(req);
        engine.setScenario(body.scenario as SimScenario);
        return sendJson(res, 200, { ok: true, snapshot: engine.getSnapshot() });
      }

      if (req.method === 'POST' && url.pathname === '/api/alert/accept') {
        const body = await readJson(req);
        const result = await engine.acceptAlert(String(body.id || ''));
        return sendJson(res, 200, result);
      }

      if (req.method === 'POST' && url.pathname === '/api/alert/dismiss') {
        const body = await readJson(req);
        engine.dismissAlert(String(body.id || ''));
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && url.pathname === '/api/settings') {
        const body = await readJson(req);
        if (typeof body.wakeWord === 'string') engine.setWakeWord(body.wakeWord);
        if (typeof body.monitorEnabled === 'boolean') {
          engine.setMonitorEnabled(body.monitorEnabled);
        }
        return sendJson(res, 200, { ok: true, snapshot: engine.getSnapshot() });
      }

      if (req.method === 'POST' && url.pathname === '/api/connect') {
        const body = await readJson(req);
        await engine.connectMode(
          body.mode === 'tcp' ? 'tcp' : 'simulator',
          typeof body.host === 'string' ? body.host : undefined,
        );
        return sendJson(res, 200, { ok: true, snapshot: engine.getSnapshot() });
      }

      if (req.method === 'POST' && url.pathname === '/api/live/enable') {
        engine.enableLiveControl();
        return sendJson(res, 200, { ok: true, snapshot: engine.getSnapshot() });
      }

      if (req.method === 'POST' && url.pathname === '/api/diagnostics/export') {
        const body = await readJson(req);
        const exported = await engine.exportDiagnosticReport(
          typeof body.note === 'string' ? body.note : '',
        );
        return sendJson(res, 200, { ok: true, ...exported });
      }

      if (req.method === 'POST' && url.pathname === '/api/lighting/scene') {
        const body = await readJson(req);
        const resObj = await engine.executeAction(
          {
            type: 'light_scene',
            sceneKey: String(body.sceneKey || ''),
            labelEn: String(body.sceneKey || ''),
            labelZh: String(body.sceneKey || ''),
          },
          'ui',
        );
        return sendJson(res, 200, resObj);
      }

      if (req.method === 'POST' && url.pathname === '/api/lighting/undo') {
        const resObj = await engine.executeAction({ type: 'light_undo' }, 'ui');
        return sendJson(res, 200, resObj);
      }

      if (req.method === 'PUT' && url.pathname === '/api/lighting/config') {
        const body = await readJson(req);
        const scenes = await engine.lighting.updateScenes(body.scenes);
        return sendJson(res, 200, { ok: true, scenes });
      }

      if (req.method === 'POST' && url.pathname === '/api/lighting/reset') {
        const scenes = await engine.lighting.resetScenes();
        return sendJson(res, 200, { ok: true, scenes });
      }

      if (req.method === 'POST' && url.pathname === '/api/lighting/link') {
        const body = await readJson(req);
        engine.lighting.setLinkWithSound(Boolean(body.enabled));
        return sendJson(res, 200, { ok: true, snapshot: engine.getSnapshot() });
      }

      if (req.method === 'POST' && url.pathname === '/api/lighting/connect') {
        const body = await readJson(req);
        if (body.mode === 'qlc') {
          await engine.lighting.connectQlc(
            String(body.host || '127.0.0.1'),
            Number(body.port || 9999),
          );
        } else {
          await engine.lighting.connectSimulator();
        }
        return sendJson(res, 200, { ok: true, snapshot: engine.getSnapshot() });
      }

      if (req.method === 'POST' && url.pathname === '/api/lighting/fixtures/values') {
        const body = await readJson(req);
        const ids = Array.isArray(body.ids) ? body.ids.map(String) : [];
        const updated = await engine.lighting.updateFixtureValues(
          ids,
          body.values || {},
        );
        return sendJson(res, 200, { ok: true, updated });
      }

      if (req.method === 'PUT' && url.pathname === '/api/lighting/fixtures/config') {
        const body = await readJson(req);
        const updated = await engine.lighting.updateFixtureConfig(
          String(body.id || ''),
          body.patch || {},
        );
        return sendJson(res, 200, { ok: true, fixture: updated });
      }

      if (req.method === 'POST' && url.pathname === '/api/lighting/fixtures/reset') {
        const fixtures = await engine.lighting.resetFixtures();
        return sendJson(res, 200, { ok: true, fixtures });
      }

      if (req.method === 'POST' && url.pathname === '/api/lighting/fixtures/aim') {
        const body = await readJson(req);
        const ids = Array.isArray(body.ids) ? body.ids.map(String) : [];
        const updated = await engine.lighting.aimMoversAtPoint(
          ids,
          Number(body.x ?? 50),
          Number(body.y ?? 70),
        );
        return sendJson(res, 200, { ok: true, updated });
      }

      if (req.method === 'POST' && url.pathname === '/api/preset/save') {
        const body = await readJson(req);
        const preset = await engine.saveSundayPreset(
          typeof body.name === 'string' ? body.name : 'Sunday Default',
        );
        return sendJson(res, 200, { ok: true, preset });
      }

      if (req.method === 'POST' && url.pathname === '/api/preset/load') {
        const result = await engine.loadSundayPreset();
        return sendJson(res, 200, result);
      }

      // Static files from public/
      const reqPath = url.pathname === '/' ? '/index.html' : url.pathname;
      const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
      const fullPath = path.join(PUBLIC_DIR, safePath);
      if (!fullPath.startsWith(PUBLIC_DIR)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      const data = await fs.readFile(fullPath);
      const ext = path.extname(fullPath);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      res.end(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      sendJson(res, 400, { ok: false, error: message });
    }
  });

  await new Promise<void>((resolve) => server.listen(port, host, resolve));
  return { server, engine, port, host };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { port, host } = await startServer();
  console.log(`Church Media Assistant (音控執事) running at http://${host}:${port}`);
}
