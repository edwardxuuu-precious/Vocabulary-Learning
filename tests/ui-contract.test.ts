import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement as el } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { inspectSource } from '../scripts/ui-audit/contract.ts';
import { coverage,instrument,type Surface } from '../scripts/ui-audit/surfaces.ts';
import { requiredCases } from '../scripts/ui-audit/required.ts';
import { gameRegistry } from '../shared/game-registry.ts';
import { report } from '../scripts/ui-audit/report.ts';
import { resultFixture } from '../scripts/ui-audit/result-fixture.ts';
import { systemAssessmentProgress } from '../shared/system-assessment.ts';
import { BookCard, LessonBreakdown, ResultBanner } from '../src/ui-layout';
import { visualTheme } from '../shared/visual-theme';

const path='src/ui-tokens.css';
const tokens=readFileSync(path,'utf8');
const audit=(name:string,text:string)=>inspectSource(new Map([[path,tokens],[name,text]]));

test('已确认的主色、点击面积和文字尺寸不能悄悄漂移，媒体查询不得代替基础值',()=>{
  assert.deepEqual(audit(path,tokens),[]);
  const broken=tokens.replace('#101f42','#000000').replace('touch: 44px','touch: 31px').replace('caption: 14px','caption: 10px');
  assert.equal(audit(path,broken).length,3);
  assert.match(audit('src/ui-other.css','button {font-size:12px}').join(''),/14px/);
  assert.match(audit('src/example.css','.button{--ui-touch:15px}').join(''),/ui-tokens.css/);
  assert.match(audit('src/example.css','b{ color:var(--ui-typo,red) }').join(''),/ui-typo/);
});

test('新页面要使用共用组件，动态类名、换行和相似名称能区分',()=>{
  const file='src/example.tsx';
  const issues=audit(file,`<><button className="ui-secondary demo"/>
    <div className={busy?'ui-tabs':'ui-activity-nav'}/>
    <button className={\`ui-primary \${other}\`}/></>`);
  assert.equal(issues.length,4);
  for(const name of ['ActionButton','SectionTabs','ActivityNavigation'])assert.ok(issues.some(i=>i.includes(name)));
  assert.deepEqual(audit(file,'<ActionButton className="ui-secondary-content" tone="secondary">下一步</ActionButton>'),[]);
});

test('结果组件把分数和主操作放在一起，判定中没有分数与进度条',()=>{
  const props={title:'本轮测试结果',primary:el('button',{},'补答 5 题')};
  const done=html(el(ResultBanner,{...props,metric:{value:2,total:5,unit:'个词通过',note:'含历次补答'}}));
  assert.ok(done.includes(visualTheme.characters.optimus.image));
  assert.match(done,/aria-valuenow="2"/);
  assert.match(done,/aria-valuemax="5"/);
  assert.match(done,/个词通过.*含历次补答.*补答 5 题/);
  const waiting=html(el(ResultBanner,{title:props.title,primary:el('button',{},'回学习'),status:'正在识别'}));
  assert.match(waiting,/正在识别.*回学习/);
  assert.doesNotMatch(waiting,/result-score|progressbar/);
  assert.match(audit('src/example.tsx','<header className="ui-result-banner"/>').join(''),/ResultBanner/);
});

test('巡检用例覆盖五词九段录音，按真实的补答合并规则计算结果',()=>{
  const {assessments}=resultFixture(['one','two','three','four','five'].map(id=>({
    id,term:id,packId:'example',meaning:'示例',imageUrl:'',imageSource:'builtin',assetStatus:'approved'
  })),'retry');
  const progress=systemAssessmentProgress(assessments,assessments[0]);
  assert.ok(progress);
  assert.equal(progress.root.wordIds.length,5);
  assert.equal(progress.latest.items.filter(item=>item.response?.kind==='recording').length,9);
  assert.equal(progress.passed,2);
  assert.equal(progress.retry.length,5);
  assert.equal(progress.unclear,5);
  assert.equal(progress.latest.achievement?.wordIds.length,2);
});

test('书封与三段进度共用角色、分组和数量，空分组保留标签且不可进入',()=>{
  const markup=html(el(BookCard,{character:'bumblebee',title:'示例',wordCount:3,onChoose:()=>{},
    children:el(LessonBreakdown,{entries:[{status:'complete'},{status:'complete'},{status:'unseen'}],mode:'open',onFilter:()=>{}})}));
  assert.ok(markup.includes(visualTheme.characters.bumblebee.image));
  assert.match(markup,/data-cover="bumblebee"/);
  assert.match(markup,/data-stage="complete" style="flex-grow:2"/);
  assert.match(markup,/data-stage="unseen" style="flex-grow:1"/);
  assert.match(markup,/disabled="" data-stage="partial"><strong>0<\/strong>未学完/);
  assert.doesNotMatch(markup,/data-stage="partial" style=/);
  assert.equal(markup.match(/aria-haspopup="dialog"/g)?.length,3);
});

test('报告中的异常消息只能成为文本，检查中断或缺浏览器不能显示通过',()=>{
  const output=report([],['</script><script>alert(1)</script>']);
  assert.equal(output.match(/<script>/g)?.length,1);
  assert.match(output,/\\u003c\/script>/);
  assert.ok(report([],[],true).includes('"skipped":true'));
});

test('新增页面与同名明细分别登记，缺少窄屏打开证据会保留缺口',()=>{
  const entries:Surface[]=[];
  const code=instrument('src/main.tsx',`type Screen = 'home'|'other';
    const test=<><details className="row"/><details className="row"/>
    <DetailDialog className="new-dialog"><button aria-expanded={open}/></DetailDialog></>`,entries);
  assert.deepEqual(entries.map(item=>item.id),['screen/home','screen/other','main/details/row','main/details/row-2',
    'main/surface/new-dialog','main/expanded/button']);
  assert.match(code,/data-ui-owner="main\/surface\/new-dialog"/);
  const samples=[1440,390,320].map(width=>({key:'test',width,opened:width===320?['screen/home']:['screen/home','main/details/row']}));
  const rows=coverage(entries,samples);
  assert.deepEqual(rows.filter(item=>item.checked).map(item=>item.id),['screen/home']);
  assert.ok(rows.every(item=>!item.boundary));
  assert.deepEqual(rows.find(item=>item.id==='main/details/row')?.widths,[1440,390]);
});

test('检查清单禁止重名覆盖截图，注册的玩法均有单独题面',()=>{
  assert.equal(new Set(requiredCases).size,requiredCases.length);
  for(const {kind} of gameRegistry)assert.ok(requiredCases.includes('board-'+kind));
  for(const key of ['challenge-break','answers-open','answers-oral','medal-info','result-retry','edit-pack','restore','pending-art','lesson-sound','board-help'])
    assert.ok(requiredCases.includes(key));
});
