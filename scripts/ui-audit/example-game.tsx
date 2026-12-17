import type {GameKind,LearningTask,LearningSession} from '../../shared/contracts.ts';
import {gameRegistry,seededRandom} from '../../shared/game-registry.ts';
import {buildActivities} from '../../shared/game-plan.ts';
import {extendedDemo} from '../game-material-fixtures.ts';
import {LearningGame} from '../../src/learning-games.tsx';

const idle=()=>{};
// The same demonstration materials and planner as the game rendering tests.
// This checks the board and a resumed, heard state. It cannot award progress.
export function ExampleGame({kind}:{kind:GameKind}){
  const {words}=extendedDemo(kind==='mimic'?'pantomime':kind);
  if(kind==='mimic')words.splice(2);
  const tasks:LearningTask[]=words.map(w=>({wordId:w.id,mode:'new',steps:['learn','listen','recognize','read','sound','recall','spell']}));
  const activities=buildActivities(tasks,words,seededRandom(kind),{
    forcedKind:kind,allowedKinds:[kind],familyEnabled:true,contextEnabled:true
  }).filter(a=>a.kind===kind);
  const [activity]=activities;
  if(!activity||!gameRegistry.some(g=>g.kind===kind))throw Error('找不到示例题面 '+kind);
  const session:LearningSession={id:'ui-game',wordIds:words.map(w=>w.id),completedWordIds:[],startedAt:'2026-01-01T05:00:00Z',
    rewardGranted:false,tasks,activities,activityStates:{[activity.id]:{heard:true}},completedSteps:{}};
  return <LearningGame activity={activity} session={session} busy={false} playing={false} onAction={idle} onHome={idle} onPause={idle} stopAudio={idle}/>;
}
