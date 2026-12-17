import {visitPracticeFeedback} from './practice-feedback.ts';
import type {Store} from '../../server/store.ts';
import {visitLessons} from './lessons.ts';
import {visitBoards} from './boards.ts';
import {visitExpanded} from './expanded.ts';
import {visitStates} from './states.ts';
import { randomInt } from 'node:crypto';
import type { Page } from 'playwright-core';
import assert from 'node:assert/strict';
import type { ResultCase } from './result-fixture.ts';
import type { Scene } from './observe.ts';

// A scene has a positive ready signal, a source and a question for visual review.
// Exercise actual routes, keyboard navigation and dialogs, not screenshots of mocks.
export async function visit(page:Page,origin:string,inspect:(scene:Scene)=>Promise<void>,seedResult:(state:ResultCase)=>void,store:Store){
  const click=async(name:string)=>page.getByRole('button',{name,exact:true}).click();
  const go=async(hash:string)=>{
    await page.goto('about:blank');
    await page.goto(origin+'/#'+hash);
    await page.locator('.app').waitFor();
  };
  const home=async()=>{
    await go('home');
    await page.locator('.playroom-actions .ui-primary:enabled').waitFor();
  };
  const scene=(key:string,title:string,source:string,ready:string,check:string,main?:string)=>
    inspect({key,title,source:'src/'+source+'.tsx',ready,check,main});
  const packs=()=>page.locator('.stage-book:enabled').first();
  const album=()=>page.locator('.pack-progress button[data-stage=partial]').first();
  const swap=()=>page.locator('.today-word-list ol button').first();
  const close=async(selector:string)=>{
    await page.keyboard.press('Escape');
    await page.locator(selector).waitFor({state:'hidden'});
  };
  const focus=async(selector:string)=>{
    await page.locator(selector).first().waitFor();
    if(!await page.locator(selector).first().evaluate(el=>el===document.activeElement))throw Error('返回焦点丢失，关闭后应聚焦 '+selector);
  };
  // Cold start and service recovery are separate from an empty class or a failed save.
  let release!:()=>void;
  const waiting=new Promise<void>(resolve=>{release=resolve;});
  const startPath='**/api/state*';
  const offline=async(route:import('playwright-core').Route)=>{
    await waiting;
    await route.fulfill({status:503,json:{error:'暂时连不上学习服务。'}});
  };
  await page.route(startPath,offline);
  try{
    await page.goto(origin+'/#home',{waitUntil:'domcontentloaded'});
    await scene('startup','打开游乐园','main','.loading-screen [role=status]','首次读取时不短暂露出旧题、空成绩或错误按钮。');
    release();
    await scene('reconnect','本机连接失败','main','.loading-screen [role=alert]','保留具体错误和重连操作。','.loading-screen button');
  }finally{
    release();
    await page.unroute(startPath,offline);
  }
  await click('重新连接本地服务');
  await page.locator('.playroom-actions .ui-primary:enabled').waitFor();
  await home();
  await page.keyboard.press('Tab');
  const focused=await page.evaluate(()=>document.activeElement?.matches('button:focus-visible')&&getComputedStyle(document.activeElement).outlineStyle!=='none');
  if(!focused)throw Error('大厅首个键盘操作缺少可见焦点，请检查焦点顺序与描边。焦点位于 '+await page.evaluate(()=>document.activeElement?.outerHTML.slice(0,100)));
  await scene('home','学习大厅','entry-home','.playroom-links','标题让出人物区，金色按钮是第一步。卡片插画和入口一一对应。','.playroom-actions .ui-primary');
  await click('开始新一组');
  await scene('packs','选词书','today-new-words','.pack-progress','检查两册角色、封面底色和三类进度。数字与色带应来自同一组词。');
  const portrait=await packs().locator('.album-portrait img').getAttribute('src');
  await album().click();
  await scene('album','进度图册','lesson-record','dialog[open] .lesson-tile','一屏至多四个词。封面角色全身可见，翻页按钮可达。');
  if(await page.locator('.lesson-tile').count()>4||await page.locator('dialog[open] .album-portrait img').getAttribute('src')!==portrait)
    throw Error('图册页需保留封面角色，每页至多四张词卡。');
  await page.locator('.lesson-tile').first().click();
  await scene('word','单词详情','lesson-record','.album-reader','只突出一个词和待做步骤，保留回词卡和翻页。');
  await close('.album-reader');await focus('.lesson-tile');
  await close('dialog[open]');await focus('.pack-progress button[data-stage=partial]');
  await packs().click();
  await scene('selection','词量与选词','today-new-words','#group-quantity','确认按钮靠近词量，词义换行，换词入口清楚。','.today-word-actions .ui-primary');
  await swap().click();
  await scene('swap','换词弹窗','today-new-words','.word-replace-dialog[open]','长列表可滚动，取消后回原词。');
  await close('.word-replace-dialog');await focus('.today-word-list ol button');
  await home();await page.locator('[data-kind=library]').click();
  await scene('library','伙伴图鉴','companion-library','.library-rules','解锁与未解锁清楚可辨，卡面不要堆满说明。');
  await page.locator('.library-rules summary').click();
  await scene('library-open','图鉴规则','companion-library','.library-rules[open] dl','条件按项分组，正文与对应奖励靠近。');
  await home();await page.locator('[data-kind=growth]').click();
  await scene('growth','我的成长','child-growth','.growth-spotlight','突出已获得的进度，筛选操作与奖励说明分开。');
  await page.locator('.ui-sections button').last().click();
  await scene('growthwords','成长词汇','child-growth','#growth-words-title','数量和选中态容易辨认，词义能完整显示。');
  await home();await page.locator('[data-kind=test]').click();
  await scene('challenge','测试准备','child-challenge','.quest-plan-card','测试范围、三张预览图与开始按钮在同一组。','.quest-plan-card .quest-primary');
  await page.locator('.quest-stage-details summary').click();
  await scene('challenge-open','测试关卡','child-challenge','.quest-stage-details[open]','说明只在展开后显示，逐项对应关卡。');
  await go('learn');
  await scene('learn','学习新词','study-hub','.learning-hub','当前任务在前，其他入口不抢主动作。');
  await go('review');
  await scene('review','复习入口','study-hub','.learning-hub','复习范围和新词任务清楚分开，能回原入口。');
  await home();await click('家长空间');
  await scene('gate','家长验证','main','input[type=password]','表单可达、验证提示就在字段附近。');
  const pin=String(randomInt(100000,1000000));
  for(const field of await page.locator('input[type=password]').all())await field.fill(pin);
  await page.locator('input[type=password]').last().press('Enter');
  await scene('parent','词表备课','parent-space-ui','.studio-tabs [aria-current=page]','桌面侧栏和窄屏导航都能识别当前位置，检查封面与状态。');
  await page.locator('summary.parent-workspace-test-title').click();
  await page.getByRole('button',{name:'进入测试模式'}).waitFor();
  await scene('testmode','测试模式说明','parent-space-ui','summary.parent-workspace-test-title','说明与进入操作相邻，测试身份清楚可辨。');
  await page.locator('summary.parent-workspace-test-title').click();
  await click('学习记录');
  await scene('records','学习记录','parent-space-ui','.parent-records','先分组再展开，筛选和记录口径可辨。');
  await page.locator('.lesson-rounds>summary').click();
  await scene('rounds','逐轮记录','lesson-record','.lesson-rounds[open] .lesson-round-word','分页控制与单词就近展示，步骤按需展开。');
  await page.locator('.lesson-rounds>summary').click();
  await page.locator('.word-archive-card').first().click();
  await scene('detail','档案详情','word-learning-archive','dialog[open] .archive-word','同一词的学习步骤和正式测评结果分组显示。');
  await close('dialog[open]');await focus('.word-archive-card');
  await click('测试记录');
  await scene('results','家长测试记录（空）','main','.parent-challenge-records','无记录时仍有明确入口，避免显示虚构分数。');
  await click('设置');
  await scene('settings','家长设置','main','.parent-settings-layout','服务状态与对应操作并排，窄屏长字段能换行。');
  await page.locator('.parent-options>summary').first().click();
  await scene('preferences','更多设置','main','.parent-options[open]','设置项按用途归组，标题、单位和限制不脱节。');
  await home();await click('开始新一组');await packs().click();
  await page.locator('#group-quantity').selectOption('2');
  await click('开始学习这 2 个词');
  await scene('activity','学习题面','word-introduction-view','.task-primary-slot button','浅色题面内原图和词语优先，进度和下一步可见。','.task-primary-slot button');
  await click('保存休息');
  await scene('pause','休息弹窗','learning-topbar','.flow-pause-dialog[open]','继续和退出有明确主次，关闭后可回原题。');
  await close('.flow-pause-dialog');
  await home();
  await scene('resume','续学入口','entry-home','.playroom-actions .ui-secondary','续学和新开一组清楚分开，窄屏按钮不遮挡主角。','.playroom-actions .ui-secondary');

  const result=page.locator('.quest-result');
  const primary='.quest-result .ui-action-bar .ui-primary';
  const openResult=async (state:ResultCase)=>{
    await page.goto('about:blank');
    seedResult(state);
    if(state==='manual')await go('challenge/ui-round');
    else {await home();await page.locator('[data-kind=test]:enabled').click();}
    await result.waitFor();
  };
  const resultScene=(key:string,title:string,ready:string,check:string)=>
    scene('result-'+key,title,key==='manual'?'child-challenge':'system-challenge-result',ready,check,primary);
  await openResult('retry');
  assert.match(await result.locator('.result-score').innerText(),/2\s*\/\s*5/);
  assert.match(await page.locator(primary).innerText(),/补答 5 题/);
  assert.equal(await result.locator('.result-breakdown > details:not([open])').count(),2);
  await resultScene('retry','测试结果 · 可补答','.result-highlights','2 / 5 和补答 5 题相邻。两组明细收起时不留空栏。');
  const questions=result.locator('.result-questions > summary');
  await questions.click();
  await resultScene('questions','测试结果 · 分关查看','.result-questions[open] .result-stage-switch','每次只显示一关。核对通过条件、未确认和判断依据。');
  await result.locator('.quest-recognition-detail > summary').first().click();
  await resultScene('recognition','测试结果 · 识别详情','.quest-recognition-detail[open] .quest-original-audio','原音和识别说明与本题关联，缺少原音时如实提示。');
  await result.locator('.result-stage-switch button').nth(2).click();
  assert.equal(await result.locator('.quest-answer-group:visible').count(),1);
  await questions.click();
  await result.locator('.result-recordings > summary').click();
  const rows=result.locator('.result-recordings li');
  assert.equal(await rows.count(),8);
  await resultScene('recordings','测试结果 · 录音列表','.result-recordings[open] li','同一个词的两种口答分开显示，长列表可翻页。');
  await result.getByRole('navigation',{name:'录音结果分页'}).getByRole('button',{name:'下一页'}).click();
  assert.equal(await rows.count(),1);
  for(const [state,label,action,check] of [
    ['complete','全部通过','回学习','每个新学会的词都能读清，保留唯一返回操作。'],
    ['failed','识别失败','重新识别','识别失败能重试，不展示未获得的分数。'],
    ['processing','识别中','回学习','显示识别状态，不提前显示最终成绩。'],
    ['meaning','中文选择题','做中文选择题','中文选择和补答全部有主次，窄屏不截断题数。'],
    ['manual','原有人工核验','完成','只展示已提交信息，不虚构系统成绩。']
  ] as const){
    await openResult(state);
    assert.ok((await page.locator(primary).innerText()).includes(action),label+' 缺少操作 '+action);
    if(state==='failed'||state==='processing'||state==='manual')assert.equal(await result.locator('.result-score').count(),0);
    if(state==='complete')assert.match(await result.locator('.result-score').innerText(),/5\s*\/\s*5/);
    await resultScene(state,'测试结果 · '+label,'.quest-result .ui-result-banner',check);
  }
  await visitExpanded(page,origin,pin,seedResult,inspect);
  await visitStates(page,origin,pin,seedResult,inspect);
  // The static boards and lesson snapshots have no server-side session.
  // Never use this route for real recordings or the interactive game suite.
  const exampleTakes=(url:URL)=>url.pathname==='/api/practice-recordings'&&
    ['ui-game','example-round-0'].includes(url.searchParams.get('sessionId')??'');
  await page.route(exampleTakes,route=>route.request().method()==='GET'?route.fulfill({json:[]}):route.abort());
  await visitLessons(page,origin,inspect);
  await visitBoards(page,origin,inspect);
  await page.unroute(exampleTakes);
  await visitPracticeFeedback(page,origin,store,inspect);
}
