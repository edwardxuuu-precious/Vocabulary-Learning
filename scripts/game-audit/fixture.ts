import type {Page} from 'playwright-core';
import type {Store} from '../../server/store.ts';
import type {GameKind,LearningSession} from '../../shared/contracts.ts';
import {gameRegistry,seededRandom} from '../../shared/game-registry.ts';
import {fixedPackGame} from '../../shared/pack-games.ts';
import {extendedDemo} from '../game-material-fixtures.ts';
import {visualTheme} from '../../shared/visual-theme.ts';
import {blankGuidance} from '../../shared/learning-guidance.ts';
import {resolve} from 'node:path';
import {randomUUID} from 'node:crypto';

// Called only with the disposable store created by ui-audit/fixture. No copied
// family data or approval, and no learner accounts or hosted services.
export function prepare(store:Store,kind:GameKind){
  const {words}=extendedDemo(kind==='mimic'?'pantomime':kind);
  if(kind==='mimic')words.splice(2);
  const game=gameRegistry.find(g=>g.kind===kind)!;
  const seed='round-audit-'+kind;
  const activities=fixedPackGame(words,kind,{familyEnabled:true,contextEnabled:true},seededRandom(seed));
  if(!activities.length)throw Error('没有可运行题面 '+kind);
  const session:LearningSession={
    id:randomUUID(),startedAt:new Date().toISOString(),completedWordIds:[],completedSteps:{},rewardGranted:false,
    wordIds:activities.map(a=>a.wordId),tasks:activities.map(a=>({wordId:a.wordId,mode:'review',steps:[a.step]})),
    packGame:{selection:kind,scopeWordIds:words.map(w=>w.id)},practicePackTitle:'隔离示例',practicePackId:'starter',
    entrySource:{entry:'review',kind:'game'},activities,activityStates:{},practiceOnly:true,gameSeed:seed,
    guidance:blankGuidance(),taskLimit:activities.length
  };
  store.mutate(data=>{
    if(data.profile.nickname!=='工程示例')throw Error('只允许在临时巡检档案中运行');
    data.packs=[{id:'starter',title:'隔离示例',enabled:true,createdAt:session.startedAt,confirmedAt:session.startedAt}];
    data.words=words; data.sessions=[session];data.activeLearningSessionId=session.id;
    data.attempts=[];data.progress=[];data.stickers=[];data.assessments=[];data.assessmentAttempts=[];
    Object.assign(data.settings,{voiceEnabled:true,spellingEnabled:true,familyGamesEnabled:true,contextGamesEnabled:true});
  });
  return {game,session};
}

export async function installDemo(page:Page,origin:string){
  const art=Object.values(visualTheme.characters);
  await page.route(origin+'/media/images/game-demo/**',r=>{
    const id=[...new URL(r.request().url()).pathname].reduce((n,c)=>n+c.charCodeAt(0),0);
    return r.fulfill({path:resolve('public','.'+art[id%art.length].image)});
  });
  // Deterministic synthetic input replaces the microphone, not the recorder.
  await page.addInitScript(`(()=>{
    if(!navigator.mediaDevices)return;
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{
      const ctx=new AudioContext(),dest=ctx.createMediaStreamDestination(),tone=ctx.createOscillator();
      tone.connect(dest);tone.start();await ctx.resume();
      for(const track of dest.stream.getTracks()){
        const stop=track.stop.bind(track);track.stop=()=>{stop();void ctx.close();};
      }
      return dest.stream;
    }});
  })()`);
}
