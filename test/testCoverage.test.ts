import test from "node:test";
import assert from "node:assert/strict";
import {runInNewContext} from "node:vm";
import {SourceAnalyzer} from "../src/analyzer/sourceAnalyzer";
import {buildCoverageReport,coverageFingerprint,coverageCharts} from "../src/services/coverageReport";
import {parseCoverageArtifact} from "../src/services/coverageParsers";
import {buildFlowReport} from "../src/services/d2Flows";
import {coverageFragments,coverageScript} from "../src/services/htmlCoverage";
import {isCoverageArtifactPath} from "../src/scanner/scannerPolicy";
import type {WorkspaceFile} from "../src/types";
const files:WorkspaceFile[]=[{path:"src/a.ts",language:"typescript",content:"export function first(){\n return 1;\n}\nexport function second(){\n return 2;\n}"},{path:"src/b.ts",language:"typescript",content:"export function b(){return 3;}"}];
const project=()=>new SourceAnalyzer().analyzeProject(files);
const lcov=(path="src/a.ts",a=3,b=0)=>"TN:\nSF:"+path+"\nDA:2,"+a+"\nDA:5,"+b+"\nBRDA:2,0,0,1\nBRDA:2,0,1,-\nFNDA:3,first\nFNDA:0,second\nend_of_record\n";
test("LCOV maps explicit hit/miss to routines; absent files are unknown",async()=>{
 const r=await buildCoverageReport(project(),files,{reports:[{path:"coverage/lcov.info",content:lcov()}]});
 const v=r.views[0],a=v.files.find(f=>f.path==="src/a.ts")!;
 assert.deepEqual(a.metric,{hit:1,total:2});assert.equal(a.state,"partial");
 assert.deepEqual(a.branches,{hit:1,total:2});assert.deepEqual(a.functions,{hit:1,total:2});
 assert.deepEqual(a.routines.map(r=>[r.name,r.state]),[["first","covered"],["second","uncovered"]]);
 assert.equal(v.files.find(f=>f.path==="src/b.ts")?.state,"unknown");
 assert.deepEqual(v.summary.line,{hit:1,total:2});assert.equal(v.summary.unknown,1);
 assert.ok([...coverageCharts(r)].some(c=>c.coveragePath==="src/a.ts"));
});
test("Istanbul, coverage.py and Go preserve native measurement units",async()=>{
 const ist=await parseCoverageArtifact("coverage-final.json",JSON.stringify({"src/a.ts":{statementMap:{0:{start:{line:2}},1:{start:{line:2}},2:{start:{line:5}}},s:{0:0,1:2,2:0},branchMap:{0:{}},b:{0:[1,0]},fnMap:{0:{}},f:{0:0}}}));
 assert.deepEqual(ist.files[0].points,[{line:2,hits:2},{line:5,hits:0}]);assert.deepEqual(ist.files[0].branches,{hit:1,total:2});
 const py=await parseCoverageArtifact("coverage.json",JSON.stringify({meta:{version:"7"},files:{"a.py":{executed_lines:[1,3],missing_lines:[2,4],excluded_lines:[4],executed_branches:[[1,3]],missing_branches:[[1,-1]]}}}));
 assert.deepEqual(py.files[0].points,[{line:1,hits:1},{line:2,hits:0},{line:3,hits:1}]);
 const go=await parseCoverageArtifact("coverage.out","mode: count\nexample.org/p/a.go:2.1,3.2 4 2\nexample.org/p/a.go:4.2,5.3 2 0\n");
 assert.equal(go.files[0].unit,"block");assert.equal(go.files[0].points[0].statements,4);
 const gs=[{path:"a.go",language:"go",content:"package main\nfunc main(){\n}\nfunc b(){\n}"}];
 const r=await buildCoverageReport(new SourceAnalyzer().analyzeProject(gs),gs,{sourceRoots:["example.org/p"],reports:[{path:"coverage.out",content:"mode: count\nexample.org/p/a.go:2.1,3.2 4 2\nexample.org/p/a.go:4.2,5.3 2 0\n"}]});
 assert.deepEqual(r.views[0].summary.block,{hit:1,total:2});assert.deepEqual(r.views[0].summary.statements,{hit:4,total:6});
});
test("Cobertura and JaCoCo XML map line/branch evidence without expanding entities",async()=>{
 const cob=await parseCoverageArtifact("coverage.xml",'<coverage><sources><source>src</source></sources><packages><package><classes><class filename="a.ts"><methods><method><lines><line number="2" hits="99"/></lines></method></methods><lines><line number="2" hits="1" branch="true" condition-coverage="50% (1/2)"/><line number="5" hits="0"/></lines></class></classes></package></packages></coverage>');
 assert.deepEqual(cob.files[0].points,[{line:2,hits:1},{line:5,hits:0}]);assert.deepEqual(cob.files[0].branches,{hit:1,total:2});assert.deepEqual(cob.files[0].roots,["src"]);
 const jac=await parseCoverageArtifact("jacoco.xml",'<?xml version="1.0"?><!DOCTYPE report PUBLIC "-//JACOCO//DTD Report 1.1//EN" "report.dtd"><report name="a"><package name="pkg"><sourcefile name="A.java"><line nr="2" mi="0" ci="3" mb="1" cb="1"/><line nr="5" mi="2" ci="0" mb="0" cb="0"/></sourcefile></package></report>');
 assert.equal(jac.files[0].path,"pkg/A.java");assert.deepEqual(jac.files[0].points,[{line:2,hits:3},{line:5,hits:0}]);assert.deepEqual(jac.files[0].branches,{hit:1,total:2});
 await assert.rejects(parseCoverageArtifact("coverage.xml",'<!DOCTYPE coverage [<!ENTITY e SYSTEM "file:///etc/passwd">]><coverage>&e;</coverage>'));
});
test("mapping rejects ambiguity, unmapped, invalid range and stale reports; report-only changes invalidate fingerprint",async()=>{
 const input={root:"/work",sourceRoots:["/ci"],reports:[{path:"lcov.info",content:lcov("/ci/src/a.ts"),mtime:10}],sourceMtimes:{"src/a.ts":11}};
 const stale=await buildCoverageReport(project(),files,input);assert.equal(stale.views[0].files[0].state,"stale");
 const changed={...input,sourceMtimes:{"src/a.ts":9}};assert.notEqual(coverageFingerprint(input),coverageFingerprint(changed));
 const merged=await buildCoverageReport(project(),files,{...changed,reports:[...changed.reports,{path:"other.lcov",content:lcov("src/a.ts",0,1),mtime:12}]});
 assert.deepEqual(merged.views[0].summary.line,{hit:2,total:2});assert.equal(merged.views[0].files[0].branches,undefined);
 assert.equal(merged.views[1].files[0].state,"partial");
 const other=[...files,{...files[0],path:"pkg/src/a.ts"}];const p=new SourceAnalyzer().analyzeProject(other);
 const ambiguous=await buildCoverageReport(p,other,{reports:[{path:"pkg/coverage/lcov.info",content:lcov()}]});assert.equal(ambiguous.artifacts[0].ambiguous,1);
 const invalid=await buildCoverageReport(project(),files,{reports:[{path:"lcov.info",content:lcov().replace("DA:5","DA:99")},{path:"unknown.lcov",content:lcov("../outside.ts")}]});
 assert.equal(invalid.views[0].files[0].state,"incompatible");assert.equal(invalid.artifacts[1].unmatched,1);
});
test("D2 charts and escaped offline HTML coverage view share measured report, with no runtime execution semantics",async()=>{
 const flow=await buildFlowReport(project(),()=>false,files,undefined,{reports:[{path:"coverage/lcov.info",content:lcov()}]});
 assert.ok(flow.coverage);assert.ok(flow.charts.some(c=>c.group==="Coverage"&&c.coveragePath==="src/a.ts"));
 const html=coverageFragments(flow,"nonce");assert.match(html.markup,/File coverage heatmap/);assert.match(html.script,/id="tc-data"/);
 const escaped=coverageFragments({...flow,coverage:{...flow.coverage!,artifacts:[{path:"</script><script>bad",state:"unavailable",mapped:0,unmatched:0,ambiguous:0}]}},"nonce");
 assert.doesNotMatch(escaped.script,/<script>bad/);
 const json=/id="tc-data">(.+?)<\/script>/.exec(html.script)![1];
 class El{children:El[]=[];textContent="";value="";disabled=false;dataset:Record<string,string>={};attrs=new Map<string,string>();onclick?:()=>void;oninput?:()=>void;onchange?:()=>void;href="";appendChild(e:El){this.children.push(e);return e;}replaceChildren(){this.children=[];}setAttribute(k:string,v:string){this.attrs.set(k,v);}}
 const controls=new Map<string,El>(),get=(k:string)=>{if(!controls.has(k))controls.set(k,new El());return controls.get(k)!;};
 const root={querySelector:(s:string)=>get(s.match(/data-tc="([^"]+)"/)![1])},events:any[]=[];
 const document={getElementById:(id:string)=>id==="dm-coverage"?root:{textContent:json},createElement:()=>new El(),dispatchEvent:(e:any)=>events.push(e)};
 class CustomEvent{constructor(public type:string,public options:any){}}
 runInNewContext(coverageScript,{document,CustomEvent});
 const all=(e:El):El[]=>[e,...e.children.flatMap(all)];
 assert.equal(get("files").children.length,2);
 assert.ok(all(get("summary")).some(e=>e.textContent.includes("50.0%")));
 const detail=()=>all(get("detail"));
 assert.ok(detail().some(e=>e.textContent.includes("second")&&e.href.includes("#L4")));
 const filter=detail().find(e=>e.attrs.get("aria-label")==="Measured site status")!;
 filter.value="uncovered";filter.onchange!();assert.ok(detail().some(e=>e.textContent==="Line 5"));assert.ok(!detail().some(e=>e.textContent==="Line 2"));
 const graph=detail().find(e=>e.textContent==="D2 coverage graph 1")!;graph.onclick!();assert.equal(flow.charts[events[0].options.detail.index].group,"Coverage");
 get("view").value="report-0";get("view").onchange!();assert.ok(!detail().some(e=>e.textContent==="D2 coverage graph 1"));
 get("search").value="src/b.ts";get("search").oninput!();assert.ok(detail().some(e=>e.textContent.includes("Unknown")));

 for(const p of ["coverage/lcov.info","coverage-final.json","coverage.xml","jacoco.xml","x.cobertura.xml","cover.out"])assert.ok(isCoverageArtifactPath(p));
 assert.equal(isCoverageArtifactPath("src/coverage.ts"),false);
});
