import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStateHandler } from '../api/state.js';
import healthHandler from '../api/health.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 3000);
const stateHandler = createStateHandler();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

const PUBLIC_FILES = new Set(['/', '/index.html', '/all-stores.json', '/sigma-store.json']);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  if (pathname === '/api/state') {
    return stateHandler(req, res);
  }
  if (pathname === '/api/health') {
    return healthHandler(req, res);
  }

  if (!PUBLIC_FILES.has(pathname)) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.end('Not Found');
  }

  const relPath = pathname === '/' ? 'index.html' : pathname.slice(1);
  const fullPath = path.join(ROOT, relPath);
  try {
    const data = await fs.readFile(fullPath);
    const ext = path.extname(fullPath).toLowerCase();
    res.statusCode = 200;
    res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-cache');
    return res.end(data);
  } catch {
    res.statusCode = 404;
    return res.end('Not Found');
  }
});

server.listen(PORT, () => {
  console.log(`Tagme3a server running at http://localhost:${PORT}`);
});
