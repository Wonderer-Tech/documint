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
  { path: "src/api.ts", language: "typescript", content: 'import express from "express"; import {run} from "./caller"; const app = express(); app.post("/login", run); app.get("/other", run, () => run(1));' }];
  const project = new SourceAnalyzer().analyzeProject(files);
  const flows = await buildFlowReport(project, () => false, files);
  if (flows.partial || !flows.charts.length) throw new Error("D2 layout failed");
  const report = buildLocalDocumentationDocument("Form submission", files, project, { flows });
  writeFileSync("test-results/flows.html", report.html);
}
void generate();
