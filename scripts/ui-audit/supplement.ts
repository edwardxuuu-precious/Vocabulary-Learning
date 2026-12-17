import type {Page} from 'playwright-core';
import type {AppState,PackAudioStatus} from '../../shared/contracts.ts';

export async function visitSupplement(page:Page,origin:string,
  scene:(key:string,title:string,file:string,ready:string,check:string)=>Promise<void>,parent:()=>Promise<void>){
  const loc=(s:string)=>page.locator(s);
  const tap=(s:string)=>loc(s).first().click();
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).first().click();
  const api=(url:string)=>origin+'/api/'+url;
  const blank=()=>page.goto('about:blank');
  const isolated=async(name:string)=>{await blank();await page.goto(origin+'/#isolated-'+name);};
  // Direct component mounts are used only for states which need a failed save,
  // a completed session or a particular set of words. No remote calls.
  await isolated('save');
  await scene('sample-save','隔离组件 · 保存失败','learning-save','.learning-save-dialog .lesson-next','重试、留在当前题与退出各占一行，退出代价清楚。');
  await isolated('review');
  await scene('sample-help','隔离组件 · 复习求助','review-support','.review-help-dialog[open]','词图、听音、跳过和休息在窄屏仍能辨认。');
  await isolated('challenge');await tap('.quest-change-words');
  await scene('sample-custom','隔离组件 · 改选本次测试','child-challenge','.quest-change-words[aria-expanded=true]','重新选词有范围，数量、已选词和开始按钮对应。');
  await isolated('reward');
  await scene('sample-reward','隔离组件 · 本轮学习完成','child-growth','#reward-title','完成词数与后续学习入口不产生多个主操作。');
  await page.route(api('sentence-study'),route=>route.fulfill({json:{ok:true}}));
  await isolated('study-usage');
  await scene('sample-sentence','隔离组件 · 短句引导','sentence-course','.sentence-intro:not(.sentence-complete)','显示本次学习句数。');
  await tap('.sentence-intro button');
  await scene('sample-reading','隔离组件 · 短句带读','sentence-course','.sentence-audio-fallback','声音关闭后交代带读方式，按钮可达。');
  await tap('.sentence-audio-fallback button');await tap('.sentence-study-footer .sentence-primary');
  await scene('sample-choose','隔离组件 · 选词补句','sentence-course','.sentence-choices','原句、空格和选择项可读，保留整句语义。');
  await blank();await page.unroute(api('sentence-study'));

  await page.route(api('business'),async route=>{
    const response=await route.fetch(),data=await response.json();
    const plan={id:'example',direction:'listen',interval:'day-7',targets:[{word:{id:'word0',term:'for'}}]};
    data.k3=[{fact:{id:'example'},metrics:{activeMinutes:8,waitingMinutes:4,minutesPerTen:4,plannedWords:25,deliveredWords:20}}];
    data.k2=[{plan,metrics:[{scope:'known',numerator:2,denominator:3,planned:5,unconfirmed:1,missing:1,rate:2/3}],
      observations:[{fact:{id:'example',wordId:'word0'},reason:'独立完成',actualDays:7,extraPractice:1}]}];
    await route.fulfill({response,json:data});
  });
  await parent();await click('学习记录');await click('使用简记');await click('家长投入');
  await loc('.business-observations summary').filter({hasText:'已交付'}).first().click();
  await scene('effort-data','家长 · 已交付和投入明细','business-observations','.business-observations details[open]','分钟、词数和每十词用时分组。');
  await click('延迟观察');await tap('.business-probe-result summary');
  await scene('probe-data','家长 · 延迟观察明细','business-observations','.business-probe-result[open]','可判定数与缺测、待核验和实际间隔不混淆。');
  await blank();await page.unroute(api('business'));

  await page.route(api('state*'),async route=>{
    const response=await route.fetch(),state=await response.json() as AppState;
    const pack=state.packs.find(p=>p.id==='sample1')!;
    pack.enabled=false;
    state.words.filter(w=>w.packId===pack.id).slice(0,9).forEach((word,i)=>{word.assetStatus=i<2?'draft':'review';});
    if(state.companionUnlocks)Object.assign(state.companionUnlocks,{animationUnlockedIds:['optimus'],parentGrantedOptimusAnimation:true});
    await route.fulfill({response,json:state});
  });
  await page.route(api('packs/sample1/audio'),async route=>{
    const response=await route.fetch(),audio=await response.json() as PackAudioStatus;
    audio.status='stopped';audio.cached=audio.total-12;
    audio.words.slice(0,12).forEach(w=>{w.cached=false;});
    await route.fulfill({response,json:audio});
  });
  await page.route(api('packs/sample1/images'),route=>route.fulfill({json:{packId:'sample1',status:'stopped',total:39,approved:30,reviewing:7,pending:2,failed:0}}));
  await parent();await click('查看词表');
  await loc('.prep-detail summary').filter({hasText:'缺少发音'}).first().click();
  await scene('missing-audio','备课 · 发音缺失','pack-workbench','.prep-detail[open]','缺音词项分页，补齐与审核操作各自归组。');
  await click('审核图片');await tap('.prep-review-progress summary');
  await scene('pending-art','审图 · 有待审和待补图片','pack-image-review-panel','.prep-review-progress[open]','进度、已选数量与当前待审图分开。');
  let occupied=true;
  await page.route(api('animation/watch'),route=>route.fulfill({json:occupied?{state:'elsewhere'}:{state:'open',validForMs:60000,remainingMs:180000}}));
  await blank();await page.goto(origin);await tap('[data-kind=library]');
  await loc('.companion-card:enabled').filter({hasText:'动画已解锁'}).first().click();
  await tap('.companion-animation-options button');
  await scene('animation-status','图鉴 · 播放器占用提示','companion-animation','.companion-animation [role=status]','模拟另一个窗口占用，查看提示和收起入口，不加载外部影片。');
  occupied=false;
  await tap('.companion-animation-options button');
  await scene('animation-open','图鉴 · 动画展开','companion-animation','.companion-animation-player iframe','用空白示例牌代替外部影片，检查播放区域、收起和剩余时间。');
  await tap('.companion-animation-options button');
  await blank();
  for(const pattern of ['animation/watch','state*','packs/sample1/audio','packs/sample1/images'])await page.unroute(api(pattern));
}
