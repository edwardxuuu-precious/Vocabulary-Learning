import { strict as assert } from 'node:assert';
import { pathToFileURL } from 'node:url';
import type { Browser } from 'playwright-core';
import { observe } from './observe.ts';

// A broken control must actually fail the checks. Deliberate defects live only
// inside an empty browser document and never enter the application or report.
export async function verifyTools(browser:Browser){
  const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
  try{
    await page.route(/^https?:/,r=>r.abort());
    page.setDefaultTimeout(4500);
    await page.setContent(`<!doctype html><html lang="zh-CN"><body>
      <div style="width:500px;height:20px">溢出</div>
      <div class="ui-action-bar">
        <button class="ui-primary" style="width:25px;height:26px"></button>
        <button class="ui-primary">下一步</button></div>
      <p style="color:#bbb;background:white;font-size:12px;line-height:16px;width:120px">${'重复的辅助说明'.repeat(12)}</p>
      <details><summary>展开</summary><details><summary></summary></details></details>
      <button id="below" style="margin-top:980px">继续</button>
    </body></html>`);
    const {issues}=await page.evaluate(observe,{key:'example',title:'例',ready:'body',source:'',check:'',main:'#below'});
    for(const kind of ['触控面积','横向溢出','无名称控件','主操作冲突','首屏主操作'])
      assert.ok(issues.some(i=>i.kind===kind&&i.level==='error'),'巡检漏报 '+kind);
    for(const kind of ['文字大小','信息密度','文字对比度'])
      assert.ok(issues.some(i=>i.kind===kind&&i.level==='review'),'巡检漏报 '+kind);
    assert.equal(issues.filter(i=>i.kind==='无名称控件').length,1,'隐藏的嵌套明细不能算可见操作');
    await page.setViewportSize({width:1280,height:640});
    await page.setContent(`<!doctype html><div style="display:grid;grid-template-columns:310px 1fr;align-items:start">
      <aside style="height:720px"></aside><div><details><summary>查看每题结果</summary></details></div></div>`);
    const gap=await page.evaluate(observe,{key:'example',title:'例',ready:'body',source:'',check:''});
    assert.ok(gap.issues.some(i=>i.kind==='收起后空栏'&&i.level==='error'),'巡检漏报收起后的空栏');
    await page.setContent('<div class="game-stage"><h1>听声音</h1><div class="game-picture-choices"><button><img style="width:72px;height:72px" alt="图片"></button></div></div><div class="parent-preferences" style="width:750px"><div class="learning-strategy-setting" style="width:250px">学习方式</div></div>');
    const plain=await page.evaluate(observe,{key:'example',title:'例',ready:'body',source:'',check:''});
    for(const kind of ['任务页头','选项图裁切','设置分组'])
      assert.ok(plain.issues.some(i=>i.kind===kind&&i.level==='error'),'巡检漏报'+kind);
    await page.setContent('<div class="game-portal"><button class="oral-skip">跳过录音</button><button class="game-skip">跳过</button></div><div class="unified-task-listen"><button class="task-audio-cue">听</button><div class="task-secondary-slot"><button>重听</button></div></div><div class="game-voice" data-turn="recording">录音中</div><div class="unified-task-practice-en-zh"><div class="task-picture-choices">图片</div></div>');
    const child=await page.evaluate(observe,{key:'example',title:'例',ready:'body',source:'',check:''});
    for(const kind of ['传送门词图','跳过入口重复','重复播放入口','录音操作冲突','选义题型错配'])
      assert.ok(child.issues.some(i=>i.kind===kind&&i.level==='error'),'巡检漏报'+kind);
    await page.setContent('<dialog class="ui-detail-dialog" open aria-labelledby="title"><header class="ui-panel-heading" style="background:linear-gradient(navy,blue)"><h2 id="title" style="color:navy">检查声音</h2></header><span class="ui-picture-frame" style="overflow:hidden"></span></dialog>');
    const masked=await page.evaluate(observe,{key:'example',title:'例',ready:'body',source:'',check:''});
    for(const kind of ['深色标题栏','题图外框'])assert.ok(masked.issues.some(i=>i.kind===kind&&i.level==='error'),'巡检漏报'+kind);
    await page.setContent('<dialog open class="badge-detail is-earned">已获得 已经获得</dialog>');
    const medal=await page.evaluate(observe,{key:'example',title:'例',ready:'body',source:'',check:''});
    assert.ok(medal.issues.some(i=>i.kind==='奖章重复信息'),'巡检漏报重复奖章状态');
    await page.setContent('<dialog open class="parent-pin-modal" style="width:750px"><input type="password"></dialog>');
    const wide=await page.evaluate(observe,{key:'example',title:'例',ready:'dialog',source:'',check:''});
    assert.ok(wide.issues.some(i=>i.kind==='短弹窗过宽'&&i.level==='error'),'巡检漏报超宽 PIN 弹窗');
    await page.setContent('<dialog open><button style="width:15px;height:110px">先返回</button></dialog>');
    const narrow=await page.evaluate(observe,{key:'example',title:'例',ready:'dialog',source:'',check:''});
    assert.ok(narrow.issues.some(i=>i.kind==='按钮挤压'&&i.level==='error'),'巡检漏报弹窗按钮竖排');
    await page.setContent(`<dialog open data-ui-check="example-dialog">
      <button style="width:90px;height:48px">返回</button><button style="margin-left:-80px;width:90px;height:48px">继续</button>
      <details data-ui-check="closed"><summary>说明</summary><details open data-ui-check="inside"><summary>内部</summary></details></details>
      <details open data-ui-check="open"><summary>结果</summary>已完成</details>
    </dialog>`);
    const overlap=await page.evaluate(observe,{key:'example',title:'例',ready:'dialog',source:'',check:''});
    assert.ok(overlap.issues.some(i=>i.kind==='弹窗操作遮挡'),'巡检漏报弹窗按钮遮挡');
    assert.deepEqual(overlap.opened,['example-dialog','open'],'折叠内的嵌套明细不算打开');
    for(const width of [1440,390,320]){
      await page.setViewportSize({width,height:850});
      await page.goto(pathToFileURL('docs/UI_COMPONENTS.html').href);
      await page.evaluate(()=>{document.documentElement.style.scrollbarGutter='stable';});
      await page.locator('.stage-book').last().click();
      await page.locator('#next').click();
      const bar=page.getByRole('progressbar');
      assert.equal(await bar.getAttribute('aria-valuemax'),'8');
      assert.equal(await bar.getAttribute('aria-valuenow'),'1');
      await page.locator('.ui-back').click();
      assert.ok(await page.locator('.stage-book').last().evaluate(e=>e===document.activeElement));
      await page.locator('button[data-stage=partial]').first().click();
      await page.locator('dialog[open]').waitFor();
      await page.keyboard.press('Escape');
      assert.ok(await page.locator('button[data-stage=partial]').last().isDisabled());
      for(const title of ['词书与操作','颜色尺寸','入口插画']){
        await page.getByRole('button',{name:title,exact:true}).click();
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),title+' 样板横溢 '+width);
      }
      await page.locator('[data-kind=library]').click();
      assert.match(await page.locator('#art-tip').innerText(),/起始伙伴/);
      const example=page.locator('#part-2 .ui-result-banner');
      assert.match(await example.locator('.result-score').innerText(),/2\s*\/\s*5/);
      await example.getByRole('button',{name:'回学习'}).click();
      assert.ok(await page.locator('.stage-book').first().evaluate(e=>e===document.activeElement));
      assert.ok(await page.evaluate(()=>[...document.images].every(img=>img.naturalWidth>0)),'样板图片缺失');
    }
  }finally{await page.close();}
}
