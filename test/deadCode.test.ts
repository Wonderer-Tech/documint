import test from "node:test";
import assert from "node:assert/strict";
import {runInNewContext} from "node:vm";
import {SourceAnalyzer} from "../src/analyzer/sourceAnalyzer";
import {analyzeLanguageFlows} from "../src/analyzer/languageFlows";
import {buildDeadCodeReport} from "../src/services/deadCodeReport";
import {buildFlowReport} from "../src/services/d2Flows";
import {IncrementalDocumentation} from "../src/services/incrementalDocumentation";
import {buildLocalDocumentationDocument} from "../src/services/localDocumentationDocument";
import {deadCodeFragments,deadCodeScript} from "../src/services/htmlDeadCode";
import type {WorkspaceFile} from "../src/types";

const file=(path:string,content:string,language="typescript"):WorkspaceFile=>({path,content,language});
const inspect=(files:WorkspaceFile[])=>buildDeadCodeReport(new SourceAnalyzer().analyzeProject(files));
const fixture=file("src/app.tsx",`export {};
function unused() {}
const spare=()=>0;
function handler() {}
subscribe(handler);
function Component(){return <div/>}
const view=<Component/>;
function outer(){
  function shadow() {}
  { const shadow=()=>1; shadow(); }
  const alias=handler;
  return alias;
}
outer();
function both(flag:boolean){
  if(flag){return 1;} else {throw Error();}
  save();
  function hoisted(){}
}
both(true);
function loops(flag:boolean){
  while(flag){ break; stop(); }
  switch(flag){ case true: break; nope(); default: fine(); }
  after();
}
loops(true);
function maybe(flag:boolean){
  if(flag)return;
  okay();
}
maybe(true);`,"typescriptreact");

test("lexical dead-code candidates respect callbacks, aliases, JSX, export and shadowed bindings",()=>{
  const f=inspect([fixture]).files[0];
  assert.deepEqual(f.sites.filter(s=>s.kind==="unused-function").map(s=>s.name).sort(),["hoisted","shadow","spare","unused"]);
  assert.deepEqual(f.sites.filter(s=>s.kind==="unreachable").map(s=>s.line),[17,22,23]);
  assert.equal(f.sites.find(s=>s.line===17)?.evidenceLine,16);
  assert.ok(!f.sites.some(s=>s.name==="handler"||s.name==="Component"||s.name==="outer"));
});
test("direct export, aliases, type-only imports, namespace imports, re-exports and dynamic loads have conservative evidence",()=>{
  const files=[
    file("src/a.ts","export function used(){}; export function unused(){}; export const val=1; export default ()=>0;"),
    file("src/b.ts","import {used as alias} from './a.js'; alias(); export {val as renamed} from './a'; import type {unused} from './a';"),
  ];
  const names=(r:ReturnType<typeof inspect>,p:string)=>r.files.find(f=>f.path===p)!.sites.filter(s=>s.kind==="unobserved-export").map(s=>s.name).sort();
  const r=inspect(files);
  assert.deepEqual(names(r,"src/a.ts"),["default","unused"]);
  assert.deepEqual(names(r,"src/b.ts"),["renamed"]);
  assert.deepEqual(names(inspect([...files,file("src/c.ts","import * as ns from './a'; use(ns);")]),"src/a.ts"),[]);
  assert.deepEqual(names(inspect([...files,file("src/c.ts","export * from './a';")]),"src/a.ts"),[]);
  assert.deepEqual(names(inspect([...files,file("src/c.js","const a=require('./a');","javascript")]),"src/a.ts"),[]);
  const dynamic=inspect([...files,file("src/c.ts","import(path);")]);
  assert.equal(dynamic.exportChecksSuppressed,true);assert.deepEqual(names(dynamic,"src/a.ts"),[]);
  assert.deepEqual(names(inspect([...files,file("src/c.ts","import('./a');")]),"src/a.ts"),[]);
});
test("dynamic scope, scripts, mutable bindings, external entries and incomplete syntax do not manufacture unused results",()=>{
  const r=inspect([
    file("eval.ts","export {}; function f(){}; eval('f()')"),
    file("script.js","function external(){}; function root(){ function nested(){}; }","javascript"),
    file("writes.ts","export {}; function changed(){}; changed=other; export function external(){};"),
    file("bad.ts","function bad( {"),
    file("callbacks.ts","export {}; const f=()=>0; const handlers={f}; run(handlers); function g(){}; export {g as publicG};"),
  ]);
  const locals=(p:string)=>r.files.find(f=>f.path===p)!.sites.filter(s=>s.kind==="unused-function").map(s=>s.name);
  assert.deepEqual(locals("eval.ts"),[]);assert.deepEqual(locals("script.js"),["nested"]);
  assert.deepEqual(locals("writes.ts"),[]);assert.deepEqual(locals("callbacks.ts"),[]);
  assert.equal(r.files.find(f=>f.path==="bad.ts")?.state,"unavailable");
});
test("Tree-sitter detects explicit same-list transfers across procedural grammars; markup and invalid source report coverage",async()=>{
  const files=[
    file("a.py","def f():\n return 1\n save()","python"),
    file("b.java","class F { int f(){ return 1; save(); }}","java"),
    file("c.c","int f(){ return 1; save(); }","c"),
    file("d.cpp","int f(){ return 1; save(); }","cpp"),
    file("e.cs","class F { int f(){ return 1; Save(); }}","csharp"),
    file("f.go","package app\nfunc f(){ return; save() }","go"),
    file("g.rs","fn f(){ return; save(); }","rust"),
    file("h.php","<?php function f(){ return; save(); }","php"),
    file("i.rb","def f\n return\n save()\nend","ruby"),
    file("j.swift","func f(){ return; save() }","swift"),
    file("k.kt","fun f(){ return; save() }","kotlin"),
    file("l.scala","def f(): Unit = { return; save() }","scala"),
    file("m.scss","@function f($x) { @return $x; @return 2; }","scss"),
    file("n.html","<html>\n<script>\nfunction f(){return;\n save();}\n</script></html>","html"),
    file("bad.py","def f( :","python"),
    file("label.c","int f(){ goto end; return 1; end: return 2; }","c"),
    file("switch.cpp","int f(int x){switch(x){case 1:return 1;case 2:return 2;}return 0;}","cpp"),
    file("x.json","{\"x\":1}","json"),
    file("x.sh","f(){ return; save; }","shell"),
  ];
  const result=await analyzeLanguageFlows(new SourceAnalyzer().analyzeProject(files),files,()=>false);
  const report=buildDeadCodeReport(result.project);
  for(const f of report.files){
    if(["bad.py","label.c"].includes(f.path)){assert.equal(f.state,"unavailable",f.path);continue;}
    if(f.path==="switch.cpp"){assert.equal(f.sites.length,0);continue;}
    if(["x.json","x.sh"].includes(f.path)){assert.equal(f.state,"not-applicable",f.path);continue;}
    assert.equal(f.state,"measured",f.path+" "+f.reason);
    assert.ok(f.sites.some(s=>s.kind==="unreachable"),f.path+" "+JSON.stringify(f));
  }
  assert.equal(report.files.find(f=>f.path==="n.html")?.sites[0].line,4);
});
test("incremental source changes refresh cross-file candidates and reuse unchanged facts with offline HTML and flow navigation",async()=>{
  const files=[fixture,file("src/a.ts","export function use(){};"),file("src/b.ts","import {use} from './a'; use();"),file("src/a.py","def f():\n return\n save()","python")];
  const cache=new IncrementalDocumentation();
  const project=cache.analyze(new SourceAnalyzer(),files,true);
  const report=await buildFlowReport(project,()=>false,files,cache);
  assert.ok(report.deadCode);
  const html=buildLocalDocumentationDocument("Dead code",files,project,{flows:report}).html;
  assert.match(html,/id="dm-dead-code"/);assert.match(html,/id="dc-data"/);
  assert.doesNotMatch(html,/<script[^>]+src="https?:/);
  const warm=IncrementalDocumentation.deserialize(cache.serialize());
  const changed=files.map(f=>f.path==="src/b.ts"?{...f,content:"export {};"}:f);
  const next=warm.analyze(new SourceAnalyzer(),changed,true);
  const p=await analyzeLanguageFlows(next,changed,()=>false,warm);
  assert.equal(warm.stats.reused,3);assert.equal(warm.stats.parsed,1);assert.equal(warm.stats.flowsReused,1);
  assert.ok(buildDeadCodeReport(p.project).files.find(f=>f.path==="src/a.ts")?.sites.some(s=>s.kind==="unobserved-export"));
});
test("offline dead-code UI filters findings, links control evidence and shows unmeasured coverage",async()=>{
  const report=await buildFlowReport(new SourceAnalyzer().analyzeProject([fixture]),()=>false,[fixture]);
  const fragments=deadCodeFragments(report,"nonce");
  const json=/id="dc-data">(.+?)<\/script>/.exec(fragments.script)![1];
  class El{
    children:El[]=[];textContent="";value="";disabled=false;dataset:Record<string,string>={};attrs=new Map<string,string>();onclick?:()=>void;oninput?:()=>void;onchange?:()=>void;href="";
    appendChild(e:El){this.children.push(e);return e;}replaceChildren(){this.children=[];}setAttribute(k:string,v:string){this.attrs.set(k,v);}
  }
  const controls=new Map<string,El>(),get=(k:string)=>{if(!controls.has(k))controls.set(k,new El());return controls.get(k)!};
  const root={querySelector:(s:string)=>get(s.match(/data-dc="([^"]+)"/)![1])};
  const events:any[]=[];
  const document={getElementById:(id:string)=>id==="dm-dead-code"?root:{textContent:json},createElement:()=>new El(),dispatchEvent:(e:any)=>events.push(e)};
  class CustomEvent{constructor(public type:string,public options:any){}}
  runInNewContext(deadCodeScript,{document,CustomEvent});
  assert.equal(get("rows").children.length,7);
  get("kind").value="unreachable";get("kind").onchange!();assert.equal(get("rows").children.length,3);
  const all=(e:El):El[]=>[e,...e.children.flatMap(all)];
  assert.ok(all(get("detail")).some(e=>e.href.endsWith("#L16")));
  const flow=all(get("detail")).find(e=>e.textContent==="Open execution flow");
  assert.ok(flow);flow.onclick!();assert.equal(report.charts[events[0].options.detail.index].group,"Execution");
  get("kind").value="unused-function";get("search").value="spare";get("search").oninput!();assert.equal(get("rows").children.length,1);
  get("kind").value="coverage";get("search").value="";get("search").oninput!();assert.equal(get("rows").children.length,1);
  assert.ok(all(get("detail")).some(e=>e.textContent.includes("measured")));
});
