import {adoptPendingSystemRounds} from '../server/assessments.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/index.ts';
import { Store, validateBackup } from '../server/store.ts';
import { createChallengeManager, validateChallengeWav, type ChallengeServices } from '../server/challenges.ts';
import { challenge, enableSystemAssessment,reviewChallenge, saveChallengeResponse, saveSystemJudgment, submitChallenge } from '../server/challenge-state.ts';
import {assessmentCue,validAssessmentCue} from '../shared/assessment-cues.ts';
import { assessmentCurrent, dueAssessmentProgress } from '../shared/assessment.ts';
import {isMeaningChoice,meaningChoices} from '../shared/assessment-meaning.ts';
import {startSystemAssessmentRetry} from '../server/challenge-state.ts';
import {prepareRetrySentenceChoices} from '../server/assessments.ts';
import {isSentenceChoice} from '../shared/assessment-meaning.ts';
import { dailyLearningPlan } from '../shared/learning.ts';
import { childGrowth } from '../shared/growth.ts';
import { createAssessmentStt, estimateAssessmentStt } from '../server/integrations/assessment-stt.ts';
import { createAssessmentGrader, type GradingAnswer } from '../server/integrations/assessment-grader.ts';
import { annotateLocalAnswer,judgeSystemOralAnswer } from '../server/assessment-annotation.ts';
import type { AssessmentSession, IntegrationStatus } from '../shared/contracts.ts';
import {systemAssessmentProgress} from '../shared/system-assessment.ts';
import type { DialogueTransport } from '../server/integrations/dialogue.ts';

const DAY = 86400000;
const unavailable = { configured: false, available: false, status: 'test_disabled', detail: '测试替身，无外部请求' };
const statuses: IntegrationStatus = { speech: unavailable, codex: unavailable };
export function syntheticWav(seed = 1, seconds = .3) {
  const count = Math.floor(seconds * 16000), audio = Buffer.alloc(44 + count * 2);
  audio.write('RIFF'); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8); audio.writeUInt32LE(16, 16); audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22); audio.writeUInt32LE(16000, 24); audio.writeUInt32LE(32000, 28); audio.writeUInt16LE(2, 32); audio.writeUInt16LE(16, 34); audio.write('data', 36); audio.writeUInt32LE(count * 2, 40);
  for (let index = 0; index < count; index++) audio.writeInt16LE(Math.round(Math.sin(index * (.05 + seed * .001)) * 3000), 44 + index * 2);
  return audio;
}
function fixture(count = 6) {
  const dir = mkdtempSync(path.join(tmpdir(), 'word-challenge-')); let now = new Date('2026-10-17T04:00:00Z');
  const store = new Store(dir, () => now); store.enablePack('starter', true);
  const ids = store.read().words.slice(0, count).map(word => word.id);
  store.mutate(data => { data.sessions.push({ id: 'lesson', wordIds: ids, completedWordIds: ids, startedAt: now.toISOString(), completedAt: now.toISOString(), rewardGranted: true }); data.attempts.push(...ids.map(wordId => ({ id: wordId, sessionId: 'lesson', wordId, learningVersion: 0, skill: 'listen' as const, correct: true, hinted: false, source: 'click' as const, createdAt: now.toISOString() }))); });
  return { dir, store, ids, now: () => now, advance: (days = 1) => { now = new Date(now.getTime() + days * DAY); }, dispose: () => { store.close(); assert.ok(dir.startsWith(path.join(tmpdir(), 'word-challenge-'))); rmSync(dir, { recursive: true, force: true }); } };
}
function fill(f: ReturnType<typeof fixture>, manager: ReturnType<typeof createChallengeManager>, ids = f.ids.slice(0, 1)) {
  let session = f.store.createAssessment({ wordIds: ids, workflow: 'recorded' });
  while (assessmentCurrent(session)) {
    const item = assessmentCurrent(session)!;
    session = item.dimension === 'look' ? manager.respond(session.id, { itemId: item.id, expectedVersion: 0, action: 'choose', selectedId: item.word.id }) : manager.upload(session.id, item.id, 0, syntheticWav());
  }
  return session;
}
const reviewRows = (session: AssessmentSession, result = 'correct') => ({ items: session.items.filter(item => item.dimension !== 'look').map(item => ({ itemId: item.id, responseVersion: item.response!.version, proposalVersion: item.proposal?.version ?? 0, reviewVersion: item.reviews?.length ?? 0, result })) });

test('Chinese meaning distractors exclude duplicate meanings, synonyms and other senses of the same English word',()=>{
  const word=(term:string,meaning:string)=>({id:term+meaning,term,meaning});
  const target=word('are','是'), black=word('black','黑色'), brown=word('brown','棕色');
  assert.deepEqual(meaningChoices(target,[word('am','是'),word('be','是的'),black,word('dark','黑色的'),brown]),[target,black,brown]);
  const light=word('light','轻的');
  assert.deepEqual(meaningChoices(light,[word('light','灯'),word('lamp','灯'),black]),[light,black]);
  assert.deepEqual(meaningChoices(target,[word('am','是')]),[]);
});

test('meaning-only retry preserves old oral evidence, grades frozen selections once, and restores the new results',async()=>{
  const f=fixture(4),manager=createChallengeManager({store:f.store,dataDir:f.dir,imageAvailable:()=>true});
  try{
    const old=fill(f,manager,f.ids.slice(0,3));
    await manager.close();
    const original=f.store.mutate(data=>{
      const session=submitChallenge(data,old.id,f.now(),()=>true);
      session.job!.status='review';
      enableSystemAssessment(data,old.id);
      for(const item of session.items)if(item.dimension!=='look')saveSystemJudgment(data,session,item,
        {result:'unconfirmed',engines:[]},f.now());
      session.job!.status='review';
      return session;
    });
    const retry=()=>f.store.mutate(data=>startSystemAssessmentRetry(data,old.id,f.now(),true));
    const session=retry();
    assert.equal(retry().id,session.id);
    assert.equal(session.items.length,3);
    assert.ok(session.items.every(item=>isMeaningChoice(item)&&item.choices.length===3));
    for(const [index,item] of session.items.entries()){
      const send=(action:string,extra={})=>manager.respond(session.id,{itemId:item.id,action,expectedVersion:0,...extra});
      assert.throws(()=>manager.upload(session.id,item.id,0,syntheticWav()));
      assert.throws(()=>send('choose',{selectedId:'unknown'}));
      if(index===2){send('skip');continue;}
      const selectedId=index===0?item.word.id:item.choices.find(choice=>choice.id!==item.word.id)!.id;
      send('choose',{selectedId});
      assert.equal(send('choose',{selectedId}).items[index].response!.version,1);
      assert.throws(()=>send('choose',{selectedId:item.choices.find(choice=>choice.id!==selectedId)!.id}));
    }
    const finished=f.store.mutate(data=>submitChallenge(data,session.id,f.now(),()=>true));
    assert.equal(finished.job?.status,'review');
    assert.deepEqual(finished.items.map(item=>item.result),['correct','incorrect','skipped']);
    const data=f.store.read(),attempts=data.assessmentAttempts!.filter(row=>row.sessionId===session.id);
    assert.equal(attempts.length,3);
    assert.ok(attempts.every(row=>row.source==='server'&&row.dimension==='en-zh'));
    assert.deepEqual(challenge(data,old.id),original);
    assert.ok(validateBackup(f.store.exportBackup()));
  }finally{await manager.close();f.dispose();}
});
async function until(predicate: () => boolean) { for (let i = 0; i < 300; i++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 5)); } assert.fail('后台测试任务未完成'); }

test('only recorded clozes switch on retry; selections survive restore without replacing oral evidence',async()=>{
  const f=fixture(4), manager=createChallengeManager({store:f.store,dataDir:f.dir,imageAvailable:()=>true});
  try{
    f.store.mutate(data=>{
      Object.assign(data.words.find(w=>w.id===f.ids[0])!,{term:'all',meaning:'所有的'});
      Object.assign(data.words.find(w=>w.id===f.ids[1])!,{term:'came',meaning:'来了'});
    });
    const old=fill(f,manager,f.ids.slice(0,3));
    await manager.close();
    const root=f.store.mutate(data=>{
      const stored=challenge(data,old.id);
      for(const item of stored.items.filter(i=>i.dimension==='zh-en').filter(i=>i.word.id!==f.ids[2])){
        item.cue=assessmentCue(item.word);
        item.response!.cueVersion=2;
      }
      const session=submitChallenge(data,old.id,f.now(),()=>true);
      session.job!.status='review';enableSystemAssessment(data,old.id);
      for(const item of session.items.filter(i=>i.dimension!=='look'))saveSystemJudgment(data,session,item,
        {result:item.dimension==='zh-en'?'unconfirmed':'correct',engines:['sense','whisper']},f.now());
      session.job!.status='review';
      return session;
    });
    f.advance();
    const retry=f.store.mutate(data=>startSystemAssessmentRetry(data,root.id,f.now()));
    const clozes=retry.items.filter(isSentenceChoice);
    assert.equal(clozes.length,2);
    assert.ok(clozes.every(i=>i.choices.length===3&&i.cue?.sentence));
    const keep=clozes[0],convert=clozes[1];
    // Simulate a partially answered old retry. The saved oral response must never be converted.
    const previous=f.store.mutate(data=>{
      const session=challenge(data,retry.id);
      for(const item of session.items.filter(isSentenceChoice)){delete item.answerFormat;item.choices=[];}
      const saved=session.items.find(i=>i.id===keep.id)!;
      saved.response=structuredClone(root.items.find(i=>i.id===keep.id)!.response);
      const pending=session.items.find(i=>i.id===convert.id)!;
      pending.pictureHint={shownAt:f.now().toISOString(),afterResponseVersion:0};
      prepareRetrySentenceChoices(data);
      assert.equal(isSentenceChoice(saved),false);
      assert.equal(isSentenceChoice(pending),true);
      assert.ok(pending.pictureHint);
      const snapshot=structuredClone(session);prepareRetrySentenceChoices(data);
      assert.deepEqual(session,snapshot);
      // Restore the original unanswered fixture for the normal submission path.
      Object.assign(session,{items:structuredClone(retry.items)});
      return structuredClone(data.assessmentAttempts);
    });
    const chosen=clozes[0].id;
    for(const item of retry.items){
      if(!isSentenceChoice(item)){assert.equal(item.choices.length,0);manager.respond(retry.id,{itemId:item.id,expectedVersion:0,action:'skip'});continue;}
      assert.throws(()=>manager.upload(retry.id,item.id,0,syntheticWav()));
      const selectedId=item.id===chosen?item.word.id:item.choices.find(c=>c.id!==item.word.id)!.id;
      const body={itemId:item.id,expectedVersion:0,action:'choose',selectedId};
      manager.respond(retry.id,body);manager.respond(retry.id,body);
    }
    const finished=f.store.mutate(data=>{const r=submitChallenge(data,retry.id,f.now(),()=>true);r.job!.status='review';return r;});
    const data=f.store.read(),progress=systemAssessmentProgress(data.assessments!,finished)!;
    assert.deepEqual(challenge(data,root.id),root);
    assert.deepEqual(data.assessmentAttempts,previous);
    assert.equal(progress.passed,0);
    assert.equal(progress.sentenceChoices.get(chosen)?.result,'correct');
    assert.equal(progress.sentenceChoices.get(clozes[1].id)?.result,'incorrect');
    assert.equal(progress.answerSessions.get(chosen),root.id);
    assert.equal(progress.oral.find(i=>i.id===chosen)?.result,'unconfirmed');
    assert.ok(!progress.retry.some(i=>i.id===chosen));
    const backup=f.store.exportBackup();assert.ok(validateBackup(backup));
    const forged=structuredClone(backup);
    forged.data.assessments!.find(s=>s.id===retry.id)!.items.find(i=>i.id===chosen)!.result='incorrect';
    assert.throws(()=>validateBackup(forged));
    f.store.restoreBackup(backup);
    const next=f.store.mutate(data=>startSystemAssessmentRetry(data,root.id,f.now()));
    assert.deepEqual(next.items.filter(isSentenceChoice).map(i=>i.id),[clozes[1].id]);
  }finally{await manager.close();f.dispose();}
});

test('a clear exact word can pass alone while a competing clear word prevents single-engine credit',()=>{
  const f=fixture();
  try{
    const session=f.store.createAssessment({wordIds:[f.ids[0]],workflow:'recorded'});
    const item=session.items.find(item=>item.dimension==='read')!;
    item.response={kind:'recording',version:1,answeredAt:f.now().toISOString()};
    const target=item.word.term,words=[item.word,{...item.word,id:'alternate',term:'black',meaning:'黑色'}];
    assert.deepEqual(judgeSystemOralAnswer(item,[{engine:'sense',text:target},{engine:'sense',text:target}],words),{result:'correct',engines:['sense'],reason:'single-clear-match'});
    assert.equal(judgeSystemOralAnswer(item,[{engine:'sense',text:target},{engine:'whisper',text:'black'}],words).result,'unconfirmed');
    assert.equal(judgeSystemOralAnswer(item,[{engine:'sense',text:target},{engine:'child-phones',text:target}],words).result,'correct');
    assert.equal(judgeSystemOralAnswer(item,[{engine:'sense',text:'black'},{engine:'whisper',text:'black'}],words).result,'incorrect');
    const chinese={...item,word:words[1],dimension:'en-zh' as const};
    assert.equal(judgeSystemOralAnswer(chinese,[{engine:'sense',text:'黑色'},{engine:'whisper',text:'黑的'}],words).result,'correct');
  }finally{f.dispose();}
});

test('a frozen fill-in accepts a word, a contraction and a restarted sentence with independent evidence',()=>{
  const f=fixture();
  try{
    const source=f.store.createAssessment({wordIds:[f.ids[0]],workflow:'recorded'}).items[0];
    const word={...source.word,term:'at',meaning:'在……处'};
    const item={...source,word,cue:assessmentCue(word),response:{kind:'recording' as const,version:1,cueVersion:2 as const,answeredAt:f.now().toISOString()}};
    const judge=(a:string,b:string,usable=false)=>judgeSystemOralAnswer(item,
      [{engine:'sense',text:a},...(usable?[{engine:'whisper' as const,text:b}]:[])],[word],[{engine:'whisper',text:b,usable}]);
    assert.equal(judge("I'm at school.","I am at school").reason,'sentence-agreement');
    assert.equal(judge('I am I am at school','I am at school school',true).result,'correct');
    assert.equal(judge('at','at',true).result,'correct');
    assert.equal(judge('at','at').reason,'single-clear-match');
    assert.equal(judge("I'm at school","I'm not at school").reason,'single-clear-match');
    assert.equal(judge("I'm at school","I'm at 2 school").reason,'single-clear-match');
    assert.equal(judge("I'm at school","I'm not at school",true).result,'unconfirmed');
    assert.equal(judgeSystemOralAnswer(item,[{engine:'sense',text:"I'm at school"},{engine:'vosk',text:"I was at school"}],[word],[{engine:'whisper',text:"I'm at school",usable:false}]).result,'unconfirmed');
    assert.equal(judge('I was at school','I was at school',true).result,'unconfirmed');
    assert.equal(judge('I am in school','I am at school').result,'unconfirmed');
    assert.equal(validAssessmentCue({...item.cue,instruction:'用学过的词，补上空白。只说一个词。'},word),true);
    assert.equal(judgeSystemOralAnswer({...item,dimension:'en-zh'},[{engine:'sense',text:'at'}],[word]).reason,'english-only-candidate');
    assert.equal(judgeSystemOralAnswer({...item,response:{...item.response,cueVersion:1}},[{engine:'sense',text:"I'm at school"},{engine:'whisper',text:"I'm at school"}],[word]).result,'unconfirmed');
  }finally{f.dispose();}
});

test('three independent ah transcripts confirm non-rhotic are only in its recorded fill-in context',()=>{
  const f=fixture();
  try {
    const source=f.store.createAssessment({wordIds:[f.ids[0]],workflow:'recorded'}).items[0];
    const word={...source.word,term:'are',meaning:'是'};
    const item={...source,word,dimension:'zh-en' as const,cue:assessmentCue(word),response:{kind:'recording' as const,version:1,cueVersion:2 as const,answeredAt:f.now().toISOString()}};
    const candidates=[{engine:'whisper',text:'Ah!'},{engine:'sense',text:'ah'},{engine:'vosk',text:'AH.'}] as const;
    const judge=(question:typeof source,heard:Parameters<typeof judgeSystemOralAnswer>[1]=[...candidates])=>judgeSystemOralAnswer(question,heard,[word]);
    assert.deepEqual(judge(item),{result:'correct',reason:'are-in-context',engines:['whisper','sense','vosk']});
    assert.equal(judge({...item,cue:{...item.cue,instruction:'用学过的词，补上空白。只说一个词。'}}).reason,'are-in-context');
    assert.equal(judge(item,[candidates[0],candidates[1],{engine:'vosk',text:'are'}]).result,'correct');
    assert.equal(judge(item,[candidates[0],candidates[1],candidates[1]]).result,'unconfirmed');
    for(const other of ['or','uh','ah ah','啊 ah','ah 2']){
      assert.equal(judge(item,[candidates[0],candidates[1],{engine:'vosk',text:other}]).result,'unconfirmed');
    }
    assert.equal(judge(item,[...candidates,{engine:'child-phones',text:'or'}]).result,'unconfirmed');
    for(const dimension of ['read','en-zh'] as const)assert.equal(judge({...item,dimension}).result,'unconfirmed');
    assert.equal(judge({...item,word:{...word,term:'am'}}).result,'unconfirmed');
    assert.equal(judge({...item,cue:undefined}).result,'unconfirmed');
    assert.equal(judge({...item,cue:{...item.cue,sentence:'I ___ a child.'}}).result,'unconfirmed');
    assert.equal(judge({...item,response:{...item.response,cueVersion:1}}).result,'unconfirmed');
  } finally {f.dispose();}
});

test('short words accept one clear match, ignore weak guesses and defer on a credible rival',()=>{
  const f=fixture();
  try{
    const source=f.store.createAssessment({wordIds:[f.ids[0]],workflow:'recorded'}).items[0];
    for(const [target,rival] of [['but','bat'],['at','it']]){
      const item={...source,dimension:'read' as const,word:{...source.word,term:target},response:{kind:'recording' as const,version:1,answeredAt:f.now().toISOString()}};
      const separate=[{engine:'sense' as const,text:target},{engine:'whisper' as const,text:target}];
      assert.equal(judgeSystemOralAnswer(item,separate,[item.word]).result,'correct');
      assert.equal(judgeSystemOralAnswer(item,[...separate,{engine:'vosk',text:rival}],[item.word]).reason,'short-word-ambiguous');
      assert.equal(judgeSystemOralAnswer(item,separate.slice(0,1),[item.word],[{engine:'whisper',text:rival,usable:false}]).reason,'single-clear-match');
      assert.equal(judgeSystemOralAnswer(item,separate.slice(0,1),[item.word],[{engine:'whisper',text:rival,usable:false,otherUsable:true}]).result,'unconfirmed');
      assert.equal(judgeSystemOralAnswer(item,separate.slice(0,1),[item.word],[{engine:'sense',text:target,usable:true,otherText:rival,otherUsable:true}]).result,'unconfirmed');
      assert.equal(judgeSystemOralAnswer(item,[{engine:'child-phones',text:target}],[item.word]).result,'unconfirmed');
      assert.equal(judgeSystemOralAnswer(item,[{engine:'sense',text:target+' 2'}],[item.word]).result,'unconfirmed');
    }
    const word={...source.word,term:'am',meaning:'是'};
    const item={...source,word,cue:assessmentCue(word),response:{kind:'recording' as const,version:1,cueVersion:2 as const,answeredAt:f.now().toISOString()}};
    const votes=[{engine:'sense' as const,text:'i am'},{engine:'whisper' as const,text:'I am.'}];
    assert.equal(judgeSystemOralAnswer(item,votes,[word]).result,'correct');
    assert.equal(judgeSystemOralAnswer({...item,dimension:'read'},votes,[word]).result,'unconfirmed');
    assert.equal(judgeSystemOralAnswer(item,votes.map(row=>({...row,text:'You am'})),[word]).result,'unconfirmed');
  }finally{f.dispose();}
});

test('confirming a saved unresolved answer appends one review and updates its original attempt once',async()=>{
  const f=fixture(),manager=createChallengeManager({store:f.store,dataDir:f.dir,imageAvailable:()=>true,services:{}});
  try{
    const original=fill(f,manager);
    await manager.close();
    f.store.mutate(data=>{
      const session=submitChallenge(data,original.id,f.now(),()=>true);
      session.job!.status='interrupted';
      enableSystemAssessment(data,session.id);
      session.job!.status='review';
      const item=session.items.find(item=>item.dimension==='read')!;
      const response=structuredClone(item.response);
      saveSystemJudgment(data,session,item,{result:'unconfirmed',engines:[]},f.now());
      f.advance();
      saveSystemJudgment(data,session,item,{result:'correct',engines:['sense']},f.now(),'confirm-unresolved');
      assert.equal(item.result,'unconfirmed');
      for(let i=0;i<2;i++)saveSystemJudgment(data,session,item,{result:'correct',engines:['sense'],reason:'single-clear-match'},f.now(),'confirm-unresolved');
      assert.deepEqual(item.reviews?.at(-1)?.engines,['sense']);
      assert.equal(item.reviews?.at(-1)?.singleClear,true);
      assert.deepEqual(item.reviews?.map(review=>review.result),['unconfirmed','correct']);
      assert.deepEqual(item.response,response);
      const attempts=data.assessmentAttempts!.filter(row=>row.sessionId===session.id&&row.itemId===item.id);
      assert.equal(attempts.length,1);
      assert.equal(attempts[0].createdAt,response!.answeredAt);
      assert.equal(attempts[0].reviewVersion,2);
    });
    assert.ok(validateBackup(f.store.exportBackup()));
  }finally{await manager.close();f.dispose();}
});

test('every saved recording gets a first reading while an earlier answer is still being checked',async()=>{
  const f=fixture(2);
  let release=()=>{},passes=0,checks=0;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const manager=createChallengeManager({store:f.store,dataDir:f.dir,imageAvailable:()=>true,services:{
    firstPass:async()=>[{engine:'sense',text:'first '+(++passes),usable:true},{engine:'vosk',text:'weak guess',usable:false}],
    recognize:async()=>{
      checks++;
      await gate;
      return [{engine:'sense',text:'else'},{engine:'whisper',text:'ELSE.'}];
    },
  }});
  try{
    const s=f.store.createAssessment({wordIds:f.ids,workflow:'recorded',meaningMode:'choice'});
    f.store.mutate(data=>{challenge(data,s.id).oralScoring={version:1};});
    for(const item of s.items){
      if(item.dimension==='read')manager.upload(s.id,item.id,0,syntheticWav());
      else manager.respond(s.id,{itemId:item.id,action:'skip',expectedVersion:0});
    }
    const feedback=()=>manager.liveFeedback(challenge(f.store.read(),s.id));
    await until(()=>feedback().filter(row=>row.heard?.length).length===2);
    assert.equal(checks,1);
    assert.deepEqual(feedback().map(row=>row.heard),[['first 1'],['first 2']]);
    assert.ok(feedback().every(row=>!row.result&&!row.failed));
    assert.equal(f.store.read().assessmentAttempts?.length,0);
    release();
    await until(()=>feedback().every(row=>row.result==='unconfirmed'));
    assert.ok(feedback().every(row=>row.heard?.length===1&&row.heard[0]==='else'&&row.reason==='unresolved-answer'));
    manager.submit(s.id);
    await until(()=>challenge(f.store.read(),s.id).job?.status==='review');
    assert.equal(checks,2);
    assert.equal(passes,2);
  }finally{release();await manager.close();f.dispose();}
});

test('a retake invalidates its live result and submission joins the in-flight recording once',async()=>{
  const f=fixture(),word=f.store.read().words[0];
  let calls=0,release=()=>{};
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const manager=createChallengeManager({store:f.store,dataDir:f.dir,imageAvailable:()=>true,services:{recognize:async()=>{
    const call=++calls;
    if(call===2)await gate;
    const text=call===1?word.term:'unrelated';
    return [{engine:'sense',text},{engine:'whisper',text}];
  }}});
  try{
    const s=f.store.createAssessment({wordIds:[word.id],workflow:'recorded',meaningMode:'choice'});
    f.store.mutate(data=>{challenge(data,s.id).oralScoring={version:1};});
    const item=s.items.find(i=>i.dimension==='read')!;
    const read=()=>challenge(f.store.read(),s.id);
    const feedback=()=>manager.liveFeedback(read()).find(row=>row.itemId===item.id);
    for(const question of s.items){
      if(question===item)manager.upload(s.id,item.id,0,syntheticWav());
      else if(isMeaningChoice(question)||question.dimension==='look')manager.respond(s.id,{itemId:question.id,action:'choose',expectedVersion:0,selectedId:word.id});
      else manager.respond(s.id,{itemId:question.id,action:'skip',expectedVersion:0});
    }
    await until(()=>feedback()?.result==='correct');
    assert.equal(f.store.read().assessmentAttempts!.length,0);
    manager.upload(s.id,item.id,1,syntheticWav(2));
    assert.equal(feedback()?.version,2);
    assert.equal(feedback()?.result,undefined);
    await until(()=>calls===2);
    const submitted=manager.submit(s.id);
    assert.equal(submitted.items.find(i=>i.id===item.id)?.result,undefined);
    assert.equal(submitted.items.find(i=>i.dimension==='zh-en')?.result,'skipped');
    assert.equal(submitted.items.find(isMeaningChoice)?.result,'correct');
    assert.match(systemAssessmentProgress([submitted],submitted)!.recognitionStatus,/0 \/ 1/);
    release();
    await until(()=>read().job?.status==='review');
    assert.notEqual(read().items.find(i=>i.id===item.id)?.result,'correct');
    assert.equal(manager.recognition(s.id).length,1);
    assert.equal(calls,2);
    assert.equal(f.store.read().assessmentAttempts!.filter(row=>row.itemId===item.id).length,1);
  }finally{release();await manager.close();f.dispose();}
});

test('one explicitly enabled round scores without parent intervention and follows up only unanswered evidence',async()=>{
  const f=fixture(),word=f.store.read().words[0];
  const intake=createChallengeManager({store:f.store,dataDir:f.dir,imageAvailable:()=>true,services:{}});
  let app:ReturnType<typeof createApp>|undefined;
  try{
    const original=fill(f,intake);
    await intake.close();
    const authorized=f.store.mutate(data=>{
      const submitted=submitChallenge(data,original.id,f.now(),()=>true);
      submitted.job!.status='interrupted';
      return enableSystemAssessment(data,submitted.id);
    });
    let english=0;
    app=createApp({dataDir:f.dir,clock:f.now,integrations:{probeIntegrations:async()=>statuses},challengeServices:{
      recognize:async(_,language)=>{
        const text=language==='zh'?word.meaning:word.term;
        if(language==='en'&&english++===0)return [{engine:'sense',text:'something else'}];
        return [{engine:'sense',text},{engine:'whisper',text}];
      },
      transcribe:async()=>{throw Error('System scoring should stay local');},grade:async()=>{throw Error('System scoring should stay local');},
    }});
    const running=app;
    await new Promise<void>(done=>running.server.listen(0,'127.0.0.1',done));
    const base=`http://127.0.0.1:${(running.server.address() as {port:number}).port}`;
    const url=`/api/assessments/${original.id}`;
    const post=(url:string,body={})=>fetch(base+url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    await until(()=>challenge(running.store.read(),original.id).job?.status==='review');
    let data=running.store.read();
    const scored=challenge(data,original.id);
    const first=systemAssessmentProgress(data.assessments!,scored)!;
    assert.equal(first.correct,2);
    assert.equal(first.passed,0);
    assert.equal(first.retry.length,1);
    assert.equal(first.retry[0].result,'unconfirmed');
    assert.equal(data.assessmentProgress!.some(row=>row.dimension===first.retry[0].dimension),false);
    assert.equal(data.assessmentAttempts!.filter(row=>row.source==='system').length,3);
    assert.deepEqual(scored.items.map(item=>item.response),authorized.items.map(item=>item.response));
    const savedBeforeDiagnostics=running.store.read();
    const lookup=await fetch(base+url+'/recognition');
    assert.equal(lookup.status,200);assert.equal(lookup.headers.get('cache-control'),'no-store');
    const diagnostics=await lookup.json();
    assert.equal(diagnostics.length,3);
    assert.deepEqual(diagnostics.find((row:{itemId:string})=>row.itemId===first.retry[0].id),{
      itemId:first.retry[0].id,result:'unconfirmed',reason:'single-engine',source:'scoring',observations:[{engine:'sense',text:'something else',usable:true}],
    });
    assert.deepEqual(running.store.read(),savedBeforeDiagnostics);
    assert.ok(validateBackup(running.store.exportBackup()));
    assert.equal((await post(url+'/review',reviewRows(scored))).status,403);
    const resultAudioPath=(sessionId:string,itemId:string)=>`${base}/api/assessments/${sessionId}/result-audio?itemId=${encodeURIComponent(itemId)}`;
    const unansweredId=first.retry[0].id;
    const privateAudio=base+url+'/audio?itemId='+encodeURIComponent(unansweredId);
    const blocked=await fetch(privateAudio);
    assert.equal(blocked.status,403);
    assert.equal((await blocked.json()).code,'ASSESSMENT_AUTH_REQUIRED');
    const resultAudio=resultAudioPath(original.id,unansweredId);
    const originalAudio=await fetch(resultAudio);
    assert.equal(originalAudio.status,200);
    assert.equal(originalAudio.headers.get('cache-control'),'no-store');
    assert.deepEqual(Buffer.from(await originalAudio.arrayBuffer()),syntheticWav());
    assert.equal((await fetch(resultAudio,{headers:{Origin:'https://other.example'}})).status,403);
    assert.equal((await fetch(resultAudio,{headers:{'Sec-Fetch-Site':'cross-site'}})).status,403);
    assert.equal((await fetch(resultAudioPath(original.id,scored.items.find(row=>row.dimension==='look')!.id))).status,404);
    assert.deepEqual(running.store.read(),savedBeforeDiagnostics);

    const response=await post(url+'/retry-questions');
    assert.equal(response.status,200);
    const retry:AssessmentSession=await response.json();
    assert.equal(retry.oralScoring?.originalId,original.id);
    assert.deepEqual(retry.items.map(item=>item.id),[first.retry[0].id]);
    assert.equal((await (await post(url+'/retry-questions')).json()).id,retry.id);
    const item=retry.items[0];
    const endpoint=`/api/assessments/${retry.id}`;
    const upload=await fetch(base+`${endpoint}/recordings?itemId=${encodeURIComponent(item.id)}&version=0${item.dimension==='zh-en'?'&cueVersion=2':''}`,
      {method:'POST',headers:{'Content-Type':'audio/wav'},body:syntheticWav(2)});
    assert.equal(upload.status,200);
    assert.equal((await fetch(resultAudioPath(retry.id,item.id))).status,404);
    let draft;
    for(let i=0;i<30;i++){
      draft=await (await fetch(base+endpoint+'/live-feedback')).json();
      if(draft[0]?.result)break;
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.equal(draft[0]?.result,'correct');
    const callsBeforeSubmit=english;
    const submission=await post(endpoint+'/submit');
    assert.equal(submission.status,200);
    assert.equal((await submission.json()).job.status,'review');
    assert.equal(english,callsBeforeSubmit);
    await until(()=>challenge(running.store.read(),retry.id).job?.status==='review');
    data=running.store.read();
    const final=systemAssessmentProgress(data.assessments!,challenge(data,original.id))!;
    assert.equal(final.passed,1);
    assert.equal(final.retry.length,0);
    const attemptAudio=await fetch(resultAudioPath(final.answerSessions.get(unansweredId)!,unansweredId));
    assert.equal(attemptAudio.status,200);
    assert.deepEqual(Buffer.from(await attemptAudio.arrayBuffer()),syntheticWav(2));
    const later=await (await fetch(base+url+'/recognition')).json();
    assert.equal(later.length,3);
    assert.equal(later.find((row:{itemId:string})=>row.itemId===first.retry[0].id).reason,'confirmed');
    assert.equal(later.find((row:{itemId:string})=>row.itemId===first.retry[0].id).observations.length,2);
    assert.equal(readdirSync(path.join(f.dir,'assessment-recordings')).filter(name=>name.endsWith('.wav')).length,4);
    assert.equal((await post(url+'/retry-questions')).status,409);
    assert.ok(validateBackup(running.store.exportBackup()));
  }finally{await intake.close();await app?.close();f.dispose();}
});

test('child HTTP can start, upload and resume without PIN; only review/replay/retry and onsite judgement require a grant', async () => {
  const f = fixture(10); let stt = 0, grades = 0;
  const app = createApp({ dataDir: f.dir, clock: f.now, integrations: { probeIntegrations: async () => statuses }, challengeServices: { transcribe: async () => { stt++; return 'apple'; }, grade: async answers => { grades++; return answers.map(answer => ({ id: answer.id, verdict: 'matched', reason: '识别内容相符' })); } } });
  try {
    await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
    const call = (url: string, body?: unknown, token?: string, extra = {}) => fetch(base + url, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    assert.equal((await call('/api/assessments', { wordIds: f.store.read().words.slice(0,11).map(word=>word.id) })).status, 400);
    assert.equal((await call('/api/assessments', { wordIds: [f.ids[0]] }, undefined, { Origin: 'https://other.example' })).status, 403);
    const created = await (await call('/api/assessments', {wordIds:f.ids,cueVersion:2})).json();
    assert.equal(created.oralScoring.version,1);
    // This fixture specifically exercises the historical listening and review permissions.
    let session = app.store.createAssessment({wordIds:f.ids,cueVersion:2,workflow:'recorded'});
    assert.equal(session.items.length, 40); assert.equal(session.workflow, 'recorded');
    const url = `/api/assessments/${session.id}`;
    assert.equal((await call(url)).status, 200);
    assert.equal((await call(url + '/actions', { itemId: session.items[0].id, action: 'judge', judgement: 'correct' })).status, 400);
    assert.equal((await call(url + '/responses', { itemId: session.items[2].id, action: 'skip', expectedVersion: 0 })).status, 409);
    const upload = (itemId: string, version: number, bytes = syntheticWav()) => fetch(base + `${url}/recordings?itemId=${encodeURIComponent(itemId)}&version=${version}${session.items.find(item=>item.id===itemId)?.dimension==='zh-en'?'&cueVersion=2':''}`, { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: bytes });
    assert.equal((await upload(session.items[0].id, 0, Buffer.alloc(44))).status, 400);
    session = await (await upload(session.items[0].id, 0)).json();
    const saved = session.items[0].response;assert.equal(saved!.cueVersion,2);
    session = await (await upload(session.items[0].id, 0)).json(); assert.deepEqual(session.items[0].response, saved);
    session = await (await upload(session.items[0].id, 1, syntheticWav(2))).json(); assert.equal(session.items[0].response!.version, 2);
    while (assessmentCurrent(session)) {
      const item = assessmentCurrent(session)!;
      session = await (await (item.dimension === 'look' ? call(url + '/responses', { itemId: item.id, expectedVersion: 0, action: 'choose', selectedId: item.word.id }) : upload(item.id, 0))).json();
    }
    assert.equal(app.store.read().assessmentAttempts!.length, 0);
    const pin = await (await call('/api/parent-gate', { pin: '097531' })).json(), token = pin.assessmentGrant.token;
    assert.equal((await call(url + '/audio?itemId=' + encodeURIComponent(session.items[0].id))).status, 403);
    assert.equal((await call(url + '/audio?itemId=' + encodeURIComponent(session.items[0].id), undefined, token)).status, 200);
    assert.equal((await call('/media/assessment-recordings/' + session.items[0].response!.recording!.id + '.wav')).status, 404);
    session = await (await call(url + '/submit', {})).json(); assert.ok(session.submittedAt);
    await call(url + '/submit', {});
    await until(() => app.store.read().assessments!.find(row => row.id === session.id)?.job?.status === 'review');
    assert.equal(stt, 30); assert.equal(grades, 1);
    assert.equal(app.store.read().assessmentAttempts!.length, 10);
    assert.equal((await upload(session.items[0].id, 2)).status, 409);
    assert.equal((await call(url + '/review', reviewRows(session))).status, 403);
    assert.equal((await call(url + '/retry', {})).status, 403);
    assert.equal((await call(url+'/result-audio?itemId='+encodeURIComponent(session.items[0].id))).status,404);
    session = await (await call(url)).json();
    const listening=url+'/listening';
    assert.equal((await call(listening)).status,403);
    const oral=session.items.filter(item=>item.response?.kind==='recording');
    const judge=(index:number)=>({
      itemId:oral[index].id,responseVersion:oral[index].response!.version,
      verdict:index===0?'incorrect':index===2?'unconfirmed':'correct',
    });
    assert.equal((await call(listening,judge(0))).status,403);
    let listeningView=await (await call(listening,undefined,token)).json();
    assert.equal(listeningView.items.length,30);
    assert.equal(listeningView.summary.checked,0);
    assert.equal(listeningView.summary.machineClear,30);
    assert.ok(listeningView.items.every((item:AssessmentSession['items'][number])=>!item.transcript&&!item.proposal));
    for(let index=0;index<8;index++){
      const voted=await call(listening,judge(index),token);
      assert.equal(voted.status,200);
      listeningView=await voted.json();
    }
    assert.equal((await call(listening,judge(0),token)).status,200);
    assert.equal((await call(listening,{...judge(0),verdict:'correct'},token)).status,409);
    listeningView=await (await call(listening,undefined,token)).json();
    assert.equal(listeningView.summary.checked,8);
    assert.equal(listeningView.summary.falseRight,1);
    assert.equal(listeningView.summary.humanUnclear,1);
    assert.equal(listeningView.items.find((item:AssessmentSession['items'][number])=>!item.listeningCheck).id,oral[8].id);
    assert.equal(listeningView.items[0].proposal.verdict,'matched');
    assert.equal(listeningView.items[8].transcript,undefined);
    assert.equal((await call(url+'/review',reviewRows(session),token)).status,409);
    assert.equal(readdirSync(path.join(f.dir,'assessment-recordings')).length,30);
    assert.equal(app.store.read().assessmentAttempts!.length,10);
    for(let index=8;index<oral.length;index++)assert.equal((await call(listening,judge(index),token)).status,200);
    listeningView=await (await call(listening,undefined,token)).json();
    assert.equal(listeningView.summary.checked,30);
    assert.equal(listeningView.summary.matched,28);
    assert.ok(validateBackup(app.store.exportBackup()));
    const stale = reviewRows(session); stale.items[0].proposalVersion = 0;
    assert.equal((await call(url + '/review', stale, token)).status, 409);
    assert.equal(app.store.read().assessmentAttempts!.length, 10);
    assert.equal((await call(url + '/review', reviewRows(session), token)).status, 200);
    assert.equal(app.store.read().assessmentAttempts!.length, 40);
    assert.equal(readdirSync(path.join(f.dir, 'assessment-recordings')).length, 0);
    assert.equal((await call(url + '/audio?itemId=' + encodeURIComponent(session.items[0].id), undefined, token)).status, 404);
    assert.equal((await call(url + '/review', reviewRows(session), token)).status, 409);
    f.advance(1 / 48);
    assert.equal((await call(url + '/retry', {}, token)).status, 403);
    assert.equal((await call(url)).status, 200);
  } finally { await app.close(); f.dispose(); }
});

test('AI practice proposals schedule bounded extra practice without advancing formal progress; empty, skipped and unconfirmed remain distinct', async () => {
  const f = fixture();
  const manager = createChallengeManager({ store: f.store, dataDir: f.dir, imageAvailable: () => true, services: { transcribe: async () => '', grade: async answers => answers.map((answer, i) => ({ id: answer.id, verdict: i ? 'unclear' : 'practice', reason: '转写待核对' })) } });
  try {
    const session = fill(f, manager); manager.submit(session.id);
    await until(() => challenge(f.store.read(), session.id).job?.status === 'review');
    assert.deepEqual(f.store.read().assessmentProgress!.map(row => row.dimension), ['look']);
    const plan = dailyLearningPlan(f.store.read(), f.now());
    assert.ok(plan.tasks.some(task => task.steps.includes('practice-zh-en')));
    assert.ok(plan.taskCount <= plan.taskLimit);
    manager.review(session.id, reviewRows(challenge(f.store.read(), session.id), 'unconfirmed'));
    assert.ok(f.store.read().assessmentProgress!.filter(row => row.dimension !== 'look').every(row => row.stage === 0));
    let skipped = f.store.createAssessment({ wordIds: [f.ids[0]], workflow: 'recorded' });
    for (const item of skipped.items) skipped = manager.respond(skipped.id, { itemId: item.id, action: 'skip', expectedVersion: 0 });
    manager.submit(skipped.id); manager.review(skipped.id, reviewRows(skipped, 'skipped'));
    assert.ok(f.store.read().assessmentAttempts!.some(row => row.result === 'skipped'));
    const silence = syntheticWav(); silence.fill(0, 44); assert.throws(() => validateChallengeWav(silence), /没有听到/);
    assert.equal(validateChallengeWav(syntheticWav(1, 20)), 20);
    assert.throws(() => validateChallengeWav(syntheticWav(1, 20.1)), /20秒/);
  } finally { await manager.close(); f.dispose(); }
});

test('late parent review and corrections replay by answer day, respect same-day limits and preserve old senses', async () => {
  const f = fixture(), manager = createChallengeManager({ store: f.store, dataDir: f.dir, imageAvailable: () => true });
  try {
    const a = fill(f, manager); f.store.mutate(data => submitChallenge(data, a.id, f.now(), () => true));
    f.advance(); const b = fill(f, manager); f.store.mutate(data => submitChallenge(data, b.id, f.now(), () => true));
    f.advance(3);
    manager.review(b.id, reviewRows(challenge(f.store.read(), b.id)));
    manager.review(a.id, reviewRows(challenge(f.store.read(), a.id)));
    const read = () => f.store.read().assessmentProgress!.find(row => row.dimension === 'read')!;
    assert.equal(read().stage, 2); assert.equal(read().dueAt, new Date(Date.parse(b.items[0].response!.answeredAt) + 3 * DAY).toISOString());
    assert.ok(dueAssessmentProgress(f.store.read(), f.now()).some(row => row.dimension === 'read'));
    manager.review(a.id, reviewRows(challenge(f.store.read(), a.id), 'incorrect'));
    assert.equal(read().stage, 1); assert.equal(f.store.read().assessmentAttempts!.length, 8);
    const c = fill(f, manager); f.store.mutate(data => submitChallenge(data, c.id, f.now(), () => true)); manager.review(c.id, reviewRows(challenge(f.store.read(), c.id)));
    const d = fill(f, manager); f.store.mutate(data => submitChallenge(data, d.id, f.now(), () => true)); manager.review(d.id, reviewRows(challenge(f.store.read(), d.id)));
    assert.equal(read().stage, 2);
    f.store.mutate(data => { data.words.find(word => word.id === f.ids[0])!.learningVersion = 1; });
    assert.equal(dueAssessmentProgress(f.store.read(), new Date(f.now().getTime() + 90 * DAY)).length, 0);
    assert.equal(f.store.read().assessmentAttempts!.length, 16);
    assert.doesNotThrow(() => validateBackup(f.store.exportBackup()));
  } finally { await manager.close(); f.dispose(); }
});

test('partial parent verification counts only the fully verified word, without waiting for unrelated oral answers', async () => {
  const f = fixture(), manager = createChallengeManager({ store: f.store, dataDir: f.dir, imageAvailable: () => true });
  try {
    const session = fill(f, manager, f.ids.slice(0, 5)); f.store.mutate(data => submitChallenge(data, session.id, f.now(), () => true));
    assert.equal(childGrowth(f.store.read(), f.now()).verifiedWords, 0);
    const rows = reviewRows(challenge(f.store.read(), session.id)); rows.items = rows.items.filter(row => row.itemId.startsWith(f.ids[0] + ':'));
    manager.review(session.id, rows);
    assert.equal(childGrowth(f.store.read(), f.now()).verifiedWords, 1);
    assert.equal(challenge(f.store.read(), session.id).items.filter(item => item.result === undefined).length, 12);
  } finally { await manager.close(); f.dispose(); }
});

test('a failed recording preserves other annotations, retry fills only missing results, and late AI cannot overwrite the parent', async () => {
  const f = fixture(); let calls = 0, gradeCalls = 0, failStt = true, failGrade = false;
  const services: ChallengeServices = { transcribe: async () => { calls++; if (calls === 2 && failStt) throw Error('failure'); return 'apple'; }, grade: async answers => { gradeCalls++; if (failGrade) throw Error('failure'); return answers.map(answer => ({ id: answer.id, verdict: 'matched', reason: '相符' })); } };
  let manager = createChallengeManager({ store: f.store, dataDir: f.dir, imageAvailable: () => true, services });
  try {
    const session = fill(f, manager); manager.submit(session.id);
    await until(() => challenge(f.store.read(), session.id).job?.status === 'failed');
    const partial=challenge(f.store.read(),session.id);
    assert.equal(calls,3);
    assert.equal(partial.items.filter(item=>item.transcript).length,2);
    assert.equal(partial.items.filter(item=>item.proposal).length,2);
    assert.equal(partial.items.filter(item=>item.annotationIssue).length,1);
    failStt=false;failGrade=true;manager.retry(session.id);
    await until(() => gradeCalls === 2 && challenge(f.store.read(), session.id).job?.status === 'failed');
    assert.equal(calls, 4);
    failGrade = false; manager.retry(session.id);
    await until(() => challenge(f.store.read(), session.id).job?.status === 'review');
    assert.equal(calls, 4); assert.equal(gradeCalls, 3);
    assert.deepEqual(challenge(f.store.read(),session.id).items.filter(item=>item.proposal&&partial.items.some(first=>first.id===item.id&&first.proposal)).map(item=>item.proposal),partial.items.flatMap(item=>item.proposal?[item.proposal]:[]));
    await manager.close();
    let resolveGrade!: (answers: any[]) => void;
    manager = createChallengeManager({ store: f.store, dataDir: f.dir, imageAvailable: () => true, services: { transcribe: async () => 'apple', grade: async () => new Promise(resolve => { resolveGrade = resolve; }) } });
    const late = fill(f, manager); manager.submit(late.id); await until(() => Boolean(resolveGrade));
    manager.review(late.id, reviewRows(challenge(f.store.read(), late.id), 'incorrect'));
    resolveGrade(late.items.filter(item => item.dimension !== 'look').map(item => ({ id: item.id, verdict: 'matched', reason: '相符' })));
    await until(() => challenge(f.store.read(), late.id).job?.status === 'review');
    assert.ok(challenge(f.store.read(), late.id).items.filter(item => item.dimension !== 'look').every(item => item.result === 'incorrect' && !item.proposal));
    await manager.close();
    f.store.mutate(data => { const job = challenge(data, session.id).job!; job.status = 'grading'; });
    manager = createChallengeManager({ store: f.store, dataDir: f.dir, imageAvailable: () => true, services });
    assert.equal(challenge(f.store.read(), session.id).job!.status, 'interrupted');
  } finally { await manager.close(); f.dispose(); }
});

test('private staged annotations bind the original answer and reveal on the first saved listening judgment',async()=>{
  const f=fixture(),manager=createChallengeManager({store:f.store,dataDir:f.dir,imageAvailable:()=>true});
  try{
    const created=fill(f,manager);
    const session=f.store.mutate(data=>submitChallenge(data,created.id,f.now(),()=>true));
    const [first,second]=session.items.filter(item=>item.response?.kind==='recording');
    const folder=path.join(f.dir,'assessment-grader');
    mkdirSync(folder);
    const row={itemId:first.id,responseVersion:first.response!.version,audioHash:first.response!.recording!.sha256,
      sourceHash:createHash('sha256').update('null').digest('hex'),
      transcript:{text:first.word.term,responseVersion:first.response!.version,at:f.now().toISOString(),certainty:'clear'}};
    writeFileSync(path.join(folder,`prepared-${session.id}.json`),JSON.stringify({
      version:1,id:session.id,rows:[row,{...row,itemId:second.id,audioHash:'0'.repeat(64)}],
    }));
    const before=f.store.read(),preview=manager.listening(session.id);
    assert.equal(preview.summary.machineClear,1);
    assert.ok(preview.items.every(item=>!item.proposal&&!item.transcript));
    assert.deepEqual(f.store.read(),before);
    const checked=manager.saveListening(session.id,{itemId:first.id,responseVersion:first.response!.version,verdict:'correct'});
    assert.equal(checked.items[0].proposal?.verdict,'matched');
    assert.equal(checked.summary.pending,2);
    assert.equal(manager.audio(session.id,first.id).length,first.response!.recording!.bytes);
    const stored=f.store.read();
    assert.equal(challenge(stored,session.id).items.find(item=>item.id===second.id)?.transcript,undefined);
    assert.deepEqual(stored.assessmentAttempts,before.assessmentAttempts);
  }finally{await manager.close();f.dispose();}
});

test('local annotation accepts an equivalent Chinese meaning and defers uncertain short English audio',()=>{
  const word={id:'black',term:'black',meaning:'黑色的',imageUrl:'/assets/blank.svg',learningVersion:0};
  const transcript={text:'黑的',responseVersion:1,at:'2026-12-02T01:00:00Z',certainty:'clear' as const};
  const item={id:'local',dimension:'en-zh' as const,word,choices:[]};
  assert.equal(annotateLocalAnswer(item,transcript,[word]).verdict,'matched');
  assert.equal(annotateLocalAnswer(item,{...transcript,certainty:'uncertain'},[word]).verdict,'unclear');
  assert.equal(annotateLocalAnswer({...item,dimension:'read',word:{...word,term:'are'}},{...transcript,text:'or'},[word]).verdict,'unclear');
});

test('private audio stays out of backups, missing restored audio requests retest, and forged evidence is rejected', async () => {
  const f = fixture(), manager = createChallengeManager({ store: f.store, dataDir: f.dir, imageAvailable: () => true });
  try {
    const session = fill(f, manager); f.store.mutate(data => submitChallenge(data, session.id, f.now(), () => true));
    const backup = f.store.exportBackup(); assert.ok(!backup.files.some(file => file.path.includes('assessment-recordings')));
    assert.doesNotThrow(() => validateBackup(backup));
    const bad = structuredClone(backup); (bad.data.assessments![0].items[0].response!.recording as any).path = 'outside.wav'; assert.throws(() => validateBackup(bad), /挑战证据/);
    const forged = structuredClone(backup); forged.data.assessments![0].items[0].result = 'correct'; assert.throws(() => validateBackup(forged), /挑战证据/);
    f.store.restoreBackup(backup);
    assert.equal(challenge(f.store.read(), session.id).items[0].response!.recording!.status, 'missing');
    assert.throws(() => manager.review(session.id, reviewRows(challenge(f.store.read(), session.id))), /系统判定/);
    manager.kick();
    await until(()=>challenge(f.store.read(),session.id).job?.status==='review');
    assert.equal(challenge(f.store.read(),session.id).items[0].result,'unconfirmed');
    assert.doesNotThrow(() => validateBackup(f.store.exportBackup()));
    const partial = f.store.createAssessment({ wordIds: [f.ids[1]], workflow: 'recorded' });
    f.store.mutate(data => { data.words.find(word => word.id === f.ids[1])!.meaning = '新义项'; });
    assert.throws(() => manager.respond(partial.id, { itemId: partial.items[0].id, expectedVersion: 0, action: 'skip' }), /词义或素材已变化/);
    assert.equal(challenge(f.store.read(), partial.id).items[0].response, undefined);
  } finally { await manager.close(); f.dispose(); }
});

test('a failed file deletion keeps the committed review and a persisted cleanup retry', async () => {
  const f = fixture(); let denied = true;
  const manager = createChallengeManager({ store: f.store, dataDir: f.dir, imageAvailable: () => true, removeRecording: file => { if (denied) throw Error('locked'); unlinkSync(file); } });
  try {
    const session = fill(f, manager); f.store.mutate(data => submitChallenge(data, session.id, f.now(), () => true));
    manager.review(session.id, reviewRows(challenge(f.store.read(), session.id)));
    assert.equal(f.store.read().assessmentAttempts!.length, 4);
    assert.equal(challenge(f.store.read(), session.id).items[0].response!.recording!.status, 'purge-pending');
    assert.throws(() => manager.audio(session.id, session.items[0].id), /已清理或缺失/);
    denied = false; manager.cleanup();
    assert.equal(readdirSync(path.join(f.dir, 'assessment-recordings')).length, 0);
    assert.equal(challenge(f.store.read(), session.id).items[0].response!.recording!.status, 'deleted');
    assert.doesNotThrow(() => validateBackup(f.store.exportBackup()));
  } finally { await manager.close(); f.dispose(); }
});

test('Scribe batch preflight fails closed for unknown/paid/exhausted quota and uses unbiased official multipart with its own budget', async () => {
  let quota: any = { tier: 'free', status: 'free', max_credit_limit_extension: 0, character_count: 0, character_limit: 10000 }, before = 0, sends = 0;
  const transcribe = createAssessmentStt({ env: { ELEVENLABS_API_KEY: 'test-only' }, fetch: async (url, init) => {
    if (String(url).endsWith('/subscription')) return Response.json(quota);
    assert.equal(String(url), 'https://api.elevenlabs.io/v1/speech-to-text'); sends++;
    const form = init!.body as FormData; assert.equal(form.get('model_id'), 'scribe_v2'); assert.equal(form.has('keyterms'), false); assert.equal(form.has('transcript_edit'), false); assert.equal(form.get('language_code'), 'en');
    return Response.json({ text: 'apple' });
  } });
  const input = { audio: syntheticWav(), seconds: .3, language: 'en' as const, signal: new AbortController().signal, beforeRequest: (cost: number) => { before++; assert.equal(cost, estimateAssessmentStt(.3)); } };
  for (const invalid of [null, { ...quota, tier: 'starter' }, { ...quota, max_credit_limit_extension: 1 }, { ...quota, character_count: 10000 }, { ...quota, character_limit: undefined }]) { const previous = quota; quota = invalid; await assert.rejects(transcribe(input), /免费额度/); quota = previous; }
  assert.equal(before, 0); assert.equal(sends, 0);
  assert.equal(await transcribe(input), 'apple'); assert.equal(sends, 1); assert.equal(before, 1);
  const auth = createAssessmentStt({ env: { ELEVENLABS_API_KEY: 'test' }, fetch: async url => String(url).endsWith('/subscription') ? Response.json(quota) : new Response('', { status: 401 }) });
  await assert.rejects(auth(input), /认证失败/);
});

test('Codex grader uses an ephemeral locked-down structured turn, requires subscription quota, and rejects tool/protocol errors', async () => {
  const answers: GradingAnswer[] = Array.from({length:30},(_,index)=>({id:`word-${index}:read`,dimension:'read',term:'apple',meaning:'苹果',transcript:'apple'}));
  let account = 'chatgpt', percent = 10, tool = false, bad = false, closed = 0, turns = 0;
  const factory = ({ args }: { args: string[] }) => {
    assert.ok(args.includes('web_search="disabled"')); assert.ok(args.some(arg => arg.includes('filesystem=') && arg.includes('deny')));
    let listener: (event: any) => void = () => {};
    const transport: DialogueTransport = { notify() {}, close() { closed++; }, listen(callback) { listener = callback; return () => {}; }, async request(method, params) {
      if (method === 'account/read') return { account: { type: account } };
      if (method === 'account/rateLimits/read') return { rateLimits: { primary: { usedPercent: percent } } };
      if (method === 'permissionProfile/list') return { data: [{ id: 'word_dialogue', allowed: true }] };
      if (method === 'config/read') return { config: { mcp_servers: { test: {} } } };
      if (method === 'thread/start') { assert.equal(params!.ephemeral, true); assert.equal(params!.approvalPolicy, 'never'); assert.deepEqual(params!.dynamicTools, []); return { thread: { id: 'thread' } }; }
      if (method === 'turn/start') {
        turns++; assert.ok(params!.outputSchema); assert.equal(params!.permissions, 'word_dialogue');
        // Deliberately deliver before RPC response to cover fast-notification races.
        listener({ method: 'item/completed', params: { threadId: 'thread', turnId: 'turn', item: { type: tool ? 'commandExecution' : 'agentMessage', text: JSON.stringify({ items: bad ? [] : answers.map(answer=>({id:answer.id,verdict:'matched',reason:'内容相符，不代表发音评分'})) }) } } });
        listener({ method: 'turn/completed', params: { threadId: 'thread', turn: { id: 'turn', status: 'completed' } } });
        return { turn: { id: 'turn' } };
      }
      return {};
    } }; return transport;
  };
  const dir = mkdtempSync(path.join(tmpdir(), 'word-challenge-grader-'));
  try {
    const grade = createAssessmentGrader({ dataDir: dir, transportFactory: factory });
    assert.equal((await grade(answers, new AbortController().signal)).length,30);await assert.rejects(grade([...answers,answers[0]],new AbortController().signal),/题量无效/);
    account = 'apiKey'; await assert.rejects(grade(answers, new AbortController().signal), /订阅/); account = 'chatgpt';
    percent = 100; await assert.rejects(grade(answers, new AbortController().signal), /剩余额度/); percent = 10;
    tool = true; await assert.rejects(grade(answers, new AbortController().signal), /未完成/); tool = false;
    bad = true; await assert.rejects(grade(answers, new AbortController().signal), /格式不完整/);
    assert.equal(turns, 3); assert.equal(closed, 5);
  } finally { assert.ok(dir.startsWith(path.join(tmpdir(), 'word-challenge-grader-'))); rmSync(dir, { recursive: true, force: true }); }
});

test('every subset of previously reviewed answers survives automatic grading and repeat migration',async()=>{
  for(let mask=0;mask<8;mask++){
    const f=fixture(3);
    const manager=createChallengeManager({store:f.store,dataDir:f.dir,imageAvailable:()=>true});
    try{
      const original=fill(f,manager);
      const snapshot=f.store.mutate(data=>{
        const session=submitChallenge(data,original.id,f.now(),()=>true);
        const prior=reviewRows(session).items.filter((_,index)=>(mask&(1<<index))!==0);
        if(prior.length)reviewChallenge(data,session.id,{items:prior},f.now());
        return structuredClone(session);
      });
      f.store.mutate(data=>{
        adoptPendingSystemRounds(data);
        const session=challenge(data,original.id);
        assert.equal(!!session.oralScoring,mask!==7);
        for(const [index,item] of session.items.entries()){
          if(!item.reviews?.length&&item.response?.kind==='recording'){
            saveSystemJudgment(data,session,item,{result:'correct',engines:['sense','whisper']},f.now());
            assert.equal(item.reviews?.at(-1)?.source,'system');
          }else assert.deepEqual(item.reviews,snapshot.items[index].reviews);
        }
        const first=structuredClone(session);adoptPendingSystemRounds(data);assert.deepEqual(session,first);
        assert.equal(data.assessmentAttempts!.length,4);
      });
      assert.ok(validateBackup(f.store.exportBackup()));
    }finally{await manager.close();f.dispose();}
  }
});
