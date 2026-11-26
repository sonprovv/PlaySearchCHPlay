// Single public tool. The optional injected client is for offline testing only.
const nullable = (v) => v ?? null;
const asUrl = (v) => {
  if (typeof v !== 'string') return null;
  try { const u = new URL(v); return ['https:', 'http:'].includes(u.protocol) ? u.href : null; }
  catch { return null; }
};
const date = (v) => {
  if (v == null) return null;
  if (typeof v === 'number') { const d = new Date(v); return Number.isNaN(+d) ? null : d.toISOString(); }
  return typeof v === 'string' ? v : null;
};
const errorText = (e) => e instanceof Error ? e.message : String(e);

export function validate(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Expected an input object.');
  const { keyword, keywords, country = 'us', lang = 'en', fullDetail = true, removeDuplicates = true } = input;
  if (keyword !== undefined && keywords !== undefined) throw new Error('Use keyword or keywords, not both.');
  if (input.limit !== undefined && input.limitPerKeyword !== undefined) throw new Error('Use limit or limitPerKeyword, not both.');
  const limitPerKeyword = input.limitPerKeyword ?? input.limit ?? 20;
  const raw = keywords ?? [keyword];
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 300) throw new Error('Provide 1–300 keywords.');
  const seen = new Set();
  const list = [];
  for (const k of raw) {
    if (typeof k !== 'string' || !k.trim() || k.trim().length > 200) throw new Error('Each keyword must be 1–200 characters.');
    const clean = k.trim().replace(/\s+/g, ' ');
    const key = clean.toLowerCase();
    if (!seen.has(key)) { seen.add(key); list.push(clean); }
  }
  if (typeof country !== 'string' || !/^[a-z]{2}$/i.test(country)) throw new Error('country must be a two-letter country code.');
  if (typeof lang !== 'string' || !/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(lang)) throw new Error('Invalid lang code.');
  if (!Number.isInteger(limitPerKeyword) || limitPerKeyword < 1 || limitPerKeyword > 250) throw new Error('limitPerKeyword must be an integer between 1 and 250.');
  if (typeof fullDetail !== 'boolean' || typeof removeDuplicates !== 'boolean') throw new Error('fullDetail and removeDuplicates must be booleans.');
  return { keywords:list, country:country.toLowerCase(), lang, limitPerKeyword, fullDetail, removeDuplicates };
}

export function normalize(a, rank, opts, detailError = null) {
  const url = new URL('https://play.google.com/store/apps/details');
  url.search = new URLSearchParams({ id: a.appId, hl: opts.lang, gl: opts.country }).toString();
  return {
    rank,
    name: nullable(a.title),
    packageName: a.appId,
    link: url.href,
    icon: asUrl(a.icon),
    screenshots: Array.isArray(a.screenshots) ? a.screenshots.map(asUrl).filter(Boolean) : [],
    featureGraphic: asUrl(a.headerImage),
    video: asUrl(a.video),
    videoThumbnail: asUrl(a.videoImage),
    developer: nullable(a.developer),
    developerId: nullable(a.developerId),
    developerWebsite: asUrl(a.developerWebsite),
    developerEmail: nullable(a.developerEmail),
    summary: nullable(a.summary),
    description: nullable(a.description),
    category: nullable(a.genre),
    categoryId: nullable(a.genreId),
    rating: nullable(a.score),
    ratingsCount: nullable(a.ratings),
    reviewsCount: nullable(a.reviews),
    installs: nullable(a.installs),
    minInstalls: nullable(a.minInstalls),
    free: nullable(a.free),
    price: nullable(a.price),
    priceText: nullable(a.priceText),
    currency: nullable(a.currency),
    containsAds: nullable(a.adSupported),
    offersInAppPurchases: nullable(a.offersIAP),
    inAppPurchasePrice: nullable(a.IAPRange),
    contentRating: nullable(a.contentRating),
    version: nullable(a.version),
    androidVersion: nullable(a.androidVersion),
    released: date(a.released),
    updated: date(a.updated),
    recentChanges: nullable(a.recentChanges),
    privacyPolicy: asUrl(a.privacyPolicy),
    detailStatus: detailError === null ? 'fetched' : 'partial',
    detailError
  };
}

export async function searchGooglePlay(input, injectedClient, onProgress = () => {}) {
  const opts = validate(input);
  const { keywords, country, lang, limitPerKeyword, fullDetail, removeDuplicates } = opts;
  const client = injectedClient ?? (await import('@mradex77/google-play-scraper')).createClient({country, lang, throttle: 2});
  const unique = new Map();
  const occurrences = [];
  const keywordResults = [];
  onProgress({phase:"search",done:0,total:keywords.length});
  for (const keyword of keywords) {
    try {
      const results = await client.search({term:keyword, country, lang, num:limitPerKeyword, fullDetail:false});
      if (!Array.isArray(results)) throw new Error('Unexpected search response.');
      const seen = new Set();
      const matches = [];
      for (const [index, hit] of results.entries()) {
        if (!hit || typeof hit.appId !== 'string' || !hit.appId.trim() || seen.has(hit.appId)) continue;
        if (matches.length >= limitPerKeyword) break;
        seen.add(hit.appId);
        const match = {keyword, rank:index + 1};
        const item = unique.get(hit.appId) ?? {hit, matches:[]};
        item.matches.push(match);
        // Preserve existing metadata and fill missing fields from later hits.
        for (const [key,value] of Object.entries(hit)) if (item.hit[key] == null && value != null) item.hit = {...item.hit,[key]:value};
        unique.set(hit.appId,item);
        occurrences.push({packageName:hit.appId, match});
        matches.push({packageName:hit.appId, rank:match.rank});
      }
      keywordResults.push({keyword,status:'ok',total:matches.length,matches,error:null});
    } catch(e) {
      keywordResults.push({keyword,status:'error',total:0,matches:[],error:errorText(e)});
    }
    onProgress({phase:"search",done:keywordResults.length,total:keywords.length,keyword});
  }
  // Keep legacy single-search failure semantics, and don't hide total batch failure.
  if (keywordResults.every(k=>k.status==='error')) throw new Error('All keyword searches failed: '+keywordResults.map(k=>`${k.keyword}: ${k.error}`).join('; '));
  const items = [...unique.values()];
  const normalized = new Map();
  let cursor = 0, completed = 0;
  onProgress({phase:"details",done:0,total:items.length});
  async function worker() {
    while (cursor < items.length) {
      const i = cursor++;
      const {hit,matches} = items[i];
      let app;
      if (!fullDetail) {
        app = {...normalize(hit,i+1,opts),detailStatus:'not_requested'};
      } else {
        try {
          const detail = await client.app({appId:hit.appId,country,lang});
          if (!detail || detail.appId !== hit.appId) throw new Error('Missing or mismatched app detail.');
          app = normalize({...hit,...Object.fromEntries(Object.entries(detail).filter(([,v])=>v!=null))},i+1,opts);
        } catch(e) { app = normalize(hit,i+1,opts,errorText(e)); }
      }
      normalized.set(hit.appId,{...app,matchedKeywords:matches.map(m=>m.keyword),keywordRanks:matches});
      onProgress({phase:"details",done:++completed,total:items.length});
    }
  }
  await Promise.all(Array.from({length:Math.min(3,items.length)},worker));
  const uniqueApps = items.map(i=>normalized.get(i.hit.appId));
  const apps = removeDuplicates ? uniqueApps : occurrences.map((o,i)=>({...normalized.get(o.packageName),rank:i+1,matchedKeyword:o.match.keyword,keywordRank:o.match.rank}));
  const detailsFetched = apps.filter(a=>a.detailStatus==='fetched').length;
  const partialCount = apps.filter(a=>a.detailStatus==='partial').length;
  const failedKeywords = keywordResults.filter(k=>k.status==='error').length;
  const warnings = [];
  for (const k of keywordResults) {
    if (k.status==='error') warnings.push(`Keyword "${k.keyword}" failed: ${k.error}`);
    else if (k.total < limitPerKeyword) warnings.push(`Keyword "${k.keyword}" returned fewer unique results than requested (${k.total}/${limitPerKeyword}).`);
  }
  if (partialCount) warnings.push('Some app details could not be fetched; basic search results are preserved.');
  return {
    source:'Google Play Store', ...opts, ...(keywords.length===1?{keyword:keywords[0],limit:limitPerKeyword}:{}), fetchedAt:new Date().toISOString(),
    total:apps.length, uniqueTotal:unique.size, totalMatches:occurrences.length, duplicatesRemoved:occurrences.length-apps.length,
    failedKeywords, keywordResults, detailsFetched, partialCount, warnings, apps
  };
}

// The public tool call now produces an Excel file; the raw search API remains available.
export async function search_google_play(input, hostOptions={}) {
  const {writeExcel}=await import('./excel.mjs');
  const {randomUUID}=await import('node:crypto');
  const {join}=await import('node:path');
  const result=await searchGooglePlay(input,hostOptions.client);
  const file=hostOptions.file??join('exports',`google-play-${randomUUID()}.xlsx`);
  const exportInfo=await writeExcel(result,file,hostOptions.excelOptions);
  return {...exportInfo,total:result.total,uniqueTotal:result.uniqueTotal,failedKeywords:result.failedKeywords,partialCount:result.partialCount,warnings:result.warnings};
}
