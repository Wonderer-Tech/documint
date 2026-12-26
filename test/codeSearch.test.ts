import test from "node:test";
import assert from "node:assert/strict";
import {runInNewContext} from "node:vm";
import {SourceAnalyzer} from "../src/analyzer/sourceAnalyzer";
import {analyzeLanguageFlows} from "../src/analyzer/languageFlows";
import {buildCodeSearchIndex,rankCodeSearch,codeSearchTerms} from "../src/services/codeSearch";
import {buildApiExplorer} from "../src/services/apiExplorer";
import {buildDatabaseEr} from "../src/services/databaseEr";
import {buildFlowReport} from "../src/services/d2Flows";
import {codeSearchFragments,codeSearchScript} from "../src/services/htmlCodeSearch";
import {IncrementalDocumentation} from "../src/services/incrementalDocumentation";
import {languageFiles} from "./languageFixtures";
import type {WorkspaceFile} from "../src/types";
const f=(path:string,content:string,language="typescript"):WorkspaceFile=>({path,content,language});
const secret="PRIVATE_LITERAL_MARKER_92753";
const fixture=[
 f("src/auth/login.ts",`import {hashPassword} from "./crypto";
export function validatePassword(password:string){
 const digest=hashPassword(password);
 const apiKey="${secret}";
 // PRIVATE_COMMENT_MARKER
 return digest;
}
export function loginUser(req:any){ return validatePassword(req.body.password); }`),
 f("src/auth/crypto.ts","export function hashPassword(password:string){return password;}"),
 f("src/server.ts",`import express from "express";
import {loginUser} from "./auth/login";
const app=express();
app.post("/login",loginUser);`),
 f("src/form.ts",`export function submitForm(){
 const formPayload=collectFields();
 return save(formPayload);
}
export function unrelated(){ return 0; }`),
 f("src/storage.py","def persist_order(order):\n    transaction_id = order.id\n    return transaction_id\n","python"),
 f("schema/users.sql","CREATE TABLE users(id INT PRIMARY KEY, email VARCHAR(255));","sql"),
 f("src/other.ts","export function unrelatedThing(){return 1;}"),
];
async function build(files=fixture,incremental?:IncrementalDocumentation){
 const analyzer=new SourceAnalyzer(),project=incremental?incremental.analyze(analyzer,files,true):analyzer.analyzeProject(files);
 const enriched=await analyzeLanguageFlows(project,files,()=>false,incremental);
 return buildCodeSearchIndex(enriched.project,await buildApiExplorer(project,files),await buildDatabaseEr(files));
}
const names=(index:Awaited<ReturnType<typeof build>>,query:string,filters={})=>rankCodeSearch(index,query,filters).hits.map(h=>index.documents[h.id]);
test("natural-language ranking, camelCase/snake_case, synonyms, exact names and safe evidence",async()=>{
 const index=await build();
 assert.deepEqual(codeSearchTerms("HTTPServer validatePassword snake_case"),["http","server","httpserver","validate","password","validatepassword","snake","case","snakecase"]);
 assert.equal(names(index,"validatePassword")[0].name,"validatePassword");
 assert.equal(names(index,'"validate password"')[0].name,"validatePassword");
 assert.equal(names(index,"Where is password validation implemented?",{kind:"function"})[0].name,"validatePassword");
 assert.equal(names(index,"where is form submission handled?",{kind:"function"})[0].name,"submitForm");
 assert.equal(names(index,"where is order stored",{language:"python",kind:"function"})[0].name,"persist_order");
 assert.equal(names(index,"পাসওয়ার্ড কোথায় যাচাই করা হয়",{kind:"function"})[0].name,"validatePassword");
 const body=rankCodeSearch(index,"transaction id",{language:"python",kind:"function"});assert.equal(index.documents[body.hits[0].id].name,"persist_order");assert.ok(body.hits[0].evidence.some(e=>e.line===2));
 assert.equal(names(index,"nonexistentzzqxy").length,0);
 assert.equal(names(index,"",{}).length,0);
 assert.ok(names(index,"",{language:"python"}).every(x=>x.language==="python"));
 const payload=JSON.stringify(index);assert.ok(!payload.includes(secret));assert.ok(!payload.toLowerCase().includes("private_literal_marker"));assert.ok(!payload.toLowerCase().includes("private_comment_marker"));
 assert.equal(names(index,"PRIVATE_LITERAL_MARKER_92753").length,0);
});
test("directional caller/callee, real API and database entities, resolved imports, path and type filters",async()=>{
 const index=await build();
 const callers=names(index,"who calls validatePassword",{kind:"call"});
 assert.equal(callers[0].caller,"loginUser");assert.equal(callers[0].callee,"validatePassword");
 const callees=names(index,"what does validatePassword call",{kind:"call"});assert.equal(callees[0].callee,"hashPassword");
 const api=names(index,"POST /login",{kind:"api"});assert.equal(api[0].name,"POST /login");assert.equal(api[0].path,"src/server.ts");
 const db=names(index,"database table with email",{kind:"database"});assert.equal(db[0].name,"users");
 const imports=names(index,"what imports crypto",{kind:"dependency"});assert.equal(imports[0].target?.path,"src/auth/crypto.ts");
 assert.ok(names(index,"password",{path:"src/auth/crypto"}).every(d=>d.path==="src/auth/crypto.ts"));
 assert.equal(names(index,"login",{language:"python"}).length,0);
});
test("all scanner languages retain source-backed file and routine evidence; literals, malformed code and bounds are honest",async()=>{
 const files=[...languageFiles,f("src/incomplete.ts","export function broken( {"),f("src/large.ts","export function giant(){\n"+Array.from({length:1800},(_,i)=>"let variable"+i+"=1;").join("\n")+"\n}")];
 const index=await build(files);const languages=new Set(index.documents.filter(d=>d.kind==="file").map(d=>d.language));
 for(const file of files)assert.ok(languages.has(file.language),file.language);
 for(const file of files.filter(f=>f.language!=="typescript"))assert.ok(names(index,"form",{language:file.language,kind:"file"}).length,file.language);
 assert.ok(index.stats.omittedSites>0);assert.ok(index.stats.unavailableFiles>0);
 assert.ok(!JSON.stringify(index).includes("PRIVATE_VALUE"));
 assert.ok(names(index,"jobs",{language:"json"}).length);
 assert.ok(names(index,"save",{language:"html",kind:"function"}).some(d=>d.name==="submit"));
 assert.ok(names(index,"submit",{language:"python",kind:"function"}).some(d=>d.name==="submit"));
 // No invented body identifier evidence from a syntax-error AST.
 assert.ok(!index.documents.some(d=>d.path==="src/incomplete.ts"&&d.kind==="call"));
});
test("incremental source facts are reused and edited/deleted sources refresh the search index",async()=>{
 const cache=new IncrementalDocumentation();
 const before=await build(fixture,cache);assert.equal(names(before,"validatePassword")[0].name,"validatePassword");
 const serialized=cache.serialize();assert.ok(serialized);
 const warm=IncrementalDocumentation.deserialize(serialized);
 const changed=fixture.filter(f=>f.path!=="src/auth/crypto.ts").map(f=>f.path==="src/auth/login.ts"?{...f,content:"export function verifyCredential(){return true;}"}:f);
 const after=await build(changed,warm);assert.equal(warm.stats.parsed,1);assert.equal(warm.stats.reused,changed.length-1);
 assert.ok(warm.stats.flowsReused>0);assert.ok(!after.documents.some(d=>d.path==="src/auth/crypto.ts"||d.name==="validatePassword"));
 assert.equal(names(after,"verifyCredential")[0].name,"verifyCredential");
});
test("offline HTML uses the same ranker, exact source and D2 navigation, and escaped data",async()=>{
 const project=new SourceAnalyzer().analyzeProject(fixture),flow=await buildFlowReport(project,()=>false,fixture);
 assert.ok(flow.codeSearch);
 const html=codeSearchFragments(flow,"nonce"),json=/id="cs-data">(.+?)<\/script>/.exec(html.script)![1];
 const malicious=codeSearchFragments({...flow,codeSearch:{...flow.codeSearch!,documents:[{...flow.codeSearch!.documents[0],name:"</script><script>malicious"}]}},"nonce");assert.doesNotMatch(malicious.script,/<script>malicious/);
 class El{children:El[]=[];textContent="";value="";disabled=false;dataset:Record<string,string>={};attrs=new Map<string,string>();href="";onclick?:()=>void;oninput?:()=>void;onchange?:()=>void;onsubmit?:(e:any)=>void;appendChild(e:El){this.children.push(e);return e;}replaceChildren(){this.children=[];}setAttribute(k:string,v:string){this.attrs.set(k,v);}focus(){}}
 const controls=new Map<string,El>(),get=(k:string)=>{if(!controls.has(k))controls.set(k,new El());return controls.get(k)!;};
 const root=Object.assign(new El(),{querySelector:(s:string)=>get(s.match(/data-cs="([^"]+)"/)![1])}),events:any[]=[];
 const document={getElementById:(id:string)=>id==="dm-code-search"?root:{textContent:json},createElement:()=>new El(),querySelectorAll:()=>[],dispatchEvent:(e:any)=>events.push(e)};
 class CustomEvent{constructor(public type:string,public options:any){}}
 // Run the exact emitted source, not an alternate implementation.
 const script=html.script.slice(html.script.indexOf('</script>')+9).replace(/^<script[^>]*>/,"").replace(/<\/script>$/,"");
 runInNewContext(script,{document,CustomEvent,setTimeout,clearTimeout});
 get("query").value="validatePassword";get("form").onsubmit!({preventDefault(){}});
 const all=(e:El):El[]=>[e,...e.children.flatMap(all)];
 assert.ok(all(get("results").children[0]).some(x=>x.textContent==="validatePassword"));
 assert.ok(all(get("detail")).some(x=>x.href==="../src/auth/login.ts#L2"));
 const graph=all(get("detail")).find(x=>x.textContent==="Open Calls")??all(get("detail")).find(x=>x.textContent==="Open Execution");
 assert.ok(graph);graph.onclick!();assert.ok(["Calls","Execution"].includes(flow.charts[events[0].options.detail.index].group));
 get("kind").value="api";get("query").value="POST login";get("kind").onchange!();assert.ok(all(get("results")).some(x=>x.textContent==="POST /login"));
 get("clear").onclick!();assert.equal(get("query").value,"");assert.equal(get("results").children.length,0);
});
