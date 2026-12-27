import { circularComponents } from "../analyzer/circularDependencies";
import type { DependencySite, ImportKind } from "../analyzer/dependencyFacts";
import { relativeModulePath } from "../analyzer/jsModuleResolution";
import type { ProjectAnalysis } from "../analyzer/sourceAnalyzer";
import type { Flow } from "../analyzer/sourceFlows";
import { normalizeProjectPath as norm } from "./structuralModule";

export interface CycleEdge { from:string; to:string; sites:DependencySite[] }
export type CycleKind = "static" | "dynamic" | "type-dependent" | "inferred";
export interface CycleComponent {
  id:string; members:string[]; edges:CycleEdge[]; kind:CycleKind;
  witness:string[]; hasTypeCycle:boolean; hasInferredEdges:boolean;
}
export interface CycleReport {
  components:CycleComponent[];
  coverage:{ files:number; astFiles:number; incompleteJsFiles:number; otherFiles:number; resolvedEdges:number;
    unresolvedRelative:number; nonRelative:number; unknownDynamic:number; excludedRequire:number };
}
const jsLike=(s:string)=>/\.(?:ts|tsx|js|jsx|mts|cts|mjs|cjs)$/i.test(s);
const order=(a:string,b:string)=>a<b?-1:a>b?1:0;
const edgeOrder=(a:CycleEdge,b:CycleEdge)=>order(a.from,b.from)||order(a.to,b.to);
const kindOrder:Record<ImportKind,number>={static:0,require:1,dynamic:2,type:3,inferred:4};
const compareSite=(a:DependencySite,b:DependencySite)=>a.line-b.line||(a.column??0)-(b.column??0)||kindOrder[a.kind]-kindOrder[b.kind]||order(a.source,b.source);

// Shortest return route for a selected edge; never invent an order from SCC
// membership alone. Traversal is iterative and visits each allowed edge once.
export function cycleWitness(edges:readonly CycleEdge[],first:CycleEdge):string[]{
  if(first.from===first.to)return [first.from,first.to];
  const graph=new Map<string,string[]>();
  for(const e of edges){
    if(!graph.has(e.from))graph.set(e.from,[]);
    graph.get(e.from)!.push(e.to);
  }
  const parent=new Map<string,string|null>([[first.to,null]]),queue=[first.to];
  for(let i=0;i<queue.length;i++){
    const at=queue[i];
    if(at===first.from){
      const route:string[]=[];
      for(let current:string|null=at;current!==null;current=parent.get(current)!)route.push(current);
      return [first.from,...route.reverse()];
    }
    for(const next of graph.get(at)??[])if(!parent.has(next)){parent.set(next,at);queue.push(next);}
  }
  return [];
}
function cyclicWitness(members:string[],edges:CycleEdge[]):string[]{
  const component=circularComponents(members,edges)[0];
  if(!component)return [];
  const set=new Set(component);
  const first=edges.find(e=>set.has(e.from)&&set.has(e.to))!;
  return cycleWitness(edges,first);
}
export function buildCircularDependencyReport(project:ProjectAnalysis):CycleReport{
  const paths=new Set(project.files.map(f=>norm(f.path)));
  const coverage:CycleReport["coverage"]={files:paths.size,astFiles:0,incompleteJsFiles:0,otherFiles:0,
    resolvedEdges:0,unresolvedRelative:0,nonRelative:0,unknownDynamic:0,excludedRequire:0};
  const byFrom=new Map<string,Map<string,CycleEdge>>();
  const record=(from:string,to:string,site:DependencySite)=>{
    if(!byFrom.has(from))byFrom.set(from,new Map());
    const targets=byFrom.get(from)!;
    if(!targets.has(to))targets.set(to,{from,to,sites:[]});
    targets.get(to)!.sites.push(site);
  };
  for(const f of project.files){
    const from=norm(f.path);
    if(jsLike(from)){
      if(!f.dependencyFacts){coverage.incompleteJsFiles++;continue;}
      coverage.astFiles++;
      const {sites,unknownDynamic,excludedRequire}=f.dependencyFacts;
      coverage.unknownDynamic+=unknownDynamic;coverage.excludedRequire+=excludedRequire;
      for(const s of sites){
        const to=relativeModulePath(from,s.source,paths,paths, project.aliases);
        if(to)record(from,to,s);
        else if(s.source.startsWith("./")||s.source.startsWith("../"))coverage.unresolvedRelative++;
        else coverage.nonRelative++;
      }
    }else{
      coverage.otherFiles++;
      // Other languages retain the existing analyzer's resolved source facts,
      // not a guessed package/module resolver. Label their evidence inferred.
      for(const s of f.imports){
        const to=s.resolvedPath&&norm(s.resolvedPath);
        if(to&&paths.has(to))record(from,to,{source:s.source,line:s.line,kind:"inferred"});
        else if(s.source.startsWith(".")||s.source.startsWith("crate::"))coverage.unresolvedRelative++;
        else coverage.nonRelative++;
      }
    }
  }
  const edges=[...byFrom.values()].flatMap(m=>[...m.values()]).sort(edgeOrder);
  for(const e of edges){
    e.sites.sort(compareSite);
    e.sites=e.sites.filter((s,i)=>i===0||compareSite(s,e.sites[i-1])!==0);
  }
  coverage.resolvedEdges=edges.length;
  const groups=circularComponents([...paths],edges);
  const membership=new Map<string,number>();
  groups.forEach((members,i)=>members.forEach(path=>membership.set(path,i)));
  const grouped:CycleEdge[][]=groups.map(()=>[]);
  for(const e of edges){
    const i=membership.get(e.from);
    if(i!==undefined&&i===membership.get(e.to))grouped[i].push(e);
  }
  const components=groups.map((members,i):CycleComponent=>{
    const links=grouped[i];
    const only=(...kinds:ImportKind[])=>links.filter(e=>e.sites.some(s=>kinds.includes(s.kind)));
    const staticPath=cyclicWitness(members,only("static"));
    const valuePath=staticPath.length?staticPath:cyclicWitness(members,only("static","dynamic","require"));
    const explicitPath=valuePath.length?valuePath:cyclicWitness(members,only("static","dynamic","require","type"));
    const kind:CycleKind=staticPath.length?"static":valuePath.length?"dynamic":explicitPath.length?"type-dependent":"inferred";
    return {id:"cycle-"+(i+1),members,edges:links,kind,
      witness:explicitPath.length?explicitPath:cycleWitness(links,links[0]),
      hasTypeCycle:cyclicWitness(members,only("type")).length>0,
      hasInferredEdges:links.some(e=>e.sites.some(s=>s.kind==="inferred"))};
  });
  return {components,coverage};
}
export function* circularDependencyCharts(report:CycleReport):Generator<Flow & {group:string}>{
  for(const [index,component] of report.components.entries()){
    const {members,edges}=component;
    // Keep one layout bounded, retain every edge across pages.
    const pages=members.length<=24&&edges.length<=48?[edges]:
      Array.from({length:Math.ceil(edges.length/20)},(_,i)=>edges.slice(i*20,i*20+20));
    for(const [page,links] of pages.entries()){
      const visible=pages.length===1?members:[...new Set(links.flatMap(e=>[e.from,e.to]))].sort(order);
      const ids=new Map(visible.map((p,i)=>[p,i]));
      yield {group:"Cycles",cycleId:component.id,cyclePage:page,
        title:"Circular component "+(index+1)+" · "+members.length+" files"+(pages.length>1?" · edge page "+(page+1)+"/"+pages.length:""),
        nodes:visible.map(path=>({label:path,path,line:links.find(e=>e.from===path)?.sites[0].line??1,kind:"error"})),
        edges:links.map(e=>({from:ids.get(e.from)!,to:ids.get(e.to)!,label:[...new Set(e.sites.map(s=>s.kind))].join(", "),
          dataSite:{path:e.from,line:e.sites[0].line,column:e.sites[0].column??1}}))};
    }
  }
}
