// Small stateless API shared by the local server (server.mjs) and Vercel functions (api/).
// Each call does one short unit of work (one keyword, or a few app details) so it fits
// serverless time limits; the browser orchestrates batches, dedup, history and Excel export.
import { timingSafeEqual, createHash } from 'node:crypto';
import { normalize } from './search.mjs';

export const LIMITS = { keywords: 300, perKeyword: 250, totalRequested: 10000, detailBatch: 10 };

export const presets = {
  'Fitness':['home workout','women workout','30 day fitness challenge','wall pilates','chair yoga','face yoga','stretching exercises','walking tracker','step counter','calorie counter','glute workout','abs workout'],
  'Health':['sleep tracker','fasting tracker','water reminder','weight tracker','meal planner','habit tracker','period tracker','meditation timer','breathing exercises','blood pressure log'],
  'Wallpaper':['3d live wallpaper','depth wallpaper','clock wallpaper','amoled wallpaper','parallax wallpaper','edge lighting','anime wallpaper','wallpaper changer','lock screen wallpaper','minimal wallpaper'],
  'Tools':['qr code scanner','document scanner','photo recovery','file manager','battery monitor','phone cleaner','unit converter','voice recorder','wifi analyzer','screen recorder'],
  'Education':['learn piano','learn guitar','ar drawing','language flashcards','math solver','typing practice','handwriting practice','learn english vocabulary','chess trainer','kids drawing'],
  'Senior':['senior learning','memory games for seniors','brain training for seniors','large text launcher','senior phone','pill reminder','hearing aid app','magnifier','fall detection','easy video call'],
  'Photo & Video':['photo collage','background remover','photo enhancer','video editor','photo animation','ai avatar','photo frame','video compressor','image to pdf','photo retouch']
};

export class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const errorText = e => e instanceof Error ? e.message : String(e);

function market(body) {
  const country = body.country ?? 'us', lang = body.lang ?? 'en';
  if (typeof country !== 'string' || !/^[a-z]{2}$/i.test(country)) throw new HttpError(400, 'Quốc gia phải là mã 2 chữ cái (vd: us, vn).');
  if (typeof lang !== 'string' || !/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(lang)) throw new HttpError(400, 'Mã ngôn ngữ không hợp lệ.');
  return { country: country.toLowerCase(), lang };
}

let sharedClient = null;
async function defaultClient() {
  sharedClient ??= (await import('@mradex77/google-play-scraper')).createClient({ throttle: 2 });
  return sharedClient;
}

/** One keyword search. Returns basic app info (no detail page fetch). */
export async function searchKeyword(body, client) {
  if (!body || typeof body !== 'object') throw new HttpError(400, 'Thiếu dữ liệu.');
  const keyword = typeof body.keyword === 'string' ? body.keyword.trim().replace(/\s+/g, ' ') : '';
  if (!keyword || keyword.length > 200) throw new HttpError(400, 'Keyword phải dài 1–200 ký tự.');
  const limit = body.limit ?? 20;
  if (!Number.isInteger(limit) || limit < 1 || limit > LIMITS.perKeyword) throw new HttpError(400, `Số app / keyword phải là số nguyên 1–${LIMITS.perKeyword}.`);
  const opts = market(body);
  client ??= await defaultClient();
  const results = await client.search({ term: keyword, country: opts.country, lang: opts.lang, num: limit, fullDetail: false });
  if (!Array.isArray(results)) throw new Error('Google Play trả về dữ liệu không hợp lệ.');
  const seen = new Set(), apps = [];
  for (const [index, hit] of results.entries()) {
    if (!hit || typeof hit.appId !== 'string' || !hit.appId.trim() || seen.has(hit.appId)) continue;
    if (apps.length >= limit) break;
    seen.add(hit.appId);
    apps.push({ ...normalize(hit, index + 1, opts), detailStatus: 'not_requested', keywordRank: index + 1 });
  }
  return { keyword, ...opts, limit, apps };
}

const PACKAGE = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+$/;
/** Detail pages for a small batch of packages. Failures are reported per package. */
export async function fetchDetails(body, client) {
  const packages = body?.packages;
  if (!Array.isArray(packages) || !packages.length || packages.length > LIMITS.detailBatch) throw new HttpError(400, `Cần 1–${LIMITS.detailBatch} package mỗi lần.`);
  if (packages.some(p => typeof p !== 'string' || p.length > 255 || !PACKAGE.test(p))) throw new HttpError(400, 'Package name không hợp lệ.');
  const opts = market(body);
  client ??= await defaultClient();
  const out = {};
  let cursor = 0;
  async function worker() {
    while (cursor < packages.length) {
      const appId = packages[cursor++];
      try {
        const d = await client.app({ appId, country: opts.country, lang: opts.lang });
        if (!d || d.appId !== appId) throw new Error('Thiếu hoặc sai chi tiết app.');
        out[appId] = normalize(Object.fromEntries(Object.entries(d).filter(([, v]) => v != null)), 0, opts);
      } catch (e) { out[appId] = { error: errorText(e) }; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, packages.length) }, worker));
  return { ...opts, apps: out };
}

/** Optional password gate (env ACCESS_PASSWORD). Local runs normally leave it unset. */
export function authRequired() { return Boolean(process.env.ACCESS_PASSWORD); }
export function checkAccess(headers) {
  const expected = process.env.ACCESS_PASSWORD;
  if (!expected) return;
  const given = String(headers['x-access-key'] ?? '');
  const h = s => createHash('sha256').update(s).digest();
  if (!timingSafeEqual(h(given), h(expected))) throw new HttpError(401, 'Sai hoặc thiếu mật khẩu truy cập.');
}

export function config(mode) {
  const env = k => (process.env[k] ?? '').trim() || null;
  return { mode, authRequired: authRequired(), limits: LIMITS, saveToDisk: mode === 'local', version: '5.1.0',
    googleClientId: env('GOOGLE_CLIENT_ID'), googleApiKey: env('GOOGLE_API_KEY'), googleAppId: env('GOOGLE_APP_ID') };
}
