import {assessmentDimensions} from '../../shared/assessment.ts';
import {gameWord} from '../../shared/game-plan.ts';
import {isChoiceQuestion} from '../../shared/assessment-meaning.ts';
import type {AssessmentItem,AssessmentSession,AssessmentData,Word} from '../../shared/contracts.ts';

export type ResultCase='retry'|'complete'|'failed'|'processing'|'meaning'|'manual'|'draft'|'question'|'read-word'|'choose-picture'|'choose-meaning'|'choose-sentence'|'sentence'|'archive';
/** Only for the disposable UI fixture. The recognition and recording states are
 * synthetic. No audio, model output, real test ID or family archive is read. */
export function resultFixture(source:Word[],variant:ResultCase):Required<Pick<AssessmentData,'assessments'|'assessmentAttempts'>>{
  const words=source.slice(0,5).map(gameWord);
  const at='2026-01-03T09:00:00.000Z', later='2026-01-03T09:12:00.000Z';
  const items:AssessmentItem[]=assessmentDimensions.flatMap(dimension=>words.map((word,i):AssessmentItem=>{
    const choice=dimension==='look'||dimension==='en-zh';
    const incorrect=variant==='meaning'&&dimension==='en-zh'&&i===2;
    const result=incorrect?'incorrect':!choice&&variant!=='complete'&&(i===1||i===2||i===0&&dimension==='zh-en')?'unconfirmed':'correct';
    return {id:dimension+'-'+word.id,word,dimension,result,choices:choice?words:[],
      ...(dimension==='en-zh'?{answerFormat:'meaning-choice'}:{}),
      ...(choice?{selectedId:incorrect?words[0].id:word.id}:{
        reviews:[{version:1,responseVersion:1,proposalVersion:0,result,source:'system' as const,at}]}),
      response:{version:1,kind:choice?'choice':'recording',answeredAt:at}};
  }));
  const root:AssessmentSession={id:'ui-round',wordIds:words.map(w=>w.id),mode:'full',workflow:'recorded',
    startedAt:at,submittedAt:at,completedAt:at,oralScoring:{version:1},items,job:{status:'review',stage:'grade',runs:1}};
  const assessments=[root];
  const dimension=variant==='read-word'?'read':variant==='choose-picture'?'look':
    variant==='choose-meaning'?'en-zh':variant==='choose-sentence'||variant==='question'?'zh-en':undefined;
  if(variant==='draft'||dimension){
    delete root.completedAt;delete root.submittedAt;delete root.job;
    for(const item of items){
      delete item.result;delete item.reviews;
      if(!isChoiceQuestion(item))item.response={version:1,kind:'skipped',answeredAt:at};
    }
    if(dimension){
      const next=items.find(item=>item.dimension===dimension)!;
      delete next.response;delete next.selectedId;
      if(variant==='choose-sentence'){
        next.answerFormat='sentence-choice';
        next.cue={version:2,kind:'context',text:'选词补句',sentence:'A gift ___ you.'};
        next.choices=words.slice(0,3);
      }
      if(variant==='choose-picture')next.choices=words.slice(0,3);
    }
  }else if(variant==='archive'){
    for(let i=1;i<=6;i++){
      const date=new Date(Date.parse(at)-i*86400000).toISOString();
      assessments.unshift({...root,id:'history-'+i,startedAt:date,submittedAt:date,completedAt:date});
    }
    const legacy={...structuredClone(root),id:'ui-onsite'};
    delete legacy.oralScoring;delete legacy.workflow;assessments.unshift(legacy);
    const manual={...structuredClone(root),id:'ui-original'};
    delete manual.oralScoring;delete manual.completedAt;
    for(const item of manual.items)if(!isChoiceQuestion(item)){delete item.reviews;delete item.result;}
    assessments.push(manual);
  }else if(variant==='sentence'){
    const item=items.find(row=>row.dimension==='zh-en')!;
    const retry:AssessmentSession={...root,id:'ui-sentence',startedAt:later,submittedAt:later,completedAt:later,
      oralScoring:{version:1,originalId:root.id},items:[{...item,choices:words,answerFormat:'sentence-choice',
        cue:{version:2,kind:'context',text:'选词补句',sentence:'A gift ___ you.'},result:'correct',selectedId:item.word.id,
        response:{kind:'choice',answeredAt:later,version:1}}]};
    assessments.push(retry);
  }else if(variant==='manual'){
    delete root.oralScoring;
    delete root.completedAt;
    for(const item of items)if(!isChoiceQuestion(item)){delete item.result;delete item.reviews;}
  }else if(variant==='retry'){
    // The first attempt and retry share question IDs. Preserve nine recordings
    // and a final word count of 2/5 with five unconfirmed answers.
    const repeated=items.filter(item=>!isChoiceQuestion(item)).slice(0,9);
    const retry:AssessmentSession={...root,id:'ui-retry',startedAt:later,submittedAt:later,completedAt:later,
      oralScoring:{version:1,originalId:root.id},achievement:{wordIds:words.slice(3).map(w=>w.id),characters:[],animations:[]},
      items:repeated.map(item=>({...item,response:{...item.response!,answeredAt:later},
        reviews:item.reviews!.map(review=>({...review,at:later}))}))};
    for(const item of repeated){item.result='unconfirmed';item.reviews![0].result='unconfirmed';}
    assessments.push(retry);
  }else if(variant==='complete'){
    root.achievement={wordIds:root.wordIds,characters:[],animations:[]};
  }else if(variant==='failed'||variant==='processing'){
    root.job={status:variant==='failed'?'failed':'transcribing',stage:'transcribe',runs:1};
    delete root.completedAt;
    for(const row of items.filter(item=>!isChoiceQuestion(item)).slice(2)){delete row.reviews;delete row.result;}
  }
  const assessmentAttempts=assessments.flatMap(session=>session.items.filter(item=>item.result).map(item=>({
    id:session.id+'-'+item.id,sessionId:session.id,itemId:item.id,wordId:item.word.id,learningVersion:item.word.learningVersion,
    dimension:item.dimension,result:item.result!,source:isChoiceQuestion(item)?'server' as const:'system' as const,
    createdAt:session.submittedAt!,confirmedAt:session.submittedAt!,reviewVersion:item.reviews?.at(-1)?.version
  })));
  return {assessments,assessmentAttempts};
}
