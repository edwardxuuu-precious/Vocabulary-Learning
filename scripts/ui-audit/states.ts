import {visitSupplement} from './supplement.ts';
import {exampleRound} from './example-round.ts';
import assert from 'node:assert/strict';
import type {Page,Route} from 'playwright-core';
import type {Scene} from './observe.ts';
import type {ResultCase} from './result-fixture.ts';
import {visualTheme} from '../../shared/visual-theme.ts';
import type {AppState,ImportRow} from '../../shared/contracts.ts';

export async function visitStates(page:Page,origin:string,pin:string,seed:(state:ResultCase)=>void,inspect:(scene:Scene)=>Promise<void>){
  const loc=(s:string)=>page.locator(s);
  const tap=(s:string)=>loc(s).first().click();
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).first().click();
  const go=async(hash='home',variant?:ResultCase)=>{
    await page.goto('about:blank');
    if(variant)seed(variant);
    await page.goto(origin+'/#'+hash);
    await loc('.app').waitFor();
  };
  const parent=async()=>{
    await go();await click('家长空间');
    await loc('input[type=password]').last().waitFor();
    for(const field of await loc('input[type=password]').all())await field.fill(pin);
    await loc('input[type=password]').last().press('Enter');
    await loc('.studio-tabs').waitFor();
  };
  const scene=(key:string,title:string,file:string,ready:string,check:string,main?:string)=>
    inspect({key,title,ready,source:'src/'+file+'.tsx',check,main});
  const api=(url:string)=>origin+'/api/'+url;
  const blank=()=>page.goto('about:blank');
  // Locally simulated responses exercise private/optional content without
  // exposing an actual child's recordings, PIN, service data or approval IDs.
  const characters=Object.values(visualTheme.characters);
  await page.route(api('illustration-review'),route=>route.fulfill({json:{version:'example',items:
    ['jump','two','see'].map((term,i)=>({wordId:'example-'+i,kind:'word',learningVersion:0,sourceUrl:characters[i].image,
      previewUrl:characters[i+1].image,sha256:String(i+1).repeat(64),term,caption:['跳','二，两个','看见'][i]}))}}));
  await page.route(api('practice-recordings'),route=>route.fulfill({json:Array.from({length:12},(_,i)=>({
    id:'example-'+i,sessionId:'example',activityId:'task-'+i,kind:'standard',step:'read',mode:'read',round:i+1,
    word:{id:'sample',term:i%2?'together':'where',meaning:i%2?'一起':'在哪里'},seconds:2.3,status:i%3?'missing':'ready',createdAt:'2026-01-03T09:00:00.000Z'
  }))}));
  await page.route(api('import/enrich'),route=>{
    const draft=route.request().postDataJSON() as {rows:ImportRow[]};
    const rows=draft.rows.map((row,i)=>i===1?row:{...row,meaning:['跳','看见','二，两个','一起'][i%4],partOfSpeech:'verb',pictureHint:'示例机甲完成动作'});
    return route.fulfill({json:{id:'sample',status:'ready',rows,completed:rows.length-1,total:rows.length}});
  });
  await parent();
  await tap('.illustration-review summary');
  await scene('art-review','备课 · 新旧图对照','illustration-review','.art-comparison','新旧图并排，选择与本图关联。只看示例，不审批。');
  await tap('.illustration-review summary');
  await click('导入词表');
  await loc('.prep-import textarea').first().fill('jump\nsee\ntwo\ntogether\nrun\nwhere\nwait\nstart\nlook\nstand\nsit');
  await tap('.prep-import-footer .prep-primary');
  await tap('.prep-vocabulary-detail summary');
  await scene('vocabulary','备课 · 词义草稿与配图','english-import','.prep-vocabulary-detail[open]','草稿与待处理项独立，展开说明仍可修改。');
  await tap('.prep-review-filters button:nth-child(2)');
  await scene('pending','备课 · 待补全','english-import','.prep-row-retry','筛选后保留原行号和补齐操作。');
  await parent();await click('学习记录');await click('练习录音');
  await scene('recordings-data','家长 · 原音可用与缺失','practice-recording-history','.practice-history-list article','记录数量较多时能翻页，缺失的原音没有播放按钮。');
  await page.unroute(api('illustration-review'));await page.unroute(api('practice-recordings'));await page.unroute(api('import/enrich'));

  await go('challenge/ui-round','question');
  await scene('challenge-intro','测试 · 关卡说明','child-challenge','.quest-button.quest-primary','口答示例、题型、跳过说明动作明确。');
  await click('开始答题');
  await scene('oral-question','测试 · 正式口答','child-challenge','.quest-question','口答按钮与提示位置固定，不启动麦克风。');
  await tap('.ui-activity-actions button');
  await scene('challenge-break','测试 · 休息弹窗','child-challenge','.quest-native-pause[open]','继续和退出可区分，关闭后仍是原题。');
  await page.keyboard.press('Escape');
  await tap('.quest-hint-button');
  await scene('question-hint','测试 · 口答图片提示','child-challenge','.quest-picture-hint img','显示后依然可以录音，图片保持原比例。');
  for (const [variant,title,ready] of [
    ['read-word','朗读英文','.quest-question[data-answer=read] .quest-mic-button'],
    ['choose-picture','英文选图','.quest-picture-choices button'],
    ['choose-meaning','选择词义','.quest-meaning-options button[lang=zh-CN]'],
    ['choose-sentence','选词补句','.quest-meaning-options button[lang=en]']
  ] as const){
    await go('challenge/ui-round',variant);
    await click('开始答题');
    await scene('question-'+variant,'测试 · '+title,'child-challenge',ready,'确认本关题型、题目与全部选项布局，保留对应答案区。');
  }
  await go('challenge/ui-round','draft');
  await scene('answers','测试 · 提交前检查','child-challenge','.quest-review-card','回答多时检查区独立滚动，提交在首屏。','.quest-submit-row .quest-primary');
  await tap('.quest-review-card details summary');
  await scene('answers-open','测试 · 核对中文选择','child-challenge','.quest-review-card details[open]','核对已选的中文，不提前透露答案。');
  await tap('.quest-review-card details summary');
  assert.equal(await loc('.review-fold[open]').count(),0);
  await tap('.review-fold summary');
  await scene('answers-oral','测试 · 核对录音','child-challenge','.review-fold[open] .quest-draft-answer','只展开当前题型，重录与提交均可到达。','.quest-submit-row .quest-primary');
  assert.equal(await loc('.review-fold[open]').count(),1);
  await go('challenge/ui-round','manual');
  await tap('.quest-manual-result summary');
  await scene('old-choices','测试 · 原有选择记录','meaning-choice','.quest-manual-result details[open]','历史选择结果按词阅读，来源清楚。');
  await go('challenge/ui-round','sentence');
  await tap('.result-breakdown > details:not(.result-questions):not(.result-recordings) summary');
  await scene('sentence-summary','测试 · 补句结果','meaning-choice','.sentence-results','每句题目和选择对应，不把辅助回答计为正式通过。');
  await page.route(api('assessments/ui-round/recognition'),route=>route.fulfill({json:[{
    itemId:'zh-en-word0',result:'unconfirmed',source:'scoring',reason:'disagreement',observations:[
      {engine:'whisper',text:'four',usable:true,confidence:.88},{engine:'vosk',text:'for',usable:true,confidence:.81}
    ]}]}));
  await go('challenge/ui-round','retry');
  await tap('.result-questions > summary');await tap('.quest-recognition-detail > summary');await tap('.recognition-engines > summary');
  await scene('recognizers','测试 · 各模型记录','system-challenge-result','.recognition-engines[open]','转写候选和识别把握有清楚来源，不作为发音分数。');
  await page.unroute(api('assessments/ui-round/recognition'));
  await go('home','complete');
  await tap('[data-kind=growth]');await loc('.ui-sections button').nth(2).click();
  await tap('.growth-test-action');await click('自己选词');
  await tap('.quest-word-grid button');
  await scene('scope','测试 · 自选单词','child-challenge','.quest-word-grid button[aria-pressed=true]','已选和可选项分开，页数和词数可见。');

  // Older installations continue to render the compatibility hub without study.
  const legacy=async(route:Route)=>{
    const response=await route.fetch();const state=await response.json() as AppState;
    delete state.study;
    state.activeSession=exampleRound(state);
    state.resumableSessions=[state.activeSession,exampleRound(state,5)];
    state.packs.push({...state.packs[0],id:'example-only',enabled:false,isSample:true,title:'停用示例'});
    await route.fulfill({response,json:state});
  };
  await page.route(api('state*'),legacy);
  await go('learn');await tap('.hub-other-toggle');
  await scene('legacy-rounds','兼容入口 · 其他学习进度','learning-hub','#hub-other-sessions','续学和调整按钮不会挤压进度。');
  await tap('.hub-context-button');
  await scene('adjust','兼容入口 · 调整这次学习','learning-hub','.hub-adjust-dialog[open]','待调整的词组有预览，返回原位。');
  await tap('.hub-adjust-choices button');
  await scene('adjust-confirm','兼容入口 · 重新学习前确认','learning-hub','.hub-adjust-explanation','操作影响与确认放在同一视区，不执行重开。');
  await page.keyboard.press('Escape');
  await tap('.hub-arrangement summary');await tap('.hub-more-activities summary');
  await scene('previous-hub','兼容入口 · 调整与更多练习','learning-hub','.hub-more-activities[open]','日目标、更多练习和主任务区分。');
  await click('选择今日词量');
  await scene('daily-choice','兼容入口 · 今日词量','learning-choice','.choice-goals','当前选择有文字和选中态。');
  await go('review');await tap('.hub-recommendation-note summary');
  await scene('review-rules','兼容入口 · 复习推荐','learning-hub','.hub-recommendation-note[open]','上限、到期和待准备放在推荐说明内。');
  await parent();await tap('.prep-samples summary');
  await scene('samples','备课 · 停用样本','pack-workbench','.prep-samples[open]','样本和正式词表分开，不能误认为已交付。');
  await click('学习记录');
  for(const row of await loc('.review-plan-summary>summary').all())await row.click();
  await scene('legacy-record','兼容入口 · 每日安排和口径','learning-overview','.review-plan-summary[open]','展开安排时检查说明与历史记录分组。');
  await blank();await page.unroute(api('state*'),legacy);
  await visitSupplement(page,origin,scene,parent);
  const now=Date.now()+60000;
  await page.route(api('screen-time'),route=>route.fulfill({json:{serverNow:new Date(now).toISOString(),usedMs:900000,limitMs:900000,restMs:300000,breakUntil:new Date(now+300000).toISOString()}}));
  await go();
  await scene('screen-rest','学习 · 到时休息','screen-time','.screen-rest-dialog[open]','倒计时、提前解锁入口与已保存提示清楚，不执行解锁。');
  await tap('.screen-rest-parent');
  await scene('rest-pin','休息 · 家长验证','parent-gate','#gate-title','验证窗口在休息页上层，取消后继续休息。');
  await click('关闭');assert.ok(await loc('.screen-rest-dialog[open]').isVisible());
  await blank();await page.unroute(api('screen-time'));
}
