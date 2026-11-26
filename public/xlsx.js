// Browser-side Excel/CSV export (port of excel.mjs). Uses global ExcelJS from /vendor/exceljs.min.js.
const text = v => v == null ? '' : String(v).slice(0, 32767);
const scalar = v => typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : text(v);
function link(value) {
  try { const u = new URL(value); if (['https:', 'http:'].includes(u.protocol)) return { text: text(u.href), hyperlink: u.href }; } catch {}
  return text(value);
}
export const columns = [
  ['rank','No.',7], ['iconPreview','Icon',14], ['name','App name',34], ['link','Google Play link',42], ['packageName','Package name',31], ['developer','Developer',25], ['rating','Rating',10], ['ratingsCount','Ratings count',15], ['reviewsCount','Reviews count',15], ['installs','Installs (public range)',21], ['minInstalls','Min. installs',17], ['category','Category',20], ['matchedKeywords','Matched keywords',35], ['keywordRanks','Keyword ranks',35], ['summary','Short description',44], ['description','Full description',65], ['icon','Icon URL',40], ['featureGraphic','Feature graphic URL',40], ['video','Video URL',40], ['videoThumbnail','Video thumbnail URL',40], ['screenshotsCount','Screenshots',13], ['free','Free',10], ['price','Price',12], ['priceText','Price display',16], ['currency','Currency',12], ['containsAds','Contains ads',15], ['offersInAppPurchases','In-app purchases',17], ['inAppPurchasePrice','IAP price range',20], ['contentRating','Content rating',16], ['version','Version',16], ['androidVersion','Android version',17], ['released','Released',22], ['updated','Updated',24], ['recentChanges','Recent changes',45], ['developerId','Developer ID',25], ['developerWebsite','Developer website',40], ['developerEmail','Developer email',32], ['privacyPolicy','Privacy policy',40], ['categoryId','Category ID',23], ['detailStatus','Detail status',18], ['detailError','Detail error',35], ['iconStatus','Icon status',28]
];
const urls = new Set(['link','icon','featureGraphic','video','videoThumbnail','developerWebsite','privacyPolicy']);
function cellValue(a, k) {
  if (k === 'matchedKeywords') return (a.matchedKeywords ?? []).join(', ');
  if (k === 'keywordRanks') return (a.keywordRanks ?? []).map(x => `${x.keyword}: #${x.rank}`).join('; ');
  if (k === 'screenshotsCount') return (a.screenshots ?? []).length;
  return urls.has(k) ? link(a[k]) : scalar(a[k]);
}
export function isGoogleImage(value) {
  try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.port && /^(?:[a-z0-9-]+\.)*(?:googleusercontent\.com|ggpht\.com)$/i.test(u.hostname); } catch { return false; }
}
// Ask Google's image CDN for a pre-sized copy, then normalise to PNG with a canvas.
async function loadImage(url, w, h, signal) {
  if (!isGoogleImage(url)) throw new Error('Image host not allowed');
  const sized = url.replace(/=[^/]*$/, '') + `=w${w * 2}-h${h * 2}`;
  const r = await fetch(sized, { signal, mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const bmp = await createImageBitmap(await r.blob());
  const scale = Math.min(1, w / bmp.width, h / bmp.height);
  const cw = Math.max(1, Math.round(bmp.width * scale)), ch = Math.max(1, Math.round(bmp.height * scale));
  const canvas = document.createElement('canvas'); canvas.width = cw; canvas.height = ch;
  canvas.getContext('2d').drawImage(bmp, 0, 0, cw, ch); bmp.close?.();
  const blob = await new Promise((ok, fail) => canvas.toBlob(b => b ? ok(b) : fail(new Error('PNG encode failed')), 'image/png'));
  return { buffer: await blob.arrayBuffer(), width: cw, height: ch };
}
function setup(book, name, cols, freeze = 1) {
  const s = book.addWorksheet(name, { views: [{ state: 'frozen', xSplit: freeze, ySplit: 1 }] });
  s.columns = cols.map(([key, header, width]) => ({ key, header, width }));
  s.getRow(1).height = 30;
  s.getRow(1).eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF17365D' } }; c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 }; c.alignment = { vertical: 'middle', wrapText: true }; });
  return s;
}
function add(s, values, height = 35) {
  const r = s.addRow(values); r.height = height;
  r.eachCell({ includeEmpty: true }, c => { c.alignment = { vertical: 'middle', wrapText: true }; c.font = { name: 'Calibri', size: 11, ...(c.value?.hyperlink ? { color: { argb: 'FF0563C1' }, underline: true } : {}) }; if (r.number % 2 === 0) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF0F5FA' } }; });
  return r;
}
const filter = s => { s.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, s.rowCount), column: s.columnCount } }; };

/** data: {apps, keywordResults, meta}. Returns {blob, embedded, failed, skipped}. */
export async function buildWorkbook(data, { embedImages = true, screenshotPreviews = 3, onProgress = () => {}, signal } = {}) {
  const ExcelJS = globalThis.ExcelJS; if (!ExcelJS) throw new Error('Chưa tải được thư viện Excel.');
  const book = new ExcelJS.Workbook(); book.creator = 'Google Play Search Tool'; book.created = new Date();
  const apps = setup(book, 'Apps', columns, 3);
  apps.getColumn('rating').numFmt = '0.00';
  for (const key of ['ratingsCount', 'reviewsCount', 'minInstalls']) apps.getColumn(key).numFmt = '#,##0';
  const keys = setup(book, 'Keywords', [['keyword','Keyword',32],['status','Status',15],['total','Results',12],['rank','Rank',10],['name','App name',34],['packageName','Package name',34],['link','Google Play link',45],['error','Error',55]]);
  const images = setup(book, 'Screenshots', [['name','App name',34],['packageName','Package name',34],['index','Image #',10],['preview','Preview',32],['url','Original image URL',65],['status','Image status',35]], 2);
  const info = setup(book, 'Summary', [['key','Field',30],['value','Value',85]], 0);
  const lookup = new Map(data.apps.map(a => [a.packageName, a]));
  let embedded = 0, failed = 0, skipped = 0;
  const cache = new Map(), jobs = [];
  function schedule(sheet, row, column, key, url, w, h) {
    if (!url) { row.getCell(key).value = 'Unavailable'; return; }
    if (!embedImages) { row.getCell(key).value = 'URL only'; skipped++; return; }
    jobs.push(async () => {
      try {
        const ck = `${w}x${h}:${url}`;
        let item = cache.get(ck);
        if (!item) { item = loadImage(url, w, h, signal).then(im => ({ id: book.addImage({ buffer: im.buffer, extension: 'png' }), width: im.width, height: im.height })); cache.set(ck, item); }
        const im = await item;
        sheet.addImage(im.id, { tl: { col: column - 1 + 0.08, row: row.number - 1 + 0.06 }, ext: { width: im.width, height: im.height }, editAs: 'oneCell' });
        row.getCell(key).value = 'Embedded'; embedded++;
      } catch (e) { if (signal?.aborted) throw e; row.getCell(key).value = text(`URL only: ${e.message ?? e}`); failed++; }
    });
  }
  data.apps.forEach((a, i) => {
    const r = add(apps, Object.fromEntries(columns.map(([k]) => [k, k === 'rank' ? i + 1 : cellValue(a, k)])), embedImages ? 68 : 35);
    schedule(apps, r, 2, 'iconStatus', a.icon, 72, 72);
  });
  for (const k of data.keywordResults ?? []) {
    const matches = (k.matches ?? []).filter(m => lookup.has(m.packageName));
    if (!matches.length) add(keys, { keyword: text(k.keyword), status: text(k.status), total: k.total, error: text(k.error) });
    else for (const m of matches) { const a = lookup.get(m.packageName); add(keys, { keyword: text(k.keyword), status: text(k.status), total: k.total, rank: m.rank, name: text(a?.name), packageName: text(m.packageName), link: link(a?.link), error: text(k.error) }); }
  }
  for (const a of lookup.values()) for (const [i, url] of (a.screenshots ?? []).entries()) {
    const preview = embedImages && i < screenshotPreviews;
    const r = add(images, { name: text(a.name), packageName: text(a.packageName), index: i + 1, url: link(url), status: 'URL only' }, preview ? 143 : 32);
    if (preview) schedule(images, r, 4, 'status', url, 200, 170); else skipped++;
  }
  let cursor = 0, done = 0;
  onProgress({ phase: 'images', done: 0, total: jobs.length });
  await Promise.all(Array.from({ length: Math.min(6, jobs.length) }, async () => {
    while (cursor < jobs.length) { if (signal?.aborted) throw new DOMException('Aborted', 'AbortError'); await jobs[cursor++](); onProgress({ phase: 'images', done: ++done, total: jobs.length }); }
  }));
  const m = data.meta ?? {};
  for (const [key, value] of Object.entries({ source: 'Google Play Store', fetchedAt: m.fetchedAt, country: m.country, lang: m.lang, keywords: (m.keywords ?? []).join(', '), limitPerKeyword: m.limit, exportedApps: data.apps.length, failedKeywords: (data.keywordResults ?? []).filter(k => k.status === 'error').length, embeddedImages: embedded, imageFailures: failed, urlOnlyImages: skipped, screenshotPreviewsPerApp: screenshotPreviews }))
    add(info, { key, value: scalar(value) }, 30);
  [apps, keys, images].forEach(filter);
  onProgress({ phase: 'writing', done: 0, total: 1 });
  const buf = await book.xlsx.writeBuffer();
  return { blob: new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), embedded, failed, skipped };
}

const csvCell = v => { const s = v && typeof v === 'object' && 'text' in v ? v.text : v == null ? '' : String(v); return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"` : s; };
export function buildCsv(appsList) {
  const cols = columns.filter(([k]) => !['iconPreview', 'iconStatus'].includes(k));
  const lines = [cols.map(c => csvCell(c[1])).join(',')];
  appsList.forEach((a, i) => lines.push(cols.map(([k]) => csvCell(k === 'rank' ? i + 1 : cellValue(a, k))).join(',')));
  return new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
}
