import { parseArgs } from 'node:util';
import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { searchGooglePlay } from './search.mjs';
import { renderReport } from './report.mjs';
import { writeExcel } from './excel.mjs';
const help = `Usage:
  node cli.mjs "sleep tracker" "home workout" --limit 10 --excel results.xlsx
  node cli.mjs --keywords-file examples/fitness-keywords.json --limit 5
  node cli.mjs --input-file examples/batch-input.json
  node cli.mjs --input '{"keywords":["sleep tracker","water reminder"]}'
Options: --country us --lang en --limit 20 --basic --keep-duplicates --excel FILE --url-only --screenshot-previews 3 --out JSON --html HTML
Default: results.xlsx. JSON/HTML are optional. Stdout contains an export summary.`;
try {
  const {values:v,positionals} = parseArgs({allowPositionals:true, options:{country:{type:'string'},lang:{type:'string'},limit:{type:'string'},out:{type:'string'},excel:{type:'string'},'url-only':{type:'boolean'},'screenshot-previews':{type:'string'},html:{type:'string'},input:{type:'string'},'input-file':{type:'string'},'keywords-file':{type:'string'},basic:{type:'boolean'},'keep-duplicates':{type:'boolean'},help:{type:'boolean',short:'h'}}});
  if(v.help) console.log(help);
  else {
    const excelPath=v.excel??'results.xlsx';
    if(!/\.xlsx$/i.test(excelPath)) throw new Error('--excel must end with .xlsx');
    const paths=[excelPath,v.out,v.html].filter(Boolean).map(p=>resolve(p));
    if(new Set(paths).size!==paths.length) throw new Error('Output paths must differ.');
    const previews=Number(v['screenshot-previews']??3);
    if(!Number.isInteger(previews)||previews<0||previews>10)throw Error('--screenshot-previews must be 0–10');
    let input;
    const jsonModes = [v.input,v['input-file']].filter(x=>x!==undefined);
    if(jsonModes.length){
      if(jsonModes.length>1 || positionals.length || v['keywords-file'] || v.country || v.lang || v.limit || v.basic || v['keep-duplicates']) throw new Error('Use one JSON input mode without keyword/market options.');
      input=JSON.parse(v.input ?? await readFile(v['input-file'],'utf8'));
    } else {
      if(v['keywords-file'] && positionals.length) throw new Error('Use positional keywords or --keywords-file, not both.');
      let keywords=positionals;
      if(v['keywords-file']) {
        const content=(await readFile(v['keywords-file'],'utf8')).replace(/^\uFEFF/,'');
        keywords=content.trimStart().startsWith('[')?JSON.parse(content):content.split(/\r?\n/).map(s=>s.trim()).filter(s=>s&&!s.startsWith('#'));
      }
      input={keywords,country:v.country,lang:v.lang,limitPerKeyword:v.limit===undefined?undefined:Number(v.limit),fullDetail:!v.basic,removeDuplicates:!v['keep-duplicates']};
    }
    const data=await searchGooglePlay(input);
    const json=JSON.stringify(data,null,2)+'\n';
    const save=async(p,content)=>{const file=resolve(p);await mkdir(dirname(file),{recursive:true});await writeFile(file,content,'utf8');console.error(`Saved: ${file}`);};
    if(v.out) await save(v.out,json);
    if(v.html) await save(v.html,renderReport(data));
    const exported=await writeExcel(data,excelPath,{embedImages:!v['url-only'],screenshotPreviews:previews});
    console.error(`Saved: ${exported.file}`);
    console.log(JSON.stringify({...exported,total:data.total,uniqueTotal:data.uniqueTotal,failedKeywords:data.failedKeywords,warnings:data.warnings},null,2));
  }
} catch(e){console.error(e instanceof Error?e.message:String(e));process.exitCode=1;}
