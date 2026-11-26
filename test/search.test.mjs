import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchGooglePlay, validate } from '../search.mjs';
import { renderReport } from '../report.mjs';

test('search, detail merge, deduplication, missing fields, failure, order, report safety', async () => {
  const first = {appId:'com.example.first',title:'<script>alert(1)</script>',icon:'https://example.com/icon.png',score:4.5,free:true};
  const second = {appId:'com.example.second',title:'Second',score:0,free:false};
  const client = {
    async search(o) {assert.equal(o.term,'fitness');assert.equal(o.country,'vn');assert.equal(o.fullDetail,false);return [first,second,first];},
    async app(o) {if (o.appId===second.appId) throw new Error('blocked');return {...first,description:'Description',screenshots:['https://example.com/s.png','javascript:alert(1)'],headerImage:'https://example.com/banner.png',ratings:0,adSupported:false,updated:0};}
  };
  const data = await searchGooglePlay({keyword:' fitness ',country:'VN',lang:'vi',limit:3},client);
  assert.equal(data.total,2);assert.equal(data.detailsFetched,1);assert.equal(data.partialCount,1);
  const [a,b]=data.apps;assert.equal(a.rank,1);assert.equal(b.rank,2);assert.equal(a.description,'Description');assert.equal(a.ratingsCount,0);assert.equal(a.containsAds,false);assert.equal(a.screenshots.length,1);assert.match(a.link,/gl=vn/);assert.equal(b.rating,0);assert.equal(b.detailStatus,'partial');assert.equal(b.description,null);
  const report=renderReport(data);assert.ok(!report.includes('<script>'));assert.ok(report.includes('&lt;script&gt;'));assert.ok(report.includes('https://example.com/s.png'));
});
test('validation and error propagation', async () => {
  assert.throws(()=>validate({keyword:'',limit:20}));assert.throws(()=>validate({keyword:'x',limit:251}));assert.throws(()=>validate({keyword:'x',country:'usa'}));
  await assert.rejects(searchGooglePlay({keyword:'x'},{search:async()=>{throw new Error('network');}}),/network/);
});
test('empty search is not fabricated', async()=>{const d=await searchGooglePlay({keyword:'x'},{search:async()=>[]});assert.equal(d.total,0);assert.deepEqual(d.apps,[]);});

test('batch deduplicates globally, records ranks, searches each keyword once and fetches each app once',async()=>{
  const calls=[], detailCalls=[];
  const a={appId:'a',title:'A',icon:'https://example.com/a.png'};const b={appId:'b',title:'B'};const c={appId:'c',title:'C'};
  const client={async search(o){calls.push(o.term);return o.term==='sleep tracker'?[a,b,a]:[c,a];},async app(o){detailCalls.push(o.appId);return {appId:o.appId,description:'Details'};}};
  const d=await searchGooglePlay({keywords:[' sleep tracker ','SLEEP TRACKER','fasting tracker'],limitPerKeyword:3},client);
  assert.deepEqual(calls,['sleep tracker','fasting tracker']);assert.equal(d.total,3);assert.equal(d.uniqueTotal,3);assert.equal(d.totalMatches,4);assert.equal(d.duplicatesRemoved,1);assert.deepEqual(detailCalls.sort(),['a','b','c']);assert.deepEqual(d.apps.map(a=>a.packageName),['a','b','c']);assert.deepEqual(d.apps[0].matchedKeywords,['sleep tracker','fasting tracker']);assert.deepEqual(d.apps[0].keywordRanks,[{keyword:'sleep tracker',rank:1},{keyword:'fasting tracker',rank:2}]);assert.equal(d.keywordResults[1].matches[0].packageName,'c');assert.match(renderReport(d),/fasting tracker #2/);
});
test('one failed keyword preserves successful and empty results',async()=>{
  const d=await searchGooglePlay({keywords:['bad','good','empty'],fullDetail:false},{async search({term}){if(term==='bad')throw Error('network');return term==='good'?[{appId:'a',title:'A'}]:[];}});
  assert.equal(d.total,1);assert.equal(d.failedKeywords,1);assert.equal(d.keywordResults[0].status,'error');assert.equal(d.keywordResults[2].status,'ok');assert.equal(d.apps[0].detailStatus,'not_requested');assert.equal(d.partialCount,0);assert.equal(d.detailsFetched,0);
});
test('keep duplicates retains per-keyword rows but fetches details once',async()=>{
  let n=0;const d=await searchGooglePlay({keywords:['a','b'],removeDuplicates:false},{async search(){return [{appId:'one',title:'One'}]},async app(){n++;return {appId:'one'};}});
  assert.equal(n,1);assert.equal(d.total,2);assert.equal(d.uniqueTotal,1);assert.equal(d.duplicatesRemoved,0);assert.deepEqual(d.apps.map(a=>a.matchedKeyword),['a','b']);assert.deepEqual(d.apps.map(a=>a.rank),[1,2]);
});
test('batch input validation rejects ambiguous and invalid options',()=>{
  for(const input of [{keywords:[]},{keywords:['ok','']},{keywords:'x'},{keyword:'x',keywords:['y']},{keyword:'x',limit:1,limitPerKeyword:2},{keyword:'x',fullDetail:'false'},{keywords:Array(301).fill('x')}]) assert.throws(()=>validate(input));
});
