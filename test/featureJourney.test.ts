import test from "node:test";
import assert from "node:assert/strict";
import { SourceAnalyzer } from "../src/analyzer/sourceAnalyzer";
import { featureJourneyCharts } from "../src/services/featureJourneyCharts";
import { buildFlowReport } from "../src/services/d2Flows";
import { flowFragments } from "../src/services/htmlFlows";

function analyze(sources: Record<string, string>) {
  return new SourceAnalyzer().analyzeProject(Object.entries(sources).map(([path, content]) => ({
    path, content, language: path.endsWith(".tsx") ? "typescriptreact" : "typescript",
  })));
}
const targetNames = (project: ReturnType<typeof analyze>, kind: string) => {
  const graph = project.callGraph!;
  const names = new Map(graph.functions.map(fn => [fn.id, fn.name]));
  return graph.entries.filter(e => e.kind === kind).map(e => e.targets.map(t => names.get(t.id)));
};

test("Express route candidates connect exact registered middleware and cross-file handlers", () => {
  const project = analyze({
    "src/api.ts": 'import express from "express"; import { login } from "./auth.js";\nconst server = express(); const api = server;\nfunction middleware(req: any) { check(req); }\napi.post("/private-route-token", middleware, login);',
    "src/auth.ts": 'import { verify } from "./verify"; export function login(user: string) { return verify(user); }',
    "src/verify.ts": 'export function verify(input: string) { return input; }',
  });
  assert.deepEqual(targetNames(project, "route"), [["middleware", "login"]]);
  const route = project.callGraph!.entries.find(e => e.kind === "route")!;
  assert.equal(route.line, 4);
  const journey = [...featureJourneyCharts(project.callGraph!)].find(c => c.title.startsWith("Express POST"))!;
  assert.deepEqual(journey.nodes.map(n => n.label), ["Express POST", "middleware", "login", "verify"]);
  assert.deepEqual(journey.edges.map(e => [journey.nodes[e.from].label, journey.nodes[e.to].label, e.label]), [
    ["Express POST", "middleware", "handler 1"], ["Express POST", "login", "handler 2"], ["login", "verify", "call · L1"],
  ]);
  assert.equal(journey.nodes.find(n => n.label === "middleware")?.journeyUnresolved, 1);
  assert.equal(journey.edges[0].callSites?.[0].line, 4);
  assert.doesNotMatch(JSON.stringify(journey), /private-route-token/);
});

test("intrinsic JSX event registrations resolve handlers including inline callbacks and imported aliases", () => {
  const project = analyze({
    "form.tsx": 'import { save as submit } from "./store"; function form() { return <form onSubmit={submit}><button onClick={() => submit("secret")}/><Widget onClick={submit}/></form>; }',
    "store.ts": "export function save(value: string) {return value;}",
  });
  const entries = project.callGraph!.entries.filter(e => e.kind === "jsx");
  assert.equal(entries.length, 2);
  assert.deepEqual(targetNames(project, "jsx"), [["save"], ["(anonymous)"]]);
  const inline = [...featureJourneyCharts(project.callGraph!)].find(c => c.title.startsWith("JSX onClick"))!;
  assert.ok(inline.nodes.some(n => n.label === "save" && n.path === "store.ts"));
});

test("unproven routers, shadowed/reassigned factories and modified receiver methods never become Express routes", () => {
  const project = analyze({
    "fake.ts": 'function login() {} const router = other(); router.post("/login", login);',
    "shadow.ts": 'import express from "express"; function f(express: any) { const app = express(); app.post("/x", () => {}); }',
    "mutated.ts": 'import { Router as make } from "express"; const app = make(); const alias = app; alias.post = replacement; app.post("/x", () => {});',
    "dynamic.ts": 'import express from "express"; let app = express(); app = other(); app.post("/x", () => {});',
    "unsafe.ts": 'import express from "express"; const app = express(); eval(code); app.post("/x", () => {});',
    "good.ts": 'import express from "express"; const app = express.Router(); app.get("/x", dynamicHandler);',
  });
  const routes = project.callGraph!.entries.filter(e => e.kind === "route");
  assert.equal(routes.length, 1);
  assert.equal(routes[0].path, "good.ts");
  assert.equal(routes[0].unresolved, 1);
  assert.deepEqual(routes[0].targets, []);
});

test("exports and actual module invocations are candidates; names and filename alone are not", () => {
  const project = analyze({
    "main.ts": "function login() {} function checkout() {}",
    "start.ts": 'import { launch } from "./worker"; launch();',
    "worker.ts": "export const launch = () => 1; export const number = 2;",
    "public.ts": 'export { launch as boot } from "./worker";',
  });
  assert.deepEqual(targetNames(project, "export"), [["launch"], ["launch"]]);
  assert.deepEqual(targetNames(project, "module"), [["(module)"]]);
  assert.ok(!project.callGraph!.entries.some(e => e.path === "main.ts"));
  assert.ok(project.callGraph!.entries.some(e => e.label === "Export boot" && e.path === "public.ts"));
});

test("feature journeys keep recursive edges, never connect sibling calls in execution order, and bound high fan-out", () => {
  const project = analyze({ "app.ts": 'export function start() { start(); a(); b(); ' +
    Array.from({ length: 45 }, (_, i) => "f" + i + "();").join(" ") + " } function a() {} function b() {} " +
    Array.from({ length: 45 }, (_, i) => "function f" + i + "() { return step(); }").join("\n") });
  const journey = [...featureJourneyCharts(project.callGraph!)].find(c => c.title.startsWith("Export start"))!;
  assert.ok(journey.journeyLimited);
  assert.ok(journey.nodes.length <= 24);
  assert.ok(journey.edges.length <= 36);
  const id = journey.nodes.findIndex(n => n.label === "start");
  assert.ok(journey.edges.some(e => e.from === id && e.to === id));
  assert.ok(journey.edges.filter(e => e.from !== 0).every(e => e.from === id));
  assert.match(journey.title, /bounded preview/);
});

test("resolved journeys survive beyond the old limit in deterministic order", () => {
  const source = Array.from({ length: 160 + 5 }, (_, i) => "export function f" + i + "() { return step(); }").join("\n");
  const project = analyze({ "many.ts": "function step() {}\n" + source, "route.ts": 'import express from "express"; const app = express(); app.get("/x", () => {});' });
  const charts = [...featureJourneyCharts(project.callGraph!)];
  assert.equal(project.callGraph!.entries.length, 160 + 6);
  assert.equal(charts.length, 160 + 6);
  assert.ok(charts[0].title.startsWith("Express GET"));
  assert.deepEqual(charts, [...featureJourneyCharts(project.callGraph!)]);
  const html = flowFragments({ charts: [{ ...charts[0], layout: 0 }], layouts: [], partial: false, journeyOmitted: 6 }, "test");
  assert.match(html.markup, /6 additional entry candidates omitted/);
});

test("real D2 journey renders exact function IDs for related execution, call and data charts", async () => {
  const project = analyze({
    "api.ts": 'import express from "express"; import { login } from "./auth"; const app = express(); app.post("/login", login);',
    "auth.ts": 'import { check } from "./check"; export function login(x: string) { if (x) return check(x); return x; }',
    "check.ts": "export function check(x: string) { return x; }",
  });
  const report = await buildFlowReport(project);
  assert.equal(report.partial, false);
  const journey = report.charts.find(c => c.group === "Feature journey" && c.title.startsWith("Express POST"))!;
  assert.ok(journey);
  assert.equal(report.layouts[journey.layout].routes.length, journey.edges.length);
  const login = journey.nodes.find(n => n.label === "login")!;
  for (const group of ["Execution","Calls","Data flow"])
    assert.ok(report.charts.some(c => c.group === group && c.functionId === login.callId), group);
});

test("DOM event candidates use lexical evidence for direct globals and immutable queried elements", () => {
  const project = analyze({
    "web.ts": 'import { submit } from "./handler"; const form = document.querySelector("#private-selector"); const alias = form; alias?.addEventListener("submit", submit); window.addEventListener("load", () => submit());',
    "handler.ts": 'export function submit() {}',
    "fake.ts": 'function f(document: any) { document.addEventListener("submit", () => {}); } const unknown = getObject(); unknown.addEventListener("click", () => {});',
    "mutated.ts": 'const form = document.getElementById("x"); form.addEventListener = custom; form.addEventListener("submit", () => {});',
  });
  assert.deepEqual(targetNames(project, "dom"), [["submit"], ["(anonymous)"]]);
  const entries = project.callGraph!.entries.filter(e => e.kind === "dom");
  assert.ok(entries.every(e => e.path === "web.ts"));
  assert.doesNotMatch(JSON.stringify(entries), /private-selector/);
});

test("framework diagrams connect form submissions to matched Next handlers, actions and storage",async()=>{
 const p=analyze({
 "src/app/page.tsx":'import {save} from "../actions"; import Card from "../Card"; export function generateMetadata(){return {}} export function unused(){} export default function Page(){async function submit(){await fetch("/api/items",{method:"POST"})} return <Card><form onSubmit={submit}/><form action={save}/></Card>}',
 "src/Card.tsx":'export default function Card(){return <section/>}',
 "src/actions.ts":'"use server"; import {db} from "./db"; export async function save(){return db.item.create({})} export function sync(){}',
 "src/app/api/items/route.ts":'import {db} from "../../../db"; export async function POST(){return db.item.create({})}',
 "src/db.ts":"export const db=makeDb()",
 "src/inline.tsx":'function Widget(){async function send(){"use server";return 1} return <form action={send}/>}'
 });
 const r=await buildFlowReport(p);
 assert.equal(r.partial,false);
 const charts=(name:string)=>r.charts.filter(c=>c.group===name);
 assert.equal(charts("Server actions").length,2);
 assert.equal(charts("React hierarchy")[0].nodes[1].label,"Card");
 const forms=charts("Form workflow");
 assert.equal(forms.length,3);
 assert.deepEqual(forms.find(c=>c.title.startsWith("JSX onSubmit"))?.nodes.map(n=>n.label),
 ["JSX onSubmit","submit","POST /api/items","POST","DB candidate · db.item.create"]);
 assert.ok(forms.some(c=>c.nodes.some(n=>n.label==="Server action · save")));
 const sites=r.deadCode!.files.find(f=>f.path==="src/app/page.tsx")!.sites;
 assert.ok(!sites.some(s=>s.name==="generateMetadata"));
 assert.ok(sites.some(s=>s.name==="unused"));
});

test("dynamic requests, shadowed fetch and unrelated methods do not create storage or endpoint matches",()=>{
 const p=analyze({"a.ts":'function send(fetch:any, db:any){fetch("/api/items");db.create({})} function other(url:string){fetch(url)}'});
 assert.deepEqual(p.files[0].callFacts!.webSteps,[]);
});

test("React useActionState dispatch routes each form to its own source action", async () => {
  const project = analyze({
    "forms.tsx": `import React, { useActionState as useFormState } from "react";
import * as ReactHooks from "react";
import { submit, reset } from "./actions";
export function Contact() {
  const [, run] = useFormState(submit, null);
  return <form action={run} />;
}
export function Reset() {
  const [, run] = ReactHooks.useActionState(reset, null);
  return <form action={run} />;
}
export function Alternate() {
  const [, run] = React.useActionState(reset, null);
  return <button formAction={run} />;
}
export function Unknown(useFormState: any) {
  const [, run] = useFormState(submit, null);
  return <form action={run} />;
}
export function Reassigned() {
  let [, run] = useFormState(submit, null);
  run = reset;
  return <form action={run} />;
}`,
    "actions.ts": '"use server"; import {db} from "./db"; export async function submit(){ return db.item.create({}); } export async function reset() {}',
    "db.ts": "export const db = makeDb();",
  });
  const forms = (await buildFlowReport(project)).charts.filter(chart => chart.group === "Form workflow");
  assert.deepEqual(forms.map(form => form.nodes.map(node => node.label)), [
    ["Form action", "Server action · submit", "DB candidate · db.item.create"],
    ["Form action", "Server action · reset"],
    ["Form action", "Server action · reset"],
  ]);
});

test("static callback contracts link exact routines and preserve shadowed or unknown call boundaries", () => {
  const project = analyze({
    "callbacks.ts": `import { useMemo as memo } from "react";
import { work } from "./work";
export function run() {
  const list = Array.from([1], work);
  list.filter(work).map(work);
  memo(work, []);
  setTimeout(work, 1);
}
export function unknown(list: any, memo: any, setTimeout: any) {
  list.map(work);
  memo(work, []);
  setTimeout(work, 1);
}`,
    "work.ts": "export function work(input?: number) { return input; }",
  });
  const graph = project.callGraph!;
  const run = graph.functions.find(f => f.name === "run")!;
  const work = graph.functions.find(f => f.name === "work")!;
  const unknown = graph.functions.find(f => f.name === "unknown")!;
  assert.equal(graph.edges.find(e => e.from === run.id && e.to === work.id)?.sites.length, 5);
  assert.ok(graph.edges.find(e => e.from === run.id && e.to === work.id)?.sites.every(site => site.scheduled));
  assert.equal(graph.unresolvedByCaller[unknown.id], 3);
});
