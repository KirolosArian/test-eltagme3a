import { detectBackendConfig, sendJson } from '../lib/storage.js';

export default function handler(req, res) {
  const cfg = detectBackendConfig();
  return sendJson(res, 200, {
    ok: true,
    backend: cfg.backend,
    persistent: cfg.persistent,
    timestamp: new Date().toISOString()
  });
}
