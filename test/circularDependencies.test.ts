import test from "node:test";
import assert from "node:assert/strict";
import { circularComponents } from "../src/analyzer/circularDependencies";
test("resolved dependency SCCs exclude acyclic and unknown paths", () => {
  const edges = [["a","b"],["b","a"],["b","c"],["c","d"],["d","c"],["e","e"],["a","b"],["f","missing"],["missing","f"]].map(([from,to]) => ({from,to}));
  assert.deepEqual(circularComponents(["a","b","c","d","e","f"],edges), [["a","b"],["c","d"],["e"]]);
  assert.deepEqual(circularComponents(["a","b"],[{from:"a",to:"b"}]), []);
});
test("iterative SCC handles twenty thousand vertices", () => {
  const paths = Array.from({length:20000},(_,i)=>String(i));
  assert.equal(circularComponents(paths,paths.map((from,i)=>({from,to:paths[(i+1)%paths.length]})))[0].length,paths.length);
});

import {SourceAnalyzer} from "../src/analyzer/sourceAnalyzer";
import {buildCircularDependencyReport,circularDependencyCharts,cycleWitness} from "../src/services/circularDependencyReport";
import {buildFlowReport} from "../src/services/d2Flows";
import {IncrementalDocumentation} from "../src/services/incrementalDocumentation";
import {circularDependencyFragments,circularDependencyScript} from "../src/services/htmlCircularDependencies";
import {buildLocalDocumentationDocument} from "../src/services/localDocumentationDocument";
import {runInNewContext} from "node:vm";
import type {WorkspaceFile} from "../src/types";
const source=(path:string,content:string,language="typescript"):WorkspaceFile=>({path,content,language});
const fixture=[
  source("src/a.ts",'import "./b.js";\nimport "./b.js";\nexport type X = import("./types").T;'),
  source("src/b.ts",'export * from "./a"; import("./c");'),
  source("src/c.ts",'import type {X} from "./a";'),
  source("src/types.ts",'export type {X as T} from "./a";'),
  source("src/d.ts",'import {type E} from "./e"; export interface D {}'),
  source("src/e.ts",'export type E = import("./d").D;'),
  source("src/f.cjs",'const x=require("./g.cjs");',"javascript"),
  source("src/g.cjs",'import("./f.cjs");',"javascript"),
  source("src/self.ts",'import "./self";'),
  source("src/acyclic.ts",'import "./a";'),
  source("src/unresolved.ts",'import "./not-found"; import "react"; import(path);'),
  source("src/shadow.ts",'function f(require:any){require("./shadow");}'),
  source("src/broken.ts",'import "./broken";\nfunction miss('),
  source("p/a.py","from . import b\n","python"),
  source("p/b.py","from . import a\n","python"),
];
const analyze=(files:WorkspaceFile[])=>buildCircularDependencyReport(new SourceAnalyzer().analyzeProject(files));
test("source cycle report distinguishes static, type-only, lazy and inferred SCCs with exact evidence",()=>{
  const report=analyze(fixture);
  assert.equal(report.components.length,5);
  const find=(name:string)=>report.components.find(c=>c.members.includes(name))!;
  const a=find("src/a.ts");
  assert.deepEqual(a.members,["src/a.ts","src/b.ts","src/c.ts","src/types.ts"]);
  assert.equal(a.kind,"static");assert.equal(a.hasTypeCycle,true);
  assert.deepEqual(a.witness,["src/a.ts","src/b.ts","src/a.ts"]);
  assert.deepEqual(a.edges.find(e=>e.from==="src/a.ts"&&e.to==="src/b.ts")?.sites.map(s=>[s.kind,s.line,s.column]),[["static",1,1],["static",2,1]]);
  assert.deepEqual(find("src/d.ts").witness,["src/d.ts","src/e.ts","src/d.ts"]);
  assert.equal(find("src/d.ts").kind,"type-dependent");assert.equal(find("src/d.ts").hasTypeCycle,true);
  assert.equal(find("src/f.cjs").kind,"dynamic");
  assert.deepEqual(find("src/self.ts").witness,["src/self.ts","src/self.ts"]);
  assert.equal(find("p/a.py").kind,"inferred");
  assert.equal(report.coverage.incompleteJsFiles,1);assert.equal(report.coverage.excludedRequire,1);
  assert.equal(report.coverage.unknownDynamic,1);assert.equal(report.coverage.unresolvedRelative,1);
  assert.equal(report.coverage.nonRelative,1);
  assert.ok(!find("src/acyclic.ts")&&!find("src/shadow.ts")&&!find("src/broken.ts"));
  for(const c of report.components)for(const edge of c.edges){
    const witness=cycleWitness(c.edges,edge);assert.equal(witness[0],edge.from);assert.equal(witness[1],edge.to);assert.equal(witness.at(-1),edge.from);
    for(let i=1;i<witness.length;i++)assert.ok(c.edges.some(e=>e.from===witness[i-1]&&e.to===witness[i]));
  }
  assert.deepEqual(analyze([...fixture].reverse()),report);
});

test("ambiguous relative resolution, shadowing, reassignment, eval and type-only syntax never invent eager cycles",()=>{
  const report=analyze([
    source("a.ts",'import "./b";'),
    source("b.ts",'import "./a";'),
    source("b.js",'import "./a";',"javascript"),
    source("c.ts",'import type D from "./d";'),
    source("d.ts",'import "./c";'),
    source("e.ts",'require("./e"); let require=other;'),
    source("f.ts",'require("./f"); eval("anything");'),
    source("g.ts",'require=other; require("./g");'),
    source("types.d.ts",'import "./types.d.ts";'),
    source("template.ts",'import(`./template`);'),
    source("legacy.cts",'import other = require("./legacy");'),
    source("ambient.ts",'declare module "ambient" { import {X} from "./ambient"; }'),
  ]);
  assert.ok(!report.components.some(c=>c.members.includes("a.ts")||c.members.includes("b.ts")||c.members.includes("b.js")));
  assert.ok(!report.components.some(c=>["e.ts","f.ts","g.ts"].some(p=>c.members.includes(p))));
  assert.equal(report.components.find(c=>c.members.includes("c.ts"))?.kind,"type-dependent");
  assert.equal(report.components.find(c=>c.members.includes("c.ts"))?.hasTypeCycle,false);
  assert.equal(report.components.find(c=>c.members.includes("types.d.ts"))?.kind,"type-dependent");
  assert.equal(report.components.find(c=>c.members.includes("template.ts"))?.kind,"dynamic");
  assert.equal(report.components.find(c=>c.members.includes("legacy.cts"))?.kind,"dynamic");
  assert.equal(report.components.find(c=>c.members.includes("ambient.ts"))?.kind,"type-dependent");
  assert.equal(report.coverage.unresolvedRelative,1);assert.equal(report.coverage.excludedRequire,3);
});

test("large SCC report preserves all edges in bounded D2 pages, without recursion or fake paths",()=>{
  const n=10000,files=Array.from({length:n},(_,i)=>({path:"p"+i+".ts",language:"typescript",imports:[],symbols:[],todos:[],
    dependencyFacts:{sites:[{source:"./p"+((i+1)%n)+".ts",line:1,kind:"static" as const}],unknownDynamic:0,excludedRequire:0}}));
  const report=buildCircularDependencyReport({files,entryPoints:[],externalDependencies:[],internalDependencies:[]});
  assert.equal(report.components.length,1);
  assert.equal(report.components[0].witness.length,n+1);
  const pages=[...circularDependencyCharts(report)];
  assert.equal(pages.length,500);
  assert.ok(pages.every(p=>p.edges.length<=20&&p.nodes.length<=40));
  assert.equal(pages.reduce((n,p)=>n+p.edges.length,0),n);
  assert.equal(new Set(pages.flatMap(p=>p.edges.map(e=>p.nodes[e.from].path+"→"+p.nodes[e.to].path))).size,n);
});

test("incremental relinking removes broken cycles without reanalyzing unchanged files",()=>{
  const cache=new IncrementalDocumentation(),files=[source("a.ts",'import "./b";'),source("b.ts",'import "./a";')];
  const first=cache.analyze(new SourceAnalyzer(),files,true);
  assert.equal(buildCircularDependencyReport(first).components.length,1);
  const warm=IncrementalDocumentation.deserialize(cache.serialize());
  const changed=[files[0],source("b.ts","export {};")];
  const next=warm.analyze(new SourceAnalyzer(),changed,true);
  assert.equal(warm.stats.reused,1);assert.equal(warm.stats.parsed,1);
  assert.equal(buildCircularDependencyReport(next).components.length,0);
  const removed=warm.analyze(new SourceAnalyzer(),[files[0]],true);
  assert.equal(buildCircularDependencyReport(removed).coverage.unresolvedRelative,1);
});

test("D2 and offline cycle explorer link exact cycle page and import evidence; empty coverage is honest",async()=>{
  const project=new SourceAnalyzer().analyzeProject(fixture);
  const report=await buildFlowReport(project,()=>false,fixture);
  assert.ok(report.cycles);assert.equal(report.cycles.components.length,5);
  const charts=report.charts.filter(c=>c.group==="Cycles");
  assert.equal(charts.length,5,"each small SCC including self-loop has a D2 diagram");
  assert.ok(charts.every(c=>c.cycleId&&c.edges.every(e=>e.dataSite)));
  const html=buildLocalDocumentationDocument("Cycles",fixture,project,{flows:report}).html;
  assert.match(html,/id="dm-cycles"/);assert.match(html,/id="cy-data"/);assert.doesNotMatch(html,/<script[^>]+src="https?:/);
  const frag=circularDependencyFragments(report,"nonce");
  const json=/id="cy-data">(.+?)<\/script>/.exec(frag.script)![1];
  class El{
    children:El[]=[];textContent="";value="";disabled=false;dataset:Record<string,string>={};attrs=new Map<string,string>();onclick?:()=>void;oninput?:()=>void;onchange?:()=>void;href="";
    appendChild(e:El){this.children.push(e);return e;}replaceChildren(){this.children=[];}setAttribute(k:string,v:string){this.attrs.set(k,v);}
  }
  const controls=new Map<string,El>(),get=(k:string)=>{if(!controls.has(k))controls.set(k,new El());return controls.get(k)!};
  const root={querySelector:(s:string)=>get(s.match(/data-cy="([^"]+)"/)![1])};
  const events:any[]=[];const document={getElementById:(id:string)=>id==="dm-cycles"?root:{textContent:json},createElement:()=>new El(),dispatchEvent:(e:any)=>events.push(e)};
  class CustomEvent{constructor(public type:string,public options:any){}}
  runInNewContext(circularDependencyScript,{document,CustomEvent});
  assert.equal(get("groups").children.length,5);
  get("kind").value="static";get("search").value="src/a.ts";get("search").oninput!();
  assert.equal(get("groups").children.length,1);
  const all=(e:El):El[]=>[e,...e.children.flatMap(all)];
  const graph=all(get("detail")).find(e=>e.textContent==="Open D2 cycle graph")!;assert.ok(graph);graph.onclick!();
  assert.equal(report.charts[events[0].options.detail.index].cycleId,report.cycles.components.find(c=>c.members.includes("src/a.ts"))?.id);
  const edge=all(get("detail")).find(e=>e.children.some(child=>child.textContent==="src/a.ts → src/b.ts")&&e.onclick)!;
  assert.ok(edge);edge.onclick!();
  assert.ok(all(get("detail")).some(e=>e.href.endsWith("#L2")));
  assert.ok(all(get("detail")).some(e=>e.textContent==="Cycle through selected link"));
  get("search").value="no match";get("search").oninput!();assert.equal(get("groups").children.length,0);
  assert.ok(all(get("detail")).some(e=>e.textContent==="No matching circular components."));
});
