import test from "node:test";
import assert from "node:assert/strict";
import { SourceAnalyzer } from "../src/analyzer/sourceAnalyzer";
import { dataFlowCharts } from "../src/services/dataFlowCharts";
import { buildFlowReport } from "../src/services/d2Flows";

function graph(sources: Record<string, string>) {
  const project = new SourceAnalyzer().analyzeProject(Object.entries(sources).map(([path, content]) =>
    ({ path, content, language: "typescript" })));
  const data = project.dataGraph!;
  const byId = new Map(data.nodes.map(n => [n.id, n]));
  const edges = data.edges.map(e => ({ ...e, source: byId.get(e.from)!, target: byId.get(e.to)! }));
  assert.ok(edges.every(e => e.source && e.target));
  return { project, data, edges };
}

test("cross-file argument, parameter, explicit return, call result and assignment dependencies", () => {
  const { edges, data } = graph({
    "app.ts": 'import { convert as fn } from "./util";\nfunction run(input: string) { const value = fn(input); return value; }',
    "util.ts": 'export function convert(raw: string) { const copy = raw; return copy; }',
  });
  const edge = (from: string, to: string, relation: string) => edges.find(e =>
    e.source.label === from && e.target.label === to && e.label === relation);
  assert.ok(edge("input", "Argument 1", "argument value"));
  assert.equal(edge("Argument 1", "raw", "argument 1")?.site.path, "app.ts");
  assert.ok(edge("raw", "copy", "initialize"));
  assert.ok(edge("copy", "Return value", "return"));
  const result = edge("Return value", "Call result", "result");
  assert.equal(result?.source.path, "util.ts");
  assert.equal(result?.target.path, "app.ts");
  assert.ok(edge("Call result", "value", "initialize"));
  assert.ok(edge("value", "Return value", "return"));
  assert.equal(data.unresolvedCalls, 0);
});

test("lexical shadowing, writes and closure captures retain distinct binding identities", () => {
  const { edges, data } = graph({ "app.ts": `
    function run(input: string) {
      let value = input;
      { const value = "private-value"; const inner = value; }
      const read = () => value;
      value = input;
      return value;
    }` });
  const values = data.nodes.filter(n => n.label === "value");
  assert.equal(values.length, 2);
  const outer = values.find(n => n.line === 3)!;
  const inner = values.find(n => n.line === 4)!;
  assert.ok(edges.some(e => e.from === inner.id && e.target.label === "inner"));
  assert.ok(edges.some(e => e.to === outer.id && e.label === "assign"));
  assert.equal(edges.filter(e => e.from === outer.id && e.label === "return").length, 2);
  assert.ok(!edges.some(e => e.from === inner.id && e.label === "return"));
  assert.doesNotMatch(JSON.stringify(data), /private-value/);
});

test("defaults, expressions, destructuring, rest and async return dependencies are explicit", () => {
  const { edges } = graph({ "app.ts": `
    const fallback = 3;
    async function fn(a = fallback, {b}: any, ...rest: number[]) {
      const value = a + b; const [first] = rest; return value + first;
    }
    async function run() { return await fn(1, {b: 2}, 3, 4); }
  ` });
  for (const label of ["default value", "operand", "destructure (aggregate)", "promised value", "await"])
    assert.ok(edges.some(e => e.label === label), label);
  assert.equal(edges.filter(e => e.target.label === "rest" && e.label.startsWith("argument ")).length, 2);
});

test("unknown calls and spreads do not add transfers; the known inner call still links", () => {
  const { edges, data } = graph({ "app.ts": `
    function fn(a: any, b: any) { return a; }
    function run(items: any) { fn(...items, 2); external(items); fn(1, 2)(); }
  ` });
  assert.deepEqual(edges.filter(e => /^argument \d+$/.test(e.label)).map(e => e.label), ["argument 1", "argument 2"]);
  assert.equal(data.unresolvedCalls, 2);
  assert.equal(data.unresolvedCallBreakdown.ambiguousSite, 0);
  assert.ok(edges.some(e => e.label === "argument value"));
});

test("generator final return is not mislabeled as invocation result and unsafe eval is omitted", () => {
  const { data, edges } = graph({
    "app.ts": "function* gen(x: number) { return x; } function run() { const it = gen(2); }",
    "unsafe.ts": "function unsafe(x: number) { eval('x'); return x; }",
  });
  assert.ok(edges.some(e => e.label === "argument 1"));
  assert.ok(!edges.some(e => e.label === "result"));
  assert.ok(!data.nodes.some(n => n.path === "unsafe.ts"));
});

test("data charts retain every edge with source evidence and real D2 layout", async () => {
  const { project, data } = graph({
    "app.ts": 'import {fn} from "./fn"; function run(x: number) { return fn(x); }',
    "fn.ts": "export const fn = (arg: number) => arg + 1;",
  });
  const charts = [...dataFlowCharts(data)];
  assert.ok(charts.some(c => new Set(c.nodes.map(n => n.path)).size > 1));
  for (const edge of data.edges) assert.ok(charts.some(c => c.edges.some(e =>
    c.nodes[e.from].dataId === edge.from && c.nodes[e.to].dataId === edge.to && e.dataSite?.line === edge.site.line)));
  const report = await buildFlowReport(project);
  assert.equal(report.partial, false);
  const visible = report.charts.filter(c => c.group === "Data flow");
  assert.equal(visible.length, charts.length);
  assert.ok(visible.every(c => report.layouts[c.layout].routes.length === c.edges.length));
});

test("direct ESM named and default value imports resolve through explicit and star re-exports", () => {
  const { edges } = graph({
    "values.ts": "export const amount = 42; export default amount;",
    "barrel.ts": 'export {default as original} from "./values.js"; export * from "./values";',
    "app.ts": 'import {amount as input, original} from "./barrel"; import direct from "./values"; function run() { return input + original + direct; }',
  });
  const imports = edges.filter(e => e.label === "import value");
  assert.deepEqual(imports.map(e => [e.source.label, e.target.label]), [
    ["amount", "input"], ["Default export", "original"], ["Default export", "direct"],
  ]);
  assert.ok(imports.every(e => e.source.path === "values.ts" && e.site.path === "app.ts"));
});

test("ambiguous value re-exports and type-only imports never get invented data transfers", () => {
  const { edges } = graph({
    "a.ts": "export const amount = 1;",
    "b.ts": "export const amount = 2;",
    "barrel.ts": 'export * from "./a"; export * from "./b";',
    "app.ts": 'import {amount} from "./barrel"; import type {amount as typeOnly} from "./a"; function run() { return amount; }',
  });
  assert.ok(!edges.some(e => e.label === "import value"));
});

test("unresolved calls retain a reconciled breakdown without promoting unknown targets", () => {
  const { data } = graph({ "app.ts": 'import { read } from "node:fs"; function run(obj: any) { read(); obj.run(); missing(); }' });
  assert.equal(data.unresolvedCalls, 3);
  assert.deepEqual(data.unresolvedCallBreakdown, {
    externalImport: 1, dynamicReceiver: 1, localBinding: 1, ambiguousSite: 0, missingSignature: 0,
  });
});

test("wide data flow uses a named-value overview and retains expression edges in details", () => {
  const { data } = graph({ "app.ts": `export function run(input: number) {
    const value = input + 1;
    const presentation = [${Array.from({ length: 24 }, (_, i) => `[1 + ${i}, 2 * ${i}]`).join(",")}];
    return value;
  }` });
  const charts = [...dataFlowCharts(data)];
  const overview = charts.filter(c => c.group === "Data flow");
  const details = charts.filter(c => c.group === "Data flow details");
  assert.ok(details.length > overview.length && overview.length > 0);
  assert.ok(overview.some(c => c.nodes.some(n => n.label === "value")));
  assert.ok(details.flatMap(c => c.edges).length > overview.flatMap(c => c.edges).length);
});

test("nested calls sharing a starting column link the inner call by AST range", () => {
  const { project, data } = graph({
    "chain.ts": `
      function render(input: string) { return input; }
      export function run(value: string) { return render(value).trim(); }
    `,
  });
  const render = project.callGraph!.functions.find(fn => fn.name === "render")!;
  const run = project.callGraph!.functions.find(fn => fn.name === "run")!;
  const nodes = new Map(data.nodes.map(node => [node.id, node]));
  assert.ok(data.edges.some(edge =>
    nodes.get(edge.from)?.owner === run.id && nodes.get(edge.from)?.kind === "argument" &&
    nodes.get(edge.to)?.owner === render.id && nodes.get(edge.to)?.label === "input"));
  assert.ok(data.edges.some(edge =>
    nodes.get(edge.from)?.owner === render.id && nodes.get(edge.from)?.kind === "return" &&
    nodes.get(edge.to)?.owner === run.id && nodes.get(edge.to)?.kind === "result"));
  assert.equal(data.unresolvedCalls, 1);
  assert.equal(data.unresolvedCallBreakdown?.dynamicReceiver, 1);
  assert.equal(data.unresolvedCallBreakdown?.ambiguousSite, 0);
});

test("dynamic receiver origin breakdown accounts for each unresolved member call", () => {
  const { data } = graph({ "app.ts": `
    import {client} from "vendor";
    export function run(input: any, create: () => any) {
      const api = client;
      api.send(input);
      Math.unavailable(input);
      create().send(input);
      input.client.send(input);
      /x/.unavailable(input);
      input.send();
    }
  ` });
  assert.equal(data.unresolvedCallBreakdown.dynamicReceiver, 6);
  assert.deepEqual(data.dynamicReceiverBreakdown, {
    runtime: 1, imported: 1, produced: 1, property: 1, literal: 1, unknown: 1,
  });
});

test("produced receivers are partitioned by source expression through immutable aliases", () => {
  const { data } = graph({ "app.ts": `
    export async function run(input: any, construct: any) {
      const call = input();
      const instance = new construct();
      const awaited = await input();
      const loaded = import("./module");
      call.method();
      instance.method();
      awaited.method();
      loaded.method();
    }
  ` });
  assert.equal(data.dynamicReceiverBreakdown?.produced, 4);
  assert.deepEqual(data.producedReceiverBreakdown, { call: 1, constructor: 1, awaited: 1, dynamicImport: 1 });
});

test("MongoDB driver calls carry source evidence without becoming local data transfers", () => {
  const { data, edges } = graph({ "app.ts": `
    import { MongoClient } from "mongodb";
    export async function run(unknown: any) {
      const cursor = new MongoClient("mongodb://localhost").db().collection("docs").find();
      const docs = await cursor.sort({ id: 1 }).toArray();
      docs.map((value) => value);
      unknown().toArray();
      unknown().trim();
    }
  ` });
  assert.deepEqual(data.callResultBreakdown, { arrayNamed: 0, stringNamed: 1, cursorNamed: 1, other: 0 });
  assert.equal(data.producedReceiverBreakdown?.call, 2);
  assert.equal(data.mongoCalls?.reduce((count, row) => count + row.count, 0), 5);
  assert.equal(data.mongoCalls?.find(row => row.target === "mongodb.FindCursor.toArray")?.example.line, 5);
  assert.equal(data.unresolvedCallBreakdown?.missingSignature, 0);
  assert.ok(!edges.some(edge => edge.label === "argument 1"));
});

test("resolved string methods retain evidence and reconcile unresolved method names", () => {
  const { data, edges } = graph({ "app.ts": `
    export function run(unknown: () => any) {
      String(42).padStart(4, "0").trim();
      Buffer.from("text").toString("utf8").replaceAll("t", "T");
      unknown().replace("a", "b");
      unknown().endsWith("x");
    }
  ` });
  assert.deepEqual({ ...data.unresolvedStringMethods }, { replace: 1, endsWith: 1 });
  assert.equal(data.callResultBreakdown?.stringNamed, 2);
  assert.deepEqual(data.stringCalls?.map(row => [row.target, row.count, row.example.line]), [
    ["String.prototype.padStart", 1, 3], ["String.prototype.replaceAll", 1, 4], ["String.prototype.trim", 1, 3],
  ]);
  assert.ok(!edges.some(edge => edge.label === "argument 1"));
});

test("array method evidence reconciles unresolved names and does not invent local transfers", () => {
  const { data, edges } = graph({ "app.ts": `
    function run(unknown: () => any) {
      Object.entries({ a: 1 }).sort().filter(Boolean).join(",");
      unknown().map(Boolean);
      unknown().slice(1);
    }
  ` });
  assert.deepEqual({ ...data.unresolvedArrayMethods }, { map: 1, slice: 1 });
  assert.equal(data.callResultBreakdown?.arrayNamed, 2);
  assert.deepEqual(data.arrayCalls?.map(row => [row.target, row.count, row.example.line]), [
    ["Array.prototype.filter", 1, 3], ["Array.prototype.join", 1, 3], ["Array.prototype.sort", 1, 3],
  ]);
  assert.ok(!edges.some(edge => edge.label === "argument 1"));
});

test("other receiver counts reconcile without inventing local edges for runtime APIs", () => {
  const { data, edges } = graph({ "app.ts": `
    export function run(custom: () => any) {
      const viewer = document.createTreeWalker(document.body);
      viewer.nextNode();
      Object.values({ x: 1 }).entries();
      custom().nextNode();
      custom().someUnknownMethod();
    }
  ` });
  assert.deepEqual({ ...data.unresolvedOtherMethods }, { nextNode: 1, "Other methods": 1 });
  assert.equal(data.callResultBreakdown?.other, 2);
  assert.equal(data.arrayCalls?.find(row => row.target === "Array.prototype.entries")?.example.line, 5);
  assert.equal(data.runtimeCalls?.find(row => row.target === "TreeWalker.nextNode")?.example.line, 4);
  assert.ok(!edges.some(edge => edge.label === "argument 1"));
});
