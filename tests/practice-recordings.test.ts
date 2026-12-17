import { finishGoalFixture } from './helpers/goal-steps.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, validateBackup } from '../server/store.ts';
import {createPracticeFeedback,practiceVerdict,practiceVerificationAudio} from '../server/practice-feedback.ts';
import {audioRange,speechParts} from '../server/assessment-answer-turn.ts';
import {closePracticeReading,practiceDictionary,practiceVariation} from '../server/practice-pronunciation.ts';
import type {SpeechObservation} from '../shared/system-assessment.ts';
import { createPracticeRecordings } from '../server/practice-recordings.ts';
import { createApp } from '../server/index.ts';
import { currentActivity } from '../shared/game-plan.ts';
import { oralActivity } from '../shared/oral-practice.ts';
import type { LearningActivity } from '../shared/contracts.ts';

function wav(seed=1,silent=false){const n=8000,b=Buffer.alloc(44+n*2);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(16000,24);b.writeUInt32LE(32000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(n*2,40);for(let i=0;i<n;i++)b.writeInt16LE(silent?0:Math.round(Math.sin(i*(.08+seed*.01))*5000),44+i*2);return b;}
function prepare(store:Store,kind:LearningActivity['kind']='portal'){store.enablePack('starter',true);store.startSession('random',kind==='standard'?{allowedKinds:[]}:{forcedKind:kind,allowedKinds:[kind]});for(let i=0;i<30;i++){const s=store.read().sessions.at(-1)!,a=currentActivity(s)!;if(!['recognize','read'].includes(a.step)&&a.kind===kind&&oralActivity(a)){if(kind==='missing')store.activityEvent({sessionId:s.id,activityId:a.id,action:'conceal'});return {sessionId:s.id,activityId:a.id};}if(finishGoalFixture(store,s,a))continue;if(a.kind!=='standard'){if(a.kind==='associate'&&a.step==='sound'){store.activityEvent({sessionId:s.id,activityId:a.id,action:'pick',selectedId:a.choices.find(w=>w.id!==a.wordId)!.id});store.activityEvent({sessionId:s.id,activityId:a.id,action:'compose'});store.activityEvent({sessionId:s.id,activityId:a.id,action:'finish'});}else store.activityEvent({sessionId:s.id,activityId:a.id,action:'skip'});store.activityEvent({sessionId:s.id,activityId:a.id,action:'next'});continue;}if(a.step!=='learn')store.attempt({sessionId:s.id,wordId:a.wordId,step:a.step,skill:a.step==='sound'?'listen':a.step,correct:false,hinted:true,practiceOnly:true,source:'click'});store.updateSession({completedStep:{wordId:a.wordId,step:a.step}});}throw Error('fixture');}
function fixture(){const dir=mkdtempSync(join(tmpdir(),'word-oral-'));let store=new Store(dir),manager=createPracticeRecordings(store);const target=prepare(store);return{dir,target,get store(){return store;},get manager(){return manager;},restart(){store.close();store=new Store(dir);manager=createPracticeRecordings(store);},close(){store.close();rmSync(dir,{recursive:true,force:true});}};}

test('speech prompts cover games and ordinary/assessment practice without requiring drawing or gestures to speak',()=>{
  for(const [kind,step] of [['portal','recall'],['missing','recall'],['associate','recall'],['think-choice','sound'],['standard','recall'],['standard','practice-zh-en'],['standard','practice-read']])assert.ok(oralActivity({kind,step} as LearningActivity));
  for(const [kind,step] of [['mimic','recall'],['quiz','recall'],['draw','listen'],['associate','sound'],['standard','listen'],['standard','practice-look']])assert.equal(oralActivity({kind,step} as LearningActivity),false);
});
test('saving three distinct takes persists across restart and retries once; never writes scores or completes a step',()=>{
  const f=fixture();try{const before=f.store.read(),ids=Array.from({length:3},()=>randomUUID());for(let i=0;i<3;i++){const rows=f.manager.upload(f.target,ids[i],wav(i));assert.equal(rows.length,i+1);assert.equal(rows.at(-1)!.round,i+1);assert.equal(rows.at(-1)!.mode,'recall');assert.equal(f.manager.upload(f.target,ids[i],wav(i)).length,i+1);}
    const after=f.store.read();for(const key of ['attempts','progress','sessions','charges'] as const)assert.deepEqual(after[key],before[key]);assert.throws(()=>f.manager.upload(f.target,randomUUID(),wav(4)),/三遍/);assert.throws(()=>f.manager.upload(f.target,ids[0],wav(6)),/已使用/);
    f.restart();assert.equal(f.manager.list(f.target).length,3);assert.deepEqual(f.manager.audio(ids[0],f.target),wav(0));
  }finally{f.close();}
});
test('reveal changes the saved provenance; stale targets, silent audio and traversal never become saved records',()=>{
  const f=fixture();try{assert.throws(()=>f.manager.upload({...f.target,activityId:'other'},randomUUID(),wav()),/变化/);assert.throws(()=>f.manager.upload(f.target,'../escape',wav()),/编号/);assert.throws(()=>f.manager.upload(f.target,randomUUID(),wav(1,true)),/没有听到/);assert.equal(f.manager.list(f.target).length,0);
    f.store.activityEvent({...f.target,action:'reveal'});const rows=f.manager.upload(f.target,randomUUID(),wav());assert.equal(rows[0].mode,'follow');f.store.activityEvent({...f.target,action:'skip'});f.store.activityEvent({...f.target,action:'next'});assert.throws(()=>f.manager.list(f.target),/变化/);assert.equal(f.manager.list().length,1);
  }finally{f.close();}
});
test('raw audio stays out of backup; metadata validates, restores missing, and tampered files cannot replay',()=>{
  const f=fixture();try{const id=randomUUID();f.manager.upload(f.target,id,wav());const backup=f.store.exportBackup();assert.equal(backup.files.some(file=>file.path.includes('practice-recordings')),false);assert.equal(validateBackup(backup).data.practiceRecordings?.length,1);
    const bad=structuredClone(backup);bad.data.practiceRecordings![0].sessionId='other';assert.throws(()=>validateBackup(bad),/录音记录/);const extra=structuredClone(backup);(extra.data.practiceRecordings![0] as any).raw='secret';assert.equal((validateBackup(extra).data.practiceRecordings![0] as any).raw,undefined);
    const file=join(f.dir,'practice-recordings',id+'.wav');writeFileSync(file,wav(9));assert.throws(()=>f.manager.audio(id),/已变化/);f.store.restoreBackup(backup);assert.equal(f.manager.list()[0].status,'missing');assert.throws(()=>f.manager.audio(id),/不可用/);const legacy=structuredClone(backup);delete legacy.data.practiceRecordings;f.store.restoreBackup(legacy);assert.equal(f.manager.list().length,0);
  }finally{f.close();}
});
test('HTTP child recording/replay is confined to current activity; history requires a parent grant and public media cannot expose audio',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'word-oral-api-'));const app=createApp({dataDir:dir,chatEnabled:false,integrations:{probeIntegrations:async()=>({speech:{configured:false,available:false,status:'test',detail:'test'},codex:{configured:false,available:false,status:'test',detail:'test'}})}});
  try{const target=prepare(app.store);await new Promise<void>(resolve=>app.server.listen(0,'127.0.0.1',resolve));const base=`http://127.0.0.1:${(app.server.address() as {port:number}).port}`,query=new URLSearchParams(target).toString(),id=randomUUID();
    const upload=(extra={})=>fetch(`${base}/api/practice-recordings?${query}&takeId=${id}`,{method:'POST',headers:{'Content-Type':'audio/wav',...extra},body:wav()});assert.equal((await upload({Origin:'https://other.example'})).status,403);assert.equal((await upload()).status,200);assert.equal((await upload()).status,200);
    assert.equal((await fetch(base+'/api/practice-recordings')).status,403);const response=await fetch(`${base}/api/practice-recordings/${id}/audio?${query}`);assert.equal(response.status,200);assert.deepEqual(Buffer.from(await response.arrayBuffer()),wav());assert.equal(response.headers.get('cache-control'),'no-store');assert.equal((await fetch(base+`/media/practice-recordings/${id}.wav`)).status,404);
    const unlocked=await(await fetch(base+'/api/parent-gate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pin:'284619'})})).json();const headers={Authorization:`Bearer ${unlocked.assessmentGrant.token}`};assert.equal((await(await fetch(base+'/api/practice-recordings',{headers})).json()).length,1);
    app.store.activityEvent({...target,action:'skip'});app.store.activityEvent({...target,action:'next'});assert.equal((await fetch(`${base}/api/practice-recordings/${id}/audio?${query}`)).status,409);assert.equal((await fetch(`${base}/api/practice-recordings/${id}/audio`,{headers})).status,200);
    assert.equal(app.store.read().charges.length,0);assert.equal(readFileSync(join(dir,'practice-recordings',id+'.wav')).length,wav().length);
  }finally{await app.close();rmSync(dir,{recursive:true,force:true});}
});

function readings(word:string):SpeechObservation[]{
  return [{engine:'sense',text:word,usable:true},{engine:'vosk',text:word,usable:true,confidence:.93}];
}

test('a hesitation cannot vote, override a real rival, or block two independent words',()=>{
  const [first,second]=readings('our');
  const filler={...second,text:'ah',confidence:1};
  const extra:SpeechObservation={engine:'whisper',text:'Hour!',usable:true};
  assert.equal(practiceVerdict('our',[first,filler]),'unclear');
  assert.equal(practiceVerdict('our',[first,filler,{...extra,usable:false}]),'unclear');
  assert.equal(practiceVerdict('our',[first,filler,first]),'unclear');
  assert.equal(practiceVerdict('our',[first,filler,extra]),'matched');
  for(const text of ['all','power','ah war']){
    assert.equal(practiceVerdict('our',[first,{...filler,text},extra]),'unclear');
    assert.equal(practiceVerdict('our',[first,{...filler,otherText:text,otherUsable:true},extra]),'unclear');
  }
});

test('practice verification isolates a short start burst but preserves restarts and pauses',()=>{
  const signal=wav().subarray(44);
  const recording=Buffer.concat([wav(0,true).subarray(0,44),Buffer.alloc(2000*32)]);
  recording.writeUInt32LE(recording.length-8,4);
  recording.writeUInt32LE(recording.length-44,40);
  signal.copy(recording,44,0,60*32);
  signal.copy(recording,44+1200*32,0,360*32);
  const original=Buffer.from(recording);
  const [edge,word]=speechParts(recording);
  const sample=audioRange(recording,{startMs:0,endMs:1760});
  assert.deepEqual(practiceVerificationAudio(recording,[edge,word],sample),
    audioRange(recording,{startMs:1000,endMs:1760}));
  assert.deepEqual(recording,original);
  for(const parts of [[],[word],[edge,word,word],[{...edge,startMs:20},word],
    [{...edge,endMs:140,voicedMs:140},word],[edge,{...word,startMs:420}],
    [edge,{...word,voicedMs:120}]]){
    assert.equal(practiceVerificationAudio(recording,parts,sample),sample);
  }
});

test('practice guidance distinguishes a match, a different word, and insufficient evidence',()=>{
  assert.equal(practiceVerdict('our',readings('Our.')),'matched');
  assert.equal(practiceVerdict('our',readings('all')),'different');
  assert.equal(practiceVerdict('be',readings('bee')),'matched');
  assert.equal(practiceVerdict('our',[readings('hour')[0],readings('our')[1]]),'matched');
  assert.equal(practiceVerdict('hour',[readings('hour')[0],readings('our')[1]]),'matched');
  assert.equal(practiceVerdict('our',[...readings('our'),{engine:'whisper',text:'all',usable:true}]),'unclear');
  const [first,second]=readings('all');
  assert.equal(practiceVerdict('our',[{...first,otherUsable:true,otherText:'our'},second]),'unclear');
  assert.equal(practiceVerdict('our',[first,first]),'unclear');
  assert.equal(practiceVerdict('our',[first,{...second,confidence:.78}]),'unclear');
  for(const text of ['um','I can run','ah'])assert.equal(practiceVerdict('our',readings(text)),'unclear');
  assert.equal(practiceVerdict('our',[]),'unclear');
});

test('a unanimous short word below the confirmation threshold only offers a listening cue',()=>{
  const [sense,other]=readings('book');
  const vosk={...other,confidence:.79};
  const weak:SpeechObservation={engine:'whisper',text:'Book!',usable:false};
  assert.equal(practiceVerdict('book',[sense,vosk,weak]),'close');
  assert.equal(practiceVerdict('book',[sense,other,weak]),'matched');
  assert.equal(practiceVerdict('look',[sense,vosk,weak]),'unclear');
  assert.equal(practiceVerdict('book',[sense,vosk,vosk]),'unclear');
  assert.equal(practiceVerdict('book',[sense,vosk,{...weak,text:'look'}]),'unclear');
  assert.equal(practiceVerdict('book',[sense,vosk,{...weak,otherUsable:true,otherText:'look'}]),'unclear');
  assert.equal(practiceVerdict('book',[sense,{...vosk,usable:false},weak]),'unclear');
  assert.equal(practiceVerdict('book',[sense,{...vosk,confidence:.4},weak]),'unclear');
});

test('a close pronunciation needs a complete consonant and stress pattern',()=>{
  const variation=(a:string,b:string)=>practiceVariation(a.split(' '),b.split(' '));
  assert.equal(variation('P L IY1 Z','P AH0 L IY1 S'),'cluster');
  assert.equal(variation('G R IY1 N','G AH0 R IY1 N'),'cluster');
  assert.equal(variation('P AE1 N','P EH1 N'),'vowel');
  for(const [a,b] of [
    ['P L IY1 Z','P IY1 Z'],['P L IY1 Z','P AH1 L IY0 S'],['P L IY1 Z','R AH0 L IY1 S'],
    ['R AE1 N','R EH1 D'],['R AE1 N','R EY1 N'],['R AE1 N','B R EH1 D'],
    ['AW1 ER0','AO1 L'],['AE1 N','EH1 N'],['B AE1 T ER0','B EH1 T ER0'],
    ['SH IY1 P','SH IH1 P'],['R AE1 N','R AE1 N'],
  ])assert.equal(variation(a,b),undefined);
});

test('a separated restart and a repeated near pronunciation can prompt an example without a pass',async()=>{
  const lookup=async (term:string)=>new Map([
    ['please',['P','L','IY1','Z']],['police',['P','AH0','L','IY1','S']],
    ['pan',['P','AE1','N']],['pen',['P','EH1','N']],
  ]).get(term);
  const first={startMs:0,endMs:180,voicedMs:140},last={startMs:970,endMs:1460,voicedMs:440};
  const full=[readings('please')[0],readings('the police')[1]];
  const tail=[readings('please')[0],readings('police')[1]];
  const weak={...readings('then')[1],usable:false,confidence:.46};
  const recheck=async()=>tail;
  assert.equal(practiceVerdict('please',full),'unclear');
  assert.equal(await closePracticeReading('please',full,[first,last],lookup,recheck),true);
  assert.equal(await closePracticeReading('please',full,[first,last],lookup,async()=>readings('police')),false);
  assert.equal(await closePracticeReading('please',full,[first,last],lookup,async()=>[]),false);
  assert.equal(await closePracticeReading('pan',[readings('pen')[0],weak],[last],lookup,async()=>[readings('pan')[0],weak]),true);
  for(const other of [readings('ten')[1],readings('pen')[1]]){
    assert.equal(await closePracticeReading('pan',[readings('pen')[0],weak],[last],lookup,async()=>[readings('pan')[0],other]),false);
  }
  const never=async()=>assert.fail('no alternative recognition expected');
  for(const parts of [[last],[{...first,endMs:500},last],[first,{...last,startMs:480}],[first,{...last,voicedMs:80}]]){
    assert.equal(await closePracticeReading('please',full,parts,lookup,never),false);
  }
  for(const rows of [readings('police'),[full[0],readings('not police')[1]],
    [full[0],readings('please police')[1]],[{...full[0],otherUsable:true,otherText:'peace'},full[1]],
    [...full,{engine:'whisper' as const,text:'leave',usable:true}]]){
    assert.equal(await closePracticeReading('please',rows,[first,last],lookup,never),false);
  }
  const missing=practiceDictionary(join(tmpdir(),randomUUID(),'missing-model'));
  assert.equal(await closePracticeReading('please',full,[first,last],missing,never),false);
});

test('private practice feedback never blocks upload, duplicates inference or changes a score',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'practice-feedback-'));
  let calls=0,finish!:(rows:SpeechObservation[])=>void;
  const app=createApp({dataDir:dir,chatEnabled:false,practiceListener:async()=>{
    calls++;
    return new Promise<SpeechObservation[]>(resolve=>{finish=resolve;});
  }});
  try{
    const target=prepare(app.store),before=structuredClone(app.store.read());
    const term=currentActivity(before.sessions.at(-1)!)!.word.term;
    await new Promise<void>(resolve=>app.server.listen(0,'127.0.0.1',resolve));
    const url='http://127.0.0.1:'+(app.server.address() as {port:number}).port+'/api/practice-recordings';
    const query=new URLSearchParams(target).toString(),id=randomUUID();
    const upload=()=>fetch(url+'?'+query+'&takeId='+id,{method:'POST',headers:{'Content-Type':'audio/wav'},body:wav()});
    const response=await upload();
    assert.equal(response.status,200);
    assert.equal((await response.json()).length,1);
    assert.equal((await upload()).status,200);
    assert.equal(calls,1);
    const result=url+'/'+id+'/feedback';
    assert.equal((await fetch(result)).status,403);
    assert.equal((await fetch(result+'?'+new URLSearchParams({...target,activityId:'another'}))).status,409);
    finish(readings(term));
    for(let i=0;i<2;i++){
      const view=await fetch(result+'?'+query);
      assert.equal(view.headers.get('cache-control'),'no-store');
      assert.deepEqual(await view.json(),{takeId:id,feedback:'matched'});
    }
    assert.equal(calls,1);
    const after=app.store.read();
    for(const key of ['sessions','attempts','progress','assessmentAttempts','assessments','charges','stickers'] as const)
      assert.deepEqual(after[key],before[key],key);
    assert.doesNotMatch(JSON.stringify(after.practiceRecordings),/feedback|transcript|observations|matched/);
    app.store.activityEvent({...target,action:'skip'});app.store.activityEvent({...target,action:'next'});
    assert.equal((await fetch(result+'?'+query)).status,409);
  }finally{await app.close();rmSync(dir,{recursive:true,force:true});}
});

test('a late answer cannot replace a new take or leak into a resumed activity',async()=>{
  const f=fixture();
  let release!:()=>void,calls=0;
  const slow=new Promise<void>(done=>{release=done;});
  const term=currentActivity(f.store.read().sessions.at(-1)!)!.word.term;
  const mic=createPracticeRecordings(f.store,createPracticeFeedback(undefined,async()=>{
    if(++calls===1){await slow;return readings('another');}
    return readings(term);
  }));
  try{
    const a=randomUUID(),b=randomUUID();
    mic.upload(f.target,a,wav(1));
    await Promise.resolve();
    const old=mic.feedback(f.target,a);
    mic.upload(f.target,b,wav(2));
    release();
    await assert.rejects(old,/这次录音/);
    assert.deepEqual(await mic.feedback(f.target,b),{takeId:b,feedback:'matched'});
    mic.upload(f.target,a,wav(1));
    assert.equal(calls,2);
    assert.equal((await mic.feedback(f.target,b)).feedback,'matched');
    f.restart();
    assert.equal((await f.manager.feedback(f.target,b)).feedback,'unavailable');
    assert.equal(calls,2);
  }finally{mic.close();f.close();}
});

test('cold recognition can finish warming after the display timeout and remain usable',async()=>{
  let release!:()=>void;
  const warm=new Promise<void>(done=>{release=done;});
  const coach=createPracticeFeedback(undefined,async()=>{await warm;return readings('out');},50);
  try{
    coach.start('one','out',wav());
    assert.equal(await coach.result('one'),'timeout');
    release();
    coach.start('two','out',wav());
    assert.equal(await coach.result('two'),'matched');
    assert.equal(coach.result('one'),undefined);
  }finally{release();coach.close();}
});

test('offline or failing practice recognition preserves the saved audio without guessing',async()=>{
  const f=fixture();
  const mic=createPracticeRecordings(f.store,createPracticeFeedback(undefined,async()=>{throw Error('offline');}));
  try{
    const id=randomUUID();
    mic.upload(f.target,id,wav());
    assert.equal((await mic.feedback(f.target,id)).feedback,'unavailable');
    assert.deepEqual(mic.audio(id,f.target),wav());
  }finally{mic.close();f.close();}
});

test('all speaking game families and ordinary follow-along accept a persistent take with correct snapshot and mode',()=>{
 for(const kind of ['portal','missing','think-choice','associate','standard'] as const){const dir=mkdtempSync(join(tmpdir(),'word-oral-kinds-')),store=new Store(dir);try{const target=prepare(store,kind),manager=createPracticeRecordings(store),row=manager.upload(target,randomUUID(),wav())[0];assert.equal(row.kind,kind);assert.equal(row.mode,kind==='standard'?'follow':'recall');assert.equal(row.word.id,currentActivity(store.read().sessions.at(-1)!)!.wordId);assert.equal(validateBackup(store.exportBackup()).data.practiceRecordings!.length,1);}finally{store.close();rmSync(dir,{recursive:true,force:true});}}
});
