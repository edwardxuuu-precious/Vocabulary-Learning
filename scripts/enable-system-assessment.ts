import {existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {challenge,enableSystemAssessment} from '../server/challenge-state.ts';
import {verifiedAssessmentAudio} from '../server/assessment-recording-file.ts';
import {localAssessmentRuntime} from '../server/integrations/assessment-local.ts';
import {Store} from '../server/store.ts';

const [id]=process.argv.slice(2);
if(!id||!(/^[a-f0-9-]{36}$/).test(id)||process.argv.length!==3)throw Error('Usage: node --import tsx scripts/enable-system-assessment.ts <submitted-round-id>');
const dataDir=resolve(process.env.PLAYROOM_DATA_DIR??'data');
if(!existsSync(join(dataDir,'playroom.sqlite'))||!localAssessmentRuntime())throw Error('Local assessment data or recognition runtime is unavailable.');
const store=new Store(dataDir);
try{
  const result=store.mutate(data=>{
    const session=challenge(data,id);
    const recorded=session.items.filter(item=>item.response?.recording);
    if(!session.oralScoring)for(const item of recorded)verifiedAssessmentAudio(dataDir,item);
    const active=enableSystemAssessment(data,id);
    return {enabled:active.oralScoring?.version===1,oralAnswers:recorded.length,status:active.job?.status};
  });
  console.log(JSON.stringify(result));
}finally{store.close();}
