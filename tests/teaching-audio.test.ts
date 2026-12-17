import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {spokenText} from '../server/teaching-audio.ts';
import {getCachedSpeech,synthesizeSpeech,streamSpeech,estimateTtsCost} from '../server/integrations/speech-router.ts';

test('our uses the full homophone only for isolated English teaching audio',()=>{
  const voice={locale:'en-US',teachingWord:true};
  for(const term of ['our','Our','OUR',' our '])assert.equal(spokenText(term,voice),'hour');
  for(const text of ['all','are','hour','ours','four','your','our dog','This is our house.'])assert.equal(spokenText(text,voice),text);
  assert.equal(spokenText('our',{locale:'zh-CN',teachingWord:true}),'our');
  assert.equal(spokenText('our',{locale:'en-US'}),'our');
  assert.equal(spokenText('our'),'our');
});

test('teacher lookup, playback and streaming select the same reviewed clip over the old cache',async t=>{
  const dataDir=mkdtempSync(join(tmpdir(),'teacher-pronunciation-'));
  t.after(()=>rmSync(dataDir,{recursive:true,force:true}));
  const vars={ELEVENLABS_VOICE_ID_EN:'sample',ELEVENLABS_TTS_MODEL:'eleven_v4_turbo',ELEVENLABS_TTS_CNY_PER_MILLION:'400'};
  for(const [key,value] of Object.entries(vars)){
    const prev=process.env[key];process.env[key]=value;
    t.after(()=>{if(prev===undefined)delete process.env[key];else process.env[key]=prev;});
  }
  const dir=join(dataDir,'speech','elevenlabs');mkdirSync(dir,{recursive:true});
  const sample=(text:string)=>{
    const key=createHash('sha256').update(JSON.stringify(['elevenlabs-dialogue-v1','en-US','sample','eleven_v4_turbo','clear',0.85,text,'mp3_44100_128'])).digest('hex');
    const path=join(dir,key+'.mp3');writeFileSync(path,Buffer.from('ID3'+text.repeat(40)));return path;
  };
  const original=sample('our'),all=sample('all');
  const input={dataDir,text:'our',locale:'en-US' as const,teachingWord:true,beforeRequest(){throw Error('unexpected cloud request');}};
  assert.equal(await getCachedSpeech(input),undefined);
  const full=sample('hour');
  assert.equal(await getCachedSpeech(input),full);
  assert.equal(await getCachedSpeech({...input,text:'all'}),all);
  assert.notEqual(original,full);
  assert.equal((await synthesizeSpeech(input)).filePath,full);
  const stream=await streamSpeech(input);assert.equal(stream.cached,true);
  const chunks:Buffer[]=[];for await(const c of stream.stream)chunks.push(Buffer.from(c));
  assert.equal(Buffer.concat(chunks).toString(),'ID3'+'hour'.repeat(40));
  assert.equal((await stream.completed).filePath,full);
  assert.equal(input.text,'our');
  assert.equal(estimateTtsCost('our',input),estimateTtsCost('hour',input));
  assert.ok(estimateTtsCost('our',input)>estimateTtsCost('all',input));
});
