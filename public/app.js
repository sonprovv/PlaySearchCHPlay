// Play Research V5 — browser orchestrates searches (1 keyword / request), merges results,
// keeps history in IndexedDB and builds Excel/CSV locally.
import { buildWorkbook, buildCsv } from './xlsx.js';
import * as drive from './drive.js';

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = String(text); return n; };
const fmt = n => n == null || n === '' ? '—' : Number(n).toLocaleString('vi-VN');
const compact = n => { if (n == null) return '—'; const v = Number(n); if (!Number.isFinite(v)) return String(n); return v >= 1e9 ? (v / 1e9).toFixed(1).replace(/\.0$/, '') + 'B' : v >= 1e6 ? (v / 1e6).toFixed(1).replace(/\.0$/, '') + 'M' : v >= 1e3 ? (v / 1e3).toFixed(1).replace(/\.0$/, '') + 'K' : String(v); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const store = { get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

const state = {
  cfg: { limits: { keywords: 300, perKeyword: 250, totalRequested: 10000, detailBatch: 10 }, saveToDisk: false, authRequired: false },
  presets: {}, run: null, rowsCache: null, selected: new Set(), page: 1, view: store.get('gps.view', 'grid'), abort: null, busy: false
};

/* ---------------- API ---------------- */
async function api(path, { method = 'GET', body, signal, raw } = {}) {
  for (;;) {
    const headers = {}; const key = store.get('gps.key', '');
    if (key) headers['x-access-key'] = key;
    if (body !== undefined && !raw) headers['Content-Type'] = 'application/json';
    if (raw) headers['Content-Type'] = 'application/octet-stream';
    const r = await fetch(path, { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)), signal });
    let data = null; try { data = await r.json(); } catch {}
    if (r.status === 401) { await askAccessKey(data?.error); continue; }
    if (!r.ok) { const e = new Error(data?.error || `HTTP ${r.status}`); e.status = r.status; throw e; }
    return data;
  }
}
function askAccessKey(message) {
  return new Promise(resolve => {
    const d = $('access-dialog'); $('access-error').textContent = store.get('gps.key', '') ? (message || 'Sai mật khẩu.') : '';
    $('access-key').value = ''; d.showModal();
    $('access-form').onsubmit = () => { store.set('gps.key', $('access-key').value); resolve(); };
    d.oncancel = e => e.preventDefault();
  });
}

/* ---------------- Keywords input ---------------- */
const keywords = () => [...new Map($('keywords').value.split(/[\n,;]+/).map(s => s.trim().replace(/\s+/g, ' ')).filter(Boolean).map(s => [s.toLowerCase(), s])).values()];
function updateCount() {
  const n = keywords().length, lim = Number($('limit').value) || 0, L = state.cfg.limits;
  $('count').textContent = `${n} keyword`;
  const total = n * lim; const over = n > L.keywords || total > L.totalRequested;
  $('count').classList.toggle('pill-bad', over);
  $('estimate').textContent = !n ? '' : over ? `⚠ Vượt giới hạn: ${n}/${L.keywords} keyword, ${total.toLocaleString('vi-VN')}/${L.totalRequested.toLocaleString('vi-VN')} kết quả.` : `Tối đa ${total.toLocaleString('vi-VN')} kết quả trước khi gộp trùng. Ước tính ~${Math.max(1, Math.round(n * ($('detail').checked ? 2.5 + lim * 0.35 : 1.5) / 60))} phút.`;
  $('estimate').classList.toggle('error-text', over);
}
function addKeywords(list) { $('keywords').value = [...new Map([...keywords(), ...list.map(s => String(s).trim()).filter(Boolean)].map(s => [s.toLowerCase(), s])).values()].join('\n'); updateCount(); }
function saveForm() { store.set('gps.form', { country: $('country').value, lang: $('lang').value, limit: $('limit').value, previews: $('previews').value, detail: $('detail').checked, dedup: $('dedup').checked, embed: $('embed').checked }); }
function loadForm() {
  const f = store.get('gps.form', null); if (!f) return;
  for (const k of ['country', 'lang', 'limit', 'previews']) if (f[k] != null && (!$(k).options || [...$(k).options].some(o => o.value === f[k]))) $(k).value = f[k];
  for (const k of ['detail', 'dedup', 'embed']) if (typeof f[k] === 'boolean') $(k).checked = f[k];
  if (!$('country').value) $('country').value = 'us'; if (!$('lang').value) $('lang').value = 'en';
}

/* ---------------- Status ---------------- */
function setStatus(text, kind = '') { const s = $('status-text'); s.textContent = text; s.className = 'status-text ' + kind; }
function setPhase(title, done = 0, total = 0) { $('phase').textContent = title; $('progress').max = total || 1; $('progress').value = done; $('progress-label').textContent = total ? `${done.toLocaleString('vi-VN')} / ${total.toLocaleString('vi-VN')}` : ''; }
function setBusy(b) {
  state.busy = b; $('submit').disabled = b; $('stop').hidden = !b;
  for (const id of ['export-xlsx', 'export-csv']) $(id).disabled = b || !state.run;
  $('retry-failed').disabled = b; updateRetry();
}
function updateRetry() { const n = state.run ? state.run.keywordResults.filter(k => k.status === 'error').length : 0; $('retry-failed').hidden = !n || state.busy; $('retry-failed').textContent = `↻ Chạy lại ${n} keyword lỗi`; }
function renderWarnings() {
  const run = state.run; const list = $('warnings-list'); list.replaceChildren();
  if (!run) { $('warnings').hidden = true; return; }
  const items = [];
  for (const k of run.keywordResults) {
    if (k.status === 'error') items.push(['bad', `"${k.keyword}" lỗi: ${k.error}`]);
    else if (k.total < run.meta.limit) items.push(['', `"${k.keyword}" chỉ có ${k.total}/${run.meta.limit} kết quả.`]);
  }
  const partial = [...run.apps.values()].filter(a => a.detailStatus === 'partial').length;
  if (partial) items.push(['', `${partial} app không lấy được chi tiết (vẫn giữ thông tin cơ bản).`]);
  for (const [cls, t] of items.slice(0, 300)) list.append(el('li', cls, t));
  $('warnings').hidden = !items.length;
  $('warnings-summary').textContent = `Cảnh báo (${items.length})`;
}

/* ---------------- Run model ---------------- */
function newRun(meta) { return { id: `run-${Date.now()}`, meta: { ...meta, fetchedAt: new Date().toISOString() }, keywordResults: [], apps: new Map(), occurrences: [] }; }
function mergeKeyword(run, keyword, res, error) {
  const idx = run.keywordResults.findIndex(k => k.keyword.toLowerCase() === keyword.toLowerCase());
  if (idx >= 0) { // retry: drop old occurrences of this keyword
    const old = run.keywordResults[idx];
    run.occurrences = run.occurrences.filter(o => o.keyword !== old.keyword);
    for (const a of run.apps.values()) { a.matchedKeywords = a.matchedKeywords.filter(k => k !== old.keyword); a.keywordRanks = a.keywordRanks.filter(k => k.keyword !== old.keyword); }
    for (const [p, a] of run.apps) if (!a.matchedKeywords.length) run.apps.delete(p);
    run.keywordResults.splice(idx, 1);
  }
  if (error) { run.keywordResults.push({ keyword, status: 'error', total: 0, matches: [], error }); return; }
  const matches = [];
  for (const hit of res.apps) {
    const rank = hit.keywordRank; const cur = run.apps.get(hit.packageName);
    if (!cur) run.apps.set(hit.packageName, { ...hit, order: run.apps.size, matchedKeywords: [keyword], keywordRanks: [{ keyword, rank }] });
    else { for (const [k, v] of Object.entries(hit)) if (cur[k] == null && v != null) cur[k] = v; if (!cur.matchedKeywords.includes(keyword)) { cur.matchedKeywords.push(keyword); cur.keywordRanks.push({ keyword, rank }); } }
    run.occurrences.push({ packageName: hit.packageName, keyword, rank });
    matches.push({ packageName: hit.packageName, rank });
  }
  run.keywordResults.push({ keyword, status: 'ok', total: matches.length, matches, error: null });
}
function mergeDetail(run, pkg, d) {
  const a = run.apps.get(pkg); if (!a) return;
  if (d.error) { a.detailStatus = 'partial'; a.detailError = d.error; return; }
  for (const [k, v] of Object.entries(d)) if (v != null && !['rank', 'detailStatus', 'detailError'].includes(k)) a[k] = v;
  a.detailStatus = 'fetched'; a.detailError = null;
}

async function pool(items, size, fn, signal) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) { if (signal.aborted) return; const idx = i++; await fn(items[idx], idx); }
  }));
}
async function withRetry(fn, signal, tries = 3) {
  for (let t = 1; ; t++) {
    try { return await fn(); } catch (e) {
      if (signal.aborted || e.name === 'AbortError' || (e.status && e.status < 500 && e.status !== 429) || t >= tries) throw e;
      await sleep(1500 * t);
    }
  }
}

let renderTimer = 0;
function scheduleRender() { if (renderTimer) return; renderTimer = setTimeout(() => { renderTimer = 0; invalidate(); render(); }, 400); }

async function runSearch(list, { retry = false } = {}) {
  const L = state.cfg.limits;
  const meta = retry ? state.run.meta : { keywords: list, country: $('country').value, lang: $('lang').value, limit: Number($('limit').value), fullDetail: $('detail').checked, dedup: $('dedup').checked };
  if (!list.length) return setStatus('Hãy nhập ít nhất 1 keyword.', 'bad');
  if (!Number.isInteger(meta.limit) || meta.limit < 1 || meta.limit > L.perKeyword) return setStatus(`App / keyword phải là số nguyên 1–${L.perKeyword}.`, 'bad');
  if (!retry && list.length > L.keywords) return setStatus(`Tối đa ${L.keywords} keyword mỗi lượt (đang có ${list.length}). Hãy chia nhỏ danh sách.`, 'bad');
  if (!retry && list.length * meta.limit > L.totalRequested) return setStatus(`Số keyword × App/keyword tối đa ${L.totalRequested.toLocaleString('vi-VN')} (đang là ${(list.length * meta.limit).toLocaleString('vi-VN')}). Giảm số app mỗi keyword hoặc chia nhỏ.`, 'bad');
  const preview = Number($('previews').value); if (!Number.isInteger(preview) || preview < 0 || preview > 10) return setStatus('Screenshot / app phải là số nguyên 0–10.', 'bad');
  saveForm();
  if (!retry) { state.run = newRun(meta); state.selected.clear(); state.page = 1; fillFacetOptions(); }
  const run = state.run; const ctrl = new AbortController(); state.abort = ctrl; setBusy(true);
  const conc = state.cfg.mode === 'cloud' ? 3 : 2;
  try {
    let done = 0;
    setPhase(retry ? 'Chạy lại keyword lỗi' : 'Đang tìm keyword', 0, list.length);
    await pool(list, conc, async kw => {
      try {
        const res = await withRetry(() => api('/api/search', { method: 'POST', body: { keyword: kw, country: meta.country, lang: meta.lang, limit: meta.limit }, signal: ctrl.signal }), ctrl.signal);
        mergeKeyword(run, kw, res, null);
      } catch (e) { if (ctrl.signal.aborted) return; mergeKeyword(run, kw, null, e.message); }
      done++; setPhase(retry ? 'Chạy lại keyword lỗi' : 'Đang tìm keyword', done, list.length);
      setStatus(`Vừa xong: "${kw}" • ${run.apps.size.toLocaleString('vi-VN')} app`); scheduleRender();
    }, ctrl.signal);

    if (meta.fullDetail && !ctrl.signal.aborted) {
      const need = [...run.apps.values()].filter(a => a.detailStatus !== 'fetched').map(a => a.packageName);
      const B = L.detailBatch, batches = []; for (let i = 0; i < need.length; i += B) batches.push(need.slice(i, i + B));
      let got = 0; setPhase('Đang lấy chi tiết app', 0, need.length);
      await pool(batches, conc, async batch => {
        try {
          const res = await withRetry(() => api('/api/details', { method: 'POST', body: { packages: batch, country: meta.country, lang: meta.lang }, signal: ctrl.signal }), ctrl.signal);
          for (const p of batch) mergeDetail(run, p, res.apps[p] ?? { error: 'Không có dữ liệu' });
        } catch (e) { if (ctrl.signal.aborted) return; for (const p of batch) mergeDetail(run, p, { error: e.message }); }
        got += batch.length; setPhase('Đang lấy chi tiết app', got, need.length); scheduleRender();
      }, ctrl.signal);
    }
    const failed = run.keywordResults.filter(k => k.status === 'error').length;
    const stopped = ctrl.signal.aborted;
    setPhase(stopped ? 'Đã dừng' : failed ? 'Xong (có keyword lỗi)' : 'Hoàn thành', 1, 1); $('progress-label').textContent = '';
    setStatus(`${stopped ? 'Đã dừng theo yêu cầu. ' : ''}${run.apps.size.toLocaleString('vi-VN')} app từ ${run.keywordResults.length} keyword${failed ? `, ${failed} keyword lỗi — bấm "Chạy lại keyword lỗi"` : ''}. Bấm ⬇ Excel hoặc ⬇ CSV để xuất.`, failed ? 'warn' : 'ok');
    if (run.apps.size) await saveHistory(run).catch(() => {});
  } finally {
    state.abort = null; setBusy(false); invalidate(); render(); renderWarnings();
  }
}

/* ---------------- Rows: filter / sort / paginate ---------------- */
function invalidate() { state.rowsCache = null; }
function baseRows() {
  const run = state.run; if (!run) return [];
  if (run.meta.dedup) return [...run.apps.values()].map(a => ({ key: a.packageName, app: a }));
  return run.occurrences.filter(o => run.apps.has(o.packageName)).map(o => ({ key: `${o.packageName}|${o.keyword}`, app: { ...run.apps.get(o.packageName), matchedKeyword: o.keyword, keywordRank: o.rank } }));
}
const dateVal = v => { const t = Date.parse(v); return Number.isNaN(t) ? -Infinity : t; };
const bestRank = a => Math.min(...(a.keywordRanks ?? []).map(k => k.rank), 9999);
function filteredRows() {
  if (state.rowsCache) return state.rowsCache;
  const q = $('filter').value.trim().toLowerCase(); const minR = Number($('f-rating').value), minI = Number($('f-installs').value);
  const ads = $('f-ads').value, price = $('f-price').value, cat = $('f-category').value, kw = $('f-keyword').value;
  let rows = baseRows().filter(({ app: a }) =>
    (!q || [a.name, a.packageName, a.developer, a.category, ...(a.matchedKeywords ?? [])].some(x => String(x ?? '').toLowerCase().includes(q))) &&
    (!minR || (a.rating ?? 0) >= minR) && (!minI || (a.minInstalls ?? 0) >= minI) &&
    (!ads || (ads === 'yes' ? a.containsAds === true : a.containsAds === false)) &&
    (!price || (price === 'free' ? a.free !== false && !(a.price > 0) : a.free === false || a.price > 0)) &&
    (!cat || a.category === cat) && (!kw || (a.matchedKeywords ?? []).includes(kw)));
  const s = $('sort').value; const by = {
    rank: (x, y) => (x.app.order - y.app.order) || ((x.app.keywordRank ?? 0) - (y.app.keywordRank ?? 0)),
    rating: (x, y) => (y.app.rating ?? -1) - (x.app.rating ?? -1), ratings: (x, y) => (y.app.ratingsCount ?? -1) - (x.app.ratingsCount ?? -1),
    installs: (x, y) => (y.app.minInstalls ?? -1) - (x.app.minInstalls ?? -1), updated: (x, y) => dateVal(y.app.updated) - dateVal(x.app.updated),
    released: (x, y) => dateVal(y.app.released) - dateVal(x.app.released), keywords: (x, y) => (y.app.matchedKeywords.length - x.app.matchedKeywords.length) || (bestRank(x.app) - bestRank(y.app)),
    name: (x, y) => String(x.app.name ?? '').localeCompare(String(y.app.name ?? ''), 'vi')
  }[s] ?? (() => 0);
  rows = rows.slice().sort(by);
  state.rowsCache = rows; return rows;
}
function fillFacetOptions() {
  const run = state.run; const cats = new Set(); for (const a of run?.apps.values() ?? []) if (a.category) cats.add(a.category);
  const keep = (sel, values, label) => { const cur = sel.value; sel.replaceChildren(new Option(label, '')); for (const v of values) sel.append(new Option(v, v)); sel.value = values.includes(cur) ? cur : ''; };
  keep($('f-category'), [...cats].sort(), 'Danh mục: tất cả');
  keep($('f-keyword'), run ? run.keywordResults.map(k => k.keyword) : [], 'Keyword: tất cả');
}

/* ---------------- Render ---------------- */
function safeUrl(v) { try { const u = new URL(v); return ['https:', 'http:'].includes(u.protocol) ? u.href : null; } catch { return null; } }
function link(url, label, cls = '') { const a = el('a', cls, label); const u = safeUrl(url); if (u) { a.href = u; a.target = '_blank'; a.rel = 'noopener noreferrer'; } return a; }
function img(url, cls, size) { const i = el('img', cls); const u = safeUrl(url); if (u && u.startsWith('https:')) i.src = size && /googleusercontent|ggpht/.test(u) ? u.replace(/=[^/]*$/, '') + `=${size}` : u; i.alt = ''; i.loading = 'lazy'; i.referrerPolicy = 'no-referrer'; i.addEventListener('error', () => i.classList.add('broken')); return i; }
const stars = r => r == null ? '—' : `★ ${Number(r).toFixed(1)}`;
function badges(a) {
  const b = el('div', 'badges');
  if (a.free === false || a.price > 0) b.append(el('span', 'badge paid', a.priceText || 'Trả phí'));
  if (a.containsAds === true) b.append(el('span', 'badge', 'Có QC'));
  if (a.offersInAppPurchases === true) b.append(el('span', 'badge', 'IAP'));
  if (a.detailStatus === 'partial') b.append(el('span', 'badge warn', 'Thiếu chi tiết'));
  return b;
}
function selectBox(key) {
  const c = el('input'); c.type = 'checkbox'; c.className = 'select-box'; c.checked = state.selected.has(key); c.title = 'Chọn để xuất';
  c.addEventListener('click', e => e.stopPropagation());
  c.addEventListener('change', () => { c.checked ? state.selected.add(key) : state.selected.delete(key); c.closest('.app-card,tr')?.classList.toggle('is-selected', c.checked); updateCounters(); });
  return c;
}
function kwChips(a) { const box = el('div', 'chips'); const ks = a.matchedKeyword ? [a.matchedKeyword] : a.matchedKeywords ?? []; for (const k of ks.slice(0, 3)) box.append(el('span', 'chip', k)); if (ks.length > 3) box.append(el('span', 'chip chip-muted', `+${ks.length - 3}`)); return box; }
function card({ key, app: a }) {
  const c = el('article', 'app-card' + (state.selected.has(key) ? ' is-selected' : '')); c.tabIndex = 0;
  const top = el('div', 'card-top'); const t = el('div', 'card-title');
  t.append(el('h3', '', a.name ?? a.packageName), el('p', 'muted ellipsis', a.developer ?? ''));
  top.append(img(a.icon, 'app-icon', 's128'), t, selectBox(key));
  const metrics = el('div', 'metrics');
  metrics.append(el('span', 'rating', stars(a.rating)), el('span', '', a.installs ? `⬇ ${a.installs}` : a.ratingsCount != null ? `${compact(a.ratingsCount)} đánh giá` : ''), el('span', 'muted', a.category ?? ''));
  const shots = el('div', 'shots'); for (const u of (a.screenshots ?? []).slice(0, 3)) shots.append(img(u, '', 'h240'));
  c.append(top, metrics, badges(a), kwChips(a)); if (shots.childElementCount) c.append(shots);
  c.addEventListener('click', () => detail(a)); c.addEventListener('keydown', e => { if (e.key === 'Enter') detail(a); });
  return c;
}
function table(rows, offset) {
  const wrap = el('div', 'table-wrap'); const t = el('table', 'app-table'); const head = el('tr');
  for (const h of ['', '#', 'Ứng dụng', 'Developer', 'Rating', 'Đánh giá', 'Lượt tải', 'Danh mục', 'Cập nhật', 'QC', 'Keyword']) head.append(el('th', '', h));
  t.append(el('thead')); t.tHead.append(head); const body = el('tbody');
  rows.forEach(({ key, app: a }, i) => {
    const tr = el('tr', state.selected.has(key) ? 'is-selected' : ''); const sel = el('td'); sel.append(selectBox(key));
    const name = el('td', 'name-cell'); const n = el('div', 'row gap-s'); const nt = el('div'); nt.append(el('strong', 'ellipsis', a.name ?? ''), el('small', 'muted ellipsis', a.packageName)); n.append(img(a.icon, 'mini-icon', 's64'), nt); name.append(n);
    const upd = a.updated ? new Date(dateVal(a.updated)).toLocaleDateString('vi-VN') : '—';
    tr.append(sel, el('td', 'muted', offset + i + 1), name, el('td', 'ellipsis', a.developer ?? '—'), el('td', 'num', a.rating == null ? '—' : Number(a.rating).toFixed(1)), el('td', 'num', compact(a.ratingsCount)), el('td', 'num', a.installs ?? '—'), el('td', '', a.category ?? '—'), el('td', '', upd === 'Invalid Date' ? '—' : upd), el('td', '', a.containsAds == null ? '—' : a.containsAds ? 'Có' : 'Không'));
    const kc = el('td'); kc.append(kwChips(a)); tr.append(kc);
    tr.addEventListener('click', () => detail(a)); body.append(tr);
  });
  t.append(body); wrap.append(t); return wrap;
}
function pageButtons(cur, total) {
  const box = $('pages'); box.replaceChildren();
  const btn = (label, p) => { const b = el('button', 'page-btn nav', label); b.type = 'button'; if (p == null) b.disabled = true; else b.onclick = () => goPage(p); return b; };
  box.append(btn('«', cur > 1 ? 1 : null), btn('‹', cur > 1 ? cur - 1 : null));
  const set = new Set([1, total, cur - 2, cur - 1, cur, cur + 1, cur + 2].filter(p => p >= 1 && p <= total)); let last = 0;
  for (const p of [...set].sort((a, b) => a - b)) { if (p - last > 1) box.append(el('span', 'gap', '…')); const b = el('button', 'page-btn' + (p === cur ? ' current' : ''), p); b.type = 'button'; b.onclick = () => goPage(p); box.append(b); last = p; }
  box.append(btn('›', cur < total ? cur + 1 : null), btn('»', cur < total ? total : null));
}
function goPage(p) { state.page = p; render(); $('apps').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
function updateCounters() {
  const rows = filteredRows(); const run = state.run;
  $('stat-apps').textContent = run ? fmt(run.apps.size) : '—';
  $('stat-keywords').textContent = run ? fmt(run.keywordResults.length) : '—';
  const bad = run ? run.keywordResults.filter(k => k.status === 'error').length : 0; $('stat-keywords-sub').textContent = bad ? `${bad} lỗi` : 'đã tìm';
  $('stat-shown').textContent = run ? fmt(rows.length) : '—'; $('stat-selected').textContent = fmt(state.selected.size);
  const size = Number($('page-size').value); const start = (state.page - 1) * size; const pageKeys = rows.slice(start, start + size).map(r => r.key);
  $('select-page').checked = pageKeys.length > 0 && pageKeys.every(k => state.selected.has(k));
}
function render() {
  const rows = filteredRows(); const box = $('apps'); const run = state.run;
  box.className = 'apps ' + (state.view === 'table' ? 'table-view' : 'grid-view');
  document.querySelectorAll('.seg-btn').forEach(b => b.classList.toggle('active', b.dataset.view === state.view));
  for (const id of ['export-xlsx', 'export-csv']) $(id).disabled = state.busy || !run || !run.apps.size;
  if (!run || !rows.length) {
    box.replaceChildren(); const e = el('div', 'empty'); e.append(el('div', 'empty-icon', run ? '∅' : '⌕'), el('h3', '', run ? (state.busy ? 'Đang tìm…' : 'Không có app khớp bộ lọc') : 'Chưa có kết quả'), el('p', '', run ? 'Thử bỏ bớt bộ lọc hoặc đổi từ khóa lọc.' : 'Kết quả gồm icon, rating, lượt tải, screenshot và link Google Play sẽ hiện ở đây.')); box.append(e);
    $('pagination').hidden = true; $('result-count').textContent = run ? '0 kết quả' : 'Chưa có kết quả'; updateCounters(); return;
  }
  const size = Number($('page-size').value); const pages = Math.max(1, Math.ceil(rows.length / size)); state.page = Math.min(Math.max(1, state.page), pages);
  const start = (state.page - 1) * size; const slice = rows.slice(start, start + size);
  box.replaceChildren(...(state.view === 'table' ? [table(slice, start)] : slice.map(card)));
  $('result-count').textContent = `${fmt(start + 1)}–${fmt(start + slice.length)} / ${fmt(rows.length)} kết quả` + (rows.length !== baseRows().length ? ` (lọc từ ${fmt(baseRows().length)})` : '');
  $('pagination').hidden = false; pageButtons(state.page, pages); $('page-jump').max = pages; $('page-jump').placeholder = state.page; $('page-total').textContent = `/ ${pages}`;
  updateCounters(); updateRetry();
}

function detail(a) {
  const body = $('detail-body'); body.replaceChildren();
  const top = el('div', 'detail-top'); const t = el('div'); t.append(el('h2', '', a.name ?? a.packageName), el('p', 'muted', a.developer ?? ''), link(a.link, 'Mở trên Google Play ↗', 'btn small primary'));
  top.append(img(a.icon, 'detail-icon', 's192'), t); body.append(top);
  if (a.summary) body.append(el('p', 'summary', a.summary));
  const dl = el('dl', 'detail-grid');
  const rows = [['Package', a.packageName], ['Rating', a.rating == null ? null : `${Number(a.rating).toFixed(2)} ★`], ['Lượt đánh giá', a.ratingsCount == null ? null : fmt(a.ratingsCount)], ['Lượt tải', a.installs], ['Danh mục', a.category], ['Giá', a.priceText || (a.free === false ? 'Trả phí' : a.free ? 'Miễn phí' : null)], ['Có quảng cáo', a.containsAds == null ? null : a.containsAds ? 'Có' : 'Không'], ['Mua trong app', a.offersInAppPurchases == null ? null : a.offersInAppPurchases ? `Có ${a.inAppPurchasePrice ?? ''}` : 'Không'], ['Độ tuổi', a.contentRating], ['Phiên bản', a.version], ['Android', a.androidVersion], ['Phát hành', a.released], ['Cập nhật', a.updated && !Number.isNaN(Date.parse(a.updated)) ? new Date(a.updated).toLocaleDateString('vi-VN') : a.updated], ['Email dev', a.developerEmail], ['Keyword (thứ hạng)', (a.keywordRanks ?? []).map(k => `${k.keyword} #${k.rank}`).join(', ')], ['Chi tiết', a.detailStatus === 'fetched' ? 'Đầy đủ' : a.detailStatus === 'partial' ? `Thiếu: ${a.detailError ?? ''}` : 'Chỉ thông tin cơ bản']];
  for (const [k, v] of rows) if (v != null && v !== '') dl.append(el('dt', '', k), el('dd', '', v));
  body.append(dl);
  const links = el('div', 'row gap-s wrap'); for (const [label, key] of [['Website', 'developerWebsite'], ['Privacy policy', 'privacyPolicy'], ['Video', 'video']]) if (a[key]) links.append(link(a[key], label + ' ↗', 'btn small'));
  if (links.childElementCount) body.append(links);
  const shots = el('div', 'detail-shots'); for (const u of a.screenshots ?? []) { const l = link(u, ''); l.append(img(u, '', 'h400')); shots.append(l); } if (shots.childElementCount) body.append(shots);
  if (a.description) { const d = el('details', 'description'); d.append(el('summary', '', 'Mô tả đầy đủ'), el('p', '', a.description)); body.append(d); }
  $('detail-dialog').showModal();
}

/* ---------------- Export ---------------- */
function exportRows() {
  const scope = $('export-scope').value; let rows = scope === 'all' ? baseRows() : filteredRows();
  if (scope === 'selected') rows = baseRows().filter(r => state.selected.has(r.key));
  return rows.map(r => r.app);
}
function fileStamp() { const d = new Date(); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`; }
function download(blob, name) { const u = URL.createObjectURL(blob); const a = el('a'); a.href = u; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); }
async function saveCopy(blob, name) { if (!state.cfg.saveToDisk) return ''; try { await api(`/api/save?name=${encodeURIComponent(name)}`, { method: 'POST', raw: blob }); return ` Đã lưu thêm bản trong exports/${name}.`; } catch (e) { return ` (Không lưu được vào exports/: ${e.message})`; } }
async function toDrive(tokenP, blob, name) {
  if (!tokenP) return;
  try {
    await tokenP; setPhase('Đang lưu lên Google Drive', 0, 1);
    const f = await drive.upload(blob, name, { onProgress: (d, t) => setPhase('Đang lưu lên Google Drive', d, t) });
    setPhase('Đã lưu', 1, 1); $('progress-label').textContent = '';
    const s = $('status-text'); s.append(` ☁ Đã lưu lên Drive của ${f.account || 'bạn'} (thư mục ${f.folderName}): `);
    if (f.webViewLink) { const a = el('a', '', 'mở file ↗'); a.href = f.webViewLink; a.target = '_blank'; a.rel = 'noopener noreferrer'; s.append(a); }
  } catch (e) { $('status-text').append(` ⚠ Không lưu được lên Drive: ${e.message}`); $('status-text').className = 'status-text warn'; }
  renderDrive();
}
async function doExport(kind) {
  const run = state.run; if (!run) return;
  // Request the Google token synchronously inside the click so the popup is not blocked.
  const tokenP = $('drive-save').checked && drive.driveEnabled() ? drive.getToken() : null; tokenP?.catch(() => {});
  const apps = exportRows();
  if (!apps.length) return setStatus($('export-scope').value === 'selected' ? 'Chưa chọn app nào. Tick vào ô vuông trên từng app, hoặc đổi phạm vi xuất.' : 'Không có app nào để xuất.', 'bad');
  const scopeName = { all: 'all', filtered: 'filtered', selected: 'selected' }[$('export-scope').value];
  const name = `google-play-${fileStamp()}-${scopeName}-${apps.length}apps.${kind}`;
  if (kind === 'csv') { const b = buildCsv(apps); download(b, name); setStatus(`Đã xuất ${name}.` + await saveCopy(b, name), 'ok'); await toDrive(tokenP, b, name); return; }
  const ctrl = new AbortController(); state.abort = ctrl; setBusy(true);
  try {
    const embed = $('embed').checked; const previews = Math.min(10, Math.max(0, Number($('previews').value) || 0));
    setPhase('Đang tạo Excel', 0, 1); setStatus(embed ? 'Đang tải icon và screenshot để nhúng vào Excel…' : 'Đang ghi file Excel…');
    const res = await buildWorkbook({ apps, keywordResults: run.keywordResults, meta: run.meta }, { embedImages: embed, screenshotPreviews: previews, signal: ctrl.signal, onProgress: p => setPhase(p.phase === 'images' ? 'Đang tải ảnh cho Excel' : 'Đang ghi file Excel', p.done, p.total) });
    download(res.blob, name); setPhase('Đã xuất Excel', 1, 1); $('progress-label').textContent = '';
    setStatus(`Đã xuất ${name} (${apps.length} app). Nhúng ${res.embedded} ảnh${res.failed ? `, ${res.failed} ảnh lỗi (giữ link)` : ''}.` + await saveCopy(res.blob, name), 'ok');
    await toDrive(tokenP, res.blob, name);
  } catch (e) { setPhase('Xuất Excel thất bại', 0, 1); setStatus(ctrl.signal.aborted ? 'Đã hủy xuất Excel.' : `Lỗi xuất Excel: ${e.message}. Thử bỏ "Nhúng ảnh vào Excel" rồi xuất lại.`, 'bad'); }
  finally { state.abort = null; setBusy(false); render(); }
}

/* ---------------- History (IndexedDB) ---------------- */
function db() { return new Promise((ok, fail) => { const r = indexedDB.open('play-research', 1); r.onupgradeneeded = () => r.result.createObjectStore('runs', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); }); }
async function tx(mode, fn) { const d = await db(); return new Promise((ok, fail) => { const t = d.transaction('runs', mode); const s = t.objectStore('runs'); const out = fn(s); t.oncomplete = () => ok(out?.result ?? out); t.onerror = () => fail(t.error); }); }
async function saveHistory(run) {
  const rec = { id: run.id, savedAt: new Date().toISOString(), meta: run.meta, keywordResults: run.keywordResults, apps: [...run.apps.values()], occurrences: run.occurrences };
  await tx('readwrite', s => s.put(rec));
  const all = await tx('readonly', s => s.getAll()); all.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  if (all.length > 15) await tx('readwrite', s => { for (const r of all.slice(15)) s.delete(r.id); });
}
async function openHistory() {
  const list = $('history-list'); list.replaceChildren(el('p', 'muted', 'Đang tải…')); $('history-dialog').showModal();
  try {
    const all = (await tx('readonly', s => s.getAll())).sort((a, b) => b.savedAt.localeCompare(a.savedAt)); list.replaceChildren();
    if (!all.length) return list.append(el('p', 'muted', 'Chưa có lượt tìm nào được lưu.'));
    for (const r of all) {
      const item = el('div', 'history-item'); const info = el('div');
      const ks = r.meta.keywords ?? []; info.append(el('strong', '', ks.slice(0, 3).join(', ') + (ks.length > 3 ? ` +${ks.length - 3}` : '')), el('small', 'muted', `${new Date(r.savedAt).toLocaleString('vi-VN')} • ${r.apps.length} app • ${ks.length} keyword • ${r.meta.country}/${r.meta.lang}`));
      const open = el('button', 'btn small primary', 'Mở'); open.type = 'button'; open.onclick = () => { loadRun(r); $('history-dialog').close(); };
      const del = el('button', 'btn small ghost', 'Xóa'); del.type = 'button'; del.onclick = async () => { await tx('readwrite', s => s.delete(r.id)); item.remove(); };
      const reuse = el('button', 'btn small', 'Dùng lại keyword'); reuse.type = 'button'; reuse.onclick = () => { $('keywords').value = ks.join('\n'); updateCount(); $('history-dialog').close(); };
      const acts = el('div', 'row gap-s'); acts.append(open, reuse, del); item.append(info, acts); list.append(item);
    }
  } catch (e) { list.replaceChildren(el('p', 'error-text', 'Không đọc được lịch sử: ' + e.message)); }
}
function loadRun(r) {
  state.run = { id: r.id, meta: r.meta, keywordResults: r.keywordResults, apps: new Map(r.apps.map(a => [a.packageName, a])), occurrences: r.occurrences };
  state.selected.clear(); state.page = 1; fillFacetOptions(); invalidate(); render(); renderWarnings();
  setPhase('Đã mở từ lịch sử', 1, 1); $('progress-label').textContent = ''; setStatus(`Lượt tìm lúc ${new Date(r.savedAt).toLocaleString('vi-VN')}: ${r.apps.length} app.`, 'ok');
}

/* ---------------- Wire up ---------------- */
function onFilterChange() { state.page = 1; invalidate(); render(); }
$('keywords').addEventListener('input', updateCount); $('limit').addEventListener('input', updateCount); $('detail').addEventListener('change', updateCount);
$('clear').onclick = () => { $('keywords').value = ''; updateCount(); };
$('import-button').onclick = () => $('import-file').click();
$('import-file').onchange = async () => {
  try { const file = $('import-file').files[0]; if (!file) return; const content = (await file.text()).replace(/^﻿/, '');
    const list = file.name.toLowerCase().endsWith('.json') ? JSON.parse(content) : content.split(/\r?\n/).filter(s => !s.startsWith('#')).flatMap(s => s.split(/[,;]/));
    const arr = Array.isArray(list) ? list : list.keywords; if (!Array.isArray(arr) || arr.some(x => typeof x !== 'string')) throw Error('Cần mảng keyword hoặc file TXT/CSV.'); addKeywords(arr); setStatus(`Đã import ${arr.length} dòng.`, 'ok');
  } catch (e) { setStatus(e.message, 'bad'); } finally { $('import-file').value = ''; }
};
$('add-preset').onclick = () => { if (state.presets[$('preset').value]) addKeywords(state.presets[$('preset').value]); };
$('copy-prompt').onclick = async () => { const p = `Đề xuất 30 keyword tiếng Anh để tìm app Android trên Google Play về chủ đề ${$('preset').value || '[nhập chủ đề]'}. Ưu tiên ngách chức năng cụ thể, không trùng nghĩa. Chỉ trả danh sách, mỗi dòng một keyword.`; try { await navigator.clipboard.writeText(p); setStatus('Đã copy prompt. Dán vào AI rồi dán/import danh sách keyword trả về.', 'ok'); } catch { setStatus(p); } };
$('search-form').onsubmit = e => { e.preventDefault(); if (!state.busy) void runSearch(keywords()); };
$('stop').onclick = () => { state.abort?.abort(); setStatus('Đang dừng…'); };
$('retry-failed').onclick = () => { const failed = state.run?.keywordResults.filter(k => k.status === 'error').map(k => k.keyword) ?? []; if (failed.length && !state.busy) void runSearch(failed, { retry: true }); };
for (const id of ['filter']) $(id).addEventListener('input', onFilterChange);
for (const id of ['sort', 'f-rating', 'f-installs', 'f-ads', 'f-price', 'f-category', 'f-keyword']) $(id).addEventListener('change', onFilterChange);
$('reset-filters').onclick = () => { $('filter').value = ''; for (const id of ['f-rating', 'f-installs', 'f-ads', 'f-price', 'f-category', 'f-keyword']) $(id).selectedIndex = 0; $('sort').value = 'rank'; onFilterChange(); };
$('page-size').addEventListener('change', () => { store.set('gps.pageSize', $('page-size').value); state.page = 1; render(); });
$('page-jump').addEventListener('change', () => { const p = parseInt($('page-jump').value, 10); $('page-jump').value = ''; if (p) goPage(p); });
document.querySelectorAll('.seg-btn').forEach(b => b.onclick = () => { state.view = b.dataset.view; store.set('gps.view', state.view); render(); });
$('select-page').onchange = () => { const size = Number($('page-size').value); const start = (state.page - 1) * size; for (const r of filteredRows().slice(start, start + size)) $('select-page').checked ? state.selected.add(r.key) : state.selected.delete(r.key); render(); };
$('select-filtered').onclick = () => { for (const r of filteredRows()) state.selected.add(r.key); $('export-scope').value = 'selected'; render(); };
$('clear-selection').onclick = () => { state.selected.clear(); render(); };
$('export-xlsx').onclick = () => void doExport('xlsx'); $('export-csv').onclick = () => void doExport('csv');
$('history-button').onclick = () => void openHistory(); $('help-button').onclick = () => $('help-dialog').showModal();
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());
document.querySelectorAll('dialog').forEach(d => d.addEventListener('click', e => { if (e.target === d && d.id !== 'access-dialog') d.close(); }));
for (const id of ['country', 'lang', 'limit', 'previews', 'detail', 'dedup', 'embed']) $(id).addEventListener('change', saveForm);
window.addEventListener('beforeunload', e => { if (state.busy) { e.preventDefault(); e.returnValue = ''; } });

/* ---------------- Google Drive ---------------- */
function renderDrive() {
  if (!drive.driveEnabled()) { $('drive-bar').hidden = true; return; }
  $('drive-bar').hidden = false; const acc = drive.account(), f = drive.folder();
  const st = $('drive-status'); st.replaceChildren();
  if (acc) { st.append(`Google Drive: ${acc.email} • Thư mục: `); if (f?.url) { const a = el('a', '', f.name); a.href = f.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; st.append(a); } else st.append(f?.name ?? 'Play Research'); st.className = ''; }
  else { st.textContent = 'Google Drive: chưa kết nối'; st.className = 'muted'; }
  $('drive-connect').hidden = Boolean(acc); $('drive-disconnect').hidden = !acc; $('drive-folder').hidden = !acc || !drive.pickerEnabled();
  $('drive-save').checked = store.get('gps.driveSave', false) && Boolean(acc);
}
$('drive-connect').onclick = async () => { try { await drive.getToken({ prompt: 'consent' }); store.set('gps.driveSave', true); setStatus('Đã kết nối Google Drive. File xuất sẽ được lưu thêm lên Drive.', 'ok'); } catch (e) { setStatus(e.message, 'bad'); } renderDrive(); };
$('drive-disconnect').onclick = () => { drive.disconnect(); store.set('gps.driveSave', false); renderDrive(); setStatus('Đã ngắt kết nối Google Drive.'); };
$('drive-folder').onclick = async () => { try { const f = await drive.pickFolder(); if (f) setStatus(`Sẽ lưu vào thư mục Drive "${f.name}".`, 'ok'); } catch (e) { setStatus(e.message, 'bad'); } renderDrive(); };
$('drive-save').onchange = () => { store.set('gps.driveSave', $('drive-save').checked); };
document.addEventListener('drive-change', renderDrive);

(async function init() {
  loadForm(); const ps = store.get('gps.pageSize', null); if (ps) $('page-size').value = ps;
  try { state.cfg = { ...state.cfg, ...(await api('/api/config')) }; } catch {}
  const L = state.cfg.limits; $('limits-hint').textContent = `Tối đa ${L.keywords} keyword, ${L.totalRequested.toLocaleString('vi-VN')} kết quả / lượt.`;
  $('mode-chip').textContent = state.cfg.mode === 'cloud' ? '☁ Online' : '● Chạy trên máy'; $('mode-chip').className = 'chip ' + (state.cfg.mode === 'cloud' ? 'chip-blue' : 'chip-green');
  try { if (await drive.initDrive(state.cfg)) renderDrive(); } catch (e) { console.warn(e); }
  try { state.presets = await api('/api/presets'); for (const n of Object.keys(state.presets)) $('preset').append(new Option(n, n)); } catch (e) { setStatus(e.message, 'bad'); }
  updateCount(); render();
})();
