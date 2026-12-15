import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import { db, initDatabase } from './server/db.ts';
import { apiRouter } from './server/routes.ts';
import { simulationEngine } from './server/services/simulationEngine.ts';

function parseCliFlag(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  const prefix = `${flag}=`;
  const match = process.argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : undefined;
}

async function startServer(): Promise<void> {
  initDatabase();
  simulationEngine.startLoop();

  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // Mount REST API
  app.use('/api', apiRouter);

  const server = http.createServer(app);

  // Attach Real-Time Telemetry WebSocket Server on /ws/telemetry
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const urlPath = (request.url || '').split('?')[0];
    if (urlPath === '/ws/telemetry') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  wss.on('connection', (ws: WebSocket) => {
    const unsubscribe = simulationEngine.subscribe((snapshot) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'telemetry', data: snapshot }));
      }
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg && msg.type === 'command' && typeof msg.command === 'string') {
          simulationEngine.handleCommand(msg.command, msg.payload ?? {});
        }
      } catch {
        // Ignore malformed websocket payload
      }
    });

    ws.on('close', () => {
      unsubscribe();
    });
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');
  let viteServer: Awaited<ReturnType<typeof createViteServer>> | null = null;

  if (!isProd) {
    viteServer = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(viteServer.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const cliPort = parseCliFlag('--port');
  const cliHost = parseCliFlag('--host');
  const PORT = Number(cliPort || process.env.PORT || 3000);
  const HOST = cliHost || process.env.HOST || '0.0.0.0';

  server.listen(PORT, HOST, () => {
    console.log(`AeroNexus AI server running on http://${HOST}:${PORT}`);
  });

  const shutdown = async () => {
    simulationEngine.stopLoop();
    wss.clients.forEach((client) => client.terminate());
    wss.close();
    if (viteServer) {
      await viteServer.close().catch(() => {});
    }
    server.close(() => {
      try {
        db.close();
      } catch {
        // ignore if already closed
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 2000).unref();
  };

  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start AeroNexus AI server:', err);
  process.exit(1);
});
