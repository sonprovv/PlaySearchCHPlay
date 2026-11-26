import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {listenAvailable,createApp} from '../server.mjs';
const close=s=>new Promise((resolve,reject)=>s.close(e=>e?reject(e):resolve()));
test('port conflict keeps existing server alive and starts web on a free port',async()=>{
 const occupied=createServer((req,res)=>res.end('other application'));
 const app=createApp();
 const original=await listenAvailable(occupied,0);
 try{
  const busy=[];const port=await listenAvailable(app,original,p=>busy.push(p));
  assert.notEqual(port,original);assert.deepEqual(busy,[original]);
  assert.equal(await (await fetch(`http://127.0.0.1:${original}`)).text(),'other application');
  assert.match(await (await fetch(`http://127.0.0.1:${port}`)).text(),/Play Research/);
 }finally{if(app.listening){app.closeAllConnections();await close(app);}occupied.closeAllConnections();await close(occupied);}
});
test('invalid port rejected',async()=>{await assert.rejects(listenAvailable(createApp(),-1),/PORT/);});
