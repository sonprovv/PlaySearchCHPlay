import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { validate, search_google_play } from './search.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
export function parseKeywordList(text) {
  const clean = text.replace(/^\uFEFF/, '').trim();
  return clean.startsWith('[') ? JSON.parse(clean) : clean.split(/\r?\n/).filter(line => !line.trimStart().startsWith('#')).flatMap(line => line.split(/[,;]+/)).map(s => s.trim()).filter(Boolean);
}
export async function runInteractive({ask, log=console.log, run=search_google_play, load=readFile}={}) {
  log('\n========== GOOGLE PLAY SEARCH ==========');
  log('1. Nhập keyword (phân cách bằng dấu phẩy)');
  log('2. Đọc danh sách từ keywords.txt');
  log('3. Dùng danh sách Fitness mẫu');
  log('0. Thoát');
  const mode=(await ask('Chọn [1]: ')).trim() || '1';
  if(mode==='0') return null;
  let keywords;
  if(mode==='1') keywords=parseKeywordList(await ask('Nhập keyword: '));
  else if(mode==='2') keywords=parseKeywordList(await load(resolve(root,'keywords.txt'),'utf8'));
  else if(mode==='3') keywords=parseKeywordList(await load(resolve(root,'examples/fitness-keywords.json'),'utf8'));
  else throw Error('Lựa chọn không hợp lệ.');
  const country=(await ask('Quốc gia [us]: ')).trim() || 'us';
  const lang=(await ask('Ngôn ngữ [en]: ')).trim() || 'en';
  const limit=Number((await ask('Số app mỗi keyword [10]: ')).trim() || '10');
  const images=(await ask('Nhúng icon và screenshot vào Excel? [Y/n]: ')).trim().toLowerCase();
  if(!['','y','yes','n','no'].includes(images)) throw Error('Chỉ nhập Y hoặc N.');
  const input=validate({keywords,country,lang,limitPerKeyword:limit});
  const file=resolve(root,'exports',`google-play-${new Date().toISOString().replace(/[:.]/g,'-')}-${randomUUID().slice(0,8)}.xlsx`);
  log(`\nĐang tìm ${input.keywords.length} keyword, tối đa ${limit} app/keyword. Không đóng cửa sổ khi đang chạy.`);
  const result=await run(input,{file,excelOptions:{embedImages:!['n','no'].includes(images),screenshotPreviews:3}});
  log(`\nHoàn tất! ${result.total} app. Keyword lỗi: ${result.failedKeywords}.`);
  if(result.warnings?.length) for(const warning of result.warnings) log(`Cảnh báo: ${warning}`);
  log(`Excel: ${result.file}`);
  return result;
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const rl=createInterface({input:stdin,output:stdout});
  try { await runInteractive({ask:q=>rl.question(q)}); }
  catch(e) { console.error('Lỗi:',e.message); process.exitCode=1; }
  finally { rl.close(); }
}
