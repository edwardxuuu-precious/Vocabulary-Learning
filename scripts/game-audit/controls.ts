import ts from 'typescript';
import type {Plugin} from 'vite';

// Locate controls by their declared action, without invoking callbacks or
// bypassing disabled state, pointer hit testing, network or server transitions.
export const controls:Plugin={
  name:'identify-game-buttons',enforce:'pre',
  transform(code,path){
    if(!/\/src\/(learning-games|batch-two-games|expanded-learning-games|extended-games|repair-task)\.tsx$/.test(path))return;
    const tree=ts.createSourceFile(path,code,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
    const edits:{at:number;tag:string}[]=[];
    function visit(n:ts.Node){
      if(ts.isJsxOpeningElement(n)&&n.tagName.getText(tree)==='button'){
        const attr=n.attributes.properties.filter(ts.isJsxAttribute).find(p=>p.name.getText(tree)==='onClick');
        const expression=attr?.initializer;
        if(expression&&ts.isJsxExpression(expression)&&expression.expression&&ts.isArrowFunction(expression.expression)){
          let body=expression.expression.body;
          if(ts.isVoidExpression(body))body=body.expression;
          if(ts.isCallExpression(body)){
            const callee=body.expression.getText(tree);
            const args=body.arguments.map(a=>a.getText(tree));
            if(callee==='choosePicture')args.unshift("'choose'");
            if(callee==='put')args.unshift("'letter'");
            if(['onAction','act','choosePicture','put'].includes(callee)){
              edits.push({at:n.tagName.end,tag:' data-round-action={'+args[0]+'} data-round-value={'+(args[1]??"''")+'}'});
            }
          }
        }
      }
      ts.forEachChild(n,visit);
    }
    visit(tree);
    for(const {at,tag} of edits.reverse())code=code.slice(0,at)+tag+code.slice(at);
    return code;
  }
};
