import {SourceAnalyzer,type FileAnalysis,type ProjectAnalysis} from "../analyzer/sourceAnalyzer";
import type {Flow} from "../analyzer/sourceFlows";
import {structuralModuleName} from "./structuralModule";
import type {ArchitectureInputs,ArchitectureSnapshot} from "./architectureInputs";
export type ArchitectureKind="module"|"file"|"import"|"module-link"|"external"|"symbol"|"call"|"entry";
export type ArchitectureState="added"|"removed"|"changed"|"renamed"|"unchanged";
export interface ArchitectureEvidence {path?:string;line?:number;detail?:string}
export interface ArchitectureRow {kind:ArchitectureKind;state:ArchitectureState;label:string;before?:ArchitectureEvidence;after?:ArchitectureEvidence;from?:string;to?:string}
export interface ArchitectureMetric {before:number;after:number;added:number;removed:number;changed:number;renamed:number;unchanged:number}
export interface ArchitectureReport {state:"available"|"unavailable";base?:string;head?:string;reason?:string;scope:string[];prefix:string;omitted:string[];rows:ArchitectureRow[];metrics:Record<ArchitectureKind,ArchitectureMetric>;ambiguousSymbols:number;ambiguousCalls:number;unresolvedBefore:number;unresolvedAfter:number;syntaxUnavailable:string[];omittedRows:number;topology:{before:{from:string;to:string;count:number;state:ArchitectureState}[];after:{from:string;to:string;count:number;state:ArchitectureState}[];beforeModules:string[];afterModules:string[];omittedLinks:number;omittedModules:number}}
interface Item {label:string;evidence:ArchitectureEvidence;value:string;from?:string;to?:string}
type MapByKind=Record<ArchitectureKind,Map<string,Item>>;
const kinds:ArchitectureKind[]=["module","file","import","module-link","external","symbol","call","entry"];
const group=():MapByKind=>Object.fromEntries(kinds.map(k=>[k,new Map()])) as MapByKind;
const metrics=()=>Object.fromEntries(kinds.map(k=>[k,{before:0,after:0,added:0,removed:0,changed:0,renamed:0,unchanged:0}])) as ArchitectureReport["metrics"];
const key=(...parts:string[])=>JSON.stringify(parts);
const bounded=(s:string)=>s.replace(/[\u0000-\u001f\u007f]/g," ").slice(0,500);
// An import string may contain URL user info or query credentials; historical
// source content, signatures, arbitrary import strings and blob bodies are
// never serialized. Ordinary package identifiers are enough for this view.
const safePackage=(s:string)=>/^[\w@./:+-]{1,200}$/.test(s)&&!s.includes("://")?s:undefined;
function multimap<T>(values:T[],identity:(v:T)=>string):Map<string,T[]>{
 const map=new Map<string,T[]>();for(const v of values){const k=identity(v);if(!map.has(k))map.set(k,[]);map.get(k)!.push(v);}return map;
}
function collect(snapshot:ArchitectureSnapshot,project:ProjectAnalysis){
 const result=group(),modules=new Map<string,{path:string;files:number;symbols:number;links:number}>(),moduleEdges=new Map<string,{from:string;to:string;count:number;path:string}>();
 const byPath=new Map(project.files.map(f=>[f.path,f]));
 const badSyntax:string[]=[],symbolGroups=new Map<string,Item[]>();
 for(const f of project.files){
  const m=structuralModuleName(f.path),v=modules.get(m)??{path:f.path,files:0,symbols:0,links:0};v.files++;v.symbols+=f.symbols.length;modules.set(m,v);
  if(["typescript","typescriptreact","javascript","javascriptreact"].includes(f.language)&&!f.callFacts)badSyntax.push(f.path);
  result.file.set(f.path,{label:f.path,evidence:{path:f.path,detail:f.language},value:snapshot.blobs[f.path]??""});
  // Location is evidence, not identity. A line insertion is not a change in
  // declaration identity. Duplicate lexical names are explicitly ambiguous.
  for(const s of f.symbols){
   const id=key(f.path,s.kind,s.name,s.scope??"unknown"),item={label:f.path+" · "+bounded(s.name)+" ("+s.kind+")",evidence:{path:f.path,line:s.line,detail:s.exported?"Exported":"Not exported"},value:key(s.signature,s.exported?"export":"local")};
   if(!symbolGroups.has(id))symbolGroups.set(id,[]);symbolGroups.get(id)!.push(item);
  }
 }
 const ambiguousSymbols=new Set<string>();
 for(const [id,items] of symbolGroups){if(items.length===1)result.symbol.set(id,items[0]);else ambiguousSymbols.add(id);}
 for(const e of project.internalDependencies){
  const id=key(e.from,e.to);if(result.import.has(id))continue;
  const line=byPath.get(e.from)?.imports.find(i=>i.resolvedPath===e.to)?.line;
  result.import.set(id,{label:e.from+" → "+e.to,evidence:{path:e.from,line,detail:e.to},value:"",from:e.from,to:e.to});
  const from=structuralModuleName(e.from),to=structuralModuleName(e.to),k=key(from,to);
  if(from!==to){const m=moduleEdges.get(k)??{from,to,count:0,path:e.from};m.count++;moduleEdges.set(k,m);if(modules.has(from))modules.get(from)!.links++;}
 }
 for(const [name,v] of modules)result.module.set(name,{label:name,evidence:{path:v.path,detail:v.files+" files · "+v.symbols+" declarations · "+v.links+" outgoing cross-module file links"},value:key(String(v.files),String(v.symbols),String(v.links))});
 for(const [id,v] of moduleEdges)result["module-link"].set(id,{label:v.from+" → "+v.to,evidence:{path:v.path,detail:v.count+" resolved file links"},value:String(v.count),from:v.from,to:v.to});
 for(const name of project.externalDependencies){const p=safePackage(name);if(p)result.external.set(p,{label:p,evidence:{detail:"Observed import package"},value:""});}
 for(const p of project.entryPoints)result.entry.set(p,{label:p,evidence:{path:p,detail:"Source analyzer entry candidate"},value:""});
 const functions=project.callGraph?.functions??[],byName=multimap(functions,f=>key(f.path,f.name)),byId=new Map(functions.map(f=>[f.id,f])),ambiguousCalls=new Set<string>();
 for(const [id,items] of byName)if(items.length!==1)ambiguousCalls.add(id);
 for(const e of project.callGraph?.edges??[]){
  const a=byId.get(e.from),b=byId.get(e.to);if(!a||!b)continue;
  const ka=key(a.path,a.name),kb=key(b.path,b.name);
  if(ambiguousCalls.has(ka)||ambiguousCalls.has(kb))continue;
  result.call.set(key(ka,kb),{label:a.path+" · "+bounded(a.name)+" → "+b.path+" · "+bounded(b.name),evidence:{path:a.path,line:e.sites[0]?.line??a.line,detail:e.sites.length+" resolved call sites"},value:String(e.sites.length),from:ka,to:kb});
 }
 return {result,ambiguousSymbols,ambiguousCalls,badSyntax,unresolved:project.callGraph?.unresolved??0};
}
export function buildArchitectureReport(input:ArchitectureInputs|undefined,cancelled=()=>false):ArchitectureReport|undefined{
 if(!input)return;
 const {selection}=input;
 const report:ArchitectureReport={state:"unavailable",base:selection.base,head:selection.head,prefix:selection.prefix,scope:selection.scope,reason:input.reason??selection.reason,omitted:input.omitted,rows:[],metrics:metrics(),ambiguousSymbols:0,ambiguousCalls:0,unresolvedBefore:0,unresolvedAfter:0,syntaxUnavailable:[],omittedRows:0,topology:{before:[],after:[],beforeModules:[],afterModules:[],omittedLinks:0,omittedModules:0}};
 if(!input.before||!input.after)return report;
 try{
  const analyzer=new SourceAnalyzer(),cache=new Map<string,FileAnalysis>();
  const analyze=(s:ArchitectureSnapshot)=>{
   const p=analyzer.analyzeProject(s.files,f=>{
    if(cancelled())throw Error("Cancelled");
    const k=key(f.path,s.blobs[f.path]??"");let fact=cache.get(k);
    if(!fact){fact=analyzer.analyzeFile(f);cache.set(k,fact);}
    // Project linking mutates imports; never carry a prior snapshot's links.
    return structuredClone(fact);
   });
   return collect(s,p);
  };
  const a=analyze(input.before),b=analyze(input.after);
  report.unresolvedBefore=a.unresolved;report.unresolvedAfter=b.unresolved;
  report.syntaxUnavailable=[...new Set([...a.badSyntax,...b.badSyntax])].sort();
  const bad=new Set(report.syntaxUnavailable);
  const ambiguousSymbols=new Set([...a.ambiguousSymbols,...b.ambiguousSymbols]),ambiguousCalls=new Set([...a.ambiguousCalls,...b.ambiguousCalls]);
  report.ambiguousSymbols=ambiguousSymbols.size;report.ambiguousCalls=ambiguousCalls.size;
  // Do not invent adding/removing a declaration/call just because another
  // revision could not parse or distinguish its identity.
  for(const side of [a,b]){
   for(const [id,v] of side.result.symbol)if(ambiguousSymbols.has(id)||bad.has(v.evidence.path!))side.result.symbol.delete(id);
   for(const [id,v] of side.result.call){
    const from=JSON.parse(v.from!) as string[],to=JSON.parse(v.to!) as string[];
    if(ambiguousCalls.has(v.from!)||ambiguousCalls.has(v.to!)||bad.has(from[0])||bad.has(to[0]))side.result.call.delete(id);
   }
  }
  const topology=(side:typeof a)=>[...side.result["module-link"].values()].map(v=>{const id=key(v.from!,v.to!),old=a.result["module-link"].get(id),now=b.result["module-link"].get(id);const state:ArchitectureState=!old?"added":!now?"removed":old.value!==now.value?"changed":"unchanged";return {from:v.from!,to:v.to!,count:Number(v.value),state};}).sort((x,y)=>x.from.localeCompare(y.from)||x.to.localeCompare(y.to));
  // Prioritize changed links, then retain stable context for both sides.
  const aa=topology(a),bb=topology(b),oldLinks=a.result["module-link"],newLinks=b.result["module-link"];
  const priority=(v:{from:string;to:string})=>oldLinks.get(key(v.from,v.to))?.value===newLinks.get(key(v.from,v.to))?.value?1:0;
  const limited=(v:typeof aa)=>v.sort((x,y)=>priority(x)-priority(y)).slice(0,360);
  const oldModules=[...a.result.module.keys()].sort(),newModules=[...b.result.module.keys()].sort();
  report.topology={before:limited(aa),after:limited(bb),beforeModules:oldModules.slice(0,240),afterModules:newModules.slice(0,240),omittedLinks:Math.max(0,aa.length-360)+Math.max(0,bb.length-360),omittedModules:Math.max(0,oldModules.length-240)+Math.max(0,newModules.length-240)};
  const rows:ArchitectureRow[]=[];
  function record(kind:ArchitectureKind,state:ArchitectureState,x:Item|undefined,y:Item|undefined,label?:string){
   report.metrics[kind][state]++;if(state==="unchanged")return;
   const item=y??x!;rows.push({kind,state,label:label??item.label,before:x?.evidence,after:y?.evidence,from:item.from,to:item.to});
  }
  for(const kind of kinds){
   const old=a.result[kind],now=b.result[kind],m=report.metrics[kind];m.before=old.size;m.after=now.size;
   const consumedOld=new Set<string>(),consumedNew=new Set<string>();
   if(kind==="file")for(const r of input.renames){
    const x=old.get(r.from),y=now.get(r.to);
    if(x&&y&&!now.has(r.from)&&!old.has(r.to)&&!consumedOld.has(r.from)&&!consumedNew.has(r.to)){
     consumedOld.add(r.from);consumedNew.add(r.to);
     record(kind,"renamed",x,{...y,evidence:{...y.evidence,detail:(y.evidence.detail??"")+" · Git similarity "+r.similarity+"%"+(x.value===y.value?" · identical blob":" · content changed")}},r.from+" → "+r.to);
    }
   }
   for(const [id,x] of old){if(consumedOld.has(id))continue;const y=now.get(id);if(y){consumedNew.add(id);record(kind,x.value===y.value?"unchanged":"changed",x,y);}else record(kind,"removed",x,undefined);}
   for(const [id,y] of now)if(!consumedNew.has(id))record(kind,"added",undefined,y);
  }
  const rank={added:0,removed:1,changed:2,renamed:3,unchanged:4};
  rows.sort((a,b)=>kinds.indexOf(a.kind)-kinds.indexOf(b.kind)||rank[a.state]-rank[b.state]||a.label.localeCompare(b.label));
  report.omittedRows=Math.max(0,rows.length-15000);report.rows=rows.slice(0,15000);report.state="available";
  return report;
 }catch{return {...report,reason:"Static snapshot analysis unavailable or cancelled."};}
}
export function* architectureComparisonCharts(report:ArchitectureReport|undefined):Generator<Flow & {group:string}>{
 if(report?.state!=="available")return;
 const moduleStates=new Map(report.rows.filter(r=>r.kind==="module").map(r=>[r.label,r.state]));
 const node=(n:string)=>({label:n,path:n,line:1,kind:moduleStates.get(n)==="added"?"end" as const:moduleStates.get(n)==="removed"?"error" as const:"action" as const});
 for(const side of ["before","after"] as const){
  const items=report.topology[side],modules=report.topology[side==="before"?"beforeModules":"afterModules"];
  const represented=new Set(items.flatMap(r=>[r.from,r.to])),isolated=modules.filter(n=>!represented.has(n));
  let pageNumber=0;
  for(let i=0;i<items.length;i+=12){
   const page=items.slice(i,i+12),names=[...new Set(page.flatMap(r=>[r.from,r.to]))];
   yield {group:"Architecture comparison",comparisonSide:side,comparisonPage:pageNumber++,title:(side==="before"?"Baseline":"Target")+" · module links "+(i+1)+"–"+(i+page.length)+" of "+items.length,
    nodes:names.map(node),edges:page.map(r=>({from:names.indexOf(r.from),to:names.indexOf(r.to),label:(r.state==="unchanged"?"":r.state+" · ")+r.count+" resolved file links"}))};
  }
  for(let i=0;i<isolated.length;i+=12)yield {group:"Architecture comparison",comparisonSide:side,comparisonPage:pageNumber++,title:(side==="before"?"Baseline":"Target")+" · modules without retained links "+(i+1)+"–"+Math.min(i+12,isolated.length)+" of "+isolated.length,nodes:isolated.slice(i,i+12).map(node),edges:[]};
 }
}
