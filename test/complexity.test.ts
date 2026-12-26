import test from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { SourceAnalyzer } from "../src/analyzer/sourceAnalyzer";
import { analyzeLanguageFlows } from "../src/analyzer/languageFlows";
import { buildComplexityReport } from "../src/services/complexityReport";
import { buildFlowReport } from "../src/services/d2Flows";
import { IncrementalDocumentation } from "../src/services/incrementalDocumentation";
import { analyzeSqlComplexity } from "../src/analyzer/sqlComplexity";
import { complexityFragments,complexityScript } from "../src/services/htmlComplexity";
import { buildLocalDocumentationDocument } from "../src/services/localDocumentationDocument";
import { languageFiles,structures } from "./languageFixtures";
import type { WorkspaceFile } from "../src/types";
const file=(path:string,content:string,language="typescript"):WorkspaceFile=>({path,content,language});
const js=[file("src/example.ts",`export function outer(a:number,b:number) {
  if (a && b) {
    for(let i=0;i<a;i++) {
      if(b) continue;
    }
  } else if(b) { return 1; }
  try { return a ? 1 : 0; } catch(e) { return 0; }
  switch(a) { case 1: break; case 2: break; default: break; }
  function inner(){ if(a) return 1; return 0; }
  const callback=()=>a || b;
  return inner();
}
if (flag) call();`)];
test("Babel complexity counts known decisions, short circuits and nesting without double-counting nested functions",()=>{
  const f=new SourceAnalyzer().analyzeProject(js).files[0].complexity!;
  assert.equal(f.state,"measured");
  const outer=f.routines.find(r=>r.name==="outer")!;
  assert.deepEqual(outer.counts,{branch:4,loop:1,case:2,catch:1,"short-circuit":1});
  assert.equal(outer.complexity,10);assert.equal(outer.nesting,3);
  assert.equal(f.routines.find(r=>r.name==="inner")?.complexity,2);
  assert.equal(f.routines.find(r=>r.name==="callback")?.complexity,2);
  assert.equal(f.routines.find(r=>r.kind==="module")?.complexity,2);
  assert.ok(outer.sites.every(s=>s.line!==9&&s.line!==10));
});
test("Babel detects JS, JSX and TSX routines; comments, literals, type syntax and malformed code are not assigned false metrics",()=>{
  const files=[
    file("a.js",'function f(){const s="if && while"; /* if */ return 1;}',"javascript"),
    file("b.jsx",'export const f=()=> <div>{flag ? "x" : "y"}</div>;',"javascriptreact"),
    file("c.tsx",'export const f=()=> <div>{flag && <p/>}</div>;',"typescriptreact"),
    file("d.ts",'type X<T> = T extends string ? 1 : 2;'),
    file("e.ts",'function broken( {'),
  ];
  const byFile=new Map(new SourceAnalyzer().analyzeProject(files).files.map(f=>[f.path,f.complexity!]));
  assert.equal(byFile.get("a.js")?.routines[0].complexity,1);
  assert.equal(byFile.get("b.jsx")?.routines[0].complexity,2);
  assert.equal(byFile.get("c.tsx")?.routines[0].complexity,2);
  assert.equal(byFile.get("d.ts")?.routines.length,0);
  assert.equal(byFile.get("e.ts")?.state,"unavailable");
});
test("every supported scanner language is either measured for executable fixture or explicitly not applicable",async()=>{
  const project=new SourceAnalyzer().analyzeProject(languageFiles);
  const result=await analyzeLanguageFlows(project,languageFiles,()=>false);
  for(const f of result.project.files){
    const facts=f.complexity!;
    if(f.language in structures){assert.equal(facts.state,"not-applicable",f.language);continue;}
    assert.equal(facts.state,"measured",f.language+" "+facts.reason);
    assert.ok(facts.routines.some(r=>r.complexity===2),f.language+" "+JSON.stringify(facts));
    if(f.language==="html")assert.ok(facts.routines.some(r=>r.line===3));
  }
});
test("Tree-sitter handles real nested Python, Java cases, Rust wildcard, C++ cases and separates closures",async()=>{
  const files=[
    file("a.py","def f(x):\n if x and x>1:\n  for y in x:\n   if y: pass\n elif x or x==0: pass\n try: a()\n except ValueError: pass\n def inner():\n  if x: pass\n return 1","python"),
    file("b.java","class X { int f(int x) { if(x>1 && x<3) return 1; else if(x==2) return 2; switch(x) {case 1: case 2: return 1; default: return 0;} } }","java"),
    file("c.rs","fn f(x:i32)->i32 { match x { 1=>1, 2=>2, _=>0 } }","rust"),
    file("d.cpp","int f(int x){ switch(x){case 1:case 2:return 1;default:return 0;} }","cpp"),
    file("bad.py","def f( :","python"),
  ];
  const r=await analyzeLanguageFlows(new SourceAnalyzer().analyzeProject(files),files,()=>false);
  const map=new Map(r.project.files.map(f=>[f.path,f.complexity!]));
  const p=map.get("a.py")!.routines.find(r=>r.name==="f")!;
  assert.equal(p.complexity,8);assert.equal(p.nesting,3);assert.equal(map.get("a.py")?.routines.find(r=>r.name==="inner")?.complexity,2);
  assert.equal(map.get("b.java")?.routines[0].complexity,6);
  assert.equal(map.get("c.rs")?.routines[0].complexity,3);
  assert.equal(map.get("d.cpp")?.routines[0].complexity,3);
  assert.equal(map.get("bad.py")?.state,"unavailable");
});
test("SQL counts only balanced explicit PL/pgSQL controls, ignores comments and quoted payloads",()=>{
  const r=analyzeSqlComplexity(`-- CREATE FUNCTION fake
CREATE FUNCTION f(x int) RETURNS int AS $$
BEGIN
  IF x > 0 THEN
    FOR i IN 1..x LOOP
      IF i = 2 THEN RETURN 1; END IF;
    END LOOP;
  ELSIF x<0 THEN RETURN 2;
  ELSE RETURN 0; END IF;
  RETURN CASE WHEN x=1 THEN 1 ELSE 0 END;
END;
$$ LANGUAGE plpgsql;
SELECT 'CREATE FUNCTION hidden';`);
  assert.equal(r.state,"measured",r.reason);assert.equal(r.routines[0].complexity,6);
  assert.equal(r.routines[0].nesting,3);assert.equal(r.routines[0].line,2);
  assert.equal(analyzeSqlComplexity("CREATE TABLE t(id int);").state,"not-applicable");
  assert.equal(analyzeSqlComplexity("CREATE PROCEDURE f() BEGIN IF x THEN SELECT 1; END;").state,"unavailable");
});
test("complexity facts persist across incremental cache changes, D2 navigation and offline HTML payload",async()=>{
  const py=file("src/a.py","def f(x):\n if x: return 1\n return 0","python");
  const files=[...js,py];const cache=new IncrementalDocumentation();
  const project=cache.analyze(new SourceAnalyzer(),files,true);
  const report=await buildFlowReport(project,()=>false,files,cache);
  assert.ok(report.complexity);assert.equal(report.complexity?.files[0].maxComplexity,10);
  const html=buildLocalDocumentationDocument("Complexity",files,project,{flows:report}).html;
  assert.match(html,/id="dm-complexity"/);assert.match(html,/id="cx-data"/);
  assert.doesNotMatch(html,/<script[^>]+src="https?:/);
  const warm=IncrementalDocumentation.deserialize(cache.serialize());
  const changed=[...js,{...py,content:py.content.replace("if x:","if x and y:")}];
  const next=warm.analyze(new SourceAnalyzer(),changed,true);
  const result=await analyzeLanguageFlows(next,changed,()=>false,warm);
  assert.equal(warm.stats.reused,1);assert.equal(warm.stats.parsed,1);
  assert.equal(buildComplexityReport(result.project).files.find(f=>f.path===py.path)?.maxComplexity,3);
});
test("heatmap renders metric bands, filters, routine evidence and exact flow navigation offline",async()=>{
  const p=new SourceAnalyzer().analyzeProject(js);
  const report=await buildFlowReport(p,()=>false,js);
  const fragments=complexityFragments(report,"nonce");
  const json=/id="cx-data">(.+?)<\/script>/.exec(fragments.script)![1];
  class El{
    children:El[]=[];textContent="";value="";disabled=false;dataset:Record<string,string>={};attrs=new Map<string,string>();onclick?:()=>void;oninput?:()=>void;onchange?:()=>void;
    appendChild(e:El){this.children.push(e);return e;}replaceChildren(){this.children=[];}setAttribute(k:string,v:string){this.attrs.set(k,v);}
  }
  const controls=new Map<string,El>(),get=(k:string)=>{if(!controls.has(k))controls.set(k,new El());return controls.get(k)!};
  get("metric").value="complexity";
  const root={querySelector:(s:string)=>get(s.match(/data-cx="([^"]+)"/)![1])},events:any[]=[];
  const document={getElementById:(id:string)=>id==="dm-complexity"?root:{textContent:json},createElement:()=>new El(),dispatchEvent:(e:any)=>events.push(e)};
  class CustomEvent{constructor(public type:string,public options:any){}}
  runInNewContext(complexityScript,{document,CustomEvent});
  assert.equal(get("tiles").children[0].dataset.band,"2");
  const all=(e:El):El[]=>[e,...e.children.flatMap(all)];
  const flow=all(get("detail")).find(e=>e.textContent==="Open execution flow");assert.ok(flow);flow.onclick!();
  assert.equal(report.charts[events[0].options.detail.index].group,"Execution");
  get("search").value="inner";get("search").oninput!();
  assert.ok(all(get("detail")).some(e=>e.textContent==="inner"));
  get("metric").value="nesting";get("metric").onchange!();assert.equal(get("tiles").children[0].dataset.band,"2");
  get("severity").value="4";get("severity").onchange!();assert.equal(get("tiles").children.length,0);
});
