/** Local disposable entry for browser UX and timing checks. The recognizer and teacher audio are fixtures. */
import {mkdtempSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {sentenceLesson} from '../shared/sentence-study.ts';
import {gameWord} from '../shared/game-plan.ts';
import {createSystemAssessment} from '../server/assessments.ts';

const dir=mkdtempSync(join(tmpdir(),'playroom-learning-qa-'));
const envLoader=process.loadEnvFile;process.loadEnvFile=()=>{};
const {createApp}=await import('../server/index.ts');process.loadEnvFile=envLoader;
const speechDir=join(dir,'speech','quality');mkdirSync(speechDir,{recursive:true});
const demo=join(speechDir,'fixture.wav');
const wave=Buffer.alloc(44+16000*2*3);
wave.write('RIFF');wave.writeUInt32LE(wave.length-8,4);wave.write('WAVEfmt ',8);wave.writeUInt32LE(16,16);wave.writeUInt16LE(1,20);wave.writeUInt16LE(1,22);wave.writeUInt32LE(16000,24);wave.writeUInt32LE(32000,28);wave.writeUInt16LE(2,32);wave.writeUInt16LE(16,34);wave.write('data',36);wave.writeUInt32LE(wave.length-44,40);
for(let i=0;i<(wave.length-44)/2;i++)wave.writeInt16LE(Math.round(1400*Math.sin(i*.085)),44+i*2);
writeFileSync(demo,wave);
const off={configured:false,available:false,status:'fixture',detail:'隔离体验'};
const app=createApp({rootDir:resolve('.'),dataDir:dir,studyExecution:true,chatEnabled:false,
  integrations:{probeIntegrations:async()=>({speech:off,codex:off}),getCachedSpeech:async()=>demo,synthesizeSpeech:async()=>{throw Error('仅使用夹具音频');}},
  challengeServices:{recognize:async()=>{await delay(3300);return [{engine:'sense',text:'apple'},{engine:'vosk',text:'apple'}];}}});
app.store.enablePack('starter',true);
app.store.mutate(data=>{
  const at=app.store.clock().toISOString();
  data.settings.monthlyBudgetCny=0;
  data.packs.push({id:'qa-words',title:'演示阶段',enabled:true,createdAt:at,confirmedAt:at});
  const rows=data.words.slice(0,10).map((w,i)=>({...w,id:'qa-'+i,packId:'qa-words',learningVersion:0}));
  Object.assign(rows[1],{term:'at',meaning:'在……处',partOfSpeech:'preposition'});
  data.words.push(...rows);
  const context=rows[1];data.sentenceStudies=[{word:gameWord(context),cue:sentenceLesson(context)!.cue,startedAt:at,
    demonstratedAt:at,model:'audio',attempts:[{term:context.term,at}],completedAt:at}];
  const ids=rows.slice(0,6).map(w=>w.id);
  data.profile.nickname='独立验收';data.sessions.push({id:'qa-history',wordIds:ids,completedWordIds:ids,startedAt:at,completedAt:at,rewardGranted:true});
  data.attempts.push(...ids.map(wordId=>({id:'qa-'+wordId,sessionId:'qa-history',wordId,learningVersion:0,skill:'listen' as const,correct:true,hinted:false,source:'click' as const,createdAt:at})));
});
const baseline=structuredClone(app.store.read());
const previous=app.server.listeners('request')[0] as (req:IncomingMessage,res:ServerResponse)=>void;
app.server.removeAllListeners('request');
app.server.on('request',(req,res)=>{
  const path=new URL(req.url!,'http://localhost');
  if(path.pathname==='/__quality/round'&&req.method==='POST'){
    const id=app.store.mutate(data=>{
      Object.assign(data,structuredClone(baseline));data.settings.voiceEnabled=path.searchParams.get('mute')!=='1';
      const dimensions=['look','read','en-zh','zh-en'] as const;
      const targets=dimensions.flatMap(dimension=>(dimension==='read'?['qa-0','qa-1']:dimension==='zh-en'?['qa-1']:['qa-0']).map(wordId=>({wordId,dimension})));
      const round=createSystemAssessment(data,{cueVersion:2},app.store.clock(),targets);
      return round.id;
    });
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify({id}));return;
  }
  if(path.pathname==='/__quality/tone.wav'){res.setHeader('Content-Type','audio/wav');res.end(wave);return;}
  previous(req,res);
});
app.server.listen(0,'127.0.0.1',()=>{const a=app.server.address();if(a&&typeof a==='object')console.log('QUALITY_PORT='+a.port);});
process.stdin.resume();process.stdin.on('end',()=>void app.close());
