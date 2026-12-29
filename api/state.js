import { createStorage, readJsonBody, sendJson } from '../lib/storage.js';

export function createStateHandler(storage = createStorage()) {
  return async function handler(req, res) {
    const method = (req.method || 'GET').toUpperCase();
    try {
      if (method === 'GET') {
        const result = await storage.getState();
        return sendJson(res, 200, { ok: true, ...result });
      }

      if (method === 'PUT' || method === 'POST') {
        let body;
        try {
          body = await readJsonBody(req);
        } catch {
          return sendJson(res, 400, { ok: false, error: 'Invalid JSON body' });
        }

        try {
          const result = await storage.saveState(body);
          return sendJson(res, 200, result);
        } catch (err) {
          return sendJson(res, 400, { ok: false, error: err.message || 'Invalid state payload' });
        }
      }

      res.setHeader('Allow', 'GET, PUT, POST');
      return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
    } catch (err) {
      console.error('[api/state]', err);
      return sendJson(res, 500, { ok: false, error: err.message || 'Internal Server Error' });
    }
  };
}

export default createStateHandler();
