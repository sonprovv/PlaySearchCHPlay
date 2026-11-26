// Local web server: serves public/ and the same stateless API as the Vercel functions.
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {searchKeyword,fetchDetails,presets,config,checkAccess,HttpError} from './play-api.mjs';
const root=fileURLToPath(new URL('.',import.meta.url));
const types={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',svg:'image/svg+xml'};
const staticFiles={'/':'index.html','/app.js':'app.js','/xlsx.js':'xlsx.js','/style.css':'style.css','/favicon.svg':'favicon.svg','/vendor/exceljs.min.js':'vendor/exceljs.min.js','/drive.js':'drive.js','/privacy.html':'privacy.html','/privacy':'privacy.html'};
export const CSP="default-src 'self'; img-src 'self' https: data: blob:; style-src 'self' 'unsafe-inline' https://accounts.google.com; script-src 'self' https://accounts.google.com https://apis.google.com; frame-src https://accounts.google.com https://docs.google.com https://drive.google.com; connect-src 'self' https://*.googleusercontent.com https://*.ggpht.com https://www.googleapis.com https://accounts.google.com https://oauth2.googleapis.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const errorText=e=>e instanceof Error?e.message:String(e);
function json(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));}
async function raw(req,max){let chunks=[],size=0;for await(const c of req){size+=c.length;if(size>max)throw new HttpError(413,'Request too large');chunks.push(c);}return Buffer.concat(chunks);}
async function body(req){if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']??''))throw new HttpError(415,'Content-Type must be application/json');try{return JSON.parse((await raw(req,262144)).toString('utf8'));}catch(e){if(e instanceof HttpError)throw e;throw new HttpError(400,'JSON không hợp lệ.');}}
const safeName=s=>String(s??'').replace(/[^\w.-]+/g,'-').replace(/^[-.]+/,'').slice(0,120);

export function createApp({client,exportDir=join(root,'exports')}={}){
 return createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Content-Security-Policy',CSP);
  try{
   const host=req.headers.host??'';if(!/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(host))return json(res,403,{error:'Local access only'});
   if(req.headers.origin && req.headers.origin!==`http://${host}`)return json(res,403,{error:'Origin denied'});
   const url=new URL(req.url,`http://${host}`),path=url.pathname;
   if(req.method==='GET'&&staticFiles[path]){const name=staticFiles[path];res.writeHead(200,{'Content-Type':types[name.split('.').pop()],'Cache-Control':'no-store'});return res.end(await readFile(join(root,'public',name)));}
   if(req.method==='GET'&&path==='/api/config')return json(res,200,config('local'));
   if(path.startsWith('/api/'))checkAccess(req.headers);
   if(req.method==='GET'&&path==='/api/presets')return json(res,200,presets);
   if(req.method==='POST'&&path==='/api/search')return json(res,200,await searchKeyword(await body(req),client));
   if(req.method==='POST'&&path==='/api/details')return json(res,200,await fetchDetails(await body(req),client));
   if(req.method==='POST'&&path==='/api/save'){
    const name=safeName(url.searchParams.get('name'));if(!/\.(xlsx|csv)$/i.test(name))throw new HttpError(400,'Tên file phải là .xlsx hoặc .csv');
    const data=await raw(req,300*1024*1024);await mkdir(exportDir,{recursive:true});const file=join(exportDir,name);await writeFile(file,data);return json(res,200,{file,name});
   }
   return json(res,404,{error:'Not found'});
  }catch(e){const status=e instanceof HttpError?e.status:502;if(!res.headersSent)json(res,status,{error:errorText(e)});else res.destroy();}
 });
}
// Try the requested port first, then let the OS allocate a free port if busy.
export async function listenAvailable(server, port = 18965, onBusy = () => {}) {
 if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT must be an integer from 0 to 65535');
 const listen = p => new Promise((resolve, reject) => {
  const onError = e => { server.off('listening', onListening); reject(e); };
  const onListening = () => { server.off('error', onError); resolve(server.address().port); };
  server.once('error', onError);
  server.once('listening', onListening);
  server.listen(p, '127.0.0.1');
 });
 try { return await listen(port); }
 catch (e) {
  if (e.code !== 'EADDRINUSE' || port === 0) throw e;
  onBusy(port);
  return await listen(0);
 }
}
// Optional drive.json next to server.mjs: {"googleClientId":"...","googleApiKey":"...","googleAppId":"..."}
export async function loadDriveConfig(file=join(root,'drive.json')){
 try{const c=JSON.parse(await readFile(file,'utf8'));for(const [k,e] of [['googleClientId','GOOGLE_CLIENT_ID'],['googleApiKey','GOOGLE_API_KEY'],['googleAppId','GOOGLE_APP_ID']])if(c[k]&&!process.env[e])process.env[e]=String(c[k]);return true;}catch{return false;}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 if(await loadDriveConfig())console.log('Google Drive: drive.json loaded.');
 const server=createApp();
 try {
  const port=await listenAvailable(server,Number(process.env.PORT??18965),p=>console.log(`Port ${p} is busy. Selecting a free port automatically...`));
  server.on('error',e=>{console.error('Web server:',e.message);process.exitCode=1;});
  const url=`http://127.0.0.1:${port}`;
  console.log(`Google Play Search V5 — ${url}\nKeep this window open. Ctrl+C to stop.`);
  if(process.argv.includes('--open')&&process.platform==='win32'){
   const child=spawn('cmd.exe',['/d','/c','start','',url],{stdio:'ignore',windowsHide:true});child.on('error',()=>{});child.unref();
  }else if(process.argv.includes('--open')&&process.platform==='darwin'){
   const child=spawn('open',[url],{stdio:'ignore'});child.on('error',()=>{});child.unref();
  }
 }catch(e){console.error('Web server:',e.message);process.exitCode=1;}
}
