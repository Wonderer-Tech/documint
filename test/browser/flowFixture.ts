import { languageFiles } from "../languageFixtures";
import { writeFileSync } from "node:fs";
import { SourceAnalyzer } from "../../src/analyzer/sourceAnalyzer";
import { buildFlowReport } from "../../src/services/d2Flows";
import { buildLocalDocumentationDocument } from "../../src/services/localDocumentationDocument";

async function generate() {
  const files = [{ path: "src/form.ts", language: "typescript", content: `
export async function submitForm(form: Form) {
  if (!form.valid) return showError();
  await save(form);
  return confirm();
}
export function retry() {
  while (pending()) send();
  return done();
}` }, ...languageFiles,
  { path: "src/caller.ts", language: "typescript", content: 'import { work } from "./callee";\nexport function run(input: number) { const value = work(input); return value; }' },
  { path: "src/callee.ts", language: "typescript", content: "export function work(raw: number) { return raw; }" },
  { path: "schema/er-test.sql", language: "sql", content: "CREATE TABLE er_users(id INT PRIMARY KEY);\nCREATE TABLE er_posts(id INT PRIMARY KEY, user_id INT NOT NULL REFERENCES er_users(id));" },
  { path: "src/security.ts", language: "typescript", content: 'const input=location.search; document.body.innerHTML=input;' },
  { path: "src/cycle-a.ts", language: "typescript", content: 'import "./cycle-b";' },
  { path: "src/cycle-b.ts", language: "typescript", content: 'import "./cycle-a";' },
  { path: "src/dead.ts", language: "typescript", content: "export {};\nfunction unusedHelper() {}\nexport function check(){ return 1; save(); }" },
  { path: "src/api.ts", language: "typescript", content: 'import express from "express"; import {run} from "./caller"; const app = express(); app.post("/login", run); app.get("/other", run, () => run(1));' }];
  const project = new SourceAnalyzer().analyzeProject(files);
  const baseline=[{path:"src/api/main.ts",language:"typescript",content:'export function start(){return 1;}' }];
  const target=[{path:"src/api/main.ts",language:"typescript",content:'import {save} from "../db/save"; export function start(){return save();}'},{path:"src/db/save.ts",language:"typescript",content:"export function save(){return 2;}"}];
  const snapshot=(id:string,files:typeof baseline)=>({id,files,blobs:Object.fromEntries(files.map(f=>[f.path,id]))});
  const before="a".repeat(40),after="b".repeat(40);
  const flows = await buildFlowReport(project, () => false, files, undefined, {reports:[{path:"coverage/lcov.info",content:"SF:src/form.ts\nDA:3,1\nDA:4,0\nDA:5,1\nDA:8,0\nend_of_record\n"}]}, {selection:{state:"available",base:before,head:after,prefix:"",scope:[],extensions:["ts"],excludes:[],coveragePaths:[]},before:snapshot(before,baseline),after:snapshot(after,target),renames:[],omitted:[]});
  if (flows.partial || !flows.charts.length) throw new Error("D2 layout failed");
  flows.history = {state:"available",head:"b".repeat(40),shallow:false,scoped:false,truncated:false,omittedChanges:0,inspected:2,
    commits:[
      {id:"b".repeat(40),parents:["a".repeat(40)],date:"2025-02-01T00:00:00Z",author:"Bob",subject:"Rename source",changes:[{path:"src/form.ts",previous:"src/old.ts",status:"R100",additions:0,deletions:0}]},
      {id:"a".repeat(40),parents:[],date:"2025-01-01T00:00:00Z",author:"Alice",subject:"Create source",changes:[{path:"src/old.ts",status:"A",additions:4,deletions:0}]},
    ]};
  const report = buildLocalDocumentationDocument("Form submission", files, project, { flows });
  writeFileSync("test-results/flows.html", report.html);
  const framework = Object.entries({
 "src/app/page.tsx":'import {save} from "../actions"; import Card from "../Card"; export function generateMetadata(){return {}} export function unused(){} export default function Page(){async function submit(){await fetch("/api/items",{method:"POST"})} return <Card><form onSubmit={submit}/><form action={save}/></Card>}',
 "src/Card.tsx":'export default function Card(){return <section/>}',
 "src/actions.ts":'"use server"; import {db} from "./db"; export async function save(){return db.item.create({})} export function sync(){}',
 "src/app/api/items/route.ts":'import {db} from "../../../db"; export async function POST(){return db.item.create({})}',
 "src/db.ts":"export const db=makeDb()",
 "src/inline.tsx":'function Widget(){async function send(){"use server";return 1} return <form action={send}/>}'
 }).map(([path, content]) => ({ path, content, language: "typescript" }));
  for (let batch = 0; batch < 3; batch++) framework.push({ path: `src/helpers${batch}.ts`, language: "typescript",
    content: Array.from({length: 70}, (_, i) => `export function helper${batch * 70 + i}(){return ${i}}`).join("\n") });
  const app = new SourceAnalyzer().analyzeProject(framework);
  const diagrams = await buildFlowReport(app, () => false, framework);
  if (diagrams.partial) throw new Error("Incomplete framework diagrams");
  writeFileSync("test-results/framework.html",
    buildLocalDocumentationDocument("Framework", framework, app, {flows: diagrams}).html);
}
void generate();
