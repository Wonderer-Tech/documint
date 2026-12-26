import { VISITOR_KEYS } from "@babel/types";
import type * as t from "@babel/types";

export type ImportKind = "static" | "type" | "dynamic" | "require" | "inferred";
export interface DependencySite { source:string; line:number; column?:number; kind:ImportKind }
export interface DependencyFacts { sites:DependencySite[]; unknownDynamic:number; excludedRequire:number }
const typeKind=(kind:string|null|undefined)=>kind==="type"||kind==="typeof";
export function literalModule(n:t.Node|null|undefined):string|undefined{
  if(n?.type==="StringLiteral")return n.value;
  if(n?.type==="TemplateLiteral"&&!n.expressions.length)return n.quasis[0]?.value.cooked??undefined;
}
export function dependencySite(n:t.Node,source:string,kind:ImportKind):DependencySite{
  return {source,kind,line:n.loc?.start.line??1,column:(n.loc?.start.column??0)+1};
}
// Runtime loaders are not treated as unconditional execution. CommonJS
// require is appended by the existing lexical binding collector.
export function collectDependencyFacts(program:t.Program,path:string):DependencyFacts{
  const facts:DependencyFacts={sites:[],unknownDynamic:0,excludedRequire:0};
  const declaration=/\.d\.(?:ts|mts|cts)$/i.test(path);
  const stack:{node:t.Node;ambient:boolean}[]=[{node:program,ambient:declaration}];
  while(stack.length){
    const {node:n,ambient:parentAmbient}=stack.pop()!;
    const ambient=parentAmbient||n.type==="TSModuleDeclaration"&&(!!n.declare||n.id.type==="StringLiteral"||n.kind==="global");
    const add=(node:t.Node,source:string,kind:ImportKind)=>facts.sites.push(dependencySite(node,source,ambient?"type":kind));
    if(n.type==="ImportDeclaration"){
      const type=typeKind(n.importKind)||n.specifiers.length>0&&n.specifiers.every(s=>s.type==="ImportSpecifier"&&typeKind(s.importKind));
      add(n,n.source.value,type?"type":"static");
    }else if(n.type==="ExportNamedDeclaration"&&n.source){
      const type=typeKind(n.exportKind)||n.specifiers.length>0&&n.specifiers.every(s=>s.type==="ExportSpecifier"&&typeKind(s.exportKind));
      add(n,n.source.value,type?"type":"static");
    }else if(n.type==="ExportAllDeclaration")add(n,n.source.value,typeKind(n.exportKind)?"type":"static");
    else if(n.type==="TSImportEqualsDeclaration"&&n.moduleReference.type==="TSExternalModuleReference"){
      add(n,n.moduleReference.expression.value,typeKind(n.importKind)?"type":"require");
    }else if(n.type==="ImportExpression"||((n.type==="CallExpression"||n.type==="OptionalCallExpression")&&n.callee.type==="Import")){
      const source=literalModule(n.type==="ImportExpression"?n.source:n.arguments[0]);
      if(source!==undefined)add(n,source,"dynamic");else facts.unknownDynamic++;
    }else if(n.type==="TSImportType"){
      const source=literalModule(n.source);
      if(source!==undefined)add(n,source,"type");
    }
    const record=n as unknown as Record<string,unknown>;
    for(const key of VISITOR_KEYS[n.type]??[]){
      const value=record[key];
      for(const c of Array.isArray(value)?value:[value])
        if(c&&typeof c==="object"&&"type" in c)stack.push({node:c as t.Node,ambient});
    }
  }
  return facts;
}
