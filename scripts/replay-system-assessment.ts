import {DatabaseSync} from 'node:sqlite';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {challengeReviewResult} from '../shared/assessment-cues.ts';
import {systemAssessmentProgress,type SystemRecognitionDiagnostic} from '../shared/system-assessment.ts';
import {assertChallengeAssets,challenge,saveSystemJudgment} from '../server/challenge-state.ts';
import {localImageAvailable} from '../server/pack-images.ts';
import {verifiedAssessmentAudio} from '../server/assessment-recording-file.ts';
import {localAssessmentRuntime} from '../server/integrations/assessment-local.ts';
import {Store,type StoredData} from '../server/store.ts';
import {saveSystemDiagnostics} from '../server/system-assessment-diagnostics.ts';
import {openSystemOralRecognition} from '../server/system-oral-recognition.ts';

const [id,...args]=process.argv.slice(2);
const apply=args[0]==='--apply-confirmed';
const filter=apply?args.slice(1):args;
if(!id||!(/^[a-f0-9-]{36}$/).test(id)||filter.length&&!(filter.length===2&&filter[0]==='--item'&&filter[1]))
  throw Error('Usage: node --import tsx scripts/replay-system-assessment.ts <system-round-id> [--apply-confirmed] [--item <item-id>]');
const itemId=filter[1];
const dataDir=resolve(process.env.PLAYROOM_DATA_DIR??'data');
const runtime=localAssessmentRuntime();
if(!runtime)throw Error('The local assessment runtime is not available.');
const db=new DatabaseSync(join(dataDir,'playroom.sqlite'),{readOnly:true});
let data:StoredData;
try{
  const row=db.prepare('SELECT body FROM documents WHERE id=1').get() as {body:string}|undefined;
  if(!row)throw Error('Assessment data is not available.');
  data=JSON.parse(row.body);
}finally{db.close();}
const session=data.assessments?.find(row=>row.id===id);
if(session?.job?.status!=='review'||!session.oralScoring)throw Error('Choose a finished system-scored round.');
if(itemId&&!session.items.some(item=>item.id===itemId&&item.response?.kind==='recording'&&item.reviews?.at(-1)?.source==='system'))
  throw Error('Choose a system-scored recording from this round.');
const root=data.assessments!.find(row=>row.id===(session.oralScoring?.originalId??id));
if(!root)throw Error('Original round is not available.');
function requireLatest(data:StoredData){
  const current=challenge(data,id);
  if(systemAssessmentProgress(data.assessments!,current)?.latest.id!==id)throw Error('A newer round already exists.');
  return current;
}
if(apply)requireLatest(data);
const recognizer=openSystemOralRecognition(root.items.map(item=>item.word),{runtime,dataDir});
const controller=new AbortController(),diagnostics:SystemRecognitionDiagnostic[]=[];
const upgrades=new Map<string,Awaited<ReturnType<typeof recognizer.recognize>>['judgment']>();
const projectRoot=fileURLToPath(new URL('../',import.meta.url));
let unavailable=0,mismatches=0;
try{
  for(const item of session.items){
    if(itemId&&item.id!==itemId)continue;
    if(item.response?.kind!=='recording'||item.reviews?.at(-1)?.source!=='system'||apply&&item.result!=='unconfirmed')continue;
    try{
      const {judgment,observations,finalAnswer}=await recognizer.recognize(item,verifiedAssessmentAudio(dataDir,item),controller.signal);
      const result=challengeReviewResult(item,judgment.result,data.words);
      if(result!==item.result)mismatches++;
      if(apply&&judgment.result==='correct'&&(result==='correct'||result==='hinted'))upgrades.set(item.id,judgment);
      diagnostics.push({itemId:item.id,result,source:'replay',reason:judgment.reason,observations,finalAnswer});
    }catch{unavailable++;}
  }
}finally{recognizer.close();}
if(apply&&diagnostics.length){
  const store=new Store(dataDir,undefined,'maintenance');
  try{
    store.mutate(currentData=>{
      const current=requireLatest(currentData);
      if(JSON.stringify(current)!==JSON.stringify(session))throw Error('The round changed during recognition. Run again.');
      for(const row of diagnostics){
        const item=current.items.find(item=>item.id===row.itemId)!;
        verifiedAssessmentAudio(dataDir,item);
        const upgrade=upgrades.get(item.id);
        if(!upgrade)continue;
        assertChallengeAssets(currentData,item,url=>localImageAvailable(projectRoot,dataDir,url));
        saveSystemJudgment(currentData,current,item,upgrade,store.clock(),'confirm-unresolved');
        if(item.result!==row.result)throw Error('The confirmation could not be recorded.');
        row.source='scoring';
      }
      saveSystemDiagnostics(dataDir,current,diagnostics,true);
      return current.id;
    });
  }finally{store.close();}
}else if(!apply)saveSystemDiagnostics(dataDir,session,diagnostics);
const unclear=diagnostics.filter(row=>session.items.some(item=>item.id===row.itemId&&item.result==='unconfirmed'));
const reasons:Record<string,number>={};
for(const row of unclear)reasons[row.reason]=(reasons[row.reason]??0)+1;
console.log(JSON.stringify({analyzed:diagnostics.length,unavailable,mismatches,updated:upgrades.size,reasons}));
