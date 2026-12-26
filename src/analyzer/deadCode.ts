import { VISITOR_KEYS } from "@babel/types";
import type * as t from "@babel/types";

export type DeadKind = "unreachable" | "unused-function" | "unobserved-export";
export interface DeadSite { kind: DeadKind; name: string; line: number; column: number; endLine: number; reason: string; evidenceLine?: number }
export interface ExportSite { name: string; line: number; column: number; endLine: number }
export interface ImportUse { source: string; name?: string }
export interface DeadFacts {
  state: "measured" | "unavailable" | "not-applicable";
  method: string;
  reason?: string;
  sites: DeadSite[];
  omitted: number;
  exports?: ExportSite[];
  imports?: ImportUse[];
  dynamicImports?: boolean;
}
export const MAX_DEAD_SITES = 500;
export function deadUnavailable(reason:string):DeadFacts {
  return {state:"unavailable",method:"",reason,sites:[],omitted:0};
}
export function deadNotApplicable(reason:string):DeadFacts {
  return {state:"not-applicable",method:"",reason,sites:[],omitted:0};
}
export function deadFacts(method:string,sites:DeadSite[]):DeadFacts {
  sites.sort((a,b)=>Number(b.kind==="unreachable")-Number(a.kind==="unreachable")||a.line-b.line||a.column-b.column||a.kind.localeCompare(b.kind));
  return {state:"measured",method,sites:sites.slice(0,MAX_DEAD_SITES),omitted:Math.max(0,sites.length-MAX_DEAD_SITES)};
}
export function babelSite(node:t.Node,kind:DeadKind,name:string,reason:string,evidenceLine?:number):DeadSite {
  return {kind,name,line:node.loc?.start.line??1,column:(node.loc?.start.column??0)+1,
    endLine:node.loc?.end.line??1,reason,...(evidenceLine===undefined?{}:{evidenceLine})};
}
function children(n:t.Node):t.Node[]{
  const record=n as unknown as Record<string,unknown>;
  return (VISITOR_KEYS[n.type]??[]).flatMap(k=>(Array.isArray(record[k])?record[k] as unknown[]:[record[k]])
    .filter((v):v is t.Node=>!!v&&typeof v==="object"&&"type" in v));
}
// Abrupt completion of the containing statement list. Do not propagate
// through loops, switch, labels or try/finally (their targets can consume it).
function terminates(n:t.Node):boolean {
  switch(n.type){
    case "ReturnStatement":case "ThrowStatement":case "BreakStatement":case "ContinueStatement":return true;
    case "BlockStatement":return n.body.some(terminates);
    case "IfStatement":return !!n.alternate&&terminates(n.consequent)&&terminates(n.alternate);
    default:return false;
  }
}
function executable(n:t.Node):boolean{
  return !n.type.startsWith("TS")&&!["EmptyStatement","FunctionDeclaration","ImportDeclaration","ExportNamedDeclaration",
    "ExportDefaultDeclaration","ExportAllDeclaration"].includes(n.type)&&
    !(n.type==="VariableDeclaration"&&n.kind==="var"&&n.declarations.every(d=>!d.init));
}
export function babelUnreachable(program:t.Program):DeadSite[]{
  const sites:DeadSite[]=[];
  const stack:t.Node[]=[program];
  while(stack.length){
    const n=stack.pop()!;
    const list=n.type==="Program"||n.type==="BlockStatement"||n.type==="StaticBlock"?n.body:n.type==="SwitchCase"?n.consequent:undefined;
    if(list){
      let stop:t.Node|undefined;
      for(const statement of list){
        if(!stop&&terminates(statement))stop=statement;
        else if(stop&&executable(statement)){
          sites.push(babelSite(statement,"unreachable",statement.type.replace(/Statement$/,"")+" statement",
            "Execution cannot reach this statement after unconditional control transfer in the same statement list. Declarations may still bind.",stop.loc?.start.line??1));
          // One finding covers the whole subtree, avoiding duplicated ranges.
          continue;
        }
        stack.push(statement);
      }
      continue;
    }
    stack.push(...children(n));
  }
  return sites;
}
// Track references to module interfaces, not just direct calls. Namespace
// imports, re-export stars, require and dynamic import conservatively cover all.
export function moduleUses(program:t.Program):{imports:ImportUse[];dynamicImports:boolean;exports:ExportSite[]}{
  const imports:ImportUse[]=[],exports:ExportSite[]=[];
  let dynamicImports=false;
  const name=(n:t.Identifier|t.StringLiteral)=>n.type==="Identifier"?n.name:n.value;
  const add=(n:t.Node,id:string)=>{const {line,column,endLine}=babelSite(n,"unobserved-export",id,"");exports.push({name:id,line,column,endLine});};
  const names=(n:t.Node):string[]=>{
    if(n.type==="Identifier")return [n.name];
    if(n.type==="RestElement")return names(n.argument);
    if(n.type==="AssignmentPattern")return names(n.left);
    if(n.type==="ArrayPattern")return n.elements.flatMap(x=>x?names(x):[]);
    if(n.type==="ObjectPattern")return n.properties.flatMap(x=>names(x.type==="RestElement"?x.argument:x.value));
    return [];
  };
  const stack:t.Node[]=[program];
  const top=new Set<t.Node>(program.body);
  const typeOnly=new Set<string>(),runtime=new Set<string>();
  for(const statement of program.body){
    const d=statement.type==="ExportNamedDeclaration"?statement.declaration:statement;
    if(d?.type==="TSInterfaceDeclaration"||d?.type==="TSTypeAliasDeclaration")typeOnly.add(d.id.name);
    else if(d?.type==="ImportDeclaration")for(const spec of d.specifiers){
      if(d.importKind==="type"||d.importKind==="typeof"||spec.type==="ImportSpecifier"&&(spec.importKind==="type"||spec.importKind==="typeof"))typeOnly.add(spec.local.name);
      else runtime.add(spec.local.name);
    }else if(d?.type==="VariableDeclaration"&&!d.declare)for(const v of d.declarations)for(const id of names(v.id))runtime.add(id);
    else if(d&&(d.type==="FunctionDeclaration"||d.type==="ClassDeclaration"||d.type==="TSEnumDeclaration"||d.type==="TSModuleDeclaration")&&d.id?.type==="Identifier")runtime.add(d.id.name);
  }
  while(stack.length){
    const n=stack.pop()!;
    if(n.type==="ImportDeclaration"&&n.importKind!=="type"&&n.importKind!=="typeof"){
      for(const s of n.specifiers){
        if(s.type==="ImportSpecifier"&&(s.importKind==="type"||s.importKind==="typeof"))continue;
        imports.push({source:n.source.value,...(s.type==="ImportNamespaceSpecifier"?{}:{name:s.type==="ImportDefaultSpecifier"?"default":name(s.imported)})});
      }
    }else if(n.type==="ExportAllDeclaration"&&n.exportKind!=="type")imports.push({source:n.source.value});
    else if(n.type==="ExportNamedDeclaration"&&n.exportKind!=="type"&&top.has(n)){
      const d=n.declaration;
      if(d?.type==="VariableDeclaration"&&!d.declare)for(const v of d.declarations)for(const id of names(v.id))add(v,id);
      else if(d&&(d.type==="FunctionDeclaration"||d.type==="ClassDeclaration"||d.type==="TSEnumDeclaration")&&d.id&&!d.declare)add(d,d.id.name);
      for(const s of n.specifiers){
        if(s.type==="ExportSpecifier"&&(s.exportKind==="type"||!n.source&&typeOnly.has(name(s.local))&&!runtime.has(name(s.local))))continue;
        add(s,name(s.exported));
        if(n.source)imports.push({source:n.source.value,...(s.type==="ExportSpecifier"?{name:name(s.local)}:{})});
      }
    }else if(n.type==="ExportDefaultDeclaration"&&n.declaration.type!=="TSDeclareFunction"&&top.has(n))add(n,"default");
    else if(n.type==="ImportExpression"||((n.type==="CallExpression"||n.type==="OptionalCallExpression")&&
      (n.callee.type==="Import"||n.callee.type==="Identifier"&&n.callee.name==="require"))){
      const source=n.type==="ImportExpression"?n.source:n.arguments[0];
      if(source?.type==="StringLiteral")imports.push({source:source.value});else dynamicImports=true;
    }else if(n.type==="TSImportEqualsDeclaration"&&n.importKind!=="type"&&n.moduleReference.type==="TSExternalModuleReference"){
      const e=n.moduleReference.expression;if(e.type==="StringLiteral")imports.push({source:e.value});else dynamicImports=true;
    }
    stack.push(...children(n));
  }
  return {imports,dynamicImports,exports};
}
