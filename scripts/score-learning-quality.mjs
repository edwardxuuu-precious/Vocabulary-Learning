/** Produce feature scores from executable suites and measured interactions; missing evidence never earns points. */
import {run} from 'node:test';
import {basename,join,resolve} from 'node:path';
import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs';

const groups=[
 ['single-learning-task','study-execution','learning-choice'],
 ['approved-learning-quality','new-word-flow','study-agenda','review-continuity','word-introduction','memory-loop'],
 ['assessment-cues','sentence-study','frontend-pack-image-review'],
 ['challenges','buffered-audio','frontend-voice-buffer','frontend-voice-lifecycle','recall-demonstration'],
 ['assessment-answer-turn','auto-oral-preview','child-invariants'],
 ['assessments','learning-evidence','learning-followup','word-learning'],
 ['companion-unlocks','child-invariants','screen-time'],
 ['core-api']];
const dir=resolve('artifacts','approved-learning-quality');
const audioLabel=process.argv[2]??'conservative';
if(!/^[\w-]{1,48}$/.test(audioLabel))throw Error('无效回放报告名');
const read=file=>JSON.parse(readFileSync(join(dir,file),'utf8'));
const browser=read('browser.json'),oral=read('oral-'+audioLabel+'.json');
const desktop=existsSync(join(dir,'desktop.json'))?read('desktop.json'):undefined;
const agenda=existsSync(join(dir,'agenda.json'))?read('agenda.json'):undefined;
const controls=existsSync(join(dir,'oral-controls.json'))?read('oral-controls.json'):undefined;
const previous=read('oral-baseline.json');
const lost=previous.times.filter(t=>t.result==='correct'&&!oral.times.some(r=>r.round===t.round&&r.item===t.item&&r.result==='correct')).length;
const player=existsSync(join(dir,'companion-browser.log'))?readFileSync(join(dir,'companion-browser.log'),'utf8'):'';
const counts=new Map();
const all=[...new Set(groups.flat())].map(name=>resolve('tests',name+'.test.ts'));
for await(const event of run({files:all,execArgv:['--import','tsx'],concurrency:3})){
  if(!['test:pass','test:fail'].includes(event.type))continue;
  const r=event.data;if(!r.file||r.details?.type==='suite')continue;
  const key=basename(r.file,'.test.ts');const result=counts.get(key)??{pass:0,total:0,failures:[]};
  result.total++;if(event.type==='test:pass'&&!r.skip&&!r.todo)result.pass++;else result.failures.push(r.name);
  counts.set(key,result);
}
function p95(xs){return [...xs].sort((a,b)=>a-b)[Math.ceil(xs.length*.95)-1];}
const latencyBudget={1:500,2:500,3:500,4:1000,6:1000,7:1000,8:1500};
const timings=[...(browser.timings??[])];
for(const ms of agenda?.samples??[])timings.push({group:2,width:0,case:'完整今日学练安排',ms});
for(const match of player.matchAll(/(320|390|1280)px: frame ready (\d+) ms/g))
  timings.push({group:7,width:Number(match[1]),case:'应用内播放器就绪',ms:Number(match[2])});
function timingMeasures(id){
  const target=latencyBudget[id];
  if(!target)return [];
  const samples=timings.filter(row=>row.group===id);
  return [...new Set(samples.map(row=>row.case))].flatMap(name=>(id===2?[0]:[1280,390,320]).map(width=>{
    const ms=samples.filter(row=>row.case===name&&row.width===width).map(row=>row.ms);
    const inBudget=ms.filter(value=>value<=target).length;
    return {name,width,count:ms.length,targetMs:target,p95Ms:p95(ms),inBudget,ratio:ms.length?inBudget/ms.length:0};
  }));
}
const scores=groups.map((suites,index)=>{
  const id=index+1,local=suites.map(name=>counts.get(name));
  const views=browser.cases.filter(c=>c.group===id);
  if(id===7)for(const width of [1280,390,320]){
    for(const text of ['no external controls','three countdown renders'])
      views.push({group:id,width,passed:player.includes(width+'px: '+text)&&!player.includes('Traceback')});
  }
  const total=local.reduce((sum,c)=>sum+(c?.total??0),0)+views.length;
  const pass=local.reduce((sum,c)=>sum+(c?.pass??0),0)+views.filter(c=>c.passed).length;
  const widths=[1280,390,320];
  const fractions=widths.map(w=>views.filter(v=>v.width===w)).map(rows=>rows.length?rows.filter(v=>v.passed).length/rows.length:null);
  const budgets=[pass/total];
  if([1,3,6,8].includes(id))budgets.push(...fractions.map(p=>p??0));
  if(id===4)budgets.push(browser.readyMs.filter(v=>v<=1000).length/Math.max(1,browser.readyMs.length));
  if(id===8)budgets.push((desktop?.readyMs??[]).filter(ms=>ms<=1500).length/Math.max(1,desktop?.readyMs?.length??0));
  if(id===5)budgets.push(oral.beforeNext/Math.max(1,oral.next));
  const performance=timingMeasures(id);
  if(id!==5)budgets.push(...(performance.length?performance.map(m=>m.ratio):[0]));
  const score=Math.min(...budgets)*100;
  const verified=total>0&&(!views.length||browser.completed===true)&&local.every(Boolean)&&pass===total&&browser.pageErrors.length===0
    &&(id!==4||browser.readyMs.length>=20&&p95(browser.readyMs)<=1000)&&(id!==5||oral.errors===0&&controls?.recordings>0&&controls.errors===0&&controls.falsePasses===0&&lost===0);
  return {id,suites,total,pass,browserAssertions:views.length,performance,score:Math.round(score*100)/100,meets:verified&&score>90,
    byViewport:views.length?fractions:undefined,failures:local.flatMap(c=>c?.failures??['缺少测试结果'])};
});
const output={scores,desktop,referencePositivesLost:lost,negativeControls:controls?{recordings:controls.recordings,falsePasses:controls.falsePasses,errors:controls.errors}:undefined,uiSamples:browser.readyMs.length,uiP95:p95(browser.readyMs),oral:{recordings:oral.recordings,windows:oral.next,beforeNext:oral.beforeNext,conclusiveBeforeNext:oral.conclusiveBeforeNext,p50:oral.p50,p95:oral.p95}};
mkdirSync(dir,{recursive:true});writeFileSync(join(dir,'scores.json'),JSON.stringify(output,null,2));console.log(JSON.stringify(output));
if(scores.some(s=>!s.meets))process.exitCode=1;
