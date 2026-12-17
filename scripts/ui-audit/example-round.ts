import type {AppState,LearningSession} from '../../shared/contracts.ts';

export function exampleRound(state:AppState,start=0):LearningSession{
  const words=state.words.slice(start,start+5).map(w=>({...w,imageUrl:w.imageUrl!,learningVersion:w.learningVersion??0}));
  const steps=['learn','listen','recognize','sound','read'] as const;
  return {id:'example-round-'+start,wordIds:words.map(w=>w.id),completedWordIds:[],completedSteps:{},
    rewardGranted:false,startedAt:state.learningNow??new Date().toISOString(),entrySource:{entry:'learn',kind:'selected'},
    tasks:words.map(w=>({wordId:w.id,mode:'new',steps:[...steps]})),
    activities:words.flatMap(word=>steps.map(step=>({id:step+word.id,wordId:word.id,word,step,kind:'standard' as const,choices:words})))};
}
