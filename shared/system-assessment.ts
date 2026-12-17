import {isChoiceQuestion,isSentenceChoice} from './assessment-meaning.ts';
import {assessmentDimensions,sameAssessmentWord} from './assessment.ts';
import type {AssessmentItem} from './contracts.ts';
import type {AssessmentResult,AssessmentSession,AssessmentSpeechEngine} from './contracts.ts';

export const assessmentSpeechEngines=['whisper','sense','vosk','child-phones'] as const;
export interface PronunciationComparison {kind:'same'|'near';accent:'en-GB'|'en-US'}
export interface SpeechObservation {engine:AssessmentSpeechEngine;text:string;usable:boolean;window?:'original'|'prepared';otherText?:string;otherUsable?:boolean;
  pronunciationMatch?:{term:string;accent:'en-GB'|'en-US';kind?:'near'};autoLanguageText?:string; confidence?:number; otherConfidence?:number}
export const recognitionReasons=['confirmed','single-clear-match','sentence-agreement','are-in-context','same-pronunciation','near-pronunciation','english-only-candidate','no-usable-text','single-engine','disagreement','unresolved-answer','window-conflict','short-word-ambiguous'] as const;
export type RecognitionReason=(typeof recognitionReasons)[number];

export function validObservationDetails(row:SpeechObservation){
  return [row.confidence,row.otherConfidence].every(v=>v===undefined||typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1)
    &&(row.autoLanguageText===undefined||row.engine==='sense'&&typeof row.autoLanguageText==='string'&&row.autoLanguageText.length<=240)
    &&(row.pronunciationMatch===undefined||row.pronunciationMatch&&row.usable&&row.engine!=='child-phones'
      &&typeof row.pronunciationMatch.term==='string'&&/^[a-z]{1,48}$/.test(row.pronunciationMatch.term)
      &&['en-GB','en-US'].includes(row.pronunciationMatch.accent)
      &&(row.pronunciationMatch.kind===undefined||row.pronunciationMatch.kind==='near'));
}
export interface SystemRecognitionDiagnostic {
  itemId:string;
  result:AssessmentResult;
  reason:RecognitionReason;
  source:'scoring'|'replay';
  observations:SpeechObservation[];
  finalAnswer?:{startMs:number;endMs:number};
}
export type SystemRecognitionView = SystemRecognitionDiagnostic & {detailReason?:RecognitionReason};
export const processingAssessment=(session:AssessmentSession)=>['queued','transcribing','grading'].includes(session.job?.status??'');

/** Use the sentence the child actually recorded, including its frozen wording. */
export function recordedSentence(sessions:AssessmentSession[], retry:AssessmentSession, item:AssessmentItem){
  const rootId=retry.oralScoring?.originalId;
  if(!rootId || item.dimension!=='zh-en')return;
  return sessions.filter(row=>row.id!==retry.id && row.submittedAt && Date.parse(row.submittedAt)<=Date.parse(retry.startedAt)
    && (row.id===rootId || row.oralScoring?.originalId===rootId))
    .sort((a,b)=>b.startedAt.localeCompare(a.startedAt))
    .flatMap(row=>row.items).find(row=>row.id===item.id && sameAssessmentWord(row.word,item.word)
      && row.response?.kind==='recording' && row.response.recording && row.cue?.sentence
      && (row.response.cueVersion===undefined||row.response.cueVersion===row.cue.version))?.cue;
}

export function systemAssessmentProgress(sessions:AssessmentSession[],session:AssessmentSession){
  if(!session.oralScoring)return;
  const root=session.oralScoring.originalId?sessions.find(row=>row.id===session.oralScoring?.originalId):session;
  if(!root?.oralScoring)return;
  const related=[root,...sessions.filter(row=>row.oralScoring?.originalId===root.id)
    .toSorted((a,b)=>a.startedAt.localeCompare(b.startedAt))];
  const latest=related.at(-1)!;
  const answers=new Map(root.items.map(item=>[item.id,item]));
  const answerSessions=new Map(root.items.map(item=>[item.id,root.id]));
  const sentenceChoices=new Map<string,AssessmentItem>();
  for(const attempt of related.slice(1))if(attempt.submittedAt){
    for(const item of attempt.items){
      const original=answers.get(item.id);
      if(!original||original.dimension!==item.dimension||!sameAssessmentWord(original.word,item.word))continue;
      if(isSentenceChoice(item))sentenceChoices.set(item.id,item);
      else {answers.set(item.id,item);answerSessions.set(item.id,attempt.id);}
    }
  }
  const items=[...answers.values()];
  const oral=items.filter(item=>!isChoiceQuestion(item));
  const correct=oral.filter(item=>item.result==='correct').length;
  const incorrect=oral.filter(item=>item.result==='incorrect').length;
  const unclear=oral.filter(item=>item.result==='unconfirmed').length;
  const checked=oral.filter(item=>item.reviews?.at(-1)?.source==='system').length;
  const passed=root.wordIds.filter(id=>{
    const answered=items.filter(item=>item.word.id===id);
    if(!answered.length||answered.some(item=>item.result!=='correct'))return false;
    return root.mode!=='full'||assessmentDimensions.every(dimension=>answered.some(item=>item.dimension===dimension));
  }).length;
  const retry=items.filter(item=>item.result!==undefined&&item.result!=='correct'&&item.result!=='unavailable'
    &&sentenceChoices.get(item.id)?.result!=='correct');
  const processing=processingAssessment(latest);
  const recordings=latest.items.filter(item=>item.response?.kind==='recording');
  const recognized=recordings.filter(item=>item.reviews?.length).length;
  const recognitionStatus=recordings.length?`本次录音已判 ${recognized} / ${recordings.length} 段`:'正在汇总结果';
  const currentChoices=latest.items.filter(item=>isChoiceQuestion(item)&&item.response?.kind==='choice');
  const retryResults=latest.submittedAt&&latest.oralScoring?.originalId?[
    currentChoices.length?`选择题答对 ${currentChoices.filter(i=>i.result==='correct').length} / ${currentChoices.length}`:'',
    ...(['correct','incorrect','hinted','unconfirmed','unavailable'] as const).flatMap(result=>{
      const count=recordings.filter(item=>item.result===result).length;
      return count?[`${count} 段${assessmentResultLabels[result]}`]:[];
    })
  ].filter(Boolean).join(' · '):'';
  const failed=['failed','interrupted'].includes(latest.job?.status??'');
  return {root,latest,items,answerSessions,sentenceChoices,oral,correct,incorrect,unclear,checked,passed,retry,processing,failed,recognitionStatus,retryResults};
}

export const assessmentResultLabels:Record<AssessmentResult,string>={
  correct:'通过',incorrect:'需要再练',hinted:'有提示，需独立重答',unconfirmed:'系统未确认',skipped:'已跳过',unavailable:'题目暂不可用',
};
