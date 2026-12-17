import type {LearningAttempt, LearningStep, LearningTask} from './contracts.ts';
import {currentActivity} from './game-plan.ts';
import {currentWordAttempt} from './learning-evidence.ts';
import {orderedStudySteps,studyStepCovered} from './study-progress.ts';
import {currentLearningSessionId,sessionCovers,wordLearningSessions,type WordLearningData,type WordLearningProfile} from './word-learning.ts';

export const lessonLabels={complete:'已学完',partial:'未学完',unseen:'还没学'} as const;
export type LessonStatus=keyof typeof lessonLabels;
export type LessonStepStatus='done'|'current'|'pending'|'covered'|'skipped'|'unavailable';
export interface LessonWord {
  wordId:string; mode:LearningTask['mode']; complete:boolean; started:boolean;
  steps:{step:LearningStep;status:LessonStepStatus}[];
}
export interface LessonRound {
  id:string; startedAt:string; completedAt?:string; ended:boolean; words:LessonWord[];
}

/** Replay the saved sequence. An assigned slot alone is not evidence of contact. */
export function lessonHistory(data:WordLearningData,now:Date):LessonRound[] {
  const words=new Map(data.words.filter(w=>!w.deletedAt&&data.packs.some(p=>p.id===w.packId&&!p.isSample&&!p.deletedAt)).map(w=>[w.id,w]));
  const attempts=new Map<string,LearningAttempt[]>();
  for(const attempt of data.attempts??[]){
    const word=words.get(attempt.wordId);
    if(!word||!currentWordAttempt(word,attempt)||Date.parse(attempt.createdAt)>now.getTime())continue;
    const rows=attempts.get(attempt.sessionId)??[];
    rows.push(attempt);
    attempts.set(attempt.sessionId,rows);
  }
  const activeId=currentLearningSessionId(data);
  return wordLearningSessions(data).flatMap(session=>{
    const active=session.id===activeId&&!session.completedAt&&!session.suspendedAt?currentActivity(session):undefined;
    const tasks:LearningTask[]=session.tasks??session.wordIds.map(wordId=>({wordId,mode:'new',steps:session.completedSteps?.[wordId]??[]}));
    const rows:LessonWord[]=tasks.flatMap(task=>{
      const {wordId,mode}=task,word=words.get(wordId);
      if(!word||!sessionCovers(session,word,now))return [];
      const evidence=attempts.get(session.id)?.filter(row=>row.wordId===wordId)??[];
      const steps=orderedStudySteps(session,task).map(step=>{
        const answered=session.completedSteps?.[wordId]?.includes(step);
        const result=evidence.filter(row=>(row.step??row.skill)===step).at(-1);
        const status:LessonStepStatus=studyStepCovered(session,wordId,step)?'covered':
          answered?result?.responseStatus??(result?.oralStatus==='skipped'?'skipped':'done'):
          active?.wordId===wordId&&active.step===step?'current':'pending';
        return {step,status};
      });
      const complete=session.completedWordIds.includes(wordId);
      const started=complete||!!evidence.length||!!session.completedSteps?.[wordId]?.length||
        !!session.exposures?.some(e=>e.wordId===wordId&&e.learningVersion===(word.learningVersion??0)&&Date.parse(e.introducedAt)<=now.getTime());
      return [{wordId,mode,started,complete,steps}];
    });
    if(!rows.length)return [];
    return [{id:session.id,startedAt:session.startedAt,completedAt:session.completedAt,ended:!!session.suspendedAt,words:rows}];
  }).sort((a,b)=>Date.parse(b.startedAt)-Date.parse(a.startedAt));
}

export function lessonRecord(profile:WordLearningProfile,rounds:LessonRound[]){
  let lesson:{round:LessonRound;word:LessonWord}|undefined;
  for(const round of rounds){
    const word=round.words.find(row=>row.wordId===profile.wordId&&row.mode==='new'&&row.started&&(!profile.initialLearningComplete||row.complete));
    if(word){lesson={round,word};break;}
  }
  const status:LessonStatus=profile.initialLearningComplete?'complete':lesson||profile.firstEncounterAt?'partial':'unseen';
  return {profile,status,lesson};
}
