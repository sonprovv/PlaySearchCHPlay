import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseKeywordList, runInteractive } from '../interactive.mjs';
const askFrom = answers => async () => answers.shift();
test('parse keywords from pasted text and JSON',()=>{
  assert.deepEqual(parseKeywordList('\uFEFF# comment\r\nsleep tracker, home workout; yoga\n\nwater reminder'),['sleep tracker','home workout','yoga','water reminder']);
  assert.deepEqual(parseKeywordList('["one","two"]'),['one','two']);
});
test('interactive manual batch calls tool with validated defaults and xlsx path',async()=>{
  const out=await runInteractive({ask:askFrom(['1','sleep tracker, Sleep Tracker, home workout','','','','']),log:()=>{},run:async(input,options)=>{
    assert.deepEqual(input.keywords,['sleep tracker','home workout']);
    assert.equal(input.country,'us'); assert.equal(input.lang,'en'); assert.equal(input.limitPerKeyword,10);
    assert.equal(options.excelOptions.embedImages,true); assert.match(options.file,/exports[\\/].+\.xlsx$/);
    return {total:2,failedKeywords:0,file:options.file};
  }}); assert.equal(out.total,2);
});
test('interactive file mode and URL-only option',async()=>{
 await runInteractive({ask:askFrom(['2','vn','vi','5','n']),log:()=>{},load:async path=>{assert.match(path,/keywords\.txt$/); return 'app one\napp two';},run:async(input,options)=>{assert.deepEqual(input.keywords,['app one','app two']);assert.equal(input.country,'vn');assert.equal(options.excelOptions.embedImages,false);return {total:0,failedKeywords:0,file:options.file};}});
});
test('interactive exits or rejects invalid input without calling tool',async()=>{
 const run=()=>assert.fail('unexpected call');
 assert.equal(await runInteractive({ask:askFrom(['0']),log:()=>{},run}),null);
 await assert.rejects(runInteractive({ask:askFrom(['1','yoga','us','en','0','y']),log:()=>{},run}),/limitPerKeyword/);
});
