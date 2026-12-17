import {DatabaseSync} from 'node:sqlite';
import {join,resolve} from 'node:path';
import type {StoredData} from '../server/store.ts';
import {localAssessmentRuntime} from '../server/integrations/assessment-local.ts';
import {prepareAssessmentAnnotations} from '../server/assessment-prepared.ts';

const [id]=process.argv.slice(2);
if(!id||!(/^[a-f0-9-]{36}$/).test(id)||process.argv.length!==3)throw Error('Usage: node --import tsx scripts/prepare-assessment-annotations.ts <submitted-round-id>');
const dataDir=resolve(process.env.PLAYROOM_DATA_DIR??'data');
const runtime=localAssessmentRuntime();
if(!runtime)throw Error('The offline assessment runtime is not installed.');
const database=new DatabaseSync(join(dataDir,'playroom.sqlite'),{readOnly:true});
let data:StoredData;
try{
  const row=database.prepare('SELECT body FROM documents WHERE id=1').get() as {body:string}|undefined;
  if(!row)throw Error('Assessment data is not available.');
  data=JSON.parse(row.body);
}finally{database.close();}
const session=data.assessments?.find(row=>row.id===id);
if(!session)throw Error('Choose a submitted recorded round.');
console.log(JSON.stringify(await prepareAssessmentAnnotations(dataDir,session,data.words,runtime)));
