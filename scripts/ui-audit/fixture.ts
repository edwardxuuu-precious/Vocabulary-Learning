import type {Store} from '../../server/store.ts';
import type {Plugin} from 'vite';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { surfacePlugin,type Surface } from './surfaces.ts';
import { build } from 'vite';
import { resultFixture,type ResultCase } from './result-fixture.ts';
import type { Page } from 'playwright-core';
import type { LearningStep } from '../../shared/contracts.ts';
import { visualTheme } from '../../shared/visual-theme.ts';

// Only the in-memory bundle from this invocation is eligible for a check. Do not
// open the family installation, load its .env, reuse dist or create real lessons.
export async function withFixture(run:(pageOrigin:string, install:(page:Page)=>Promise<void>,seedResult:(state:ResultCase)=>void,store:Store)=>Promise<void>,inventory:Surface[]=[],extra:Plugin[]=[]){
  const bundles=await build({envFile:false,plugins:[surfacePlugin(inventory),...extra],logLevel:'error',build:{write:false,copyPublicDir:false}});
  const assets=new Map<string,Buffer>();
  for(const bundle of [bundles].flat()){
    if(!('output' in bundle))throw Error('巡检需要一次性构建');
    for(const item of bundle.output)assets.set('/'+item.fileName,Buffer.from(item.type==='chunk'?item.code:item.source));
  }
  if(!assets.has('/index.html'))throw Error('缺少本次构建的入口');
  const env=process.loadEnvFile;
  process.loadEnvFile=()=>{};
  const {createApp}=await import('../../server/index.ts').finally(()=>{process.loadEnvFile=env;});
  const dir=mkdtempSync(join(tmpdir(),'playroom-ui-audit-'));
  const audio=join(dir,'speech','sample.wav');
  const off={configured:false,available:false,status:'disabled',detail:'隔离示例'};
  const disabled=async():Promise<never>=>{throw Error('界面巡检不能调用外部服务');};
  const app=createApp({dataDir:dir,studyExecution:true,chatEnabled:false,observationAudience:'engineering',
    integrations:{probeIntegrations:async()=>({speech:off,codex:off}),getCachedSpeech:async()=>audio,
      transcribeSpeech:disabled,synthesizeSpeech:disabled,streamSpeech:disabled,enrichVocabulary:disabled},
    challengeServices:{recognize:disabled}});
  try{
    mkdirSync(join(dir,'speech'),{recursive:true});
    const silent=Buffer.alloc(3244);
    silent.write('RIFF'); silent.writeUInt32LE(silent.length-8,4); silent.write('WAVEfmt ',8);
    silent.writeUInt32LE(16,16); silent.writeUInt16LE(1,20); silent.writeUInt16LE(1,22);
    silent.writeUInt32LE(16000,24); silent.writeUInt32LE(32000,28); silent.writeUInt16LE(2,32);
    silent.writeUInt16LE(16,34); silent.write('data',36); silent.writeUInt32LE(silent.length-44,40);
    writeFileSync(audio,silent);
    app.store.mutate(data=>{
      data.profile.nickname='工程示例';
      data.settings.monthlyBudgetCny=0;
      data.settings.voiceEnabled=false;
      const startedAt='2026-01-01T06:00:00.000Z';
      data.packs=[1,2].map(i=>({id:'sample'+i,title:'Level '+i,enabled:true,createdAt:startedAt,confirmedAt:startedAt}));
      const art=Object.values(visualTheme.characters);
      const words=[['for','给，供'],['where','在哪里'],['two','二，两个'],['I','我'],['the','这个，那个（特指）'],
        ['jump','跳'],['big','大的'],['me','我（作宾语）'],['see','看见'],['a','一个'],['together','一起'],['yellow','黄色']];
      data.words=Array.from({length:91},(_,i)=>{
        const [term,meaning]=words[i%words.length];
        return {id:'word'+i,packId:i<39?'sample1':'sample2',term,meaning,learningVersion:0,
          imageUrl:art[i%words.length].image,imageSource:'builtin',assetStatus:'approved'};
      });
      const used=data.words.filter((_,i)=>i<22||(i>=39&&i<64));
      const steps:LearningStep[]=['learn','listen','recognize','sound','read'];
      data.sessions=[{id:'example',startedAt,suspendedAt:'2026-01-01T06:08:00.000Z',endReason:'replaced',
        wordIds:used.map(w=>w.id),tasks:used.map(w=>({wordId:w.id,mode:'new',steps})),
        completedSteps:Object.fromEntries(used.map((w,i)=>[w.id,i<10?steps.slice(0,3):steps])),
        completedWordIds:used.slice(10).map(w=>w.id),rewardGranted:false,
        exposures:used.map(w=>({wordId:w.id,learningVersion:0,introducedAt:startedAt}))}];
      data.activeLearningSessionId=null;
    });
    app.server.listen(0,'127.0.0.1');
    await once(app.server,'listening');
    const addr=app.server.address();
    if(!addr||typeof addr==='string')throw Error('没有隔离端口');
    const origin='http://127.0.0.1:'+addr.port;
    await run(origin,async page=>{
      await page.route('**/*',async route=>{
        const url=new URL(route.request().url());
        if(url.origin!==origin){
          if(route.request().resourceType()==='document'&&route.request().frame()!==page.mainFrame())
            return route.fulfill({contentType:'text/html; charset=utf-8',body:'<body style="background:#101f42;color:white;display:grid;place-items:center;font:16px sans-serif">播放器示例</body>'});
          return route.abort();
        }
        const path=url.pathname==='/'?'/index.html':url.pathname;
        const body=assets.get(path);
        if(body){
          const contentType=path.endsWith('.js')?'text/javascript':path.endsWith('.css')?'text/css':'text/html';
          return route.fulfill({body,contentType:contentType+'; charset=utf-8'});
        }
        if(/^\/(api|media|assets)\//.test(path))return route.continue();
        return route.abort();
      });
    },variant=>app.store.mutate(data=>{Object.assign(data,resultFixture(data.words,variant));}),app.store);
  }finally{
    await app.close();
    rmSync(dir,{recursive:true,force:true});
  }
}
