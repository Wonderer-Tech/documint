import test from "node:test";
import assert from "node:assert/strict";
import {runInNewContext} from "node:vm";
import {SourceAnalyzer} from "../src/analyzer/sourceAnalyzer";
import {analyzeLanguageFlows} from "../src/analyzer/languageFlows";
import {buildSecurityReport,securityCharts,securityTraceSteps} from "../src/services/securityReport";
import {buildFlowReport} from "../src/services/d2Flows";
import {securityFragments,securityScript} from "../src/services/htmlSecurity";
import {IncrementalDocumentation} from "../src/services/incrementalDocumentation";
import {buildLocalDocumentationDocument} from "../src/services/localDocumentationDocument";
import type {WorkspaceFile} from "../src/types";
const f=(path:string,content:string,language="typescript"):WorkspaceFile=>({path,content,language});
const marker="SYNTHETIC_TEST_VALUE_42";
const fixture=[
 f("src/app.ts",`import express from "express";
import {handle} from "./handlers";
const app=express(); app.get("/search",handle);`),
 f("src/handlers.ts",`import {lookup, safeLookup, run, read} from "./service";
export function handle(req:any,res:any){
  const id=req.query.id;
  lookup(id); safeLookup(id); run(id); read(id);
  res.redirect(req.query.url);
  const privateToken=req.headers.authorization;
  console.log(privateToken);
  res.json({token:privateToken});
  fetch(req.query.url,{headers:{authorization:privateToken}});
}
function fake(req:any,res:any){ lookup(req.query.id); res.json(req.headers.authorization); }`),
 f("src/service.ts",`import {Pool} from "pg";
import {exec} from "node:child_process";
import {readFile} from "node:fs/promises";
const db=new Pool();
export function lookup(id:any){ return db.query("SELECT * FROM users WHERE id="+String(id)); }
export function safeLookup(id:any){ return db.query("SELECT * FROM users WHERE id=$1",[id]); }
export function run(id:any){ exec(id); }
export function read(id:any){readFile(id);}`),
 f("src/browser.ts",`const privateKey="${marker}";
const placeholder={apiKey:"YOUR_API_KEY"};
console.info(JSON.stringify(privateKey));
const data=location.search;
document.body.innerHTML=data;
document.body.textContent=data;
const password=process.env.DB_PASSWORD;
console.warn(password);
const harmless="normal string";
export function defaultCred(apiKey="${marker}"){return apiKey;}`),
];
const analyze=(files:WorkspaceFile[])=>buildSecurityReport(new SourceAnalyzer().analyzeProject(files));
const traceRules=(r:ReturnType<typeof analyze>)=>r.findings.filter(s=>s.kind==="trace").map(s=>s.rule).sort();
test("scope-aware source-to-sink traces cross files and distinguish SQL text from bound parameters",()=>{
 const r=analyze(fixture);
 assert.deepEqual(traceRules(r),["command","html","logging","logging","logging","network","network-url","path","redirect","response","sql"].sort());
 const sql=r.findings.filter(s=>s.rule==="sql");
 assert.equal(sql.length,1);assert.equal(sql[0].path,"src/service.ts");assert.equal(sql[0].line,5);
 assert.equal(sql[0].source?.path,"src/handlers.ts");
 assert.ok(sql[0].steps.some(s=>s.path==="src/service.ts"));assert.ok(sql[0].steps.some(s=>s.path==="src/handlers.ts"));
 assert.ok(sql[0].steps.some(s=>s.transfer?.path==="src/handlers.ts"));
 assert.equal(r.findings.filter(s=>s.rule==="hardcoded-credential").length,2);
 assert.ok(!JSON.stringify(r).includes(marker));
 assert.ok(!JSON.stringify(r).includes("YOUR_API_KEY"));
 assert.ok(!r.findings.some(s=>s.rule==="dynamic-sql"),"direct SQL review merged with traced risk");
});
test("shadowed APIs, unregistered request handlers, safe parameters and placeholders do not produce fabricated traces",()=>{
 const r=analyze([
 f("a.ts",`export {};
function fake(req:any,res:any){res.json(req.headers.authorization);}
function example(process:any,console:any,location:any,fetch:any){console.log(process.env.API_KEY);fetch(location.href);}
const db={query(x:any){}};
db.query(location.search);
const apiKey="YOUR_API_KEY";
console.log("hello");
const input=location.search; document.body.textContent=input;
function shadow(JSON:any){console.log(JSON.stringify(process.env.API_KEY));}`),
 f("bad.ts","const apiKey='not-closed"),
 f("eval.ts","eval(userInput);"),
 f("tls.ts","const opts={rejectUnauthorized:false};"),
 ]);
 assert.deepEqual(traceRules(r),[]);
 assert.equal(r.findings.filter(s=>s.rule==="hardcoded-credential").length,0);
 assert.equal(r.findings.filter(s=>s.rule==="dynamic-code").length,1);
 assert.equal(r.findings.filter(s=>s.rule==="tls-disabled").length,1);
 assert.equal(r.coverage.find(c=>c.path==="eval.ts")?.state,"limited");
 assert.equal(r.coverage.find(c=>c.path==="bad.ts")?.state,"unavailable");
});
test("secret syntax checks reuse other grammar trees and relocate embedded script evidence",async()=>{
 const files=[f("a.py",`password = "${marker}"\n# secret = "ignored"\napi_key = f"{read_value()}"\n`,"python"),
 f("a.json",`{"apiKey":"${marker}","token":"YOUR_TOKEN"}`,"json"),
 f("a.html",`<html>\n<script>\nconst apiKey="${marker}";\n</script></html>`,"html"),
 f("bad.py","def broken( :","python")];
 const p=new SourceAnalyzer().analyzeProject(files);
 const enriched=await analyzeLanguageFlows(p,files,()=>false);
 const r=buildSecurityReport(enriched.project);
 assert.deepEqual(r.findings.filter(s=>s.rule==="hardcoded-credential").map(s=>[s.path,s.line]),[["a.html",3],["a.json",1],["a.py",1]]);
 assert.ok(!JSON.stringify(r).includes(marker));
 assert.equal(r.coverage.find(c=>c.path==="bad.py")?.state,"unavailable");
 assert.equal(r.coverage.find(c=>c.path==="a.py")?.state,"limited");
});
test("incremental graph reuses unchanged facts and removes obsolete risk after safe query edit",()=>{
 const cache=new IncrementalDocumentation();
 const p=cache.analyze(new SourceAnalyzer(),fixture,true);
 assert.ok(analyze(fixture).findings.some(s=>s.rule==="sql"));
 const warm=IncrementalDocumentation.deserialize(cache.serialize());
 const changed=fixture.map(s=>s.path==="src/service.ts"?{...s,content:s.content.replace('"SELECT * FROM users WHERE id="+String(id)','"SELECT * FROM users WHERE id=$1",[id]')}:s);
 const next=warm.analyze(new SourceAnalyzer(),changed,true);
 assert.equal(warm.stats.parsed,1);assert.equal(warm.stats.reused,3);
 assert.ok(!buildSecurityReport(next).findings.some(s=>s.rule==="sql"));
 assert.ok(p.dataGraph);
});
test("bounded graph traversal is cycle-safe and retains evidence for long source paths",()=>{
 const n=1000,site={path:"a.ts",line:1,column:1};
 const nodes=Array.from({length:n},(_,i)=>({id:String(i),owner:"a",label:"binding",path:"a.ts",line:1,kind:"binding" as const}));
 const edges=nodes.map((a,i)=>({from:a.id,to:String((i+1)%n),label:"assign",site}));
 const project={files:[{path:"a.ts",language:"typescript",imports:[],symbols:[],todos:[],securityFacts:{state:"measured" as const,method:"fixture",sources:[{...site,node:"0",category:"untrusted" as const,label:"request"}],sinks:[{...site,node:String(n-1),rule:"sql" as const,label:"query"}],direct:[],omitted:0}}],entryPoints:[],externalDependencies:[],internalDependencies:[],dataGraph:{nodes,edges,functions:[],unresolvedCalls:0}};
 const r=buildSecurityReport(project);assert.equal(r.findings.length,1);
 assert.equal(r.findings[0].steps.length,80);assert.equal(r.findings[0].omittedSteps,n-80);
 const charts = [...securityCharts(r)];
 const steps = securityTraceSteps(r.findings[0]);
 assert.ok(charts.every(c=>c.nodes.length<=13&&c.edges.length<=12));
 assert.deepEqual(charts.flatMap((chart, index) => chart.nodes.slice(index ? 1 : 0).map(node => node.label)),
   steps.map(step => step.label));
 assert.equal(steps[steps.length - 1].label, "query");
});
test("real offline HTML security explorer filters findings, links evidence and opens D2 without literal disclosure",async()=>{
 const project=new SourceAnalyzer().analyzeProject(fixture);
 const report=await buildFlowReport(project,()=>false,fixture);
 assert.ok(report.security);assert.ok(report.charts.some(c=>c.group==="Security"));
 const html=buildLocalDocumentationDocument("Security",fixture,project,{flows:report}).html;
 assert.match(html,/id="dm-security"/);assert.match(html,/id="sv-data"/);
 const fragments=securityFragments(report,"nonce");
 const json=/id="sv-data">(.+?)<\/script>/.exec(fragments.script)![1];
 assert.ok(!json.includes(marker));assert.ok(!html.includes(marker),"literal must not leak into generated fixture HTML");
 class El{children:El[]=[];textContent="";value="";disabled=false;dataset:Record<string,string>={};attrs=new Map<string,string>();onclick?:()=>void;oninput?:()=>void;onchange?:()=>void;href="";appendChild(e:El){this.children.push(e);return e;}replaceChildren(){this.children=[];}setAttribute(k:string,v:string){this.attrs.set(k,v);}}
 const controls=new Map<string,El>(),get=(k:string)=>{if(!controls.has(k))controls.set(k,new El());return controls.get(k)!};
 const root={querySelector:(s:string)=>get(s.match(/data-sv="([^"]+)"/)![1])},events:any[]=[];
 const document={getElementById:(id:string)=>id==="dm-security"?root:{textContent:json},createElement:()=>new El(),dispatchEvent:(e:any)=>events.push(e)};
 class CustomEvent{constructor(public type:string,public options:any){}}
 runInNewContext(securityScript,{document,CustomEvent});
 get("rule").value="sql";get("rule").onchange!();assert.equal(get("list").children.length,1);
 const all=(e:El):El[]=>[e,...e.children.flatMap(all)];
 const flow=all(get("detail")).find(e=>e.textContent==="Open D2 security flow")!;assert.ok(flow);flow.onclick!();
 assert.equal(report.charts[events[0].options.detail.index].group,"Security");
 assert.ok(all(get("detail")).some(e=>e.href.includes("src/handlers.ts")));
 get("severity").value="coverage";get("severity").onchange!();assert.equal(get("list").children.length,4);
});
