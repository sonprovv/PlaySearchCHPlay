// Shared wrapper for Vercel Node functions: method check, same-origin check, password gate, errors.
import { checkAccess, HttpError } from '../play-api.mjs';

export function route(method, fn, { auth = true } = {}) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (req.method !== method) throw new HttpError(405, 'Method not allowed');
      const origin = req.headers.origin;
      if (origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, 'Origin denied');
      if (auth) checkAccess(req.headers);
      let body = req.body;
      if (method === 'POST') {
        if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'Content-Type must be application/json');
        if (typeof body === 'string') body = JSON.parse(body);
      }
      res.status(200).json(await fn(body, req));
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 502;
      res.status(status).json({ error: e instanceof Error ? e.message : String(e) });
    }
  };
}
