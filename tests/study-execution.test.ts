import {saveSystemJudgment} from '../server/challenge-state.ts';
import {isChoiceQuestion} from '../shared/assessment-meaning.ts';
import {createPracticeRecordings} from '../server/practice-recordings.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,sep} from 'node:path';
import {Store,validateBackup} from '../server/store.ts';
import {studyRuntimeState} from '../server/study-execution.ts';
import {currentActivity} from '../shared/game-plan.ts';
import type {StudyStartRequest,StudyTarget} from '../shared/study-execution.ts';
import {createApp} from '../server/index.ts';
import {rebuildAssessmentProgress} from '../server/assessments.ts';
import {pendingLearningCheckpoint} from '../shared/learning-policy.ts';
import {createChallengeManager} from '../server/challenges.ts';
import {assessmentCurrent} from '../shared/assessment.ts';

const initial=new Date('2026-11-16T04:00:00Z'),prior='2026-11-14T02:00:00Z';
function fixture(){const dir=mkdtempSync(join(tmpdir(),'study-executor-'));let time=initial.getTime();const store=new Store(dir,()=>new Date(time));store.mutate(data=>{data.packs=[{id:'engineering',title:'隔离工程词书',enabled:true,createdAt:prior}];data.words=data.words.slice(0,3).map(word=>({...word,packId:'engineering',assetStatus:'approved',learningVersion:0}));data.sessions=[];data.attempts=[];data.progress=[];data.assessments=[];data.assessmentAttempts=[];data.assessmentProgress=[];data.assessmentPractices=[];data.studyReceipts=[];data.activeLearningSessionId=null;});return {dir,store,now:()=>new Date(time),advance:(ms:number)=>{time+=ms;},ready:()=>store.read().words.map(word=>word.id),close(){store.close();const root=realpathSync(dir);assert.ok(root.startsWith(realpathSync(tmpdir())+sep));rmSync(root,{recursive:true,force:true});}};}
function request(f:ReturnType<typeof fixture>,purpose:'learn'|'review'='learn',extra:Partial<StudyStartRequest>={}):StudyStartRequest{const view=studyRuntimeState(f.store.read(),f.ready(),f.now(),'child');return {version:1,mode:'child',purpose,action:'new',planId:view.plans[purpose].planId,requestId:crypto.randomUUID(),...extra};}
function encountered(f:ReturnType<typeof fixture>){f.store.mutate(data=>{const ids=data.words.map(word=>word.id);data.sessions.push({id:'prior',wordIds:ids,completedWordIds:ids,startedAt:prior,completedAt:prior,rewardGranted:false,exposures:ids.map(wordId=>({wordId,learningVersion:0,introducedAt:prior}))});});}
function grades(f:ReturnType<typeof fixture>,result:'correct'|'incorrect'='correct',dimensions=['look','read','en-zh','zh-en']){f.store.mutate(data=>{const w=data.words[0],id=crypto.randomUUID(),at='2026-11-15T02:00:00Z';const items=dimensions.map(dimension=>({id:`${w.id}:${dimension}`,dimension:dimension as any,word:{id:w.id,term:w.term,meaning:w.meaning,imageUrl:w.imageUrl,learningVersion:0},choices:[],result:dimension==='look'?'unavailable' as const:result}));data.assessments!.push({id,wordIds:[w.id],mode:'recommended',items,startedAt:at,completedAt:at});for(const item of items)data.assessmentAttempts!.push({id:`${id}:${item.id}`,sessionId:id,itemId:item.id,wordId:w.id,learningVersion:0,dimension:item.dimension,result:item.result,source:item.dimension==='look'?'server':'parent',createdAt:at});rebuildAssessmentProgress(data);});}
function execute(f:ReturnType<typeof fixture>,body:StudyStartRequest){return f.store.startStudy(body as unknown as Record<string,unknown>,f.ready(),'child');}
const sessionFor=(f:ReturnType<typeof fixture>,target:StudyTarget)=>{assert.equal(target.kind,'learning');return f.store.read().sessions.find(row=>row.id===(target as {sessionId:string}).sessionId)!;};

test('RF07: preview is read-only and a committed new plan creates one finite session with original pictures',()=>{const f=fixture();try{const before=f.store.read();studyRuntimeState(before,f.ready(),f.now(),'child');assert.deepEqual(f.store.read(),before);const target=execute(f,request(f)),s=sessionFor(f,target);assert.ok(s.studyPlan);assert.ok(s.tasks!.every(task=>task.mode==='new'));assert.equal(s.wordIds.length,3);assert.ok(s.activities!.every(a=>a.word.imageUrl===before.words.find(w=>w.id===a.wordId)!.imageUrl));assert.equal(f.store.read().attempts.length,0);}finally{f.close();}});
test('RF07: retries return the saved artifact after source changes and survive restart and backup',()=>{const f=fixture();try{const body=request(f),one=execute(f,body),two=execute(f,body);assert.deepEqual(two,one);assert.equal(f.store.read().sessions.length,1);const backup=f.store.exportBackup();assert.ok(validateBackup(backup));f.store.restoreBackup(backup);assert.deepEqual(execute(f,body),one);assert.throws(()=>execute(f,{...body,action:'recommended'}),/另一项安排/);}finally{f.close();}});
test('RF07: an obsolete plan cannot silently select a different set of words',()=>{const f=fixture();try{const body=request(f);f.store.mutate(data=>{data.settings.dailyNewWords=1;});assert.throws(()=>execute(f,body),/安排已更新/);assert.equal(f.store.read().sessions.length,0);assert.equal(f.store.read().studyReceipts?.length,0);}finally{f.close();}});
test('RF07: execution mode cannot cross the child and engineering archives',()=>{const f=fixture();try{assert.throws(()=>execute(f,request(f,'learn',{mode:'test'})),/正确的学习入口/);assert.equal(f.store.read().sessions.length,0);}finally{f.close();}});
test('RF07: resume preserves frozen content and draft; an old cursor is rejected',()=>{const f=fixture();try{const target=execute(f,request(f)),s=sessionFor(f,target),a=currentActivity(s)!;f.store.saveLearningPosition({sessionId:s.id,activityId:a.id,planVersion:3,reason:'leave'});const old=f.store.read().sessions[0];const body=request(f,'learn',{action:'resume',sessionId:s.id,activityId:a.id});execute(f,body);const next=f.store.read().sessions[0];assert.deepEqual(next.activities,old.activities);assert.deepEqual(next.pauseState,old.pauseState);assert.deepEqual(next.completedSteps,old.completedSteps);assert.throws(()=>execute(f,request(f,'learn',{action:'resume',sessionId:s.id,activityId:'old-position'})),/当前题已变化/);}finally{f.close();}});
test('RF07: saving has an idempotent receipt and cannot overwrite a newer activity position',()=>{const f=fixture();try{const s=sessionFor(f,execute(f,request(f))),a=currentActivity(s)!,body={mode:'child',requestId:crypto.randomUUID(),sessionId:s.id,activityId:a.id,planVersion:3,reason:'leave'};f.store.saveStudyPosition(body,'child');const first=f.store.read();f.advance(1000);f.store.saveStudyPosition(body,'child');assert.deepEqual(f.store.read(),first);assert.throws(()=>f.store.saveStudyPosition({...body,activityId:'late'},'child'),/请求已变化/);}finally{f.close();}});
test('RF11: a scoped follow-up creates only the missing directions, without changing formal grades',()=>{const f=fixture();try{encountered(f);grades(f,'correct',['read']);const w=f.ready()[0],before=f.store.read().assessmentAttempts;const target=execute(f,request(f,'review',{action:'follow-up',wordIds:[w]}));assert.equal(target.kind,'assessment');if(target.kind!=='assessment')return;const test=f.store.read().assessments!.find(row=>row.id===target.assessmentId)!;assert.deepEqual(new Set(test.items.map(item=>item.dimension)),new Set(['look','en-zh','zh-en']));assert.deepEqual(f.store.read().assessmentAttempts,before);assert.ok(validateBackup(f.store.exportBackup()));}finally{f.close();}});
test('RF10: contextual targets route to teaching before their recording challenge',()=>{const f=fixture();try{f.store.mutate(data=>{data.words[0]={...data.words[0],term:'be',meaning:'是'};});encountered(f);const target=execute(f,request(f,'review',{action:'follow-up',wordIds:[f.ready()[0]]}));assert.equal(target.kind,'usage');assert.equal(f.store.read().assessments!.length,0);assert.equal(f.store.read().sentenceStudies?.length??0,0);}finally{f.close();}});
test('RF12: a weak reading direction creates only focused practice and leaves other evidence intact',()=>{const f=fixture();try{encountered(f);grades(f,'incorrect',['read']);const before=f.store.read().assessmentAttempts,target=execute(f,request(f,'review',{action:'follow-up',wordIds:[f.ready()[0]]})),s=sessionFor(f,target);assert.deepEqual(s.tasks!.map(task=>task.steps),[['practice-read']]);assert.deepEqual(f.store.read().assessmentAttempts,before);assert.equal(s.wordIds.length,1);}finally{f.close();}});
test('RF15: corrupted coverage cannot enter restored progress',()=>{const f=fixture();try{const s=sessionFor(f,execute(f,request(f))),bad=f.store.exportBackup();bad.data.sessions[0].studyPlan!.covered=[{activityId:s.activities![1].id,at:initial.toISOString(),evidenceIds:['invented']}];assert.throws(()=>validateBackup(bad),/覆盖证据/);}finally{f.close();}});
test('RF15: newer evidence retires future targets separately from actual completions and survives backup',()=>{
  const f=fixture();try{
    encountered(f);const word=f.store.read().words[0],assessment=f.store.createAssessment({mode:'full',wordIds:[word.id]});
    for(const item of assessment.items)f.store.assessmentAction(assessment.id,{itemId:item.id,action:item.dimension==='look'?'choose':'judge',...(item.dimension==='look'?{selectedId:word.id}:{judgement:'unconfirmed'})});
    const id='legacy-recommended',snapshot={id:word.id,term:word.term,meaning:word.meaning,imageUrl:word.imageUrl,learningVersion:0};
    f.store.mutate(data=>{data.sessions.push({id,mode:'recommended',entrySource:{entry:'review',kind:'recommended'},wordIds:[word.id],completedWordIds:[],startedAt:prior,rewardGranted:false,tasks:[{wordId:word.id,mode:'review',steps:['read','recognize']}],completedSteps:{},taskLimit:2,estimatedMinutes:1,goalVersion:1,activities:[{id:`${word.id}:read`,wordId:word.id,step:'read',word:snapshot,kind:'standard',choices:[]},{id:`${word.id}:recognize`,wordId:word.id,step:'recognize',word:snapshot,kind:'standard',choices:data.words.map(w=>({id:w.id,term:w.term,meaning:w.meaning,imageUrl:w.imageUrl,learningVersion:0}))}],activityStates:{}});data.activeLearningSessionId=id;});
    const before=f.store.read().sessions.find(s=>s.id===id)!;
    execute(f,request(f,'review',{action:'resume',sessionId:id,activityId:`${word.id}:read`}));
    let saved=f.store.read().sessions.find(s=>s.id===id)!;assert.deepEqual(saved.activities,before.activities);assert.deepEqual(saved.completedSteps,{});assert.equal(saved.studyPlan!.covered.length,1);assert.equal(saved.studyPlan!.covered[0].activityId,`${word.id}:recognize`);
    f.store.activityEvent({sessionId:id,planVersion:1,activityId:`${word.id}:read`,action:'skip'});f.store.activityEvent({sessionId:id,planVersion:1,activityId:`${word.id}:read`,action:'next'});
    saved=f.store.read().sessions.find(s=>s.id===id)!;assert.equal(currentActivity(saved),undefined);assert.deepEqual(saved.completedSteps![word.id],['read']);assert.deepEqual(saved.completedWordIds,[]);
    f.store.updateSession({sessionId:id,planVersion:1,complete:true});assert.ok(validateBackup(f.store.exportBackup()));
    assert.ok(!f.store.read().attempts.some(a=>a.sessionId===id&&a.step==='recognize'));
  }finally{f.close();}
});
test('RF11: a recording saved in an unsubmitted challenge resumes there rather than waiting for parent review',()=>{
  const f=fixture();try{encountered(f);const word=f.ready()[0],old=f.store.createAssessment({mode:'full',workflow:'recorded',wordIds:[word],cueVersion:2});f.store.mutate(data=>{const item=data.assessments!.find(s=>s.id===old.id)!.items[0];item.response={version:1,kind:'skipped',answeredAt:initial.toISOString()};});const view=studyRuntimeState(f.store.read(),f.ready(),f.now(),'child');assert.deepEqual(view.plans.review.agenda.waitingReviewWordIds,[]);const target=execute(f,request(f,'review',{action:'follow-up',wordIds:[word]}));assert.deepEqual(target,{kind:'assessment',assessmentId:old.id});assert.equal(f.store.read().assessments!.length,1);}finally{f.close();}
});
test('RF07: retries of an old start cannot activate a different current session or updated meaning',()=>{
  const f=fixture();try{const first=request(f);execute(f,first);execute(f,request(f));const active=f.store.read().activeLearningSessionId;assert.throws(()=>execute(f,first),/另一份进度/);assert.equal(f.store.read().activeLearningSessionId,active);const latest=request(f);const target=execute(f,latest);f.store.mutate(data=>{const id=(target.kind==='learning'?data.sessions.find(s=>s.id===target.sessionId)?.wordIds[0]:undefined);const word=data.words.find(w=>w.id===id);if(word)word.learningVersion=1;});assert.throws(()=>execute(f,latest),/素材或词义/);}finally{f.close();}
});
test('RF07: HTTP preview and start enforce rest, preserve saves, and reject test crossover',async()=>{const f=fixture();mkdirSync(join(f.dir,'speech'),{recursive:true});const clip=join(f.dir,'speech','cached.mp3');writeFileSync(clip,'ID3-engineering-cache');const offline={configured:false,available:false,status:'engineering',detail:'隔离替身，不调用云服务'};const app=createApp({dataDir:f.dir,clock:f.now,integrations:{probeIntegrations:async()=>({speech:offline,codex:offline}),getCachedSpeech:async()=>clip}});try{await new Promise<void>(resolve=>app.server.listen(0,'127.0.0.1',resolve));const base=`http://127.0.0.1:${(app.server.address() as {port:number}).port}`,send=(url:string,body:unknown)=>fetch(base+url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const before=app.store.read(),view=await (await fetch(base+'/api/study')).json() as any;assert.deepEqual(app.store.read(),before);const body={version:1,mode:'child',purpose:'learn',action:'new',requestId:crypto.randomUUID(),planId:view.plans.learn.planId};const response=await send('/api/study/start',body);assert.equal(response.status,200);const result=await response.json() as any,s=app.store.read().sessions.find(row=>row.id===result.target.sessionId)!,a=currentActivity(s)!;assert.equal((await send('/api/test/study/start',body)).status,403);for(let n=0;n<180;n++){app.store.screenTime.heartbeat('study-rest-test',true);f.advance(5000);}app.store.screenTime.heartbeat('study-rest-test',true);assert.equal((await send('/api/study/start',{...body,requestId:crypto.randomUUID()})).status,423);assert.equal((await send('/api/study/save',{mode:'child',requestId:crypto.randomUUID(),sessionId:s.id,activityId:a.id,planVersion:3,reason:'rest'})).status,200);assert.equal(app.store.read().attempts.length,0);}finally{await app.close();f.close();}});

function audibleWav(){const bytes=Buffer.alloc(32044);bytes.write('RIFF');bytes.writeUInt32LE(bytes.length-8,4);bytes.write('WAVEfmt ',8);bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22);bytes.writeUInt32LE(16000,24);bytes.writeUInt32LE(32000,28);bytes.writeUInt16LE(2,32);bytes.writeUInt16LE(16,34);bytes.write('data',36);bytes.writeUInt32LE(32000,40);for(let n=0;n<16000;n++)bytes.writeInt16LE(Math.round(Math.sin(n*2*Math.PI*220/16000)*6000),44+n*2);return bytes;}

test('new words wait for the current group, missed directions get practice and a focused recheck, and weak older words interleave',async()=>{
  const f=fixture();
  const noProvider=async()=>{throw Error('工程样例不调用外部服务');};
  const manager=createChallengeManager({store:f.store,dataDir:f.dir,imageAvailable:()=>true,services:{transcribe:noProvider,grade:noProvider}});
  try{
    const [oldId,groupId,newId]=f.ready();
    f.store.enableSingleLearningTask(false);
    f.store.mutate(data=>{
      data.settings.dailyNewWords=1;
      for(const [id,wordId,at] of [['older-group',oldId,prior],['current-group',groupId,'2026-11-15T01:00:00Z']]){
        data.sessions.push({id,entrySource:{entry:'learn',kind:'recommended'},wordIds:[wordId],completedWordIds:[wordId],startedAt:at,completedAt:at,rewardGranted:true,exposures:[{wordId,learningVersion:0,introducedAt:at}]});
      }
    });
    grades(f,'incorrect',['read']);
    const agenda=()=>studyRuntimeState(f.store.read(),f.ready(),f.now(),'child').plans.learn.agenda;
    const recommend=()=>execute(f,request(f,'learn',{action:'recommended'}));
    assert.deepEqual(agenda().learningGroup?.wordIds,[groupId]);
    assert.equal(agenda().newWordCount,0);
    assert.equal(execute(f,request(f)).kind,'empty');
    assert.throws(()=>f.store.startSession(true,{}, {mode:'relearn',entry:'learn',wordIds:[newId]}),/再开始下一组/);
    f.advance(86400000);
    assert.equal(agenda().newWordCount,0,'a fresh daily quota does not unlock the next group');

    const finishTest=(target:StudyTarget)=>{
      assert.equal(target.kind,'assessment');
      let assessment=f.store.read().assessments!.find(row=>row.id===target.assessmentId)!;
      assert.equal(agenda().learningGroup?.resumeAssessmentId,assessment.id);
      while(assessmentCurrent(assessment)){
        const item=assessmentCurrent(assessment)!;
        assessment=isChoiceQuestion(item)
          ?manager.respond(assessment.id,{itemId:item.id,expectedVersion:0,action:'choose',selectedId:item.word.id})
          :manager.upload(assessment.id,item.id,0,audibleWav(),item.dimension==='zh-en'?2:undefined);
      }
      return manager.submit(assessment.id);
    };
    const submitted=finishTest(recommend());
    assert.deepEqual(submitted.wordIds,[groupId]);
    assert.equal(submitted.items.length,4);
    assert.equal(agenda().learningGroup?.pending,1);
    assert.equal(agenda().learningGroup?.mastered,0);
    assert.equal(agenda().newWordCount,0);
    assert.equal(recommend().kind,'empty');
    // Feed controlled system verdicts into the planner to exercise both outcomes.
    const verify=(assessment:typeof submitted,read:'correct'|'incorrect')=>f.store.mutate(data=>{
      const round=data.assessments!.find(s=>s.id===assessment.id)!;
      assert.equal(round.oralScoring?.version,1);
      for(const item of round.items)if(!isChoiceQuestion(item))saveSystemJudgment(data,round,item,{result:item.dimension==='read'?read:'correct',engines:['sense','whisper']},f.now());
    });
    verify(submitted,'incorrect');

    f.advance(1000);
    const practice=sessionFor(f,recommend());
    assert.deepEqual(practice.tasks,[{wordId:groupId,mode:'review',steps:['practice-read']}]);
    const activity=currentActivity(practice)!;
    createPracticeRecordings(f.store).upload({sessionId:practice.id,activityId:activity.id,planVersion:3},crypto.randomUUID(),audibleWav());
    f.store.assessmentPractice({sessionId:practice.id,planVersion:3,wordId:groupId,learningVersion:0,dimension:'read',oralStatus:'recorded'});
    f.store.updateSession({sessionId:practice.id,planVersion:3,complete:true});
    assert.equal(agenda().learningGroup?.sessionId,'current-group');
    assert.equal(agenda().learningGroup?.mastered,0);
    f.advance(1000);
    const retry=finishTest(recommend());
    assert.deepEqual(retry.items.map(item=>item.dimension),['read']);
    verify(retry,'correct');
    assert.equal(agenda().learningGroup?.mastered,1);
    assert.equal(agenda().newWordCount,1);
    const next=sessionFor(f,execute(f,request(f)));
    assert.deepEqual(next.tasks?.map(task=>[task.wordId,task.mode]),[[newId,'new'],[oldId,'review']]);
    assert.equal(next.activities![0].wordId,newId);
    assert.equal(next.activities![0].step,'learn');
    const reviewIndex=next.activities!.findIndex(row=>row.wordId===oldId);
    assert.ok(reviewIndex>0&&reviewIndex<next.activities!.length-1);
    const backup=f.store.exportBackup();
    assert.ok(validateBackup(backup));
    f.store.restoreBackup(backup);
    assert.deepEqual(f.store.read().sessions.find(session=>session.id===next.id)?.activities,next.activities);
  }finally{await manager.close();f.close();}
});

test('RF12: saved focused oral practice leads to the missing formal check without same-day suppression',()=>{const f=fixture();try{encountered(f);grades(f,'incorrect',['read']);const word=f.ready()[0],target=execute(f,request(f,'review',{action:'follow-up',wordIds:[word]})),s=sessionFor(f,target),a=currentActivity(s)!;const audio=createPracticeRecordings(f.store);audio.upload({sessionId:s.id,activityId:a.id,planVersion:3},crypto.randomUUID(),audibleWav());f.store.assessmentPractice({sessionId:s.id,planVersion:3,wordId:word,learningVersion:0,dimension:'read',oralStatus:'recorded'});f.store.updateSession({sessionId:s.id,planVersion:3,complete:true});const next=execute(f,request(f,'review',{action:'follow-up',wordIds:[word]}));assert.equal(next.kind,'assessment');if(next.kind==='assessment')assert.deepEqual(f.store.read().assessments!.find(test=>test.id===next.assessmentId)!.items.map(item=>item.dimension),['read']);assert.equal(f.store.read().assessmentAttempts!.at(-1)!.result,'incorrect');assert.ok(validateBackup(f.store.exportBackup()));}finally{f.close();}});

test('RF07: authorized test mode executes the new API only in its own archive',async()=>{const f=fixture();mkdirSync(join(f.dir,'speech'),{recursive:true});const clip=join(f.dir,'speech','cached.mp3');writeFileSync(clip,'ID3-engineering');const off={configured:false,available:false,status:'fixture',detail:'no external services'};const app=createApp({dataDir:f.dir,clock:f.now,integrations:{probeIntegrations:async()=>({speech:off,codex:off}),getCachedSpeech:async()=>clip}});try{await new Promise<void>(done=>app.server.listen(0,'127.0.0.1',done));const base=`http://127.0.0.1:${(app.server.address() as any).port}`,send=(path:string,body:unknown,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});const gate=await (await send('/api/parent-gate',{pin:'684219'})).json() as any,token=await (await send('/api/test-mode',{}, {Authorization:`Bearer ${gate.assessmentGrant.token}`})).json() as any,headers={'x-playroom-test':token.token};const before=app.store.read(),view=await (await fetch(base+'/api/test/study',{headers})).json() as any;assert.equal(view.mode,'test');const response=await send('/api/test/study/start',{version:1,mode:'test',action:'new',purpose:'learn',planId:view.plans.learn.planId,requestId:crypto.randomUUID()},headers);assert.equal(response.status,200);assert.deepEqual(app.store.read(),before);const wrong=await send('/api/study/start',{version:1,mode:'test',action:'new',purpose:'learn',planId:view.plans.learn.planId,requestId:crypto.randomUUID()},headers);assert.equal(wrong.status,403);}finally{await app.close();f.close();}});

test('RF15: switching back the entry keeps committed progress and leaves the legacy API available',async()=>{const f=fixture();const target=execute(f,request(f));const before=f.store.read();const off={configured:false,available:false,status:'fixture',detail:'no cloud'};const app=createApp({dataDir:f.dir,clock:f.now,studyExecution:false,integrations:{probeIntegrations:async()=>({speech:off,codex:off}),getCachedSpeech:async()=>undefined}});try{await new Promise<void>(done=>app.server.listen(0,'127.0.0.1',done));const base=`http://127.0.0.1:${(app.server.address() as any).port}`,state=await (await fetch(base+'/api/state')).json() as any;assert.equal(state.study,undefined);assert.equal((await fetch(base+'/api/study')).status,409);assert.deepEqual(app.store.read(),before);assert.ok(target.kind==='learning'&&state.activeSession.id===target.sessionId);assert.ok(validateBackup(app.store.exportBackup()));}finally{await app.close();f.close();}});

test('RF15: a fully covered future queue finishes without a phantom checkpoint or invented attempts',()=>{const f=fixture();try{const target=execute(f,request(f)),s=sessionFor(f,target),a=currentActivity(s)!;encountered(f);f.store.mutate(data=>{for(const w of data.words)data.attempts.push({id:crypto.randomUUID(),sessionId:'prior',wordId:w.id,learningVersion:0,skill:'listen',step:'listen',correct:true,hinted:false,source:'click',createdAt:prior});});const formal=f.store.createAssessment({mode:'full',wordIds:f.ready()});for(const item of formal.items)f.store.assessmentAction(formal.id,{itemId:item.id,action:item.dimension==='look'?'choose':'judge',...(item.dimension==='look'?{selectedId:item.word.id}:{judgement:'correct'})});execute(f,request(f,'learn',{action:'resume',sessionId:s.id,activityId:a.id}));const before=f.store.read().attempts.length;f.store.updateSession({sessionId:s.id,planVersion:3,completedStep:{wordId:a.wordId,step:'learn'}});const active=f.store.read().sessions.find(row=>row.id===s.id)!;assert.equal(currentActivity(active),undefined);assert.equal(pendingLearningCheckpoint(active),undefined);assert.equal(f.store.read().attempts.length,before);f.store.updateSession({sessionId:s.id,planVersion:3,complete:true});assert.ok(validateBackup(f.store.exportBackup()));assert.deepEqual(f.store.read().sessions.find(row=>row.id===s.id)!.completedWordIds,[]);}finally{f.close();}});
