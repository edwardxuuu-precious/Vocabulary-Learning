/** Benchmark the actual planner against a read-only local profile. Persist timings and counts only. */
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {buildStudyAgenda} from '../shared/study-agenda.ts';
import type {LearningData} from '../shared/learning.ts';

const dataDir=resolve(process.env.PLAYROOM_DATA_DIR??'data');
const db=new DatabaseSync(join(dataDir,'playroom.sqlite'),{readOnly:true});
let data:LearningData;
try{
  const row=db.prepare('SELECT body FROM documents WHERE id=1').get() as {body:string};
  data=JSON.parse(row.body);
}finally{db.close();}
const now=new Date();
const samples:number[]=[];
for(let iteration=0;iteration<32;iteration++){
  const start=performance.now();
  const agenda=buildStudyAgenda(data,{now,purpose:'today'});
  samples.push(performance.now()-start);
  if(!Array.isArray(agenda.goals)||!agenda.day)throw Error('调度未返回完整计划。');
}
const result={samples,wordCount:data.words.length,firstMs:samples[0]};
const folder=resolve('artifacts','approved-learning-quality');
mkdirSync(folder,{recursive:true});
writeFileSync(join(folder,'agenda.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify({words:result.wordCount,samples:samples.length,firstMs:samples[0],p95:[...samples].sort((a,b)=>a-b)[Math.ceil(samples.length*.95)-1]}));
