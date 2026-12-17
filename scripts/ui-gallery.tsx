import { readFileSync, writeFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { checkContract } from './ui-audit/contract.ts';
import {
  ActionBar, ActionButton, ActivityNavigation, BackButton, BookCard, BrandBar, CollectionLink, LessonBreakdown,
  PageHeading, PanelHeading, PracticeNotice, ResultBanner, SectionTabs, TaskHeading, type BookCharacter
} from '../src/ui-layout';

// A static example. No API, study state, private images or credentials.
const file = 'docs/UI_COMPONENTS.html';
const tokens = readFileSync('src/ui-tokens.css', 'utf8');
const palette = [
  ['night','深色背景'], ['accent','主要操作'], ['sun','首页按钮'], ['gold','点缀'],
  ['tile-test','测试'], ['tile-library','图鉴'], ['tile-growth','成长'], ['complete','进度色带'],
  ['paper','页面底色'], ['sky','插画底色'], ['success','已完成'], ['error','异常']
];
const dimensions = [['panel-radius','面板圆角'],['card-radius','卡片圆角'],['control-radius','控件圆角'],
  ['hero-height','首页主按钮'],['focus-width','焦点描边'],['touch','最小触控'],['control-height','次按钮'],['primary-height','主按钮']];
function token(key:string) {
  const value=tokens.match(new RegExp(`--ui-${key}:\\s*([^;]+);`))?.[1];
  if(!value)throw Error('找不到样式变量 '+key);
  return value;
}
const panels=['词书与操作','颜色尺寸','入口插画'];
const characters:BookCharacter[]=['bumblebee','optimus'];
const sample=renderToStaticMarkup(<main className="app demo">
  <BrandBar><span>工程示例</span></BrandBar>
  <PageHeading art="growth" title="界面组件" description="切换分区，查看正式界面的组件和用法。"/>
  <SectionTabs label="查看组件">
    {panels.map((title,index)=><button type="button" key={title} aria-pressed={index===0} aria-controls={'part-'+index}>{title}</button>)}
  </SectionTabs>
  <section id="part-0" aria-label={panels[0]}>
    <ul className="stage-books">{characters.map((character,index)=><BookCard key={character}
      title={'Level '+(index+1)} wordCount={index?8:5} character={character} onChoose={()=>{}}>
      <div className="pack-progress"><LessonBreakdown mode="open" onFilter={()=>{}}
        entries={Array.from({length:index?8:5},(_,i)=>({status:i<2?'complete':!index&&i===2?'partial':'unseen'}))}/></div>
    </BookCard>)}</ul>
    <dialog className="ui-detail-dialog" aria-labelledby="stage-title">
      <PanelHeading id="stage-title">{null}</PanelHeading><div className="surface"><p>色带长度与词数对应。没有词的分组暂不可点。</p>
        <ActionButton id="close-stage" tone="secondary">回词表</ActionButton></div>
    </dialog>
    <section className="surface demo-task" aria-label="操作与进度示例">
      <ActivityNavigation label="示例进度" back={<BackButton onClick={()=>{}}>回词表</BackButton>}
        progress={{label:'Level 1',name:'示例进度',completed:2,total:5,unit:'步'}}/>
      <TaskHeading art="test" title="试试进度条" instruction="点击下一步，看看进度和按钮如何变化。"/>
      <ActionBar context={<ActionButton tone="quiet" id="restart">从头开始</ActionButton>}
        primary={<ActionButton forward id="next">下一步</ActionButton>}>
        <ActionButton tone="secondary" id="prev">上一步</ActionButton>
      </ActionBar>
      <output aria-live="polite" id="finished"></output>
    </section>
    <section className="surface">
      <h2>练习口答</h2>
      <div className="demo-notices">{(['listening','matched','close','different','unclear','timeout','unavailable'] as const)
        .map(phase=><PracticeNotice key={phase} phase={phase} retry/>)}</div>
    </section>
  </section>
  <section id="part-1" aria-label={panels[1]} hidden>
    <ul className="palette">{palette.map(([key,name])=><li key={key}>
      <div style={{backgroundColor:`var(--ui-${key})`}}/>
      <strong>{name}</strong><code>{token(key)}</code>
    </li>)}</ul>
    <div className="surface">
      <h2>桌面基准</h2>
      <dl>{dimensions.map(([key,name])=><div key={key}><dt>{name}</dt><dd>{token(key)}</dd></div>)}</dl>
      <h2>文字与留白</h2>
      <p>页面标题 {token('page-title')}　题目 {token('task-title')}　正文 {token('body')}　说明 {token('caption')}</p>
      <p>间距以 {token('space-1')} 为单位。窄屏优先重排内容，保留操作区和文字大小。</p>
    </div>
  </section>
  <section id="part-2" aria-label={panels[2]} hidden>
    <nav className="playroom-links" aria-label="入口样板">
      <CollectionLink kind="test" title="本轮测试" detail="查看测试安排" busy={false} onClick={()=>{}}/>
      <CollectionLink kind="library" title="伙伴图鉴" detail="查看已解锁的伙伴" busy={false} onClick={()=>{}}/>
      <CollectionLink kind="growth" title="我的成长" detail="学习记录与奖章" busy={false} onClick={()=>{}}/>
    </nav>
    <output id="art-tip" aria-live="polite">点选插画，查看在其他页面的用法。</output>
    <div className="demo-result">
      <ResultBanner title="本轮测试结果" metric={{value:2,total:5,unit:'个词通过',note:'含历次补答'}}
        primary={<ActionButton forward id="example-retry">补答 5 题</ActionButton>}>
        <ActionButton tone="secondary" id="example-back">回学习</ActionButton>
      </ResultBanner>
    </div>
  </section>
</main>).replaceAll('"/assets/', '"../public/assets/');

const html=`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>单词游乐园 · 界面组件</title>
${['lesson-record','progress-album','ui-details','ui-system','playroom-home','playroom-layout','ui-components','ui-result','ui-interiors','ui-child-actions','ui-surfaces'].map(name=>'<link rel="stylesheet" href="../src/'+name+'.css">').join('\n')}
<style>
*{box-sizing:border-box}
body{margin:0}
.demo .playroom-links{width:100%;margin:var(--ui-space-6) 0}
.demo .ui-sections button{padding-inline:var(--ui-space-2)}
.demo .surface h2{overflow-wrap:anywhere}
.demo-notices{display:flex;flex-wrap:wrap;gap:var(--ui-space-3)}
.demo-result{margin-top:var(--ui-space-5)}
.demo #art-tip{padding:var(--ui-space-4);background:var(--ui-surface);color:var(--ui-ink);border-radius:var(--ui-field-radius)}
button{font:inherit;cursor:pointer}
.demo{width:var(--ui-shell);margin:0 auto 64px;line-height:1.65}
.demo>.playroom-mast{border-bottom:1px solid var(--ui-line);color:var(--ui-muted);font-size:var(--ui-caption)}
.surface,.palette li{padding:var(--ui-panel-padding);background:var(--ui-surface);border-radius:var(--ui-card-radius);box-shadow:var(--ui-shadow)}
.demo-task .ui-task-heading{margin-block:var(--ui-space-6)}
.demo-task .ui-action-controls{gap:var(--ui-space-3)}
output:not(:empty){display:block;margin-top:16px;color:var(--ui-success)}
.palette,dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(44%,200px),1fr));gap:var(--ui-space-4);padding:0;margin:0 0 var(--ui-space-6)}
.palette li{display:grid;gap:6px;padding:12px}
.palette li>div{height:90px;border-radius:var(--ui-field-radius)}
code,dt,p{color:var(--ui-muted)}
dd{margin:0;font-size:var(--ui-section-title);font-weight:700}
.surface>h2{font-size:var(--ui-section-title);margin:0 0 12px}
@media(max-width:600px){.demo-task .ui-action-controls{justify-content:space-between;gap:8px}.demo-task #next{padding-inline:14px}.demo-task #prev{padding-inline:12px}}
</style>
</head>
<body>
${sample}
<script>
const tabs=document.querySelectorAll('.ui-sections button');
for(const tab of tabs)tab.onclick=()=>{
  for(const item of tabs){
    item.setAttribute('aria-pressed',String(tab===item));
    document.getElementById(item.getAttribute('aria-controls')).hidden=tab!==item;
  }
};
const find=id=>document.getElementById(id);
const dialog=document.querySelector('dialog');
for(const stage of document.querySelectorAll('button[data-stage]'))stage.onclick=()=>{
  find('stage-title').textContent=stage.closest('li').querySelector('.stage-name').textContent+' · '+stage.textContent;
  dialog.showModal();
};
find('close-stage').onclick=()=>dialog.close();
const tips={test:'终点旗用于测试准备和结果。',library:'双卡只用起始伙伴，解锁数量来自当前档案。',growth:'奖杯对应成长记录，空状态不显示虚构数量。'};
for(const btn of document.querySelectorAll('.playroom-links button'))btn.onclick=()=>find('art-tip').textContent=tips[btn.dataset.kind];
const progress=document.querySelector('.ui-progress-track');
const summary=document.querySelector('.ui-progress-summary');
const covers=document.querySelectorAll('.stage-book');
find('example-retry').onclick=()=>{tabs[0].click();covers[0].click()};
find('example-back').onclick=()=>{tabs[0].click();covers[0].focus()};
let selected=0;
function setStep(value){
  const total=Number(progress.getAttribute('aria-valuemax'));
  const step=Math.min(total,Math.max(0,value));
  progress.setAttribute('aria-valuenow',String(step));
  progress.firstElementChild.style.width=100*step/total+'%';
  summary.querySelector('strong').textContent=step;
  find('prev').disabled=step===0;
  find('next').disabled=step===total;
  find('finished').textContent=step===total?'示例已完成。':'';
}
const current=()=>Number(progress.getAttribute('aria-valuenow'));
covers.forEach((button,index)=>button.onclick=()=>{
  selected=index;
  summary.firstElementChild.textContent=button.querySelector('.stage-name').textContent;
  const total=button.closest('li').querySelectorAll('[data-stage] strong');
  const count=Array.from(total).reduce((sum,el)=>sum+Number(el.textContent),0);
  progress.setAttribute('aria-valuemax',String(count));
  summary.querySelector('strong').nextSibling.textContent=' / '+count+' 步';
  setStep(0);
  find('next').focus();
});
document.querySelector('.ui-back').onclick=()=>covers[selected].focus();
find('restart').onclick=()=>setStep(0);
find('next').onclick=()=>setStep(current()+1);
find('prev').onclick=()=>setStep(current()-1);
</script>
</body>
</html>
`;
if(process.argv.includes('--check'))checkContract();
if(process.argv.includes('--build'))writeFileSync(file,html);
else if(readFileSync(file,'utf8').replaceAll('\r\n','\n')!==html)throw Error('组件已变化，请运行 npm.cmd run ui:build');
console.log(file+' 已与正式组件同步');
