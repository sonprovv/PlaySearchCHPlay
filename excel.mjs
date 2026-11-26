import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

// Store-provided text is written as text, never interpreted as an Excel formula.
const text = v => v == null ? '' : String(v).slice(0,32767);
const scalar = v => typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : text(v);
function link(value) {
  try { const u=new URL(value); if (['https:','http:'].includes(u.protocol)) return {text:text(u.href),hyperlink:u.href}; } catch {}
  return text(value);
}
const columns = [
 ['rank','No.',7], ['iconPreview','Icon',14], ['name','App name',34], ['link','Google Play link',42], ['packageName','Package name',31], ['developer','Developer',25], ['rating','Rating',10], ['ratingsCount','Ratings count',15], ['reviewsCount','Reviews count',15], ['installs','Installs (public range)',21], ['minInstalls','Min. installs',17], ['category','Category',20], ['matchedKeywords','Matched keywords',35], ['keywordRanks','Keyword ranks',35], ['summary','Short description',44], ['description','Full description',65], ['icon','Icon URL',40], ['featureGraphic','Feature graphic URL',40], ['video','Video URL',40], ['videoThumbnail','Video thumbnail URL',40], ['screenshotsCount','Screenshots',13], ['free','Free',10], ['price','Price',12], ['priceText','Price display',16], ['currency','Currency',12], ['containsAds','Contains ads',15], ['offersInAppPurchases','In-app purchases',17], ['inAppPurchasePrice','IAP price range',20], ['contentRating','Content rating',16], ['version','Version',16], ['androidVersion','Android version',17], ['released','Released',22], ['updated','Updated',24], ['recentChanges','Recent changes',45], ['developerId','Developer ID',25], ['developerWebsite','Developer website',40], ['developerEmail','Developer email',32], ['privacyPolicy','Privacy policy',40], ['categoryId','Category ID',23], ['detailStatus','Detail status',18], ['detailError','Detail error',35], ['iconStatus','Icon status',28], ['matchedKeyword','Occurrence keyword',30], ['keywordRank','Occurrence rank',16]
];
const urls=new Set(['link','icon','featureGraphic','video','videoThumbnail','developerWebsite','privacyPolicy']);
export function appRow(a) {
  return Object.fromEntries(columns.map(([k])=>[k, k==='matchedKeywords'?(a.matchedKeywords??[]).join(', '):k==='keywordRanks'?(a.keywordRanks??[]).map(x=>`${x.keyword}: #${x.rank}`).join('; '):k==='screenshotsCount'?(a.screenshots??[]).length:urls.has(k)?link(a[k]):scalar(a[k])]));
}
export function isGoogleImage(value) {
  try { const u=new URL(value); return u.protocol==='https:' && !u.username && !u.password && !u.port && /^(?:[a-z0-9-]+\.)*(?:googleusercontent\.com|ggpht\.com)$/i.test(u.hostname); } catch { return false; }
}
const MAX_BYTES=8*1024*1024;
async function downloadImage(url, sharp, width, height) {
  if(!isGoogleImage(url)) throw new Error('Image host not allowed; URL retained');
  const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(12000),headers:{accept:'image/*'}});
  if(!response.ok) throw Error(`HTTP ${response.status}`);
  if(!response.body || Number(response.headers.get('content-length'))>MAX_BYTES) {await response.body?.cancel();throw Error('Image too large or empty');}
  const reader=response.body.getReader(); const chunks=[]; let size=0;
  try {while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BYTES){await reader.cancel();throw Error('Image too large');}chunks.push(Buffer.from(value));}} finally {reader.releaseLock();}
  return await sharp(Buffer.concat(chunks),{limitInputPixels:25_000_000}).rotate().resize(width,height,{fit:'inside',withoutEnlargement:true}).png().toBuffer({resolveWithObject:true});
}
function setup(book,name,cols,freeze=1) {
  const s=book.addWorksheet(name,{views:[{state:'frozen',xSplit:freeze,ySplit:1}]});
  s.columns=cols.map(([key,header,width])=>({key,header,width}));
  s.getRow(1).height=30;
  s.getRow(1).eachCell(c=>{c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF17365D'}};c.font={bold:true,color:{argb:'FFFFFFFF'},size:11};c.alignment={vertical:'middle',wrapText:true};});
  return s;
}
function add(s,values,height=35) {
  const r=s.addRow(values);r.height=height;
  r.eachCell({includeEmpty:true},c=>{c.alignment={vertical:'middle',wrapText:true};c.font={name:'Calibri',size:11,...(c.value?.hyperlink?{color:{argb:'FF0563C1'},underline:true}:{})};if(r.number%2===0)c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFF0F5FA'}};});
  return r;
}
function filter(s){s.autoFilter={from:{row:1,column:1},to:{row:Math.max(1,s.rowCount),column:s.columnCount}};}
export async function writeExcel(data, path, {embedImages=true,screenshotPreviews=3, imageLoader, ExcelJS: injectedExcel, sharp: injectedSharp,onProgress=()=>{}}={}) {
  const file=resolve(path);if(!/\.xlsx$/i.test(file))throw Error('Excel output must end with .xlsx');
  if(!Number.isInteger(screenshotPreviews)||screenshotPreviews<0||screenshotPreviews>10)throw Error('screenshotPreviews must be 0–10');
  const ExcelJS=injectedExcel??(await import('exceljs')).default;
  const sharp=embedImages&&!imageLoader?(injectedSharp??(await import('sharp')).default):null;
  const book=new ExcelJS.Workbook();book.creator='Google Play Search Tool';book.created=new Date();
  const apps=setup(book,'Apps',columns,3);
  apps.getColumn('rating').numFmt='0.00';
  for(const key of ['ratingsCount','reviewsCount','minInstalls'])apps.getColumn(key).numFmt='#,##0';
  const keys=setup(book,'Keywords',[['keyword','Keyword',32],['status','Status',15],['total','Results',12],['rank','Rank',10],['name','App name',34],['packageName','Package name',34],['link','Google Play link',45],['error','Error',55]]);
  const images=setup(book,'Screenshots',[['name','App name',34],['packageName','Package name',34],['index','Image #',10],['preview','Preview',32],['url','Original image URL',65],['status','Image status',35]],2);
  const info=setup(book,'Summary',[['key','Field',30],['value','Value',85]],0);
  const lookup=new Map(data.apps.map(a=>[a.packageName,a]));
  let embedded=0,failed=0,skipped=0;
  // Limit concurrency, use resized previews and cache duplicate image IDs.
  const cache=new Map(); const jobs=[];
  function schedule(sheet,row,column,key,url,w,h){
    if(!url){row.getCell(key).value='Unavailable';return;}
    if(!embedImages){row.getCell(key).value='URL only';skipped++;return;}
    jobs.push(async()=>{
      try {
        const cacheKey=`${w}x${h}:${url}`;
        let item=cache.get(cacheKey);
        if(!item){item=(async()=>{const {data:buffer,info:dim}=await (imageLoader?imageLoader(url,w,h):downloadImage(url,sharp,w,h));return {id:book.addImage({buffer,extension:'png'}),width:dim.width,height:dim.height};})();cache.set(cacheKey,item);}
        const im=await item;
        sheet.addImage(im.id,{tl:{col:column-1+0.08,row:row.number-1+0.06},ext:{width:im.width,height:im.height},editAs:'oneCell'});
        row.getCell(key).value='Embedded';embedded++;
      } catch(e){row.getCell(key).value=text(`URL only: ${e.message??e}`);failed++;}
    });
  }
  for(const a of data.apps){
    const r=add(apps,appRow(a),embedImages?68:35);schedule(apps,r,2,'iconStatus',a.icon,72,72);
  }
  for(const k of data.keywordResults??[]){
    if(!k.matches?.length)add(keys,{keyword:text(k.keyword),status:text(k.status),total:k.total,error:text(k.error)});
    else for(const m of k.matches){const a=lookup.get(m.packageName);add(keys,{keyword:text(k.keyword),status:text(k.status),total:k.total,rank:m.rank,name:text(a?.name),packageName:text(m.packageName),link:link(a?.link),error:text(k.error)});}
  }
  for(const a of lookup.values())for(const [i,url] of (a.screenshots??[]).entries()){
    const preview=embedImages&&i<screenshotPreviews;
    const r=add(images,{name:text(a.name),packageName:text(a.packageName),index:i+1,url:link(url),status:'URL only'},preview?143:32);
    if(preview)schedule(images,r,4,'status',url,200,170);else skipped++;
  }
  let cursor=0, completed=0;onProgress({phase:"images",done:0,total:jobs.length});await Promise.all(Array.from({length:Math.min(3,jobs.length)},async()=>{while(cursor<jobs.length){await jobs[cursor++]();onProgress({phase:"images",done:++completed,total:jobs.length});}}));
  for(const [key,value] of Object.entries({source:data.source,fetchedAt:data.fetchedAt,country:data.country,lang:data.lang,keywords:(data.keywords??[]).join(', '),limitPerKeyword:data.limitPerKeyword,total:data.total,uniqueTotal:data.uniqueTotal,totalMatches:data.totalMatches,duplicatesRemoved:data.duplicatesRemoved,failedKeywords:data.failedKeywords,detailsFetched:data.detailsFetched,partialCount:data.partialCount,embeddedImages:embedded,imageFailures:failed,urlOnlyImages:skipped,screenshotPreviewsPerApp:screenshotPreviews,warnings:(data.warnings??[]).join('\n')}))add(info,{key,value:scalar(value)},key==='warnings'?60:30);
  [apps,keys,images].forEach(filter);
  onProgress({phase:"writing",done:0,total:1});
  await mkdir(dirname(file),{recursive:true});await book.xlsx.writeFile(file);
  return {file,embeddedImages:embedded,imageFailures:failed,urlOnlyImages:skipped};
}
