import ts from 'typescript';
import type {Plugin} from 'vite';
import type {Sample} from './run.ts';

export type Surface={id:string;file:string;line:number;kind:string;label:string};
// Derive the inventory from the actual TSX module graph. Only the disposable
// bundle gets these attributes. Neither production nor private data is read.
export function instrument(file:string,code:string,inventory:Surface[]){
  const tree=ts.createSourceFile(file,code,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  const edits:{at:number;tag:string}[]=[];
  const counts=new Map<string,number>();
  function walk(node:ts.Node){
    if(file==='src/main.tsx'&&ts.isTypeAliasDeclaration(node)&&node.name.text==='Screen'&&ts.isUnionTypeNode(node.type)){
      for(const type of node.type.types){
        if(!ts.isLiteralTypeNode(type)||!ts.isStringLiteral(type.literal))throw Error('请检查界面类型清单');
        const label=type.literal.text;
        inventory.push({id:'screen/'+label,file,line:tree.getLineAndCharacterOfPosition(type.getStart(tree)).line+1,kind:'screen',label});
      }
    }
    if(ts.isJsxOpeningElement(node)||ts.isJsxSelfClosingElement(node)){
      const name=node.tagName.getText(tree);
      const attrs=new Map(node.attributes.properties.filter(ts.isJsxAttribute).map(a=>[
        a.name.getText(tree),a.initializer&&ts.isStringLiteral(a.initializer)?a.initializer.text:''
      ]));
      const shared=file!=='src/ui-details.tsx'&&['DialogSurface','DetailDialog'].includes(name);
      const kind=shared?'surface':name==='dialog'||attrs.has('aria-modal')||attrs.get('role')==='dialog'?'dialog':
        name==='details'?'details':attrs.has('aria-expanded')?'expanded':'';
      if(kind){
        const label=(attrs.get('aria-labelledby')||attrs.get('className')?.split(' ')[0]||attrs.get('name')||name).replace(/[^a-zA-Z0-9-]/g,'');
        const key=file.replace(/^src\//,'').replace(/\.tsx$/,'')+'/'+kind+'/'+label;
        const n=(counts.get(key)??0)+1;
        counts.set(key,n);
        const id=n===1?key:key+'-'+n;
        inventory.push({id,file,line:tree.getLineAndCharacterOfPosition(node.getStart(tree)).line+1,kind,label});
        if(shared&&ts.isJsxOpeningElement(node)&&ts.isJsxElement(node.parent)){
          edits.push({at:node.parent.closingElement.getStart(tree),tag:'<span hidden data-ui-owner="'+id+'"/>'});
        }else edits.push({at:node.tagName.end,tag:' data-ui-check="'+id+'"'});
      }
    }
    ts.forEachChild(node,walk);
  }
  walk(tree);
  for(const {at,tag} of edits.sort((a,b)=>b.at-a.at))code=code.slice(0,at)+tag+code.slice(at);
  return code;
}
export function surfacePlugin(inventory:Surface[]):Plugin{
  return {name:'disposable-ui-inventory',enforce:'pre',transform(code,path){
    const file=path.replaceAll('\\','/').split('?')[0];
    if(!file.endsWith('.tsx')||!file.includes('/src/')||file.includes('/node_modules/'))return;
    if(file.endsWith('/src/main.tsx')){
      const root='.render(<App />)';
      if(!code.includes(root))throw Error('请核对临时巡检的挂载入口');
      code=code.replace(root,'.render(location.hash.startsWith("#isolated-")?<ExampleState/>:<App />)')
        +"\nimport {ExampleState} from '../scripts/ui-audit/edge.tsx';";
    }
    return instrument(file.slice(file.lastIndexOf('/src/')+1),code,inventory);
  }};
}

// A non-renderable branch must have a specific reason. New declarations fail
// closed until an open-state journey or an explicit boundary is added.
const boundaries:Record<string,string>={
  'screen/interest':'实时聊天按产品规则停用。',
  'main/details/adult-support':'实时聊天按产品规则停用，聊天内家长提示没有可达入口。'
};
export function coverage(inventory:Surface[],samples:Pick<Sample,'opened'|'width'|'key'>[]){
  return inventory.map(entry=>{
    const cases=samples.filter(s=>s.opened?.includes(entry.id));
    const widths=[...new Set(cases.map(s=>s.width))];
    const checked=[1440,390,320].every(width=>widths.includes(width));
    return {...entry,widths,checked,scenes:[...new Set(cases.map(s=>s.key))],
      boundary:checked?'':boundaries[entry.id]??''};
  }).sort((a,b)=>a.id.localeCompare(b.id));
}
