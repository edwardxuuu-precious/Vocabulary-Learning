import {requiredCases} from './required.ts';
import {coverage,type Surface} from './surfaces.ts';
import {executable} from './browser.ts';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { withFixture } from './fixture.ts';
import { visit } from './journey.ts';
import { report } from './report.ts';
import { verifyTools } from './verify.ts';
import { observe, type Scene, type Observation } from './observe.ts';

export type Sample=Scene & Observation & {width:number;height:number;image:string};
const sizes=[[1440,900],[1280,640],[1920,1080],[930,720],[390,844],[320,680]];
const resultSizes=[...sizes,[2560,1305]];

const output=resolve('artifacts/ui-audit');
const folder='views';
const samples:Sample[]=[];
const inventory:Surface[]=[];
const errors:string[]=[];
mkdirSync(join(output,folder),{recursive:true});

let current='启动';
async function audit(){
  if(!executable)throw Error('未找到 Chrome 或 Edge。将 UI_BROWSER 指向已安装的浏览器可执行文件后重跑。');
  await withFixture(async(origin,install,seedResult,store)=>{
    const browser=await chromium.launch({executablePath:executable,headless:true,ignoreDefaultArgs:['--hide-scrollbars'],args:['--mute-audio','--disable-features=OverlayScrollbar']});
    try{
      current='巡检自测及组件样板';
      await verifyTools(browser);
      current='正式页面隔离检查';
      const page=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN',reducedMotion:'reduce',serviceWorkers:'block'});
      await install(page);
      page.setDefaultTimeout(6500);
      page.on('pageerror',e=>errors.push(current+' · '+e.message));
      page.on('response',r=>{if(r.request().resourceType()==='image'&&!r.ok())errors.push(current+' · 图片加载失败 '+new URL(r.url()).pathname);});
      try{
        await visit(page,origin,async scene=>{
          current=scene.title;
          if(samples.some(s=>s.key===scene.key))throw Error('重复巡检标识 '+scene.key);
          await page.locator(scene.ready).first().waitFor();
          const viewports=scene.key.startsWith('result-')?resultSizes:sizes;
          for(const [width,height] of viewports){
            await page.setViewportSize({width,height});
            await page.evaluate(async ({narrow,key})=>{
              document.documentElement.style.scrollbarGutter=narrow?'stable':'';
              window.scrollTo(0,0);
              await document.fonts.ready;
              // Scroll long dialog bodies to the specific detail being inspected.
              const focus=key==='biography'?'.companion-more[open]':key==='animation-status'?'.companion-animation [role=status]':key==='animation-open'?'.companion-watch-area':'';
              if(focus)document.querySelector(focus)?.scrollIntoView({block:'center',behavior:'instant'});
              await Promise.all([...document.images].filter(img=>img.getClientRects().length>0&&(img.loading!=='lazy'||img.complete||img.getBoundingClientRect().top<innerHeight)).map(img=>img.decode().catch(()=>{})));
              await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
            },{narrow:width===320,key:scene.key});
            const data=await page.evaluate(observe,scene);
            const image=folder+'/'+scene.key+'-'+width+'.jpg';
            await page.screenshot({path:join(output,image),quality:86,animations:'disabled',fullPage:!await page.locator('dialog[open],[aria-modal=true]').count()});
            samples.push({...scene,...data,width,height,image});
          }
          console.log('  '+scene.title+' · '+viewports.length+' 个尺寸');
          await page.setViewportSize({width:1440,height:900});
          await page.evaluate(()=>{document.documentElement.style.scrollbarGutter='';});
        },seedResult,store);
        // A deleted journey step must fail even when every remaining page passes.
        for(const key of requiredCases)for(const [width,height] of key.startsWith('result-')?resultSizes:sizes){
          if(!samples.some(s=>s.key===key&&s.width===width&&s.height===height))
            errors.push('漏测界面 '+key+' · '+width+' × '+height);
        }
      }catch(err){
        await page.screenshot({path:join(output,'interrupted.jpg')}).catch(()=>{});
        throw err;
      }
    }finally{await browser.close();}
  },inventory);
}

const skipped=!executable&&process.argv.includes('--if-available')&&!process.env.UI_BROWSER;
if(skipped)console.warn('未发现 Chrome 或 Edge。仅完成静态检查，界面巡检尚未验证。');
else try{await audit();}catch(e){errors.push(current+' · '+(e instanceof Error?e.message:String(e)));}
const surfaces=coverage(inventory,samples);
if(!skipped&&!errors.length){
  if(!surfaces.some(s=>s.kind==='screen')||!surfaces.some(s=>s.kind==='dialog'))errors.push('页面或弹窗清单为空');
  for(const item of surfaces)if(!item.checked&&!item.boundary)errors.push('缺少界面验证 '+item.id+' · '+item.file+'#'+item.line);
}
const issues=samples.flatMap(s=>s.issues.map(issue=>({...issue,page:s.title,width:s.width})));
const failures=issues.filter(i=>i.level==='error');
console.log(samples.length+' 个实测界面，'+failures.length+' 项错误，'+(issues.length-failures.length)+' 项需看图。');
for(const item of failures.slice(0,10))console.error(item.page,item.width,item.kind,item.at,item.actual,item.fix);
for(const err of errors)console.error(err);
writeFileSync(join(output,'results.json'),JSON.stringify({samples,errors,skipped,surfaces},null,2));
writeFileSync(join(output,'index.html'),report(samples,errors,skipped,surfaces));
console.log('界面报告 · '+join(output,'index.html'));
if(failures.length||errors.length||(!samples.length&&!skipped))process.exitCode=1;
