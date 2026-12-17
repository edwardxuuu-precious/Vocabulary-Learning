import {visualTheme} from '../../shared/visual-theme.ts';
import type {coverage} from './surfaces.ts';
import type {Sample} from './run.ts';

export function report(samples:Sample[],errors:string[],skipped=false,surfaces:ReturnType<typeof coverage>=[]){
  const data=JSON.stringify({samples,errors,skipped,surfaces}).replaceAll('<','\\u003c');
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>界面巡检 · 单词游乐园</title>
<link rel="stylesheet" href="../../src/ui-tokens.css">
<style>
*{box-sizing:border-box}body{margin:0;background:var(--ui-paper);color:var(--ui-night);font:16px/1.6 var(--ui-font)}
main,header>div{width:min(1312px,94%);margin:auto}header{background:var(--ui-spotlight);color:white}
header>div,nav,.title,.brand,.stats,.buttons{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
header>div,nav,.title{justify-content:space-between}header>div{padding-block:21px}h1,h2,h3,p{margin:0}h1{font-size:25px}h2{font-size:21px}h3{font-size:17px}
header img{width:40px}header small,header a{color:#e3ecff;font-size:14px}
a{color:var(--ui-accent);text-underline-offset:4px}
.stats{gap:20px;margin:24px 0;align-items:baseline}b{font-family:var(--ui-number);font-size:22px}
#status{font-weight:700;color:var(--ui-success);background:var(--ui-mint);border-radius:var(--ui-pill);padding:5px 16px}
#status.warn{background:var(--ui-honey);color:var(--ui-warning)}
nav{margin:0 0 18px}select,button{border:1px solid var(--ui-line);border-radius:12px;padding:6px 12px;font:inherit;min-height:44px;background:white;color:var(--ui-night);max-width:100%;cursor:pointer}
button{min-width:44px;font-weight:700}button:hover{background:var(--ui-accent-soft)}:focus-visible{outline:3px solid var(--ui-focus);outline-offset:2px}
article{display:grid;grid-template-columns:minmax(0,1fr) minmax(298px,30%);gap:20px;align-items:start}
section,aside,#failure{background:white;border-radius:var(--ui-card-radius);box-shadow:var(--ui-shadow);padding:22px;min-width:0}
.title span,small,code{color:var(--ui-muted);font-size:14px;overflow-wrap:anywhere}
#preview{display:block;margin-top:16px;background:#ecf0f8;border:1px solid var(--ui-line);border-radius:12px;overflow:auto;max-height:74vh}
#preview img{max-width:100%;display:block;margin:auto;cursor:zoom-in}#tip{margin:12px 0 16px}
#items div{border-left:4px solid var(--ui-gold);padding:10px 12px;background:var(--ui-warm);border-radius:10px;margin-bottom:12px;overflow-wrap:anywhere}
#items div.error,#failure{color:var(--ui-error);border-color:currentColor}
#items span{display:block;font-size:15px}#items code{display:block;margin:4px 0}
#failure{white-space:pre-wrap;margin:0 0 16px;overflow-wrap:anywhere}
details{border-top:1px solid var(--ui-divider);margin-top:18px;padding-top:12px}summary{cursor:pointer;min-height:44px;font-weight:700}
#coverage{margin:0 0 16px}#entries{max-height:36vh;overflow:auto}#entries div{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:6px 0}
#notes{color:var(--ui-muted);margin:16px 0 36px;font-size:14px}.buttons{gap:8px}
@media(max-width:850px){article{display:flex;flex-direction:column;gap:12px}section,aside{width:100%;padding:16px}#preview{max-height:56vh}header>div{padding-block:14px}.stats{gap:12px;margin:14px 0;font-size:14px}b{font-size:18px}.buttons{flex:1 1 100%}select{flex:1 1 auto;min-width:0}.brand{gap:8px}h1{font-size:21px}}
</style></head>
<body><header><div><div class="brand"><img src="../../public${visualTheme.brandIcon}" alt=""><h1>界面巡检</h1><small>隔离示例</small></div>
<div class="buttons"><a href="../../docs/UI_COMPONENTS.html">组件样板</a> · <a href="../../docs/UI_SYSTEM.md">设计规范</a></div></div></header>
<main>
<div class="stats"><span id="status" role="status"></span><span><b id="pages"></b> 种状态</span><span><b id="count"></b> 个画面</span><span><b id="broken"></b> 项错误</span><span><b id="advice"></b> 项建议</span></div>
<div hidden id="failure"></div>
<details id="coverage"><summary id="inventory"></summary><div id="entries"></div></details>
<div id="body">
<nav aria-label="查看截图">
<div class="buttons"><button aria-label="上一状态" id="prev">←</button><select id="scene" aria-label="页面状态"></select><button aria-label="下一状态" id="next">→</button></div>
<div class="buttons"><select id="filter" aria-label="按结果筛选"><option value="all">全部画面</option><option value="flag">仅看问题</option></select><select id="size" aria-label="浏览器尺寸"></select></div>
</nav>
<article>
<section><div class="title"><h2 id="title"></h2><span id="dimensions"></span></div>
<a id="preview" target="_blank" rel="noopener"><img id="image" alt=""></a></section>
<aside><h2 id="verdict"></h2><div id="items"></div>
<p id="tip"></p><code id="source"></code>
<details><summary>查看检查范围</summary><p id="counts"></p>
<p>自动检查布局、可用宽度、主操作、触控、图片、字级、长说明和可计算的纯色文字对比度。</p>
<p>请对照截图判断人物是否完整、视觉主次是否清楚，以及说明是否必要。渐变与插画上的文字需要人工核对。</p></details>
</aside></article></div>
<p id="notes">工程示例使用临时进度和角色立绘。点击截图可看原尺寸。数据生成于 ${new Date().toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}。</p>
</main>
<script>
const {samples,errors,skipped,surfaces}=${data};
const el=id=>document.getElementById(id);
const set=(id,v)=>el(id).textContent=v;
const issues=samples.flatMap(s=>s.issues);
const broken=issues.filter(i=>i.level==='error').length;
const attention=samples.find(s=>s.issues.some(i=>i.level==='error'))||samples.find(s=>s.issues.length);
set('pages',new Set(samples.map(s=>s.key)).size);set('count',samples.length);set('broken',broken+errors.length);set('advice',issues.length-broken);
set('status',skipped?'缺少浏览器':errors.length?'检查中断':broken?'需要修复':attention?'有建议':'自动检查通过');
if(errors.length||attention||skipped)el('status').className='warn';
if(errors.length){el('failure').hidden=false;set('failure',errors.join('\\n'))}
if(!samples.length)el('body').hidden=true;
const scene=el('scene'),size=el('size'),filter=el('filter');
const count=kind=>surfaces.filter(s=>s.checked&&(s.kind==='screen')===kind).length;
set('inventory','已验证 '+count(true)+' 个页面、'+count(false)+' 个弹窗与展开入口 · '+surfaces.filter(s=>s.boundary).length+' 处停用');
for(const item of surfaces){
  const row=document.createElement('div'),code=document.createElement('code');
  code.textContent=item.file+' #'+item.line+' · '+item.label;
  row.append(code,item.boundary||(!item.checked?'缺少验证':''));
  for(const key of item.scenes){
    const btn=document.createElement('button');
    btn.textContent=samples.find(s=>s.key===key).title;
    btn.onclick=()=>{filter.value='all';list();scene.value=key;resize();el('coverage').open=false;};
    row.append(btn);
  }
  el('entries').append(row);
}
function draw(){
  const s=samples.find(x=>x.key===scene.value&&x.width===Number(size.value));
  if(!s)return;
  set('title',s.title);set('dimensions','内容宽 '+s.contentWidth+' px');
  el('preview').href=el('image').src=s.image;el('image').alt=s.title+' · '+s.width+' 像素';
  el('preview').scrollTop=0;
  set('source',s.source);set('tip',s.check);
  set('counts',s.controls+' 个控件 · '+s.images+' 张内容图片 · '+s.texts+' 处文字 · '+s.contrast+' 处纯色对比度');
  set('verdict',s.issues.length?'优化建议':'看图复核');
  el('items').replaceChildren();
  for(const f of s.issues){
    const row=document.createElement('div');row.className=f.level;
    for(const [tag,text] of [['h3',(f.level==='error'?'修复 · ':'复核 · ')+f.kind],['code',f.at],['span',f.actual],['p',f.fix]]){
      const node=document.createElement(tag);node.textContent=text;row.append(node);
    }
    el('items').append(row);
  }
}
const rows=()=>samples.filter(x=>filter.value==='all'||x.issues.length);
function resize(w=size.value){
  size.replaceChildren(...rows().filter(s=>s.key===scene.value).map(s=>new Option(s.width+' × '+s.height+(s.issues.length?' · '+s.issues.length+' 项':''),String(s.width))));
  if([...size.options].some(o=>o.value===w))size.value=w;
  draw();
}
function list(){
  const active=scene.value;
  const pages=new Map(rows().map(s=>[s.key,s.title]));
  scene.replaceChildren(...Array.from(pages,([key,title])=>new Option(title,key)));
  if(pages.has(active))scene.value=active;
  resize();
}
if(samples.length){
  filter.options[1].disabled=!attention;
  filter.onchange=list;size.onchange=draw;scene.onchange=()=>resize();
  for(const [id,dir] of [['prev',-1],['next',1]])el(id).onclick=()=>{
    scene.selectedIndex=(scene.selectedIndex+dir+scene.length)%scene.length;resize();
  };
  list();if(attention){scene.value=attention.key;resize(String(attention.width))}
}
</script></body></html>`;
}
