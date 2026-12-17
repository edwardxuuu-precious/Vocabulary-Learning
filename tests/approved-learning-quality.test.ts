import test from 'node:test';
import assert from 'node:assert/strict';
import {assessmentChoices} from '../shared/assessment.ts';
import {needsUsageContext,quizPicture,deferStudyPictures} from '../shared/assessment-picture.ts';
import {arrangeMemoryLoop,freezeMemoryLoop,validMemoryLoopPolicy,memoryLoopTasks} from '../shared/learning-policy.ts';
import {spacedNewWordRecalls} from '../shared/new-word-flow.ts';
import {nextStudyStep} from '../shared/study-progress.ts';
import {gameWord} from '../shared/game-plan.ts';
import {deferredRecallDates,buildStudyAgenda} from '../shared/study-agenda.ts';
import {wordLearningProfiles} from '../shared/word-learning.ts';
import {fixture,encountered} from './helpers/word-learning.ts';
import type {ReviewCompletion} from '../shared/review-history.ts';
import {nextRoundPractice,validRoundAchievement} from '../shared/round-achievement.ts';
import type {Word,LearningActivity,LearningSession,LearningTask,AssessmentSession} from '../shared/contracts.ts';

const now=new Date('2026-12-09T01:00:00Z');
function word(id:string,term=id,meaning=id):Word{
  return {id,term,meaning,packId:'book',imageUrl:'/assets/'+id+'.svg',assetStatus:'approved',imageSource:'upload',learningVersion:0};
}
test('picture approval belongs to the exact image and meaning version; teaching-only material stays available to learn',()=>{
  const prep={...word('at'),partOfSpeech:'preposition' as const};
  assert.ok(needsUsageContext(prep));assert.equal(needsUsageContext(word('apple')),false);
  for(const w of [{...word('but'),partOfSpeech:'conjunction' as const},word('am'),word('be')]){
    assert.equal(quizPicture(w),false);
    const reviewed={...w,pictureTest:{use:'quiz' as const,imageUrl:w.imageUrl,learningVersion:0}};
    assert.ok(quizPicture(reviewed));assert.equal(quizPicture({...reviewed,learningVersion:1}),false);
    assert.equal(quizPicture({...reviewed,imageUrl:'/assets/new.svg'}),false);
  }
});
test('indistinguishable options, equivalent meanings, alternate senses, and study-only pictures cannot be distractors',()=>{
  const target=word('first','fall','秋天'),otherSense=word('second','fall','落下');
  const distractors=[word('drop','drop','落下'),{...word('same'),imageUrl:target.imageUrl},word('syn','autumn','秋天'),word('be'),word('tree')];
  const choices=assessmentChoices(target,distractors,[target,otherSense]);
  assert.deepEqual(choices.map(w=>w.id),['first','tree']);
  assert.deepEqual(assessmentChoices(target,distractors.slice(0,-1),[target,otherSense]),[]);
});
test('an ineligible photo is deferred once, only when its turn arrives in a system test',()=>{
  const a=word('apple'),b=word('be'),c=word('pear');
  const s:AssessmentSession={id:'r',startedAt:now.toISOString(),mode:'full',workflow:'recorded',wordIds:[a.id,b.id,c.id],
    items:[a,b,c].map(w=>({id:w.id,dimension:'look',word:gameWord(w),choices:w===b?[]:[gameWord(a),gameWord(c)]}))};
  deferStudyPictures(s,[a,b,c],now);assert.ok(s.items.every(i=>!i.response));
  s.oralScoring={version:1};deferStudyPictures(s,[a,b,c],now);assert.equal(Boolean(s.items[1].response),false);
  s.items[0].response={version:1,answeredAt:now.toISOString(),kind:'choice'};
  deferStudyPictures(s,[a,b,c],now);const saved=structuredClone(s.items);
  assert.equal(s.items[1].response?.kind,'unavailable');assert.ok(!s.items[2].response);
  deferStudyPictures(s,[a,b,c],new Date(now.getTime()+2000));assert.deepEqual(s.items,saved);
});
for(const size of [1,2,3,4,5,10,20])test('spaced recall preserves frozen plans, two intervening private targets and all teaching goals, group '+size,()=>{
  const words=Array.from({length:size},(_,i)=>word('word'+i));
  const tasks:LearningTask[]=words.map(w=>({wordId:w.id,mode:'new',steps:['learn','listen','recognize','recall','read']}));
  const input:LearningActivity[]=tasks.flatMap((t,i)=>t.steps.map(step=>({id:t.wordId+':'+step,wordId:t.wordId,step,
    kind:step==='recall'?'portal':'standard',word:gameWord(words[i]),choices:[]})));
  const original=arrangeMemoryLoop(tasks,input,'meaning-recall-v1');
  const unchanged=structuredClone(original);
  const spaced=arrangeMemoryLoop(tasks,input,'spaced-recall-v2');
  assert.deepEqual(original,unchanged);
  const others=(xs:LearningActivity[])=>xs.filter(a=>a.step!=='recall').map(a=>a.id).sort();
  assert.deepEqual(others(spaced),others(input));assert.equal(new Set(spaced.map(a=>a.id)).size,spaced.length);
  if(size<=2)assert.ok(!spaced.some(a=>a.step==='recall'));
  if(size>=3)assert.ok(spaced.some(a=>a.step==='recall'));
  spaced.forEach((a,i)=>{if(a.step==='recall'){const recent=spaced.slice(i-2,i);assert.equal(new Set(recent.map(task=>task.word.term)).size,2);assert.ok(recent.every(row=>row.wordId!==a.wordId));}});
  const ids=new Set(spaced.map(a=>a.id));
  const frozen:LearningSession={id:'s',wordIds:words.map(w=>w.id),completedWordIds:[],startedAt:now.toISOString(),rewardGranted:false,
    tasks:memoryLoopTasks(tasks.map(t=>({...t,steps:t.steps.filter(step=>ids.has(t.wordId+':'+step))}))),activities:spaced,
    learningPolicy:freezeMemoryLoop(spaced,3,'spaced-recall-v2')};
  assert.equal(validMemoryLoopPolicy(frozen),true);
  frozen.completedSteps={};
  for(const activity of spaced){
    assert.equal(nextStudyStep(frozen,activity.wordId),activity.step);
    (frozen.completedSteps[activity.wordId]??=[]).push(activity.step);
  }
});
test('a cue hidden in a distractor or a multiword board cannot count towards an independent recall gap',()=>{
  const [a,b,c]=['a','b','c'].map(id=>gameWord(word(id)));
  const mk=(w:typeof a,step:'learn'|'read'|'recall'):LearningActivity=>({word:w,wordId:w.id,id:w.id+':'+step,step,kind:'standard',choices:[]});
  for(const leak of [{choices:[a]},{targets:[a]},{cueWord:a}]){
    const seq=[mk(a,'learn'),mk(b,'read'),{...mk(c,'read'),...leak},mk(a,'recall')];
    assert.ok(!spacedNewWordRecalls([{wordId:a.id,mode:'new',steps:['learn','recall']}],seq).some(x=>x.step==='recall'));
  }
});
test('a deferred new-word recall comes back for its own sense after a calendar day, until practiced',()=>{
  const data=fixture(),w=data.words[0];
  const yesterday='2026-12-08T03:00:00.000Z';
  encountered(data,w,yesterday);
  const activities:LearningActivity[]=[{id:w.id+':learn',wordId:w.id,kind:'standard',step:'learn',word:gameWord(w),choices:[]}];
  const session:LearningSession={id:'deferred',wordIds:[w.id],completedWordIds:[w.id],startedAt:yesterday,
    completedAt:yesterday,rewardGranted:false,activities,learningPolicy:freezeMemoryLoop(activities,3,'spaced-recall-v2'),
    tasks:[{wordId:w.id,mode:'new',steps:['learn']}]};
  data.sessions!.push(session);
  const profiles=wordLearningProfiles(data,now);
  const later:ReviewCompletion={sessionId:'later',wordId:w.id,learningVersion:0,step:'practice-zh-en',outcome:'practiced',completedAt:now.toISOString()};
  assert.deepEqual([...deferredRecallDates(data,profiles,[],new Date(yesterday))],[]);
  assert.deepEqual([...deferredRecallDates(data,profiles,[],now)],[[w.id,Date.parse(yesterday)]]);
  assert.ok(buildStudyAgenda(data,{purpose:'review',now}).goals.some(goal=>goal.wordId===w.id&&goal.ability==='recall'));
  for(const row of [{...later,learningVersion:1},{...later,outcome:'skipped' as const},{...later,outcome:'unavailable' as const}])
    assert.ok(deferredRecallDates(data,profiles,[row],now).has(w.id));
  assert.equal(deferredRecallDates(data,profiles,[later],now).size,0);
  for(const p of [{...profiles[0],learningVersion:1},{...profiles[0],coverage:{meaningSeen:true,usage:'needs-teaching' as const}},
    {...profiles[0],abilities:{...profiles[0].abilities,recall:{...profiles[0].abilities.recall,pendingReview:true}}}])
    assert.equal(deferredRecallDates(data,[p],[],now).size,0);
  session.endReason='replaced';assert.equal(deferredRecallDates(data,profiles,[],now).size,0);
});
test('results cannot manufacture receipts or suggest work for a retired meaning',()=>{
  const w=word('be'),session:AssessmentSession={id:'r',mode:'full',startedAt:now.toISOString(),wordIds:['be'],
    items:[{id:'read',word:gameWord(w),dimension:'read',choices:[],result:'correct'}],submittedAt:now.toISOString(),oralScoring:{version:1}};
  const state={words:[w],assessments:[session],assessmentAttempts:[],packs:[{id:'book',enabled:true,title:'fixture',createdAt:now.toISOString()}]};
  assert.equal(nextRoundPractice(state,session,now)?.missing.length,4);
  assert.equal(nextRoundPractice({...state,words:[{...w,learningVersion:1}]},session,now),undefined);
  assert.equal(validRoundAchievement({...session,achievement:{wordIds:['unrelated'],characters:[],animations:[]}}),false);
});
