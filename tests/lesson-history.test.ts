import test from 'node:test';
import assert from 'node:assert/strict';
import {lessonHistory, lessonRecord} from '../shared/lesson-history.ts';
import type {LearningSession, Word} from '../shared/contracts.ts';
import {wordLearningProfiles, type WordLearningData} from '../shared/word-learning.ts';

const now=new Date('2026-12-07T03:00:00Z'), at='2026-12-05T02:00:00Z';
function example(){
  const words:Word[]=['a','big','red'].map(term=>({term,id:term,meaning:term,packId:'book',imageUrl:'/media/images/'+term+'.png',imageSource:'codex',assetStatus:'approved'}));
  const session:LearningSession={
    id:'round',startedAt:at,wordIds:words.map(w=>w.id),completedWordIds:['a'],rewardGranted:false,
    tasks:words.map(w=>({wordId:w.id,mode:'new',steps:['learn','read']})),
    exposures:words.slice(0,2).map(w=>({wordId:w.id,learningVersion:0,introducedAt:at})),
    completedSteps:{a:['learn','read'],big:['learn']},
    activities:words.flatMap(word=>(['learn','read'] as const).map(step=>({
      id:word.id+step,wordId:word.id,word:{...word,learningVersion:0},kind:'standard' as const,choices:[],step
    })))
  };
  const data:WordLearningData={words,packs:[{id:'book',title:'测试',createdAt:at,enabled:true}],sessions:[session],
    attempts:[{id:'1',sessionId:'round',wordId:'a',skill:'read',step:'read',correct:false,hinted:false,oralStatus:'skipped',source:'speech',createdAt:at}]};
  return {session,data};
}

test('one word finished, one in progress and one untouched persist separately without inventing a passing grade',()=>{
  const {data}=example();
  const before=structuredClone(data),rounds=lessonHistory(data,now);
  const rows=wordLearningProfiles(data,now).map(p=>lessonRecord(p,rounds));
  assert.deepEqual(rows.map(row=>row.status),['complete','partial','unseen']);
  assert.equal(rows[0].profile.formal.passed,false);
  assert.deepEqual(rounds[0].words.map(word=>word.steps.map(item=>item.status)),[['done','skipped'],['done','current'],['pending','pending']]);
  assert.deepEqual(data,before);
});

test('a replaced lesson keeps missing steps and cannot supersede a finished introduction with a review',()=>{
  const {data,session}=example();
  session.suspendedAt='2026-12-05T02:15:00Z';session.endReason='replaced';
  const review=structuredClone(session);
  review.id='review';review.startedAt='2026-12-06T03:00:00Z';review.completedAt='2026-12-06T03:10:00Z';
  delete review.suspendedAt;delete review.endReason;
  review.tasks!.forEach(task=>{task.mode='review';});
  review.completedWordIds=['a','big'];
  data.sessions!.push(review);
  const rounds=lessonHistory(data,now),entries=wordLearningProfiles(data,now).map(p=>lessonRecord(p,rounds));
  assert.equal(entries[0].lesson?.round.id,'round');
  assert.equal(entries[1].status,'partial');
  assert.equal(entries[1].lesson?.word.steps[1].status,'pending');
  assert.equal(entries[1].lesson?.round.ended,true);
});

test('earlier meanings, future sessions and sample packs do not leak into current step counts',()=>{
  const {data,session}=example();
  data.words[0].learningVersion=1;
  const future=structuredClone(session);future.startedAt='2027-01-01T00:00:00Z';future.id='future';
  data.sessions!.push(future);
  assert.deepEqual(lessonHistory(data,now).map(row=>row.words.map(w=>w.wordId)),[['big','red']]);
  data.packs[0].isSample=true;
  assert.deepEqual(lessonHistory(data,now),[]);
});
