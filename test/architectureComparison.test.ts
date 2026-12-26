import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,writeFileSync,mkdirSync,rmSync,renameSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,dirname} from "node:path";
import {runInNewContext} from "node:vm";
import {resolveArchitectureSelection,readArchitectureInputs,architectureFingerprint,type ArchitectureInputs} from "../src/services/architectureInputs";
import {buildArchitectureReport,architectureComparisonCharts} from "../src/services/architectureReport";
import {architectureFragments,architectureScript} from "../src/services/htmlArchitectureComparison";
import {buildFlowReport} from "../src/services/d2Flows";
import {SourceAnalyzer} from "../src/analyzer/sourceAnalyzer";
const git=(cwd:string,...args:string[])=>execFileSync("git",args,{cwd,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
function fixture(){
 const cwd=mkdtempSync(join(tmpdir(),"documint-architecture-"));
 const put=(p:string,s:string)=>{mkdirSync(dirname(join(cwd,p)),{recursive:true});writeFileSync(join(cwd,p),s);};
 git(cwd,"init","-q");git(cwd,"config","user.email","test@example.invalid");git(cwd,"config","user.name","Test");
 put("src/api/main.ts",'import {work} from "../service/work";\nexport function start(){ return work(); }\n');
 put("src/service/work.ts",'export function work(){ return 1; }\n');
 put("src/old.ts",'export function old(){return 0;}\n');
 put("src/removed.ts","export const deleted=1;\n");
 put("src/spec.test.ts","export const fixture=1;");
 put("src/ignored/hidden.ts","export const hidden=1;");
 put("coverage.json",'{"private":"COVERAGE_MARKER"}');
 git(cwd,"add",".");git(cwd,"commit","-qm","base");const base=git(cwd,"rev-parse","HEAD");git(cwd,"tag","baseline");
 put("src/api/main.ts",'import {work} from "../service/work";\nimport {save} from "../db/save";\nexport function start(input: number){ work(); return save(input); }\n');
 put("src/db/save.ts",'export function save(input: number){ return input; }\n');
 put("src/service/work.ts",'// line shift only\nexport function work(){ return 1; }\n');
 renameSync(join(cwd,"src/old.ts"),join(cwd,"src/moved.ts"));rmSync(join(cwd,"src/removed.ts"));
 git(cwd,"add","-A");git(cwd,"commit","-qm","target");const head=git(cwd,"rev-parse","HEAD");
 put("src/uncommitted.ts","export const UNCOMMITTED=1;");
 put("src/api/main.ts","export function UNCOMMITTED(){return 9;}");
 return {cwd,base,head,folder:{uri:{scheme:"file",fsPath:cwd}},cleanup:()=>rmSync(cwd,{recursive:true,force:true})};
}
test("real local Git snapshots compare pinned commits, not dirty files, with exact rename evidence and scoped source analysis",async()=>{
 const f=fixture();try{
 const s=await resolveArchitectureSelection(f.folder,{excludePatterns:["**/ignored/**"]});assert.equal(s?.base,f.base);assert.equal(s?.head,f.head);
 const i=await readArchitectureInputs(f.folder,s);assert.ok(i?.before&&i.after);
 assert.equal(i.before.files.some(x=>x.path.includes("ignored")||x.path.includes("spec.test")||x.path==="coverage.json"),false);
 assert.ok(i.after.files.find(x=>x.path==="src/api/main.ts")?.content.includes("save"));
 assert.ok(!i.after.files.some(x=>x.path.includes("uncommitted")));
 const r=buildArchitectureReport(i)!;assert.equal(r.state,"available");
 assert.deepEqual(r.metrics.file,{before:4,after:4,added:1,removed:1,renamed:1,changed:2,unchanged:0});
 assert.ok(r.rows.some(x=>x.kind==="file"&&x.state==="renamed"&&x.before?.path==="src/old.ts"&&x.after?.path==="src/moved.ts"));
 assert.ok(r.rows.some(x=>x.kind==="module-link"&&x.state==="added"&&x.from==="src/api"&&x.to==="src/db"));
 assert.ok(r.rows.some(x=>x.kind==="symbol"&&x.state==="changed"&&x.label.includes("start")));
 assert.ok(!r.rows.some(x=>x.kind==="symbol"&&x.label.includes("work")));
 assert.ok(r.rows.some(x=>x.kind==="call"&&x.state==="added"&&x.label.includes("save")));
 assert.ok(!JSON.stringify(r).includes("UNCOMMITTED"));assert.ok(!JSON.stringify(r).includes("COVERAGE_MARKER"));assert.ok(!JSON.stringify(r).includes("return input"));
 assert.equal(git(f.cwd,"rev-parse","HEAD"),f.head);
 assert.ok(git(f.cwd,"status","--porcelain").includes("uncommitted.ts"));
 const scoped=await resolveArchitectureSelection(f.folder,{base:"baseline",head:f.head,targetPaths:[join(f.cwd,"src/db")]});
 const sr=buildArchitectureReport(await readArchitectureInputs(f.folder,scoped))!;
 assert.equal(sr.metrics.file.before,0);assert.equal(sr.metrics.file.after,1);
 const sub=await resolveArchitectureSelection({uri:{scheme:"file",fsPath:join(f.cwd,"src")}},{base:f.base,head:f.head});
 const subReport=buildArchitectureReport(await readArchitectureInputs({uri:{scheme:"file",fsPath:join(f.cwd,"src")}},sub))!;
 assert.equal(subReport.prefix,"src/");assert.ok(subReport.rows.some(x=>x.after?.path==="db/save.ts"));
 }finally{f.cleanup();}
});
test("explicit refs reverse the comparison, unavailable baseline and first commit degrade honestly; fingerprints use resolved IDs",async()=>{
 const f=fixture();try{
 const s=await resolveArchitectureSelection(f.folder,{base:f.base,head:f.head}),rev=await resolveArchitectureSelection(f.folder,{base:f.head,head:"baseline"});
 assert.notEqual(architectureFingerprint(s),architectureFingerprint(rev));
 const r=buildArchitectureReport(await readArchitectureInputs(f.folder,rev))!;
 assert.ok(r.rows.some(x=>x.kind==="file"&&x.state==="removed"&&x.before?.path==="src/db/save.ts"));
 for(const o of [{head:f.base},{base:"nonexistent"},{base:"--help"}]){
  const x=await resolveArchitectureSelection(f.folder,o);assert.equal(x?.state,"unavailable");
  assert.equal(buildArchitectureReport(await readArchitectureInputs(f.folder,x))?.state,"unavailable");
 }
 assert.equal(await resolveArchitectureSelection({uri:{scheme:"remote",fsPath:f.cwd}}),undefined);
 }finally{f.cleanup();}
});
test("unsafe/nontext paths excluded on both sides; malformed or duplicate JS facts do not fabricate declarations",async()=>{
 const f=fixture();try{
 writeFileSync(join(f.cwd,"src/service/work.ts"),Buffer.from([0,1,2]));git(f.cwd,"add","src/service/work.ts");git(f.cwd,"commit","-qm","binary");
 const s=await resolveArchitectureSelection(f.folder,{base:f.head});const inputs=await readArchitectureInputs(f.folder,s);
 const r=buildArchitectureReport(inputs)!;
 assert.ok(r.omitted.includes("src/service/work.ts"));assert.ok(!r.rows.some(x=>x.kind==="file"&&x.label==="src/service/work.ts"));
 const selection=s!;
 const mk=(id:string,content:string)=>({id,files:[{path:"a.ts",language:"typescript",content}],blobs:{"a.ts":id}});
 const d:ArchitectureInputs={selection,before:mk("a","export function work(){return 1;}"),after:mk("b","export function work( {"),renames:[],omitted:[]};
 const malformed=buildArchitectureReport(d)!;assert.ok(malformed.syntaxUnavailable.includes("a.ts"));assert.ok(!malformed.rows.some(x=>x.kind==="symbol"||x.kind==="call"));
 const duplicate=buildArchitectureReport({...d,before:mk("a","export class A { work(){return 1;} } export class B { work(){return 2;} }"),after:mk("b","export class A { work(){return 1;} }")})!;
 assert.ok(duplicate.ambiguousCalls>0);
 assert.ok(!duplicate.rows.some(x=>x.kind==="call"&&x.label.includes("work")));
 }finally{f.cleanup();}
});
test("real D2 layouts, offline filters, pinned evidence, and snapshot graphs are integrated",async()=>{
 const f=fixture();try{
 const input=await readArchitectureInputs(f.folder,await resolveArchitectureSelection(f.folder));
 const r=buildArchitectureReport(input)!;assert.ok([...architectureComparisonCharts(r)].some(c=>c.comparisonSide==="before"));assert.ok([...architectureComparisonCharts(r)].some(c=>c.comparisonSide==="after"));
 const files=input!.after!.files,flow=await buildFlowReport(new SourceAnalyzer().analyzeProject(files),()=>false,files,undefined,undefined,input);
 assert.ok(flow.charts.some(c=>c.group==="Architecture comparison"&&c.comparisonSide==="after"));
 const html=architectureFragments(flow,"nonce"),json=/id="ac-data">(.+?)<\/script>/.exec(html.script)![1];
 assert.match(html.markup,/Architecture comparison/);
 class El{children:El[]=[];textContent="";value="";disabled=false;hidden=false;dataset:Record<string,string>={};attrs=new Map<string,string>();onclick?:()=>void;oninput?:()=>void;onchange?:()=>void;appendChild(e:El){this.children.push(e);return e;}replaceChildren(){this.children=[];}setAttribute(k:string,v:string){this.attrs.set(k,v);}}
 const controls=new Map<string,El>(),get=(k:string)=>{if(!controls.has(k))controls.set(k,new El());return controls.get(k)!;};
 const root={querySelector:(s:string)=>get(s.match(/data-ac="([^"]+)"/)![1])},events:any[]=[];
 const document={getElementById:(id:string)=>id==="dm-architecture-compare"?root:{textContent:json},createElement:()=>new El(),dispatchEvent:(e:any)=>events.push(e)};
 class CustomEvent{constructor(public type:string,public options:any){}}
 runInNewContext(architectureScript,{document,CustomEvent});
 const all=(e:El):El[]=>[e,...e.children.flatMap(all)];
 assert.ok(all(get("revisions")).some(e=>e.textContent===f.base));
 get("kind").value="file";get("state").value="renamed";get("state").onchange!();assert.equal(get("list").children.length,1);
 assert.ok(all(get("detail")).some(e=>e.textContent==="src/old.ts"));assert.ok(all(get("detail")).some(e=>e.textContent==="src/moved.ts"));
 const graph=all(get("graphs")).find(e=>e.textContent==="Open D2 graph")!;graph.onclick!();assert.equal(flow.charts[events[0].options.detail.index].group,"Architecture comparison");
 const malicious=architectureFragments({...flow,architectureComparison:{...r,omitted:["</script><script>bad"]}},"nonce");
 assert.doesNotMatch(malicious.script,/<script>bad/);
 }finally{f.cleanup();}
});
