import { readFileSync, readdirSync } from 'node:fs';
import postcss from 'postcss';
import ts from 'typescript';

// Deliberately curated invariants. The gallery generator never rewrites these.
export const signature={
  night:'#101f42',paper:'#f5f7fc',accent:'#254fd7',sun:'#ffcc40',muted:'#526381',surface:'#fff',
  'cover-yellow':'#ffb82e','cover-blue':'#569cff','tile-test':'#8acbff','tile-library':'#bfa8ff','tile-growth':'#ffd36a',
  'page-title':'40px','task-title':'28px',body:'16px',caption:'14px',touch:'44px',
  'focus-width':'3px','primary-height':'56px','control-height':'48px','hero-height':'68px',
  'panel-radius':'28px','card-radius':'22px','control-radius':'16px','field-radius':'12px',
  'space-1':'4px','space-2':'8px','space-3':'12px','space-4':'16px','space-6':'24px','space-8':'32px'
};
export const slots:Record<string,string>={
  'ui-picture-frame':'PictureFrame','ui-panel-heading':'PanelHeading','ui-primary':'ActionButton','ui-secondary':'ActionButton','ui-quiet':'ActionButton',
  'ui-back':'BackButton','ui-progress-track':'ProgressTrack','ui-task-heading':'TaskHeading',
  'ui-action-bar':'ActionBar','ui-activity-nav':'ActivityNavigation','ui-page-heading':'PageHeading',
  'ui-sections':'SectionTabs','ui-tabs':'SectionTabs','ui-brand':'BrandBar','playroom-mast':'BrandBar',
  'stage-book':'BookCard','album-portrait':'BookPortrait','book-distribution':'LessonBreakdown',
  'lesson-counts':'LessonBreakdown','album-tabs':'LessonBreakdown','ui-detail-dialog':'DialogSurface',
  'ui-result-banner':'ResultBanner','ui-result-metric':'ResultBanner','result-score':'ResultBanner'
};

export function inspectSource(files:Map<string,string>){
  const issues:string[]=[];
  const definitions=new Map<string,string>();
  const references=new Map<string,string>();
  const tokens='src/ui-tokens.css';
  for(const [path,source] of files){
    if(path.endsWith('.css')){
      const css=postcss.parse(source,{from:path});
      css.walkDecls(d=>{
        const at=path+':'+d.source?.start?.line;
        if(d.prop.startsWith('--ui-')){
          if(path!==tokens)issues.push(at+' · '+d.prop+' 应在 '+tokens+' 定义，业务样式请引用 var()。');
          else if(d.parent?.type==='rule'&&d.parent.selector===':root'&&d.parent.parent?.type==='root'){
            if(definitions.has(d.prop))issues.push(at+' · 重复定义 '+d.prop);
            definitions.set(d.prop,d.value);
          }
        }
        for(const m of d.value.matchAll(/var\(\s*(--ui-[\w-]+)/g))references.set(m[1],at);
        if(/^src\/(ui-|playroom-|progress-album|lesson-record)/.test(path)&&/^font(-size)?$/.test(d.prop)){
          const size=d.value.match(/(?:^|\s)(\d+(?:\.\d+)?)px(?:$|\s|\/)/);
          if(size&&Number(size[1])<14)issues.push(at+' · '+size[1]+'px 低于共用组件的 14px 下限，请重排并使用 --ui-caption。');
        }
      });
      continue;
    }
    if(!path.endsWith('.tsx')||path==='src/ui-layout.tsx'||path==='src/ui-details.tsx')continue;
    const tree=ts.createSourceFile(path,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
    function visit(node:ts.Node){
      if(ts.isJsxAttribute(node)&&node.name.getText()==='className'&&node.initializer){
        const location=path+':'+(tree.getLineAndCharacterOfPosition(node.getStart()).line+1);
        const used=new Set<string>();
        function strings(part:ts.Node){
          if(ts.isStringLiteralLike(part)||ts.isTemplateHead(part)||ts.isTemplateMiddle(part)||ts.isTemplateTail(part)){
            for(const cls of part.text.split(/\s+/)){
              if(Object.hasOwn(slots,cls)&&!used.has(cls)){
                issues.push(location+' · 不要手写 .'+cls+'，请复用 '+slots[cls]+'。');
                used.add(cls);
              }
            }
          }
          ts.forEachChild(part,strings);
        }
        strings(node.initializer);
      }
      ts.forEachChild(node,visit);
    }
    visit(tree);
  }
  for(const [key,expected] of Object.entries(signature)){
    const actual=definitions.get('--ui-'+key);
    if(actual!==expected)issues.push(tokens+' · --ui-'+key+' 当前为 '+(actual??'未定义')+'，已确认值为 '+expected+'。请恢复或在视觉方向获确认后同步规范。');
  }
  for(const [key,at] of references)if(!definitions.has(key))issues.push(at+' · 缺少基础变量 '+key+'，请核对名称。');
  return issues;
}

export function checkContract(){
  const files=new Map<string,string>();
  for(const name of readdirSync('src',{recursive:true,encoding:'utf8'})){
    if(/\.(tsx|css)$/.test(name)){
      const path='src/'+name.replaceAll('\\','/');
      files.set(path,readFileSync(path,'utf8'));
    }
  }
  const errors=inspectSource(files);
  if(errors.length)throw Error(errors.join('\n'));
  console.log('共用界面约束已检查 · '+files.size+' 个样式和组件文件');
}
