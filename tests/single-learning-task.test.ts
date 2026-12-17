import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createServer} from 'vite';
import {Store,validateBackup} from '../server/store.ts';
import {studyRuntimeState} from '../server/study-execution.ts';
import {learningChoiceSummary} from '../shared/daily-learning-choice.ts';
import {currentActivity} from '../shared/game-plan.ts';
import {wordLearningProfiles} from '../shared/word-learning.ts';
import {createTestMode} from '../server/test-mode.ts';
import {createApp} from '../server/index.ts';

const off={configured:false,available:false,status:'fixture',detail:'隔离工程，不调用云'},status={speech:off,codex:off};
function fixture(){
  const dir=mkdtempSync(join(tmpdir(),'single-learning-task-'));let time=new Date('2026-11-17T02:00:00Z');const store=new Store(dir,()=>time);
  store.mutate(data=>{data.packs=[{id:'family',title:'工程隔离词书',enabled:true,createdAt:'2026-11-01T02:00:00Z'}];data.words=data.words.slice(0,10).map(word=>({...word,packId:'family',learningVersion:0}));data.activeLearningSessionId=null;});
  const ready=()=>store.read().words.map(word=>word.id);
  const request=()=>{const view=studyRuntimeState(store.read(),ready(),time,'child');return {version:1,mode:'child',purpose:'learn',action:'new',planId:view.plans.learn.planId,requestId:crypto.randomUUID()};};
  return {dir,store,ready,request,now:()=>time,nextDay(){time=new Date(time.getTime()+86400000);},close(){store.close();assert.ok(resolve(dir).startsWith(resolve(tmpdir())+sep));rmSync(dir,{recursive:true,force:true});}};
}

function verifyWord(store:Store,wordId:string){
  const test=store.createAssessment({mode:'full',wordIds:[wordId]});
  for(const item of test.items){
    const body=item.dimension==='look'?{action:'choose',selectedId:wordId}:{action:'judge',judgement:'correct'};
    store.assessmentAction(test.id,{itemId:item.id,...body});
  }
}

test('every new group size preserves the chosen words and every replaced group stays closed', () => {
  const f=fixture();
  try {
    f.store.enableSingleLearningTask();
    const ids=f.ready(), previous:string[]=[];
    for (let size=1; size<=ids.length; size++) {
      const chosen=[...ids.slice(size),...ids.slice(0,size)].slice(0,size);
      const stateBefore=f.store.read();
      const view=studyRuntimeState(stateBefore,ids,f.now(),'child');
      assert.deepEqual(f.store.read(),stateBefore);
      const body={...f.request(),planId:view.newLearning!.planId,packId:'family',wordIds:chosen};
      const result=f.store.startStudy(body,ids,'child');
      assert.deepEqual(f.store.startStudy(body,ids,'child'),result);
      const current=f.store.state(status).activeSession!;
      assert.deepEqual(current.wordIds,chosen);
      assert.equal(f.store.state(status).resumableSessions?.length,1);
      for(const sessionId of previous){
        assert.throws(()=>f.store.startSession(false,{}, {entry:'learn',mode:'resume',sessionId}));
      }
      assert.equal(f.store.read().activeLearningSessionId,current.id);
      previous.push(current.id);
    }
  } finally { f.close(); }
});

test('single task migration keeps current position and word facts, retiring only old pending tasks',()=>{
  const f=fixture();try{
    f.store.mutate(data=>{data.settings.dailyNewWords=3;});const ids=f.ready();
    const older=f.store.startSession(false,{}, {entry:'learn',mode:'relearn',wordIds:ids.slice(0,2)});
    f.store.mutate(data=>{data.sessions.find(row=>row.id===older.id)!.exposures=[{wordId:ids[0],learningVersion:0,introducedAt:'2026-11-16T02:00:00Z'}];});
    const current=f.store.startSession(false,{}, {entry:'learn',mode:'relearn',wordIds:ids.slice(2,4)}),before=f.store.read();
    const profiles=wordLearningProfiles(before,f.now()).map(row=>[row.wordId,row.encountered,row.abilities]);
    f.store.enableSingleLearningTask();const after=f.store.read();
    assert.equal(after.settings.dailyNewWords,5);assert.equal(after.learningTaskPolicy,1);assert.equal(after.activeLearningSessionId,current.id);
    assert.deepEqual(after.sessions.find(row=>row.id===current.id),before.sessions.find(row=>row.id===current.id));
    const {suspendedAt,endReason,replacementSessionId,...retired}=after.sessions.find(row=>row.id===older.id)!;
    assert.ok(suspendedAt);assert.equal(endReason,'replaced');assert.equal(replacementSessionId,current.id);assert.deepEqual(retired,before.sessions.find(row=>row.id===older.id));
    assert.deepEqual(after.words,before.words);assert.deepEqual(after.attempts,before.attempts);assert.deepEqual(after.progress,before.progress);assert.deepEqual(after.practiceRecordings,before.practiceRecordings);
    assert.deepEqual(wordLearningProfiles(after,f.now()).map(row=>[row.wordId,row.encountered,row.abilities]),profiles);
    assert.equal(f.store.state(status).resumableSessions?.length,1);assert.ok(validateBackup(f.store.exportBackup()));
    const once=f.store.exportBackup();f.store.enableSingleLearningTask();assert.deepEqual(f.store.exportBackup(),once);
  }finally{f.close();}
});

test('automatic new learning schedules five unseen words without old reservations or the legacy three-word time slice',()=>{
  const f=fixture();try{
    const ids=f.ready();f.store.mutate(data=>{data.sessions.push({id:'previous-word',wordIds:[ids[0]],completedWordIds:[ids[0]],startedAt:'2026-11-16T02:00:00Z',completedAt:'2026-11-16T02:00:00Z',rewardGranted:false,exposures:[{wordId:ids[0],learningVersion:0,introducedAt:'2026-11-16T02:00:00Z'}]});});
    f.store.enableSingleLearningTask();verifyWord(f.store,ids[0]);
    const view=studyRuntimeState(f.store.read(),ids,f.now(),'child');assert.equal(view.plans.learn.agenda.newWordCount,5);assert.ok(view.plans.learn.agenda.goals.every(goal=>goal.kind==='introduce'&&goal.wordId!==ids[0]));
    const body=f.request(),target=f.store.startStudy(body,ids,'child');assert.equal(target.kind,'learning');
    const current=f.store.state(status).activeSession!;assert.equal(current.wordIds.length,5);assert.ok(!current.wordIds.includes(ids[0]));assert.ok(current.tasks!.every(task=>task.mode==='new'));
    assert.deepEqual(f.store.startStudy(body,ids,'child'),target);assert.equal(f.store.state(status).resumableSessions?.length,1);
  }finally{f.close();}
});

test('a new task replaces the current task atomically; old resume, save and late activity cannot revive it',()=>{
  const f=fixture();try{
    f.store.enableSingleLearningTask();const body=f.request();f.store.startStudy(body,f.ready(),'child');const first=f.store.state(status).activeSession!,snapshot=structuredClone(first),activity=currentActivity(first)!;
    const view=studyRuntimeState(f.store.read(),f.ready(),f.now(),'child'),emptyBefore=f.store.exportBackup();
    assert.throws(()=>f.store.startSession(false,{}, {entry:'learn',mode:'relearn',wordIds:['missing']}));assert.deepEqual(f.store.exportBackup(),emptyBefore);
    const next=f.store.startSession(false,{}, {entry:'learn',mode:'relearn',wordIds:[f.ready()[0]]});assert.notEqual(next.id,first.id);assert.equal(f.store.state(status).resumableSessions?.length,1);
    const {suspendedAt,endReason,replacementSessionId,...original}=f.store.read().sessions.find(row=>row.id===first.id)!;assert.ok(suspendedAt);assert.equal(endReason,'replaced');assert.equal(replacementSessionId,next.id);assert.deepEqual(original,snapshot);
    assert.throws(()=>f.store.startStudy(body,f.ready(),'child'),/另一份进度/);
    assert.throws(()=>f.store.startSession(false,{}, {entry:'learn',mode:'resume',sessionId:first.id}));
    assert.throws(()=>f.store.startStudy({version:1,mode:'child',purpose:'learn',action:'resume',planId:view.plans.learn.planId,requestId:crypto.randomUUID(),sessionId:first.id,activityId:activity.id},f.ready(),'child'));
    assert.throws(()=>f.store.saveLearningPosition({sessionId:first.id,activityId:activity.id,planVersion:first.learningPolicy?.version??1,reason:'leave'}),error=>(error as {code?:string}).code==='SESSION_SAVE_INVALID');
    assert.throws(()=>f.store.activityEvent({sessionId:first.id,activityId:activity.id,action:'rules-seen'}));
    const backup=f.store.exportBackup();assert.ok(validateBackup(backup));f.store.restoreBackup(backup);assert.equal(f.store.state(status).activeSession?.id,next.id);assert.equal(f.store.state(status).resumableSessions?.length,1);
  }finally{f.close();}
});

test('temporary quantity changes only today; choosing a learned word manually remains allowed',()=>{
  const f=fixture();try{
    f.store.enableSingleLearningTask();const summary=learningChoiceSummary(f.store.read(),f.now());
    f.store.saveDailyLearningChoice({day:summary.day,revision:summary.revision,goal:8},f.ready());assert.equal(studyRuntimeState(f.store.read(),f.ready(),f.now(),'child').plans.learn.agenda.newWordCount,8);assert.equal(f.store.read().settings.dailyNewWords,5);
    f.nextDay();assert.equal(learningChoiceSummary(f.store.read(),f.now()).goal,5);
    const id=f.ready()[0];f.store.mutate(data=>{data.sessions.push({id:'seen',wordIds:[id],completedWordIds:[id],startedAt:'2026-11-16T02:00:00Z',completedAt:'2026-11-16T02:00:00Z',rewardGranted:false});});
    const manual=f.store.startSession(false,{}, {entry:'learn',mode:'relearn',wordIds:[id]});assert.deepEqual(manual.wordIds,[id]);assert.equal(manual.mode,'relearn');assert.equal(f.store.state(status).activeSession?.id,manual.id);
    const locked=studyRuntimeState(f.store.read(),f.ready(),f.now(),'child').plans.learn.agenda;
    assert.equal(locked.newWordCount,0);assert.ok(locked.goals.every(goal=>goal.wordId===id&&goal.kind==='check'));
    verifyWord(f.store,id);
    const bookOne=f.store.startSession(false,{}, {entry:'learn',mode:'relearn',packId:'family',wordIds:[f.ready()[1]]});const bookTwo=f.store.startSession(false,{}, {entry:'learn',mode:'relearn',packId:'family',wordIds:[f.ready()[2]]});assert.notEqual(bookTwo.id,bookOne.id);assert.deepEqual(bookTwo.wordIds,[f.ready()[2]]);assert.equal(f.store.state(status).resumableSessions?.length,1);
  }finally{f.close();}
});

test('test mode has its own one task and temporary quantity; it cannot replace the child task',async()=>{
  const f=fixture();f.store.enableSingleLearningTask();f.store.startStudy(f.request(),f.ready(),'child');const before=f.store.exportBackup(),manager=createTestMode(f.store,()=>true);
  try{const ctx=manager.require(manager.enter().token),ids=ctx.store.read().words.map(word=>word.id);ctx.store.startSession(false,{}, {entry:'learn',mode:'relearn',wordIds:ids.slice(0,2)});const second=ctx.store.startSession(false,{}, {entry:'learn',mode:'relearn',wordIds:ids.slice(2,4)});assert.equal(ctx.store.state(status).resumableSessions?.length,1);assert.equal(ctx.store.state(status).activeSession?.id,second.id);assert.deepEqual(f.store.exportBackup(),before);}finally{await manager.close();f.close();}
});

test('new word setup shows the stage choice and adjusts quantity inside the selected stage',async()=>{
  const f=fixture(),vite=await createServer({server:{middlewareMode:true,hmr:false},appType:'custom',logLevel:'silent'});try{
    f.store.enableSingleLearningTask();const state={...f.store.state(status),study:studyRuntimeState(f.store.read(),f.ready(),f.now(),'child')};
    const {StudyHub}=await vite.ssrLoadModule('/src/study-hub.tsx'),{NewLearningPacks,TodayNewWords}=await vite.ssrLoadModule('/src/today-new-words.tsx');
    const html=renderToStaticMarkup(createElement(StudyHub,{state,busy:false,onStudyStart(){},onHome(){},onSelect(){},onTest(){},onChoose(){},onSwitch(){}}));
    assert.match(html,/今天学新词/);assert.match(html,/<button[^>]*class="hub-start"[^>]*>开始新一组/);
    assert.doesNotMatch(html,/调整词量|查看或换词|继续之前|调整学习安排|去复习|家长课堂安排/);
    const plan=state.study.newLearning!;
    const packs=renderToStaticMarkup(createElement(NewLearningPacks,{plan,busy:false,onBack(){},onChoose(){}}));
    assert.match(packs,/今天学哪份词表？/);assert.match(packs,/工程隔离词书/);assert.doesNotMatch(packs,/调整词量|开始学习/);
    const {NewLearningSetup}=await vite.ssrLoadModule('/src/today-new-words.tsx');
    const setup=renderToStaticMarkup(createElement(NewLearningSetup,{plan,words:state.words,study:state.study,busy:false,onBack(){},onStart(){}}));
    assert.match(setup,/已学完.*未学完.*还没学/s);
    assert.equal(setup.match(/aria-haspopup="dialog"/g)?.length,3);
    assert.doesNotMatch(setup,/上次还差|<dialog|lesson-tile/);
    const preview=renderToStaticMarkup(createElement(TodayNewWords,{plan:plan.packs[0],words:state.words,busy:false,onBack(){},onStart(){}}));
    assert.match(preview,/调整词量/);assert.match(preview,/value="5" selected="">5 个新词/);
    assert.match(preview,/开始学习这 5 个词/);assert.match(preview,/换一个/);
    assert.equal(f.store.read().sessions.length,0);assert.equal(f.store.read().dailyLearningChoice,undefined);
  }finally{await vite.close();f.close();}
});

test('progress summaries keep exceptional steps separate and limit long read-only lists',async()=>{
  const vite=await createServer({server:{middlewareMode:true,hmr:false},appType:'custom',logLevel:'silent'});
  try{
    const {LessonSteps,LessonRounds}=await vite.ssrLoadModule('/src/lesson-record.tsx');
    const word={wordId:'w',mode:'new',complete:false,started:true,steps:[
      {step:'learn',status:'done'},{step:'listen',status:'done'},{step:'recognize',status:'covered'},
      {step:'recall',status:'skipped'},{step:'sound',status:'current'},{step:'read',status:'unavailable'},{step:'spell',status:'pending'}
    ]};
    const steps=renderToStaticMarkup(createElement(LessonSteps,{word}));
    assert.equal(steps.match(/<dt>完成<\/dt>/g)?.length,1);
    for(const text of ['认识','听音选图','已有记录','跳过','当前','设备不可用','待做'])assert.ok(steps.includes(text));
    const words=Array.from({length:17},(_,i)=>({...word,wordId:'word-'+i}));
    const rounds=[{id:'r',startedAt:'2026-11-17T02:00:00Z',ended:true,words}];
    const profiles=words.map(row=>({wordId:row.wordId,term:row.wordId}));
    const history=renderToStaticMarkup(createElement(LessonRounds,{rounds,profiles}));
    assert.match(history,/本轮单词分页/);
    assert.match(history,/word-7/);
    assert.doesNotMatch(history,/word-8|<details[^>]* open/);
    assert.equal(history.match(/lesson-round-word/g)?.length,8);
    assert.equal(history.match(/name="[^"]+"/g)?.length,8);
  }finally{await vite.close();}
});

test('an explicit stage start freezes only that pack, honors per-group quantity and leaves the daily goal intact',()=>{
  const f=fixture();try{
    const ids=f.ready(),at=f.now().toISOString();
    f.store.enableSingleLearningTask();
    f.store.mutate(data=>{
      data.packs.push(
        {id:'next',title:'Level 2',enabled:true,createdAt:at},
        {id:'hidden',title:'未交付',enabled:false,createdAt:at},
      );
      for(const word of data.words.slice(2,9))word.packId='next';
      data.words[9].packId='hidden';
      data.sessions.push({
        id:'stage-prior',wordIds:[ids[0]],completedWordIds:[ids[0]],startedAt:at,completedAt:at,rewardGranted:false,
        exposures:[{wordId:ids[0],learningVersion:0,introducedAt:at}],
      });
      data.settings.dailyNewWords=1;
    });
    const before=f.store.read(),plan=studyRuntimeState(before,ids,f.now(),'child').newLearning!;
    assert.equal(plan.emptyReason,'今日新词目标已完成');
    assert.deepEqual(plan.packs.map(pack=>[pack.packId,pack.wordIds,pack.candidateIds]),[
      ['family',[ids[1]],[ids[1]]],['next',[ids[2]],ids.slice(2,9)],
    ]);
    const body={...f.request(),planId:plan.planId,packId:'next',wordIds:[ids[4],ids[2],ids[5]]};
    assert.throws(()=>f.store.startStudy({...body,wordIds:[ids[4],ids[1]]},ids,'child'),/重新查看/);
    assert.throws(()=>f.store.startStudy({...body,packId:'hidden',wordIds:[ids[9]]},ids,'child'),/重新查看/);
    assert.deepEqual(f.store.read(),before);
    const target=f.store.startStudy(body,ids,'child');
    assert.equal(target.kind,'learning');
    const session=f.store.state(status).activeSession!;
    assert.deepEqual(session.wordIds,body.wordIds);
    assert.ok(session.activities!.every(activity=>activity.word.imageUrl===before.words.find(word=>word.id===activity.wordId)?.imageUrl));
    assert.equal(f.store.read().settings.dailyNewWords,1);
    assert.equal(f.store.read().dailyLearningChoice,undefined);
    assert.deepEqual(f.store.startStudy(body,ids,'child'),target);
    assert.throws(()=>f.store.startStudy({...body,packId:'family'},ids,'child'),/另一项安排/);
    assert.ok(validateBackup(f.store.exportBackup()));
  }finally{f.close();}
});

test('confirming a new group retires unfinished groups, lets interrupted words restart, and keeps the assessment history',()=>{
  const f=fixture();
  try{
    const ids=f.ready();
    f.store.enableSingleLearningTask();
    const original=f.store.startSession(false,{},{entry:'learn',mode:'recommended',requestId:crypto.randomUUID()});
    const activity=currentActivity(original)!;
    const interrupted=original.tasks!.find(task=>task.mode==='new')!.wordId;
    f.store.saveLearningPosition({sessionId:original.id,activityId:activity.id,planVersion:original.learningPolicy!.version,reason:'leave'});
    f.store.mutate(data=>{
      const current=data.sessions.find(row=>row.id===original.id)!;
      current.keepForResume=true;
      current.exposures!.push({wordId:interrupted,learningVersion:0,introducedAt:f.now().toISOString()});
      const intro={
        id:'prior-taught',wordIds:[ids[9]],completedWordIds:[ids[9]],startedAt:'2026-11-16T02:00:00Z',
        completedAt:'2026-11-16T02:00:00Z',rewardGranted:false,
      };
      data.sessions.unshift(intro,{
        id:'earlier-saved-group',wordIds:[ids[8]],completedWordIds:[],startedAt:'2026-11-16T02:00:00Z',
        rewardGranted:false,keepForResume:true,
      });
    });
    const snapshot=f.store.read(),view=studyRuntimeState(snapshot,ids,f.now(),'child');
    assert.equal(view.plans.learn.agenda.learningGroup?.mastered,0);
    assert.equal(view.plans.learn.agenda.newWordCount,0);
    const plan=view.newLearning!;
    assert.equal(plan.wordIds.length,4);
    assert.ok(!plan.candidateIds.includes(ids[9]));
    assert.ok(plan.candidateIds.includes(interrupted));
    assert.ok(!plan.wordIds.includes(interrupted));
    const wordIds=original.wordIds.slice(0,3);
    assert.ok(wordIds.includes(interrupted));
    const body={...f.request(),planId:plan.planId,packId:'family',wordIds};
    assert.throws(()=>f.store.startStudy({...body,wordIds:[ids[9]]},ids,'child'),/重新查看/);
    assert.throws(()=>f.store.startStudy({...f.request(),action:'resume',sessionId:'earlier-saved-group'},ids,'child'),/继续当前一组/);
    assert.deepEqual(f.store.read(),snapshot);
    const target=f.store.startStudy(body,ids,'child');
    assert.equal(target.kind,'learning');
    const active=f.store.state(status).activeSession!;
    assert.deepEqual(active.tasks!.filter(task=>task.mode==='new').map(task=>task.wordId),wordIds);
    assert.deepEqual(active.completedSteps,{});
    assert.equal(currentActivity(active)?.step,'learn');
    assert.deepEqual(f.store.startStudy(body,ids,'child'),target);
    assert.throws(()=>f.store.startStudy({...body,requestId:crypto.randomUUID()},ids,'child'),/学习安排已更新/);
    assert.deepEqual(f.store.state(status).resumableSessions?.map(session=>session.id),[active.id]);
    for(const id of [original.id,'earlier-saved-group']){
      const previous=f.store.read().sessions.find(row=>row.id===id)!;
      const {suspendedAt,endReason,replacementSessionId,...history}=previous;
      const {keepForResume,...expected}=snapshot.sessions.find(row=>row.id===id)!;
      assert.ok(suspendedAt);
      assert.equal(endReason,'replaced');
      assert.equal(replacementSessionId,active.id);
      assert.deepEqual(history,expected);
    }
    assert.ok(studyRuntimeState(f.store.read(),ids,f.now(),'child').newLearning!.candidateIds.includes(interrupted));
    assert.throws(()=>f.store.saveLearningPosition({sessionId:original.id,activityId:activity.id,planVersion:original.learningPolicy!.version,reason:'pause'}),/回到当前轮次/);
    assert.throws(()=>f.store.startStudy({...f.request(),action:'resume',sessionId:original.id,activityId:activity.id},ids,'child'),/继续当前一组/);
    const currentActivityId=currentActivity(active)?.id;
    assert.deepEqual(f.store.startStudy({...f.request(),action:'resume',sessionId:active.id,activityId:currentActivityId},ids,'child'),target);
    assert.equal(currentActivity(f.store.state(status).activeSession!)?.id,currentActivityId);
    assert.deepEqual(f.store.read().assessments,snapshot.assessments);
    assert.deepEqual(f.store.read().assessmentAttempts,snapshot.assessmentAttempts);
    assert.ok(validateBackup(f.store.exportBackup()));
  }finally{f.close();}
});

test('formal HTTP defaults to five, previews without writes and replaces the task only after explicit start',async()=>{
  const f=fixture(),folder=join(f.dir,'speech'),audio=join(folder,'engineering-cache.wav');mkdirSync(folder,{recursive:true});
  const wav=Buffer.alloc(32044);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVE',8);wav.write('fmt ',12);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(16000,24);wav.writeUInt32LE(32000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(32000,40);writeFileSync(audio,wav);
  const app=createApp({dataDir:f.dir,clock:f.now,integrations:{probeIntegrations:async()=>status,ttsStatus:()=>off,getCachedSpeech:async()=>audio,synthesizeSpeech:async()=>{throw Error('No cloud generation');}}});
  try{
    await new Promise<void>(done=>app.server.listen(0,'127.0.0.1',done));const base=`http://127.0.0.1:${(app.server.address() as {port:number}).port}`;
    const send=(path:string,body:unknown)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),before=app.store.exportBackup();
    const state=await(await fetch(base+'/api/state')).json();assert.equal(state.settings.dailyNewWords,5);assert.equal(state.learningTaskPolicy,1);assert.equal(state.study.plans.learn.agenda.newWordCount,5);assert.deepEqual(app.store.exportBackup(),before);
    const body={version:1,mode:'child',purpose:'learn',action:'new',requestId:crypto.randomUUID(),planId:state.study.plans.learn.planId};
    const start=await send('/api/study/start',body);assert.equal(start.status,200);const one=app.store.state(status).activeSession!;assert.equal(one.wordIds.length,5);
    const choice=learningChoiceSummary(app.store.read(),f.now());assert.equal((await send('/api/session/daily-choice',{day:choice.day,revision:choice.revision,goal:8})).status,200);assert.equal(app.store.state(status).activeSession?.id,one.id);
    const next=await(await fetch(base+'/api/state')).json();assert.equal(next.study.plans.learn.agenda.newWordCount,8);assert.equal((await send('/api/study/start',{...body,requestId:crypto.randomUUID(),planId:next.study.plans.learn.planId})).status,200);
    assert.equal(app.store.state(status).resumableSessions?.length,1);assert.equal(app.store.state(status).activeSession?.wordIds.length,8);assert.equal(app.store.read().sessions.find(row=>row.id===one.id)?.endReason,'replaced');assert.equal(app.store.read().charges.length,0);
  }finally{await app.close();f.close();}
});
