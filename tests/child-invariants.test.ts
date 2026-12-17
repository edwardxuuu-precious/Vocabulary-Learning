import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createApp} from '../server/index.ts';
import {DatabaseSync} from 'node:sqlite';
import {screenUseLimitMs,screenRestMs} from '../shared/screen-time.ts';
import {animationWatch} from '../server/animation-watch.ts';
import {animationDailyMs,animationLeaseMs,type WatchAction} from '../shared/animation-watch.ts';
import {companionUnlockSummary,companionUnlockSize,unlockableCompanions,type CurrentCompanionRewardLedger} from '../shared/companion-unlocks.ts';
import {companionIds} from '../shared/companions.ts';
import {meaningChoices,meaningOptions} from '../shared/assessment-meaning.ts';
import {judgeSystemOralAnswer} from '../server/assessment-annotation.ts';
import {learningWordAudio} from '../src/word-introduction.ts';
import type {AssessmentItem} from '../shared/contracts.ts';
import type {AssessmentSession} from '../shared/contracts.ts';
import {assessmentDimensions} from '../shared/assessment.ts';
import {systemAssessmentProgress} from '../shared/system-assessment.ts';

test('full results require all four frozen questions; partial imports and unrelated retry snapshots cannot pass a word',()=>{
  const at='2026-12-01T03:00:00Z';
  const word={id:'w',term:'at',meaning:'在',imageUrl:'/fixture',learningVersion:0};
  const questions=assessmentDimensions.map(dimension=>({id:dimension,dimension,word,choices:[],result:'correct' as const}));
  for(let mask=0;mask<16;mask++){
    const root:AssessmentSession={id:'root',mode:'full',startedAt:at,submittedAt:at,wordIds:['w'],oralScoring:{version:1},items:questions.filter((_,i)=>mask&(1<<i))};
    assert.equal(systemAssessmentProgress([root],root)!.passed,mask===15?1:0,'mask '+mask);
  }
  const root:AssessmentSession={id:'root',mode:'full',startedAt:at,submittedAt:at,wordIds:['w'],oralScoring:{version:1},items:questions.map(q=>({...q,result:q.dimension==='zh-en'?'unconfirmed':'correct'}))};
  for(const replacement of [{...word,meaning:'另一个义项'},{...word,id:'other'},{...word,learningVersion:1}]){
    const retry:AssessmentSession={...root,id:'retry',oralScoring:{version:1,originalId:'root'},items:[{...questions[0],word:replacement}]};
    assert.equal(systemAssessmentProgress([root,retry],root)!.passed,0);
  }
  for(const result of ['correct','incorrect','skipped'] as const){
    const retry:AssessmentSession={...root,id:'retry',oralScoring:{version:1,originalId:'root'},items:[{...questions[0],answerFormat:'sentence-choice',result}]};
    const progress=systemAssessmentProgress([root,retry],root)!;
    assert.equal(progress.passed,0);assert.equal(progress.sentenceChoices.get(questions[0].id)?.result,result);
    assert.equal(progress.answerSessions.get(questions[0].id),'root');
  }
});

function sequence(seed:number){
  let state=seed>>>0;
  return (limit:number)=>{state=(Math.imul(1664525,state)+1013904223)>>>0;return Math.floor((state/2**32)*limit);};
}

test('award thresholds agree with the independent per-character specification at every current-word boundary',()=>{
  const key=(i:number)=>'w'+String.fromCharCode(97+Math.floor(i/676),97+Math.floor(i/26)%26,97+i%26);
  const learned:CurrentCompanionRewardLedger['learned']=[];
  for(let n=0;n<=1961;n++){
    for(const legacy of [0,1,97,98])for(const granted of [false,true]){
      const summary=companionUnlockSummary({version:2,learned,reviewed:[],legacyReviewUnlocks:legacy,...(granted?{parentGrantedOptimusAnimation:true}:{})});
      const pictures=new Set(summary.unlockedIds), videos=new Set(summary.animationUnlockedIds);
      assert.equal(videos.has('optimus'),granted||n>=10);assert.equal(videos.has('megatron'),n>=20);
      for(const [i,id] of unlockableCompanions.entries()){
        assert.equal(pictures.has(id),i<legacy||n>=20*(i-legacy)+10);
        assert.equal(videos.has(id),i<legacy||n>=20*(i-legacy)+20);
      }
      assert.ok([...videos].every(id=>pictures.has(id)));
      assert.equal(summary.allUnlocked,videos.size===companionIds.length);
      if(summary.nextReward){
        assert.ok(summary.nextReward.remaining>0);
        assert.ok(!(summary.nextReward.kind==='animation'?videos:pictures).has(summary.nextReward.companionId));
      }
    }
    learned.push({term:key(n),day:'2026-12-01'});
  }
  assert.equal(companionUnlockSize,10);
});

test('arbitrary renew, stop, restart and competing tabs debit just the union of granted windows',()=>{
  for(let seed=1;seed<=100;seed++){
    const random=sequence(seed),db=new DatabaseSync(':memory:');
    try{
      const base=Date.UTC(2026,11,1),actions:WatchAction[]=['start','renew','stop'];
      let t=0,owner=-1,deadline=0,spent=0;
      for(let step=0;step<160;step++){
        const who=random(3), action=actions[random(3)], dt=random(animationLeaseMs*2);
        spent+=Math.min(dt,Math.max(0,deadline-t));t+=dt;
        if(t>=deadline)owner=-1;
        const allowed=spent<animationDailyMs&&(owner===who||owner===-1&&action==='start')&&action!=='stop';
        const got=animationWatch(db,new Date(base+t),String(who),action);
        const trace='seed='+seed+' step='+step;
        assert.equal(got.remainingMs,animationDailyMs-spent,trace);
        assert.equal(got.state==='open',allowed,trace);
        if(allowed){owner=who;deadline=t+Math.min(animationLeaseMs,animationDailyMs-spent);assert.equal(got.validForMs,deadline-t,trace);}
        if(action==='stop'&&owner===who){owner=-1;deadline=t;}
      }
    }finally{db.close();}
  }
});

test('Shanghai midnight, process restart and wall-clock rollback do not mint minutes in the old day',()=>{
  assert.equal(animationDailyMs,30*60_000);
  const db=new DatabaseSync(':memory:');
  try{
    const boundary=Date.parse('2026-12-02T00:00:00+08:00');
    for(let offset=1;offset<=9000;offset+=704){
      db.exec('DROP TABLE IF EXISTS animation_watch');
      const ask=(time:number,action:WatchAction)=>animationWatch(db,new Date(time),'a',action);
      assert.equal(ask(boundary-offset,'start').validForMs,offset);
      for(const action of ['renew','start'] as const)assert.equal(ask(boundary-offset-500,action).validForMs,0);
      assert.equal(ask(boundary,'renew').state,'expired');
      assert.equal(ask(boundary,'start').remainingMs,animationDailyMs);
      let now=boundary;
      while(now<boundary+animationDailyMs){now+=Math.min(animationLeaseMs/2,boundary+animationDailyMs-now);ask(now,'renew');}
      assert.equal(ask(now-3600000,'start').validForMs,0);
    }
  }finally{db.close();}
});

const norm=(s:string)=>s.normalize('NFKC').trim().toLowerCase();
test('text options never turn another spelling of the displayed word or its meaning into a distractor',()=>{
  const target={id:'t',term:'at',meaning:'在'};
  for(const spelling of ['at','AT',' at ','ａｔ'])for(const meaning of ['在','在……处','另外一个义项']){
    const other={id:'u',term:spelling,meaning},different={id:'d',term:'dog',meaning:'狗'};
    for(const pool of [[target,other,different],[different,other,target],[other,different,target]]){
      const choices=meaningChoices(target,pool);
      assert.deepEqual(choices.map(row=>row.id),['t','d']);
      assert.equal(new Set(choices.map(row=>norm(row.term))).size,choices.length);
      assert.ok(!meaningOptions(choices[1]).some(key=>meaningOptions(target).includes(key)));
    }
  }
});

test('a reliable final word survives weak guesses; conflicting simultaneous readings from the same model cannot depend on list order',()=>{
  for(const term of ['at','but','brown','came','all','jump','red','inside']){
    const word={id:term,term,meaning:'工程示例',imageUrl:'/fixture',learningVersion:0};
    const item:AssessmentItem={id:term,dimension:'read',word,choices:[],response:{version:1,kind:'recording',answeredAt:'2026-12-01T00:00:00Z'}};
    const votes=(texts:string[])=>texts.map(text=>({engine:'sense' as const,text}));
    for(const raw of [term,term.toUpperCase(),term+'!','wrong, I mean '+term]){
      const got=judgeSystemOralAnswer(item,votes([raw,raw]),[word],[{engine:'whisper',text:'guess',usable:false}]);
      assert.equal(got.result,'correct',raw);assert.equal(new Set(got.engines).size,got.engines.length);
    }
    for(const texts of [[term,'wrong'],['wrong',term]])assert.equal(judgeSystemOralAnswer(item,votes(texts),[word]).result,'unconfirmed',texts.join(','));
    assert.deepEqual(learningWordAudio(term),{text:term,locale:'en-US',tone:'clear',teachingWord:true,cacheOnly:true,allowLocalFallback:false});
  }
});

test('across arbitrary character identities only independently earned or explicitly granted films can acquire a lease, and watching earns no grade',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'playroom-film-access-'));
  let time=Date.parse('2026-12-01T02:00:00Z');
  const app=createApp({dataDir:dir,clock:()=>new Date(time)});
  try{
    app.store.mutate(data=>{data.companionRewards={version:2,learned:[],reviewed:[],legacyReviewUnlocks:0,parentGrantedOptimusAnimation:true};});
    const before=app.store.read();
    await new Promise<void>(done=>app.server.listen(0,'127.0.0.1',done));
    const base='http://127.0.0.1:'+(app.server.address() as {port:number}).port;
    const clientId=crypto.randomUUID();
    const call=(companionId:string,extra:Record<string,unknown>={})=>fetch(base+'/api/animation/watch',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'start',companionId,clientId,...extra})});
    for(const id of companionIds)assert.equal((await call(id)).status,id==='optimus'?200:403,id);
    for(const field of ['remainingMs','day','unlocked','usedMs'])assert.equal((await call('optimus',{[field]:0})).status,400,field);
    assert.equal((await (await call('optimus',{clientId:crypto.randomUUID()})).json()).state,'elsewhere');
    await call('optimus',{action:'stop'});
    app.store.screenTime.heartbeat(clientId,true);
    for(let step=0;step<screenUseLimitMs;step+=10_000){
      time+=10_000;
      app.store.screenTime.heartbeat(clientId,true);
    }
    for(const action of ['start','renew']){
      assert.equal((await call('optimus',{action})).status,423);
    }
    assert.equal((await call('optimus',{action:'stop'})).status,200);
    time+=screenRestMs;
    assert.equal((await (await call('optimus')).json()).remainingMs,animationDailyMs);
    await call('optimus',{action:'stop'});
    assert.deepEqual(app.store.read(),before);
  }finally{await app.close();rmSync(dir,{recursive:true,force:true});}
});
