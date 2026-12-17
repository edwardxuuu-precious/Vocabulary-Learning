/** Replay the historical Node regression assertions under generated runtime contexts. */
import {mkdtempSync,lstatSync,symlinkSync,readdirSync,readFileSync,writeFileSync,mkdirSync,openSync,closeSync,existsSync,rmSync,unlinkSync} from 'node:fs';
import {join,resolve,dirname,basename} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const raw=process.argv.slice(2);
if(raw.some(arg=>!/^--seed=\d{1,10}$/.test(arg))||raw.length>1)throw Error('支持 --seed=无符号整数');
const seed=Number(raw[0]?.slice(7)??20261208)>>>0;
const copy=mkdtempSync(join(tmpdir(),'word-playroom-properties-'));
const report=join(root,'artifacts','historical-properties',String(seed));
mkdirSync(report,{recursive:true});
function cleanupSnapshot(){
  if(dirname(copy)!==tmpdir()||!basename(copy).startsWith('word-playroom-properties-'))throw Error('无效快照目录');
  const modules=join(copy,'node_modules');
  if(existsSync(modules)&&lstatSync(modules).isSymbolicLink())unlinkSync(modules);
  rmSync(copy,{recursive:true,force:true});
}
process.on('exit',cleanupSnapshot);
function copySource(from,to){
  const info=lstatSync(from);
  if(info.isDirectory()){
    mkdirSync(to,{recursive:true});
    for(const name of readdirSync(from))copySource(join(from,name),join(to,name));
  }else if(info.isFile())writeFileSync(to,readFileSync(from));
}
for(const name of ['src','shared','server','scripts','tests','public','docs','index.html','package.json','package-lock.json','README.md','AGENTS.md','tsconfig.json','vite.config.ts','.gitignore','.env.example','启动单词游乐园.cmd','停止单词游乐园.cmd']){
  if(existsSync(join(root,name)))copySource(join(root,name),join(copy,name));
}
symlinkSync(resolve(root,'node_modules'),join(copy,'node_modules'),process.platform==='win32'?'junction':'dir');
const preload=join(copy,'generated-random.mjs');
writeFileSync(preload,'let state=Number(process.env.PLAYROOM_PROPERTY_SEED)>>>0;\nMath.random=()=>{state=(Math.imul(1664525,state)+1013904223)>>>0;return state/4294967296;};\n');
const files=readdirSync(join(copy,'tests')).filter(file=>file.endsWith('.test.ts')).sort().map(file=>'tests/'+file);
const results=[];
const cases=new Map();
for(const [i,tz] of ['Asia/Shanghai','UTC','America/Los_Angeles','baseline'].entries()){
  const scenario=(seed+Math.imul(1013904223,i))>>>0;
  const log=join(report,'case-'+i+'.tap');
  const fd=openSync(log,'w');
  console.log('运行 '+tz+' · seed '+scenario+' · '+files.length+' 份回归文件');
  let run;
  const baseline=tz==='baseline';
  const env=baseline?{...process.env,NODE_OPTIONS:((process.env.NODE_OPTIONS||'')+' --test-reporter=tap').trim()}:{...process.env,TZ:tz,PLAYROOM_PROPERTY_SEED:String(scenario)};
  for(const key of Object.keys(env))if(/(?:API_KEY|SPEECH_KEY|ACCESS_TOKEN|AUTH_TOKEN|CLIENT_SECRET)$/i.test(key))delete env[key];
  const seededArgs=['--import','tsx','--import',pathToFileURL(preload).href,'--test','--test-reporter=tap','--test-concurrency=6',...files];
  const baselineArgs=process.env.npm_execpath?[process.env.npm_execpath,'test']:['--import','tsx','--test','--test-reporter=tap',...files];
  try{run=spawnSync(process.execPath,baseline?baselineArgs:seededArgs,{cwd:copy,env,stdio:['ignore',fd,fd]});}finally{closeSync(fd);}
  const tap=readFileSync(log,'utf8');
  const counts=Object.fromEntries([...tap.matchAll(/^# (tests|pass|fail|skipped|cancelled) (\d+)/gm)].map(([,key,count])=>[key,Number(count)]));
  // Keep a property per named historical assertion. Equal suite totals can hide a lost case.
  for(const match of tap.matchAll(/^(not ok|ok) \d+ - ([^\r\n]+)$/gm)){
    const name=match[2].replace(/ # (SKIP|TODO).*$/,'');
    const row=cases.get(name)??{name,pass:[0,0,0,0],other:[0,0,0,0]};
    const passed=match[1]==='ok'&&!/ # (SKIP|TODO)/.test(match[2]);
    row[passed?'pass':'other'][i]++;
    cases.set(name,row);
  }
  const failed=[...tap.matchAll(/^not ok \d+ - (.+)$/gm)].map(m=>m[1]);
  const ok=run.status===0&&counts.tests>0&&counts.pass===counts.tests;
  results.push({seed:scenario,tz,counts,failed,ok});
  console.log(JSON.stringify(results.at(-1)));
}
const perAssertion=[...cases.values()].sort((a,b)=>a.name.localeCompare(b.name)).map(row=>({
  ...row,holds:row.pass[3]>0&&row.pass.every(count=>count===row.pass[3])&&row.other.every(count=>count===0),
}));
writeFileSync(join(report,'assertion-properties.json'),JSON.stringify(perAssertion,null,2));
const namedInstances=perAssertion.reduce((n,row)=>n+row.pass[3],0);
const complete=namedInstances>0&&namedInstances===results[3].counts.tests&&perAssertion.every(row=>row.holds);
writeFileSync(join(report,'summary.json'),JSON.stringify({seed,files,results,namedInstances,complete},null,2));
console.log('每条历史断言在全部上下文出现且通过：'+namedInstances+'；核对结果 '+complete);
if(!complete||results.some(row=>!row.ok))process.exitCode=1;
