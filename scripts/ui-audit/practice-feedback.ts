import assert from 'node:assert/strict';
import type {Page} from 'playwright-core';
import type {Store} from '../../server/store.ts';
import type {PracticeFeedback} from '../../shared/contracts.ts';
import {installDemo,prepare} from '../game-audit/fixture.ts';
import type {Scene} from './observe.ts';

// Exercise real mic controls, private upload, current-take checks and reveal.
// Substitute only the audio input and the recognizer's verdict in this disposable profile.
export async function visitPracticeFeedback(page:Page,origin:string,store:Store,inspect:(scene:Scene)=>Promise<void>){
  await installDemo(page,origin);
  const path=origin+'/api/practice-recordings/*/feedback?*';
  let outcome:PracticeFeedback='unclear';
  await page.route(path,async route=>{
    const response=await route.fetch();
    assert.equal(response.status(),200);
    const reply=await response.json();
    assert.equal(reply.feedback,'unavailable');
    await route.fulfill({response,json:{...reply,feedback:outcome}});
  });
  const open=async(standard=false)=>{
    await page.goto('about:blank');
    const {session}=prepare(store,'portal');
    if(standard)store.mutate(data=>{
      const s=data.sessions.find(s=>s.id===session.id)!;
      const a=s.activities![0];
      a.kind='standard';a.step='practice-zh-en';
      s.tasks![0].steps=[a.step];
      delete s.packGame;
      data.settings.voiceEnabled=false;
    });
    await page.goto(origin+'/#play');
    await page.locator(standard?'.task-mic-action':'.oral-record').first().waitFor();
    if(await page.locator('dialog.task-help-dialog[open]').count())await page.keyboard.press('Escape');
    return session.id;
  };
  const record=async(feedback:PracticeFeedback,title:string,check:string,standard=false,retry=false)=>{
    outcome=feedback;
    const mic=page.locator(standard?'.task-mic-action':'.oral-record');
    if(retry)await page.getByRole('button',{name:'再说一遍',exact:true}).click();
    else await mic.click();
    await page.locator(standard?'.task-mic-disc.is-recording':'.oral-record.is-recording').waitFor();
    await page.waitForTimeout(800);
    await mic.click();
    const ready='.practice-notice[data-feedback="'+feedback+'"]';
    await page.locator(ready).waitFor();
    if(standard)await page.getByRole('button',{name:'继续',exact:true}).waitFor();
    if(feedback==='different'||feedback==='close')await page.locator('.game-voice[data-turn=answer] .turn-listen:enabled').waitFor();
    await inspect({key:'practice-'+feedback,title:'练习口答 · '+title,source:'src/oral-practice.tsx',ready,check});
  };
  try{
    const game=await open();
    await record('unclear','没听清','可重新说或听答案，保留原音，不提前揭晓。');
    assert.equal(await page.locator('.portal-answer').count(),0);
    await record('different','听示范','听到其他词后展示正确示范，仍可重录。');
    await record('matched','重录说对','绿色反馈替换上一遍提示，三个回放按钮不遮挡。');
    assert.equal(store.read().practiceRecordings?.filter(t=>t.sessionId===game).length,3);
    assert.equal(store.read().attempts.length,0);
    const near=await open();
    await record('close','发音接近','星光提示与听答案按钮明确分开，可直接继续，保留重录入口。');
    const notice=page.locator('.practice-notice[data-feedback="close"]');
    assert.match(await notice.innerText(),/很接近/);
    await page.locator('.oral-record:enabled').waitFor();
    assert.equal(store.read().practiceRecordings?.filter(t=>t.sessionId===near).length,1);
    assert.equal(store.read().attempts.length,0);
    await open(true);
    await record('unavailable','识别不可用','录音已保存，可听自己或直接继续。',true);
    await record('timeout','识别超时','等待有上限，保留继续和重录。',true,true);
    assert.equal(store.read().assessmentAttempts?.length,0);
  }finally{await page.unroute(path);}
}
