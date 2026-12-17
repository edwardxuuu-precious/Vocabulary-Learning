import type {AssessmentDimension,AssessmentItem,AssessmentJob,AssessmentSession,ListeningVerdict} from './contracts.ts';

export const listeningVerdicts=['correct','incorrect','unconfirmed'] as const;
export const listeningLabels:Record<ListeningVerdict,string>={correct:'答对',incorrect:'需要再练',unconfirmed:'听不清 / 难以判断'};
export const annotationLabels={matched:'答对',practice:'需要再练',unclear:'待回听'} as const;

export function listeningItems(session:AssessmentSession){
  return session.items.filter(item=>item.response?.kind==='recording'&&(!item.reviews?.length||item.listeningCheck));
}

export function annotationTally(items:AssessmentItem[]){
  const tally={total:items.length,checked:0,matched:0,falseWrong:0,falseRight:0,machineClear:0,machineUnclear:0,pending:0,humanUnclear:0};
  for(const item of items){
    const verdict=item.proposal?.verdict, judge=item.listeningCheck?.verdict;
    if(judge)tally.checked++;
    if(judge==='unconfirmed')tally.humanUnclear++;
    if(verdict===undefined)tally.pending++;
    else if(verdict==='unclear')tally.machineUnclear++;
    else{
      tally.machineClear++;
      if(judge==='correct'||judge==='incorrect'){
        if((judge==='correct')===(verdict==='matched'))tally.matched++;
        else if(judge==='correct')tally.falseWrong++;
        else tally.falseRight++;
      }
    }
  }
  return tally;
}

export type OralDimension=Exclude<AssessmentDimension,'look'>;
export interface AssessmentListeningView {
  id:string;
  items:AssessmentItem[];
  job?:AssessmentJob;
  byDimension:Record<OralDimension,ReturnType<typeof annotationTally>>;
  summary:ReturnType<typeof annotationTally>;
}
