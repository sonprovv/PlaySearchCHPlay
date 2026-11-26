import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {createApp} from '../server.mjs';
import {searchKeyword,fetchDetails} from '../play-api.mjs';

const client={
 async search({term}){if(term==='boom')throw Error('blocked');return [{appId:'fixture.app',title:'Fixture',icon:'https://play-lh.googleusercontent.com/icon'},{appId:'fixture.app',title:'Dup'},{appId:'second.app',title:'Second'}];},
 async app({appId}){if(appId==='bad.app')throw Error('gone');return {appId,description:'Demo',installs:'1,000+',minInstalls:1000,screenshots:['https://play-lh.googleusercontent.com/screen']};}
};
async function fixture(fn){
 const dir=await mkdtemp(join(tmpdir(),'play-web-'));const server=createApp({client,exportDir:dir});server.listen(0,'127.0.0.1');await once(server,'listening');
 const base=`http://127.0.0.1:${server.address().port}`;
 const post=(path,body,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
 try{await fn(base,post,dir);}finally{server.close();await rm(dir,{recursive:true,force:true});}
}

test('static assets, config, presets',()=>fixture(async base=>{
 assert.match(await (await fetch(base)).text(),/Play Research/);
 for(const p of ['/app.js','/xlsx.js','/style.css','/vendor/exceljs.min.js','/favicon.svg'])assert.equal((await fetch(base+p)).status,200,p);
 const cfg=await (await fetch(base+'/api/config')).json();assert.equal(cfg.mode,'local');assert.equal(cfg.limits.keywords,300);assert.equal(cfg.saveToDisk,true);
 assert.ok((await (await fetch(base+'/api/presets')).json()).Fitness.length);
}));

test('search one keyword dedups hits and keeps rank',()=>fixture(async(base,post)=>{
 const r=await post('/api/search',{keyword:'  memory   games ',country:'US',lang:'en',limit:5});assert.equal(r.status,200);
 const d=await r.json();assert.equal(d.keyword,'memory games');assert.equal(d.country,'us');assert.deepEqual(d.apps.map(a=>[a.packageName,a.keywordRank]),[['fixture.app',1],['second.app',3]]);
 assert.equal((await post('/api/search',{keyword:'boom'})).status,502);
}));

test('details per package with partial failure',()=>fixture(async(base,post)=>{
 const d=await (await post('/api/details',{packages:['fixture.app','bad.app']})).json();
 assert.equal(d.apps['fixture.app'].minInstalls,1000);assert.equal(d.apps['bad.app'].error,'gone');
}));

test('validation, origin and host checks',()=>fixture(async(base,post)=>{
 assert.equal((await post('/api/search',{keyword:'x'},{Origin:'https://evil.example'})).status,403);
 assert.equal((await post('/api/search',{keyword:''})).status,400);
 assert.equal((await post('/api/search',{keyword:'x',limit:251})).status,400);
 assert.equal((await post('/api/search',{keyword:'x',country:'usa'})).status,400);
 assert.equal((await post('/api/details',{packages:Array(11).fill('a.b')})).status,400);
 assert.equal((await post('/api/details',{packages:['../etc']})).status,400);
 assert.equal((await fetch(base+'/api/search',{method:'POST',body:'{}'})).status,415);
}));

test('save export copy into exports dir with safe name',()=>fixture(async(base,post,dir)=>{
 const r=await fetch(base+'/api/save?name=../../evil name.xlsx',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:'PK-data'});
 assert.equal(r.status,200);const {name}=await r.json();assert.equal(name,'evil-name.xlsx');assert.equal(await readFile(join(dir,name),'utf8'),'PK-data');
 assert.equal((await fetch(base+'/api/save?name=x.exe',{method:'POST',body:'x'})).status,400);
}));

test('password gate when ACCESS_PASSWORD is set',async()=>{
 process.env.ACCESS_PASSWORD='s3cret';
 try{await fixture(async(base,post)=>{
  assert.equal((await fetch(base+'/api/config')).status,200);
  assert.equal((await fetch(base+'/api/presets')).status,401);
  assert.equal((await fetch(base+'/api/presets',{headers:{'x-access-key':'s3cret'}})).status,200);
  assert.equal((await post('/api/search',{keyword:'x'},{'x-access-key':'nope'})).status,401);
 });}finally{delete process.env.ACCESS_PASSWORD;}
});

test('core functions are usable directly (Vercel handlers)',async()=>{
 assert.equal((await searchKeyword({keyword:'a',limit:1},client)).apps.length,1);
 assert.ok((await fetchDetails({packages:['second.app']},client)).apps['second.app'].description);
});

test('drive config exposed from env and drive.json',async()=>{
 const {loadDriveConfig}=await import('../server.mjs');const {config}=await import('../play-api.mjs');
 const {writeFile,mkdtemp}=await import('node:fs/promises');const d=await mkdtemp(join(tmpdir(),'drive-'));const f=join(d,'drive.json');
 await writeFile(f,JSON.stringify({googleClientId:'abc.apps.googleusercontent.com',googleApiKey:'k'}));
 try{assert.equal(config('local').googleClientId,null);assert.equal(await loadDriveConfig(f),true);const c=config('local');assert.equal(c.googleClientId,'abc.apps.googleusercontent.com');assert.equal(c.googleApiKey,'k');assert.equal(await loadDriveConfig(join(d,'none.json')),false);}
 finally{delete process.env.GOOGLE_CLIENT_ID;delete process.env.GOOGLE_API_KEY;await rm(d,{recursive:true,force:true});}
});
