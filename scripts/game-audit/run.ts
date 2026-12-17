import {renderReport} from './report.ts';
import {executable} from '../ui-audit/browser.ts';
import {chromium,type Page} from 'playwright-core';
import {mkdirSync,writeFileSync} from 'node:fs';
import {withFixture} from '../ui-audit/fixture.ts';
import {observe,type Observation} from '../ui-audit/observe.ts';
import {controls} from './controls.ts';
import {prepare,installDemo} from './fixture.ts';
import {play,selfCheck} from './play.ts';
import {currentActivity} from '../../shared/game-plan.ts';
import {gameRegistry} from '../../shared/game-registry.ts';
import type {ActivityAction} from '../../shared/contracts.ts';

const args=process.argv.slice(2),quick=args.includes('--quick'),clean=args.includes('--clean');
const kinds=args.filter(x=>!x.startsWith('--'));
const games=gameRegistry.filter(g=>!kinds.length||kinds.includes(g.kind)).sort((a,b)=>a.number-b.number);
if(!games.length||(!kinds.length&&new Set(games.map(g=>g.kind)).size!==50))throw Error('检查玩法清单');
const root='artifacts/round-audit/'+(quick?'debug':kinds.length?'targeted':'views')+(clean?'-clean':'');
mkdirSync(root,{recursive:true});
const sizes=[[1440,900],[390,844],[320,680]];
type View=Observation&{stage:string;width:number;file:string};
export type Round={kind:string;title:string;number:number;turns:number;actions:number;states:string[];views:View[];error?:string};
const rounds:Round[]=[];

async function capture(page:Page,round:Round,stage:string){
  if(round.states.includes(stage))return;
  round.states.push(stage);
  if(quick)return;
  for(const [width,height] of sizes){
    await page.setViewportSize({width,height});
    await page.evaluate(async()=>{
      document.documentElement.style.scrollbarGutter=innerWidth===320?'stable':'';
      scrollTo(0,0);await document.fonts.ready;
      await Promise.all([...document.images].filter(i=>i.getClientRects().length).map(i=>i.decode().catch(()=>{})));
      await new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())));
    });
    const file=round.kind+'-'+stage+'-'+width+'.jpg';
    const data=await page.evaluate(observe,{key:'round-'+round.kind,title:round.title,ready:'body',source:'',check:''});
    await page.screenshot({type:'jpeg',quality:81,path:root+'/'+file,fullPage:!await page.locator('dialog[open]').count(),animations:'disabled'});
    round.views.push({stage,width,file,...data});
  }
}
if(!executable){
  if(args.includes('--if-available')&&!process.env.UI_BROWSER){
    console.warn('未找到浏览器，游戏对局未验证。');
    process.exit(0);
  }
  throw Error('找不到浏览器，请将 UI_BROWSER 指向 Chrome 或 Edge。');
}
await withFixture(async(origin,install,_seed,store)=>{
  const browser=await chromium.launch({executablePath:executable,headless:true,args:['--mute-audio','--autoplay-policy=no-user-gesture-required'],ignoreDefaultArgs:['--hide-scrollbars']});
  try{
    const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce',locale:'zh-CN',serviceWorkers:'block'});
    page.setDefaultTimeout(5500);
    await install(page);await installDemo(page,origin);
    const errors:string[]=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('response',res=>{if(res.status()>=400)errors.push(res.status()+' '+new URL(res.url()).pathname);});
    for(const {kind,title,number} of games){
      const r:Round={kind,title,number,turns:0,actions:0,states:[],views:[]};
      rounds.push(r);
      let step='load';
      errors.length=0;
      try{
        await page.goto('about:blank');
        await page.setViewportSize({width:1440,height:900});
        const {session}=prepare(store,kind);
        const state=()=>store.read().sessions.find(s=>s.id===session.id)!;
        await page.goto(origin+'/#play',{timeout:12000});
        await page.locator('[data-round-action],.game-next,.oral-record').first().waitFor();
        const snap=(stage:string)=>capture(page,r,stage);
        const dialog=page.locator('dialog.task-help-dialog[open]');
        const guide=page.locator('.learning-help-trigger');
        const hint=page.locator('.ext-help');
        await page.evaluate(()=>new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
        if(!clean&&await guide.count()&&!await dialog.count()){await guide.click();await dialog.waitFor();}
        if(await dialog.count()){
          await snap('help');
          const steps=dialog.locator('.game-guide-step');
          if(await steps.count()){
            for(let i=0;i<3;i++)await steps.nth(i).click();
            if(await dialog.locator('.game-guide-step[data-done=true]').count()!==3)throw Error('帮助示例未完成');
          }else{
            const active=dialog.locator('.task-rule-board button:enabled');
            for(let i=0;i<3&&await active.count();i++)await active.first().click();
            if(await active.count())throw Error('玩法演示没有正确结束');
          }
          await dialog.locator('.help-primary:focus').waitFor();
          await snap('guided');
          await dialog.locator('.task-rule-reset').click();
          await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
        }
        if(!clean&&await hint.count()){
          await hint.click();await page.locator('.ext-help-text').waitFor();await page.locator('.ext-help:enabled').waitFor();await snap('hint');await hint.click();
        }
        const seen=new Set<string>();
        for(let a=currentActivity(state());a;a=currentActivity(state())){
          if(seen.has(a.id))throw Error('题目未推进');seen.add(a.id);
          const aid=a.id;
          const outcome=()=>state().activityStates?.[aid]?.outcome;
          const go=async(action:ActivityAction,value?:string)=>{
            step=action+(value===undefined?'':'='+value);
            let button=page.locator('[data-round-action="'+action+'"]'+(value===undefined?'':'[data-round-value="'+value+'"]')).first();
            if(action==='draw')button=page.locator('.batch-pixels button').first();
            else if(!await button.count()&&['reset','next','skip','finish','submit','compare','compose','hand-over','reveal','run'].includes(action)){
              button=page.locator('.game-next,.task-primary-slot button').first();
            }
            await button.waitFor();
            const [resp]=await Promise.all([
              page.waitForResponse(res=>res.url().includes('/api/session/activity')&&res.request().method()==='POST'&&res.request().postDataJSON()?.action===action,{timeout:7500}),
              button.click()
            ]);
            if(!resp.ok())throw Error('HTTP '+resp.status()+' '+(await resp.text()).slice(0,130));
            await resp.finished();r.actions++;
            if(action==='skip')await page.waitForFunction(()=>!document.querySelector('.game-next')||location.hash==='#reward');
            if(action==='reveal'&&kind==='cover-spell')await page.locator('.ext-peek-word:enabled').waitFor();
            else if(action==='reveal'||action==='compare'||action==='compose')await page.locator('.game-next:enabled').first().waitFor();
            await page.evaluate(()=>new Promise<void>(done=>requestAnimationFrame(()=>done())));
          };
          const record=async()=>{
            step='record';const mic=page.locator('.oral-record');
            await mic.click();await page.locator('.oral-record.is-recording').waitFor();
            await page.locator('.game-voice .voice-meter').waitFor();
            if(await page.locator('.game-voice .turn-listen:visible').count())throw Error('录音时仍显示听答案');
            await snap('recording');
            await page.waitForTimeout(800);await mic.click();await page.locator('.oral-replay').first().waitFor({timeout:5000});
            await snap('recorded');
          };
          const check=async(stage:string)=>{
            if(stage==='wrong'&&outcome()!=='try')throw Error('错答未产生重试 '+outcome());
            if(stage==='wrong')await page.locator('.game-skip:enabled,.task-skip:enabled').first().waitFor();
            await snap(stage);
            // Two misses trigger an extra help dialog. Exercise the real
            // remediation path, then return to the same unsolved board.
            if(kind==='flip'&&stage==='wrong'){
              await go('choose',a!.choices.find(x=>x.id!==a!.wordId)!.id);
              await dialog.waitFor();
              if(!await dialog.getByText('一起试一试',{exact:true}).count())throw Error('未显示连续答错提示');
              await snap('difficulty');
              await dialog.locator('.help-primary').click();
              await dialog.locator('.task-rule-demo').waitFor();
              await dialog.locator('.help-primary:enabled').click();
              await dialog.waitFor({state:'hidden'});
              if(currentActivity(state())?.id!==aid)throw Error('帮助后题目发生变化');
            }
          };
          await play(a,go,check,record,!clean&&r.turns===0);
          const result=outcome();
          if(result!==(selfCheck.has(kind)?'practice':'correct'))throw Error('反馈异常 '+result);
          if(kind==='portal'||kind==='missing'){r.turns++;continue;}
          await page.locator('.game-next:enabled,.task-primary-slot button:enabled,[data-round-action="next"]:enabled').first().waitFor();
          await snap(result!);
          await go('next');r.turns++;
        }
        step='reward';await page.locator('.growth-reward').waitFor();
        if(!state().completedAt||!r.turns)throw Error('回合未保存完成');
        await page.locator('.game-round-hero h1').waitFor();
        if(await page.locator('.game-round-hero h1').innerText()!==title)throw Error('完成页游戏名称错误');
        if(!clean&&!selfCheck.has(kind)&&!r.states.includes('wrong'))throw Error('没有检查错答');
        if(!clean&&!r.states.includes('help'))throw Error('没有检查玩法帮助');
        await snap('reward');
        if(errors.length)throw Error(errors.join(' '));
        console.log('OK',kind,r.turns,r.states.join(','),r.views.flatMap(v=>v.issues).length);
      }catch(e){
        const info=await page.evaluate(()=>[document.body.innerText.slice(-165),[...document.querySelectorAll<HTMLButtonElement>('button:enabled')].map(b=>b.dataset.roundAction?b.dataset.roundAction+'='+b.dataset.roundValue:b.innerText.slice(0,15)).slice(0,18).join(' ')]);
        r.error=step+' '+String(e).split('\n').slice(0,4).join(' ')+' '+errors.join(' ')+' '+info.join(' ').replaceAll('\n',' ');
        console.error('FAIL',kind,r.error);
        await page.screenshot({path:root+'/'+kind+'-failure.jpg',fullPage:true,timeout:4200}).catch(()=>{});
      }finally{writeFileSync(root+'/out.json',JSON.stringify(rounds,null,2));}
    }
  }finally{await browser.close();}
},[],[controls]);
const failed=rounds.filter(r=>r.error).length,views=rounds.flatMap(r=>r.views),issues=views.flatMap(v=>v.issues);
if(!quick)writeFileSync(root+'/index.html',renderReport(rounds,clean));
console.log({games:rounds.length,failed,views:views.length,issues:issues.length});
if(failed||issues.some(i=>i.level==='error'))process.exitCode=1;
