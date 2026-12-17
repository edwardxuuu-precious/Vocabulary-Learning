import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {join,resolve,sep} from 'node:path';
import {tmpdir} from 'node:os';
import {createApp} from '../server/index.ts';
import {validateBackup} from '../server/store.ts';
import {illustrationSource,illustrationUrl} from '../shared/illustration-review.ts';
import {approvedIllustrations} from '../shared/illustration-review.ts';

const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
test('illustrations use the exact seen version and parent grant, with word history and originals preserved',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'playroom-review-'));
  const app=createApp({dataDir:dir});
  try{
    mkdirSync(join(dir,'images','transformers-lead-v1'),{recursive:true});
    const original=readFileSync('public/assets/sentence-scenes/black-backpack.png');
    const newWord=readFileSync('public/assets/sentence-scenes/at-school.png');
    const newSentence=readFileSync('public/assets/sentence-scenes/high-five.png');
    writeFileSync(join(dir,'images','original.png'),original);
    app.store.mutate(data=>{
      data.packs[0].isSample=false;
      Object.assign(data.words[0],{term:'black',meaning:'黑色的',imageUrl:'/media/images/original.png',assetStatus:'approved'});
    });
    const before=app.store.read(),word=before.words[0];
    const proposals=(['word','sentence'] as const).map((kind,index)=>{
      const file=index?newSentence:newWord,sha256=digest(file);
      writeFileSync(join(dir,illustrationUrl(sha256).slice(7)),file);
      const sourceUrl=illustrationSource(word,kind);
      assert.ok(sourceUrl);
      return {kind,sourceUrl,wordId:word.id,term:word.term,meaning:word.meaning,learningVersion:word.learningVersion??0,sourceHash:digest(original),sha256};
    });
    writeFileSync(join(dir,'illustration-proposal.json'),JSON.stringify(proposals));
    await new Promise<void>(done=>app.server.listen(0,'127.0.0.1',done));
    const base='http://127.0.0.1:'+(app.server.address() as {port:number}).port;
    const route=base+'/api/illustration-review';
    const request={method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pin:'304982'})};
    assert.equal((await fetch(route)).ok,false);
    assert.equal((await fetch(route,request)).ok,false);
    const grant=(await (await fetch(base+'/api/parent-gate',request)).json()).assessmentGrant;
    const headers={...request.headers,Authorization:'Bearer '+grant.token};
    const batch=await (await fetch(route,{headers})).json();
    assert.equal(batch.items.length,2);
    const apply=(version:string,selected:string[])=>fetch(route,{method:'POST',headers,body:JSON.stringify({version,selected})});
    const getHash=async(url:string)=>digest(Buffer.from(await (await fetch(base+url)).arrayBuffer()));
    assert.equal(await getHash(word.imageUrl),digest(original));
    const selected=proposals.map(p=>p.sha256);
    assert.equal((await apply('stale',selected)).status,409);
    assert.equal((await apply(batch.version,[selected[0],selected[0]])).status,409);
    const first=join(dir,illustrationUrl(selected[0]).slice(7));
    writeFileSync(first,original);
    assert.equal((await apply(batch.version,selected)).status,409);
    assert.deepEqual(app.store.read(),before);
    writeFileSync(first,newWord);
    assert.equal((await apply(batch.version,selected)).status,200);
    assert.equal((await apply(batch.version,selected)).status,409);
    for(const row of proposals)assert.equal(await getHash(row.sourceUrl),row.sha256);
    assert.equal(digest(readFileSync(join(dir,'images','original.png'))),digest(original));
    const after=app.store.read();
    assert.equal(approvedIllustrations(validateBackup(app.store.exportBackup()).data).size,2);
    assert.deepEqual(after.sessions,before.sessions);
    assert.deepEqual(after.attempts,before.attempts);
    assert.deepEqual(after.progress,before.progress);
    assert.deepEqual(after.assessments,before.assessments);
    assert.equal(after.words[0].imageUrl,word.imageUrl);
    app.store.mutate(data=>{data.words[0].learningVersion=1;});
    assert.equal(await getHash(word.imageUrl),digest(original));
  }finally{
    await app.close();
    assert.ok(resolve(dir).startsWith(resolve(tmpdir())+sep));
    rmSync(dir,{recursive:true,force:true});
  }
});
