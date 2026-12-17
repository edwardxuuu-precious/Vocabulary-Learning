import type {Round} from './run.ts';

const names:Record<string,string>={help:'玩法帮助',guided:'步骤演示',hint:'展开提示',difficulty:'连续答错',peek:'揭开提示',clue:'第一条线索',wrong:'答错',correct:'答对',reveal:'揭晓',practice:'练过',recording:'录音中',recorded:'已录音',reward:'完成页'};
const escapeHtml=(text:string)=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
export function renderReport(rounds:Round[],clean:boolean){
  const views=rounds.flatMap(r=>r.views);
  const total=rounds.filter(r=>!r.error).length;
  const issues=views.flatMap(v=>v.issues).length;
  const stages=Object.keys(names).filter(s=>rounds.some(r=>r.states.includes(s)));
  return `<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>游戏回合巡检</title>
<style>
*{box-sizing:border-box}body{background:#f5f7fc;color:#101f42;font:16px/1.6 "Segoe UI","Microsoft YaHei",sans-serif;margin:0 auto;max-width:1120px;padding:24px}header{padding:32px;border-radius:24px;background:linear-gradient(120deg,#101f42,#254ba4);color:#fff}
h1{font-size:clamp(24px,5vw,36px);margin:10px 0 4px}p{margin:0}strong{color:#ffdb61}nav{display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding:16px 0;position:sticky;top:0;background:#f5f7fc;z-index:1}
select,button{min-height:44px;font:inherit;padding:6px 12px;background:white;border:1px solid #c7d4ec;color:inherit;border-radius:12px;cursor:pointer}button[aria-pressed=true]{background:#254fd7;color:white}
article{margin:12px 0;padding:20px;background:#fff;border:1px solid #dce3ef;border-radius:20px}h2{margin:0 0 12px;font-size:19px}small{font-size:15px;color:#526381;font-weight:400}
section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(144px,100%),1fr));gap:14px}a{color:inherit;text-decoration:none}a:hover{color:#254fd7}
img{border-radius:12px;width:100%;height:245px;object-fit:contain;display:block;background:#eff2fa;margin:8px 0}a[data-w="1440"] img{height:auto}section:has(a[data-w="1440"]:not([hidden])){grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr))}
em{font-style:normal;color:#9c4538}footer{margin:24px 0;color:#526381}@media(max-width:600px){body{padding:12px}header,article{padding:16px}section{grid-template-columns:repeat(2,minmax(0,1fr))}nav{gap:6px}select,button{padding:6px 8px}}
</style>
<header><strong>单词游乐园　／　隔离示例</strong><h1>${total} / ${rounds.length} 种游戏完成</h1>
<p>${clean?'直接完成':'帮助、改答与自评'}　·　${views.length} 张画面　·　${issues} 项画面提示</p></header>
<nav><select aria-label="反馈状态"><option value="">全部状态</option>${stages.map(s=>'<option value="'+s+'">'+names[s]+'</option>').join('')}</select>
${['1440','390','320'].map(w=>'<button aria-pressed="'+(w==='390')+'" data-size="'+w+'">'+w+' px</button>').join('')}<small>点图查看原图</small></nav>
<p>使用示例词图和角色占位，播放静音样本并录制合成音。自评只记练习。没有写入孩子的档案。</p>
${rounds.map(r=>`<article><h2>${String(r.number).padStart(2,'0')}　${escapeHtml(r.title)}　<small>${r.turns} 题</small></h2>
${r.error?'<em>'+escapeHtml(r.error)+'</em>':''}<section>${r.views.map(v=>`<a data-w="${v.width}" data-stage="${v.stage}" href="${v.file}" target="_blank" rel="noopener"${v.width===390?'':' hidden'}>${names[v.stage]}<img alt="${escapeHtml(r.title)} · ${names[v.stage]}" loading="lazy" src="${v.file}">${v.issues.map(i=>'<em>'+escapeHtml(i.kind+' '+i.actual)+'</em>').join('')}</a>`).join('')}</section></article>`).join('')}
<footer>宽度 320px 时保留纵向滚动条空间。通关以服务器保存完成且浏览器显示本轮结果为准。</footer>
<script>
const select=document.querySelector('select'),buttons=[...document.querySelectorAll('button')];
function update(){
 const width=buttons.find(b=>b.ariaPressed==='true').dataset.size;
 for(const row of document.querySelectorAll('article')){
   for(const a of row.querySelectorAll('a'))a.hidden=a.dataset.w!==width||!!select.value&&a.dataset.stage!==select.value;
   row.hidden=!row.querySelector('a:not([hidden]),em');
 }
}
select.onchange=update;
buttons.forEach(b=>b.onclick=()=>{buttons.forEach(t=>t.ariaPressed=String(t===b));update()});
</script></html>`;
}
