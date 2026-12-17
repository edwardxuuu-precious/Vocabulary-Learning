/** Read-only local benchmark. Only timings, counts and verdict categories leave memory. */
import { DatabaseSync } from 'node:sqlite';
import { resolve, join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { liveOralScoring } from '../server/live-oral-scoring.ts';
import { localAssessmentRuntime } from '../server/integrations/assessment-local.ts';
import type { AssessmentSession } from '../shared/contracts.ts';

const runtime = localAssessmentRuntime({evaluateFastEnglish:!process.argv.includes('--reference')});
if (!runtime) throw Error('本机识别模型尚未准备好。');
const dataDir = resolve(process.env.PLAYROOM_DATA_DIR ?? 'data');
const label = process.argv[2] ?? 'current';
if (!/^[\w-]{1,48}$/.test(label)) throw Error('无效报告名称。');
const db = new DatabaseSync(join(dataDir, 'playroom.sqlite'), { readOnly: true });
let sessions: AssessmentSession[];
try {
  const row = db.prepare('SELECT body FROM documents WHERE id=1').get() as {body:string};
  sessions = JSON.parse(row.body).assessments ?? [];
} finally { db.close(); }
type Timing = {round:number; item:number; first:boolean; elapsedMs:number; deadlineMs?:number; result:string; previous:string; queueDelayMs:number};
const times: Timing[] = [];
const sample=process.argv.find(v=>v.startsWith('--sample='))?.slice(9);
if(sample&&!/^\d+:\d+$/.test(sample))throw Error('无效的样本位置');
const counterexamples=process.argv.includes('--counterexamples');
const counterWords:Record<string,string>={at:'brown',ate:'black',black:'at',brown:'be',be:'brown',are:'brown',but:'black',came:'but',all:'black',am:'black'};
const rounds = sessions.filter(s => s.oralScoring && s.submittedAt);
const runner = liveOralScoring(dataDir, {runtime, dataDir});
try {
  for (const [roundIndex, round] of rounds.entries()) {
    const root = sessions.find(s => s.id === (round.oralScoring?.originalId ?? round.id))!;
    const ordered = round.items.filter(i => i.response).toSorted((a,b)=>a.response!.answeredAt.localeCompare(b.response!.answeredAt));
    const eligible = ordered.filter(i => (!counterexamples||i.dimension==='read'&&i.result==='correct'&&counterWords[i.word.term.toLowerCase()])&&i.response?.recording?.status === 'ready' && ['read','zh-en'].includes(i.dimension));
    if (!eligible.length) continue;
    const start = performance.now(), realStart = Date.parse(eligible[0].response!.answeredAt);
    const work: Promise<void>[] = [];
    for (const [index, item] of eligible.entries()) {
      if(sample&&sample!==(roundIndex+1)+':'+(index+1))continue;
      const recordedAt = Date.parse(item.response!.answeredAt);
      const schedule = sample||counterexamples?performance.now():start + recordedAt - realStart;
      await delay(Math.max(0, schedule - performance.now()));
      const next = ordered[ordered.indexOf(item)+1];
      const deadlineMs = next ? Date.parse(next.response!.answeredAt)-recordedAt : undefined;
      const sent = performance.now();
      const record = (result:string) => {
        times.push({round:roundIndex+1,item:index+1,first:roundIndex===0&&index===0,elapsedMs:Math.round(performance.now()-sent),deadlineMs,result,previous:item.result??'pending',queueDelayMs:Math.round(sent-schedule)});
      };
      if(counterexamples){
        const other=root.items.find(i=>i.word.term.toLowerCase()===counterWords[item.word.term.toLowerCase()]);
        if(!other)continue;
        const prompt={...item,word:other.word,id:'control-'+item.id};
        await runner.evaluate(round,root,prompt).then(out=>record(out.judgment.result),()=>record('error'));
      }else work.push(runner.evaluate(round,root,item).then(out=>record(out.judgment.result),()=>record('error')));
    }
    await Promise.all(work);
    runner.forget(round);
    console.log('已完成第 '+(roundIndex+1)+' 轮，累计 '+times.length+' 段。');
  }
} finally { await runner.close(); }
times.sort((a,b)=>a.round-b.round||a.item-b.item);
if (!times.length) throw Error('没有可复跑的本机原音。');
const windows = counterexamples?[]:times.filter(t => t.deadlineMs!==undefined);
const inTime=(t:Timing)=>t.elapsedMs+t.queueDelayMs<=t.deadlineMs!;
const sorted=times.map(r=>r.elapsedMs).sort((a,b)=>a-b);
const summary={counterexamples,falsePasses:counterexamples?times.filter(t=>t.result==='correct').length:undefined,recordings:times.length,next:windows.length,beforeNext:windows.filter(t=>inTime(t)&&t.result!=='error').length,
  conclusiveBeforeNext:windows.filter(t=>inTime(t)&&['correct','hinted','incorrect'].includes(t.result)).length,
  errors:times.filter(t=>t.result==='error').length,p50:sorted[Math.ceil(sorted.length*.5)-1],p95:sorted[Math.ceil(sorted.length*.95)-1],times};
const output=resolve('artifacts','approved-learning-quality');
mkdirSync(output,{recursive:true});
writeFileSync(join(output,'oral-'+label+'.json'),JSON.stringify(summary,null,2));
console.log(JSON.stringify({...summary,times:undefined}));
