import {ExampleGame} from './example-game.tsx';
import type {GameKind} from '../../shared/contracts.ts';
import {useEffect,useState} from 'react';
import type {AppState} from '../../shared/contracts.ts';
import {LearningSaveDialog} from '../../src/learning-save.tsx';
import {ReviewHelpDialog} from '../../src/review-support.tsx';
import {LearningReward} from '../../src/child-growth.tsx';
import {SentenceCourse} from '../../src/sentence-course.tsx';
import {ChildChallenge} from '../../src/child-challenge.tsx';
import {exampleRound} from './example-round.ts';

// Mounted only by the disposable Vite plugin, never by the installed app.
export function ExampleState(){
  const [state,setState]=useState<AppState>();
  useEffect(()=>{void fetch('/api/state').then(r=>r.json()).then(setState);},[]);
  if(!state)return null;
  const session=exampleRound(state);
  const close=()=>history.back(),reload=async()=>state;
  const action=location.hash.slice('#isolated-'.length);
  const words=state.words.slice(0,8);
  const sentences=['am','is','are'].map((term,i)=>({...words[i],term,meaning:'是'}));
  if(action.startsWith('play-'))return <div className="app screen-play"><ExampleGame kind={action.slice(5) as GameKind}/></div>;
  return <div className={'app screen-'+action}>
    {action==='save'&&<LearningSaveDialog save={async()=>({ok:false,message:'这段录音没有保存成功，请重试。'})} onCancel={close} onComplete={close}/>}
    {action==='review'&&<ReviewHelpDialog activity={session.activities![2]} audioEnabled={false} play={async()=>false}
      stopAudio={()=>{}} onFailed={()=>{}} onSkip={close} onRest={close} onClose={close}/>}
    {action==='challenge'&&<ChildChallenge state={state} reload={reload} onExit={close} initialWordIds={words.map(w=>w.id)}/>}
    {action==='reward'&&<LearningReward state={state} session={{...session,completedWordIds:session.wordIds,completedAt:session.startedAt}}
      onTest={close} onGrowth={close} onLearnUsage={close} onHome={close}/>}
    {action==='study-usage'&&<SentenceCourse state={state} reload={reload} words={sentences} onExit={close} onStarted={()=>{}} onReady={close}/>}
  </div>;
}
