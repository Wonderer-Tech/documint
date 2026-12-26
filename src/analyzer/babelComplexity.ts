import { VISITOR_KEYS } from "@babel/types";
import type * as t from "@babel/types";
import { ComplexityAccumulator,collectComplexityMetrics,safeRoutineName,type ComplexityFacts,type DecisionKind } from "./complexity";

const routines=new Set(["FunctionDeclaration","FunctionExpression","ArrowFunctionExpression","ObjectMethod","ClassMethod","ClassPrivateMethod"]);
const branches=new Set(["IfStatement","ConditionalExpression"]);
const loops=new Set(["ForStatement","ForInStatement","ForOfStatement","WhileStatement","DoWhileStatement"]);
function name(node:t.Node,parent?:t.Node):string {
  const n=node as t.Node & {id?:t.Node;key?:t.Node};
  const raw=n.id?.type==="Identifier"?n.id.name:n.key?.type==="Identifier"?n.key.name:
    n.key?.type==="PrivateName"?n.key.id.name:n.key?.type==="StringLiteral"?n.key.value:
    parent?.type==="VariableDeclarator"&&parent.id.type==="Identifier"?parent.id.name:
    parent?.type==="ObjectProperty"&&parent.key.type==="Identifier"?parent.key.name:undefined;
  return safeRoutineName(raw);
}
export function analyzeBabelComplexity(program:t.Program):ComplexityFacts{
  const module=new ComplexityAccumulator("Module scope","module",1,1,program.loc?.end.line??1);
  const all=[module];
  type Item={node:t.Node;parent?:t.Node;key?:string;acc:ComplexityAccumulator;depth:number};
  const stack:Item[]=[{node:program,acc:module,depth:0}];
  while(stack.length){
    const item=stack.pop()!,n=item.node;
    let {acc,depth}=item;
    if(routines.has(n.type)){
      acc=new ComplexityAccumulator(name(n,item.parent),"routine",n.loc?.start.line??1,(n.loc?.start.column??0)+1,n.loc?.end.line??1);
      all.push(acc);depth=0;
    }
    let kind:DecisionKind|undefined,control=false;
    if(branches.has(n.type)){kind="branch";control=true;}
    else if(loops.has(n.type)){kind="loop";control=true;}
    else if(n.type==="CatchClause"){kind="catch";control=true;}
    else if(n.type==="SwitchCase"&&n.test)kind="case";
    else if(n.type==="SwitchStatement")control=true;
    else if(n.type==="LogicalExpression"||n.type==="AssignmentExpression"&&["&&=","||=","??="].includes(n.operator))kind="short-circuit";
    if(kind)acc.add(kind,n.loc?.start.line??1);
    const nextDepth=depth+(control?1:0);acc.depth(nextDepth);
    for(const key of (VISITOR_KEYS[n.type]??[]).slice().reverse()){
      const value=(n as any)[key];const children=Array.isArray(value)?value:[value];
      for(let i=children.length-1;i>=0;i--){
        const child=children[i];if(!child?.type)continue;
        // Else-if is another decision but not a nested control block.
        const outside=routines.has(n.type)&&(key==="decorators"||key==="key");
        const childDepth=n.type==="IfStatement"&&key==="alternate"&&child.type==="IfStatement"?depth:nextDepth;
        stack.push({node:child,parent:n,key,acc:outside?item.acc:acc,depth:outside?item.depth:childDepth});
      }
    }
  }
  return collectComplexityMetrics("Babel AST",all);
}
