import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {appRow,isGoogleImage,writeExcel} from '../excel.mjs';
import {searchGooglePlay,search_google_play} from '../search.mjs';

test('Excel rows preserve text, numeric zero, links, all keyword ranks and image counts',()=>{
 const row=appRow({name:'=HYPERLINK("bad")',link:'https://play.google.com/store/apps/details?id=x',rating:0,containsAds:false,matchedKeywords:['a','b'],keywordRanks:[{keyword:'a',rank:1},{keyword:'b',rank:3}],screenshots:['https://example.com/a'],description:'x'.repeat(40000)});
 assert.equal(row.name,'=HYPERLINK("bad")');assert.equal(typeof row.name,'string');assert.equal(row.rating,0);assert.equal(row.containsAds,'No');assert.equal(row.link.hyperlink,'https://play.google.com/store/apps/details?id=x');assert.equal(row.keywordRanks,'a: #1; b: #3');assert.equal(row.screenshotsCount,1);assert.equal(row.description.length,32767);assert.equal(appRow({link:'javascript:alert(1)'}).link,'javascript:alert(1)');
});
test('only HTTPS Google CDN hosts can be downloaded',()=>{
 for(const s of ['https://play-lh.googleusercontent.com/a','https://lh3.ggpht.com/a'])assert.equal(isGoogleImage(s),true);
 for(const s of ['http://play-lh.googleusercontent.com/a','https://googleusercontent.com.evil.test/a','https://evil.test/a','https://user@googleusercontent.com/a','https://googleusercontent.com:444/a','https://127.0.0.1/a'])assert.equal(isGoogleImage(s),false);
});
test('invalid output is rejected before loading libraries',async()=>{
 await assert.rejects(writeExcel({apps:[]},'bad.csv'),/\.xlsx/);await assert.rejects(writeExcel({apps:[]},'good.xlsx',{screenshotPreviews:11}),/0–10/);
});
const fixture={async search(){return [{appId:'example.a',title:'Example',icon:'https://play-lh.googleusercontent.com/icon',score:4.5}]},async app(){return {appId:'example.a',screenshots:['https://play-lh.googleusercontent.com/s1','https://play-lh.googleusercontent.com/s2'],description:'Test'}}};
test('actual Excel file: sheets, hyperlink, embedded PNG, fallback URL, tool call output',async t=>{
 let ExcelJS;try{ExcelJS=(await import('exceljs')).default;}catch(e){if(e.code==='ERR_MODULE_NOT_FOUND'){t.skip('Install npm dependencies to run Excel integration test');return;}throw e;}
 const dir=await mkdtemp(join(tmpdir(),'gplay-test-'));
 try {
  const imageLoader=async url=>{if(url.endsWith('/s2'))throw Error('fixture failure');return {data:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/H1sAAAAASUVORK5CYII=','base64'),info:{width:1,height:1}};};
  const file=join(dir,'test.xlsx');const out=await search_google_play({keywords:['a','b']},{client:fixture,file,excelOptions:{imageLoader,ExcelJS}});
  assert.equal(out.total,1);assert.equal(out.embeddedImages,2);assert.equal(out.imageFailures,1);assert.ok((await stat(file)).size>1000);
  const book=new ExcelJS.Workbook();await book.xlsx.readFile(file);assert.deepEqual(book.worksheets.map(s=>s.name),['Apps','Keywords','Screenshots','Summary']);assert.equal(book.getWorksheet('Apps').getCell('C2').value,'Example');assert.match(book.getWorksheet('Apps').getCell('D2').value.hyperlink,/example.a/);assert.equal(book.getWorksheet('Apps').getImages().length,1);assert.equal(book.getWorksheet('Screenshots').getImages().length,1);assert.match(book.getWorksheet('Screenshots').getCell('F3').value,/fixture failure/);
  const empty=await searchGooglePlay({keyword:'none'},{search:async()=>[]});await writeExcel(empty,join(dir,'empty.xlsx'),{embedImages:false,ExcelJS});
 }finally{await rm(dir,{recursive:true,force:true});}
});
