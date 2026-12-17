import type {Page} from 'playwright-core';
import type {AppState,LearningStep} from '../../shared/contracts.ts';
import type {Scene} from './observe.ts';
import {exampleRound} from './example-round.ts';

export async function visitLessons(page:Page,origin:string,inspect:(scene:Scene)=>Promise<void>){
  await page.goto('about:blank');
  let step:LearningStep|undefined;
  let variant:'memory'|'judge'|undefined;
  const path=origin+'/api/state*';
  await page.route(path,async route=>{
    const response=await route.fetch(),state=await response.json() as AppState;
    if(step){
      const session=exampleRound(state);
      const activity={...session.activities![0],step,id:'example-'+step};
      activity.choices=activity.choices.slice(0,3);
      session.tasks=session.tasks!.map(t=>({...t,steps:[activity.step]}));
      if(variant==='memory'){
        activity.kind='portal';activity.choices=[];
        session.learningPolicy={kind:'memory-loop',version:1,segmentSize:8,checkpoints:[]};
      }
      if(variant==='judge'){
        activity.kind='gate';activity.cueWord=activity.choices[1];
      }
      session.activities=[activity];
      session.activityStates={[activity.id]:{heard:true}};
      state.activeSession=session;
      state.resumableSessions=[session];
    }else{
      state.packs.forEach(pack=>{pack.enabled=false;});
      state.activeSession=null;
      state.resumableSessions=[];
    }
    await route.fulfill({response,json:state});
  });
  await page.goto(origin);
  await page.locator('.playroom-actions .ui-primary').click();
  await inspect({key:'waiting',title:'学习 · 尚无可用词表',source:'src/main.tsx',ready:'.waiting-card',check:'尚未交付时能回首页或打开家长空间。'});
  for(const [kind,title] of [
    ['listen','听音选图'],['recognize','看词选图'],['sound','看图选声音'],['read','看词朗读'],
    ['spell','拼写'],['recall','旧版回忆'],['practice-look','认图练习'],['practice-read','朗读练习'],
    ['practice-en-zh','英文选义'],['practice-zh-en','中文回忆英文']
  ] as const){
    await page.goto('about:blank');
    step=kind;
    await page.goto(origin+'/#play');
    const ready=kind==='recall'?'.recall-practice':'.unified-task-'+kind;
    await inspect({key:'lesson-'+kind,title:'学习题面 · '+title,source:'src/main.tsx',ready,
      check:'隔离活动恢复后题型正确，词图、词义和操作区完整，语音关闭时保留可用动作。'});
    if(kind==='spell'){
      const bank=page.locator('.task-letter-bank button');
      for(const button of await bank.all())await button.click();
      await inspect({key:'lesson-spell-filled',title:'学习题面 · 字母拼满',source:'src/main.tsx',ready:'.task-primary-slot button:enabled',
        check:'拼满才提供检查，仍可撤回。'});
      await page.getByRole('button',{name:'撤回',exact:true}).click();
      if(await page.locator('.task-primary-slot button').count())throw Error('撤回后仍能提交残缺拼写');
    }
  }
  for(const k of ['judge','memory'] as const){
    variant=k;
    step=k==='memory'?'recall':'recognize';
    await page.goto('about:blank');await page.goto(origin+'/#play');
    const ready=k==='memory'?'.recall-picture button':'.task-yes-no';
    await inspect({key:'lesson-'+k,title:'学习题面 · '+(k==='memory'?'主动回忆':'判断图文配对'),source:'src/learning-task-frame.tsx',ready,
      check:'题目与动作一致。主动回忆先隐藏英文，按需开启示范。'});
    if(k==='memory'&&await page.locator('.task-recall-prompt [lang=en],.task-recall-prompt p').count())throw Error('回忆题提前展示英文');
    if(k==='judge'&&!await page.getByRole('heading',{name:'英文和图片配对吗？'}).count())throw Error('判断题指令错误');
  }
  await page.goto('about:blank');await page.unroute(path);
}
