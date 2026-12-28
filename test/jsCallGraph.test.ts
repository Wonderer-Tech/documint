import test from "node:test";
import assert from "node:assert/strict";
import { SourceAnalyzer } from "../src/analyzer/sourceAnalyzer";
import { callGraphCharts } from "../src/services/callGraphCharts";

const analyze = (sources: Record<string, string>) => new SourceAnalyzer().analyzeProject(
  Object.entries(sources).map(([path, content]) => ({ path, content, language: "typescript" }))).callGraph!;
const names = (graph: ReturnType<typeof analyze>) => {
  const map = new Map(graph.functions.map(f => [f.id, f.path + ":" + f.name]));
  return graph.edges.map(e => [map.get(e.from), map.get(e.to), e.sites.length]);
};

test("cross-file calls resolve named/default/namespace imports, aliases, re-exports and TS emitted extensions", () => {
  const graph = analyze({
    "src/core.ts": "export function work() {}\nexport default function main() { work(); }",
    "src/barrel.ts": 'export {default as entry} from "./core.js"; export * from "./core";',
    "src/app.ts": 'import {work as task, entry} from "./barrel"; import * as api from "./core"; import main from "./core";\nconst alias = task;\nfunction run() { alias(); task(); entry(); api.work(); api["default"](); main(); }\nrun();',
  });
  assert.deepEqual(names(graph), [
    ["src/core.ts:main", "src/core.ts:work", 1],
    ["src/app.ts:run", "src/core.ts:work", 3],
    ["src/app.ts:run", "src/core.ts:main", 3],
    ["src/app.ts:(module)", "src/app.ts:run", 1],
  ]);
  assert.equal(graph.unresolved, 0);
  assert.deepEqual(graph.edges[1].sites.map(s => s.line), [3, 3, 3]);
  assert.equal(new Set(graph.edges[1].sites.map(s => s.column)).size, 3);
});

test("shadowed parameters, catch, blocks, destructuring and var hoisting do not resolve outer functions", () => {
  const graph = analyze({ "app.ts": `
    function task() {}
    function param(task: () => void) { task(); }
    function block() { { task(); const task = unknown; } task(); }
    function destructure({task}: any) { task(); }
    function caught() { try {} catch (task) { task(); } }
    function hoisted() { task(); if (true) { var task = unknown; } }
    function nested() { function task() {} task(); }
    function loop() { for (let task of items) task(); task(); }
    function defaults(cb = task()) { var task = unknown; }
    function switcher() { switch (task()) { case 1: const task = unknown; task(); } }
  ` });
  assert.deepEqual(names(graph), [
    ["app.ts:block", "app.ts:task", 1],
    ["app.ts:nested", "app.ts:task", 1],
    ["app.ts:loop", "app.ts:task", 1],
    ["app.ts:defaults", "app.ts:task", 1],
    ["app.ts:switcher", "app.ts:task", 1],
  ]);
  const nested = graph.edges[1];
  assert.equal(graph.functions.find(f => f.id === nested.to)?.line, 8);
  assert.equal(graph.unresolved, 7);
});

test("only stable bindings resolve; unknown calls, dynamic members and external modules stay unresolved", () => {
  const graph = analyze({
    "util.ts": "export const fn = () => {};",
    "app.ts": `import * as api from "./util";
      import {fn as external} from "pkg";
      function changed() {}
      changed = other;
      let mutable = api.fn;
      const stable = api.fn;
      const indirect = { fn: stable };
      function run() { changed(); mutable(); external(); api[key](); indirect.fn(); stable?.(); unknown(); }
    `,
  });
  assert.deepEqual(names(graph), [["app.ts:run", "util.ts:fn", 1]]);
  assert.equal(graph.unresolved, 6);
});

test("nested recursion, anonymous callbacks and direct IIFEs retain separate caller identities", () => {
  const graph = analyze({ "app.ts": `
    function target() {}
    const outer = function self() { self(); [1].map(() => target()); (() => target())(); };
    outer();
  ` });
  const outer = graph.functions.find(f => f.name === "outer")!;
  assert.ok(graph.edges.some(e => e.from === outer.id && e.to === outer.id));
  const anonymous = graph.functions.filter(f => f.name === "(anonymous)");
  assert.equal(anonymous.length, 2);
  const target = graph.functions.find(f => f.name === "target")!;
  assert.ok(anonymous.every(f => graph.edges.some(e => e.from === f.id && e.to === target.id)));
  assert.ok(graph.edges.some(e => e.from === outer.id && e.to === anonymous[1].id));
  assert.ok(graph.edges.some(e => e.from === outer.id && e.to === anonymous[0].id && e.sites.some(s => s.scheduled)));
  assert.equal(graph.unresolved, 0);
});

test("ambiguous stars, unknown stars, type-only imports, duplicate module candidates and broken files are not guessed", () => {
  const graph = analyze({
    "a.ts": "export function fn() {}",
    "b.ts": "export function fn() {}",
    "barrel.ts": 'export * from "./a"; export * from "./b";',
    "unknown.ts": 'export * from "./a"; export * from "external";',
    "duplicate.ts": "export function fn() {}",
    "duplicate.js": "export function fn() {}",
    "broken.ts": 'export function fn() {}\nconst broken = "',
    "app.ts": `import {fn as ambiguous} from "./barrel"; import {fn as unknown} from "./unknown";
      import type {fn as typed} from "./a"; import {fn as dup} from "./duplicate"; import {fn as broken} from "./broken";
      function run() { ambiguous(); unknown(); typed(); dup(); broken(); }
    `,
  });
  assert.equal(graph.edges.length, 0);
  assert.equal(graph.unresolved, 5);
});

test("overload implementations, class method callers, assignment patterns and direct eval remain conservative", () => {
  const graph = analyze({
    "app.ts": `function work(x: string): void;
      function work(x: unknown) {}
      class Runner { method() { work("x"); } }
      function changed() {}
      ({changed} = input);
      function run() { changed(); }
    `,
    "eval.ts": "function work() {} function run() { eval(code); work(); }",
  });
  assert.deepEqual(names(graph), [["app.ts:method", "app.ts:work", 1]]);
  assert.equal(graph.unresolved, 3);
});

test("call charts paginate without losing incoming or outgoing edges, and retain call site evidence", () => {
  const graph = analyze({ "app.ts": "function focus() {}\n" +
    Array.from({ length: 25 }, (_, i) => "function caller" + i + "() { focus(); }").join("\n") });
  const charts = [...callGraphCharts(graph)];
  const focus = charts.filter(c => c.nodes[0].label === "focus");
  assert.deepEqual(focus.map(c => c.edges.length), [12, 12, 1]);
  assert.ok(focus.every(c => c.edges.every(e => e.to === 0 && e.callSites?.length === 1)));
  assert.equal(charts.length, 28);
});

test("conditional sloppy block function declarations do not falsely resolve outer calls", () => {
  const graph = analyze({ "app.js": "function work() {} if (flag) { function work() {} work(); } work();" });
  assert.equal(graph.edges.length, 1);
  assert.equal(graph.unresolved, 1);
  assert.notEqual(graph.edges[0].to, graph.functions.find(f => f.name === "work")?.id);
});

test("distinct star export bindings are not unified merely because they alias the same function", () => {
  const graph = analyze({
    "core.ts": "export function fn() {}",
    "a.ts": 'import {fn} from "./core"; export const work = fn;',
    "b.ts": 'import {fn} from "./core"; export const work = fn;',
    "barrel.ts": 'export * from "./a"; export * from "./b";',
    "app.ts": 'import {work} from "./barrel"; work();',
  });
  assert.equal(graph.edges.length, 0);
  assert.equal(graph.unresolved, 1);
});

test("instance field initializers have their own caller context, separate from module evaluation", () => {
  const graph = analyze({ "app.ts": "function work() {} class C { field = work(); static staticField = work(); }" });
  assert.deepEqual(names(graph), [["app.ts:field", "app.ts:work", 1], ["app.ts:(module)", "app.ts:work", 1]]);
});

test("Next.js routes, JSONC aliases and scoped React render edges share source facts", async () => {
  const { buildApiExplorer } = await import("../src/services/apiExplorer");
  const { buildLocalDocumentationModel } = await import("../src/services/localDocumentationModel");
  const files = Object.entries({
    "tsconfig.json": '{"compilerOptions":{"paths":{"@/*":["./src/*"],"ui/*":["./src/ui/*"],},}}',
    "src/app/(admin)/api/item/[id]/route.ts": 'import {save} from "@/store"; export async function POST(req: Request){ const body=await req.json(); return Response.json({ok:save(body)}, {status:201}); } export const DELETE=()=>Response.json({});',
    "src/store.ts": "export function save(body:unknown){return body}",
    "src/ui/Card.tsx": "export default function Card(){return <span/>}",
    "src/app/page.tsx": 'import Card from "ui/Card"; export default function Page(){return <Card/>} function Shadow(Card:any){return <Card/>}'
  }).map(([path,content])=>({path,content,language:path.endsWith(".json")?"json":path.endsWith("tsx")?"typescriptreact":"typescript"}));
  const p=new SourceAnalyzer().analyzeProject(files);
  assert.equal(p.internalDependencies.length,2);
  assert.deepEqual(p.externalDependencies,[]);
  const graph=p.callGraph!;
  assert.equal(graph.edges.filter(e=>e.sites.some(s=>s.render)).length,1);
  assert.ok(graph.edges.some(e=>graph.functions.find(f=>f.id===e.to)?.name==="save"));
  const ops=(await buildApiExplorer(p,files)).operations;
  assert.deepEqual(ops.map(o=>o.method),["DELETE","POST"]);
  assert.equal(ops[1].pattern,"/api/item/[id]");
  assert.equal(ops[1].handlers[0].responses[0].status,"201");
  assert.equal(ops[1].handlers[0].request[0].location,"body");
  const model=buildLocalDocumentationModel("fixture",files,p);
  assert.match(model.files.find(f=>f.path.endsWith("page.tsx"))!.sourceSummary!,/Page renders Card/);
});

test("explicit aliases obey scoped JSONC configs, target order, shadowing and ambiguous candidates",()=>{
  const files=Object.entries({
    "base.json":'{"compilerOptions":{"baseUrl":".","paths":{"@/*":["absent/*","src/*"]}}}',
    "tsconfig.json":'{// inherited mappings\n"extends":"./base"}',
    "src/root.ts":'import {run} from "@/work"; import {no} from "@/amb"; run(); no();',
    "src/work.ts":"export function run(){}",
    "src/amb.ts":"export function no(){}",
    "src/amb.js":"export function no(){}",
    "src/sub/jsconfig.json":'{"compilerOptions":{"paths":{"@/*":["./*"]}}}',
    "src/sub/index.ts":'import {run} from "@/work"; run();',
    "src/sub/work.ts":"export function run(){}",
  }).map(([path,content])=>({path,content,language:path.endsWith(".json")?"json":"typescript"}));
  const p=new SourceAnalyzer().analyzeProject(files);
  assert.deepEqual(p.internalDependencies.map(e=>e.to).sort(),["src/sub/work.ts","src/work.ts"]);
  assert.equal(p.callGraph!.edges.length,2);
});

test("array callback edges are invalidated through a chain of receiver aliases", () => {
  const graph = analyze({ "app.ts": `
    function actual() {}
    function replaced() {}
    export function run() {
      const original = [1];
      const first = original;
      let last;
      last = first;
      last.map = replaced;
      original.map(actual);
    }
  ` });
  const run = graph.functions.find(f => f.name === "run")!;
  assert.equal(graph.edges.some(e => e.from === run.id), false);
  assert.equal(graph.unresolvedSites?.[Object.keys(graph.unresolvedSites)[0]], "dynamicReceiver");
});

test("runtime-created arrays and dynamic imports link only source-backed callbacks", () => {
  const graph = analyze({ "app.ts": `
    function visitEntry() {}
    function loaded() {}
    function unexpected() {}
    export function run(input: object, widget: any) {
      const entries = Object.entries(input);
      entries.forEach(visitEntry);
      Object["keys"](input)?.map(visitEntry);
      import("./somewhere").then(loaded);
      globalThis.setTimeout(loaded, 0);
      window.addEventListener("load", loaded);
      widget.then(unexpected);
    }
    export function shadow(Object: any, input: object) {
      Object.entries(input).map(unexpected);
    }
  ` });
  assert.deepEqual(names(graph), [
    ["app.ts:run", "app.ts:visitEntry", 2],
    ["app.ts:run", "app.ts:loaded", 3],
  ]);
  assert.ok(graph.edges.every(edge => edge.sites.every(site => site.scheduled)));
});

test("known intrinsic mutations suppress callback edges for the affected receivers", () => {
  const graph = analyze({ "app.ts": `
    function callback() {}
    const O = Object;
    O.entries = custom;
    Reflect.defineProperty(Promise.prototype, "then", definition);
    Object.entries({}).map(callback);
    import("./somewhere").then(callback);
  ` });
  assert.equal(graph.edges.length, 0);
});

test("promise callbacks link across imports only when the exact callee returns a native promise", () => {
  const graph = analyze({
    "load.ts": "export async function load() {} export function sync() {} export async function* stream() {}",
    "patch.ts": "Promise.prototype.then = custom; export async function patched() {}",
    "app.ts": `
      import { load, sync, stream } from "./load";
      import { patched } from "./patch";
      function onFailure() {}
      function unexpected() {}
      export function run() {
        load().catch(onFailure);
        sync().then(unexpected);
        stream().then(unexpected);
        patched().then(unexpected);
      }
    `,
  });
  const edges = graph.edges.filter(edge => edge.sites.some(site => site.scheduled));
  const failure = graph.functions.find(fn => fn.name === "onFailure");
  assert.deepEqual(edges.map(edge => edge.to), [failure?.id]);
  assert.equal(Object.values(graph.unresolvedSites ?? {}).filter(reason => reason === "dynamicReceiver").length, 3);
});

test("array callback edges follow proven producer returns and fresh chains across files", () => {
  const graph = analyze({
    "producer.ts": `
      export function list(flag: boolean) {
        if (flag) return [];
        return Object.entries({ a: 1 }).sort();
      }
      export async function later() { const raw = ["a"]; return raw.filter(Boolean); }
      export function partial(flag: boolean) { if (flag) return []; }
      export function asserted(input: unknown) { return input as string[]; }
    `,
    "app.ts": `
      import { list, later, partial, asserted } from "./producer";
      function callback() {}
      function unknown() {}
      export async function run(input: unknown) {
        list(true).map(callback);
        (await later()).filter(callback);
        Object.entries({ a: 1 }).sort().map(callback);
        new URL("https://example.com/").pathname.split("/").map(callback);
        later().map(unknown);
        partial(true).map(unknown);
        asserted(input).map(unknown);
      }
    `,
  });
  const callback = graph.functions.find(fn => fn.name === "callback");
  const scheduled = graph.edges.filter(edge => edge.sites.some(site => site.scheduled));
  assert.deepEqual(scheduled.map(edge => [edge.to, edge.sites.length]), [[callback?.id, 4]]);
});

test("constructor and native promise evidence links callbacks without relying on receiver names", () => {
  const graph = analyze({ "app.ts": `
    import { MongoClient as Client } from "mongodb";
    function callback() {}
    function unknown() {}
    globalThis.unrelatedSetting = true;
    export async function run(element: Element, other: any) {
      const observer = new IntersectionObserver(callback);
      observer.observe(element);
      other.observe(element);
      const response = await fetch("/");
      response.json().catch(callback);
      other.json().catch(unknown);
      const client = new Client("mongodb://localhost");
      client.connect().catch(callback);
      new Promise(() => {}).catch(callback);
    }
    export function shadow(IntersectionObserver: any, element: Element) {
      new IntersectionObserver(unknown).observe(element);
    }
    export function modified(element: Element) {
      const observer = new IntersectionObserver(unknown);
      Object.assign(observer, { observe: other });
      observer.observe(element);
    }
  ` });
  const callback = graph.functions.find(fn => fn.name === "callback");
  const scheduled = graph.edges.filter(edge => edge.sites.some(site => site.scheduled));
  assert.deepEqual(scheduled.map(edge => [edge.to, edge.sites.length]), [[callback?.id, 4]]);
});

test("a locally remapped MongoDB module provides no package contract for callbacks", () => {
  const files = [
    { path: "tsconfig.json", language: "json", content: '{"compilerOptions":{"paths":{"mongodb":["./mock.ts"]}}}' },
    { path: "mock.ts", language: "typescript", content: "export class MongoClient { connect() { return custom; } }" },
    { path: "app.ts", language: "typescript", content: 'import {MongoClient} from "mongodb"; function callback(){}; new MongoClient().connect().catch(callback);' },
  ];
  const graph = new SourceAnalyzer().analyzeProject(files).callGraph!;
  assert.equal(graph.edges.some(edge => edge.sites.some(site => site.scheduled)), false);
});

test("MongoDB cursor proof crosses an exact cached client, Db factory and collection export", () => {
  const graph = analyze({
    "db.ts": `
      import { MongoClient, type Db as DriverDb } from "mongodb";
      const cache = {};
      async function client() {
        if (cache.client) return cache.client;
        const original = new MongoClient("mongodb://localhost");
        cache.pending = original.connect().catch(error => { cache.pending = undefined; throw error; });
        cache.client = await cache.pending;
        return cache.client;
      }
      async function database(): Promise<DriverDb> {
        const connection = await client();
        return connection.db("example");
      }
      export async function rows() {
        return (await database()).collection("items");
      }
      export async function invalidWithoutAwait(): Promise<DriverDb> { return client().db(); }
    `,
    "query.ts": `
      import { rows, invalidWithoutAwait } from "./db";
      function transform() {}
      export async function query() {
        (await invalidWithoutAwait()).collection("fake").find().toArray();
        const collection = await rows();
        const cursor = collection.find({}).sort({ id: 1 }).skip(2);
        const records = await cursor.limit(10).toArray();
        return records.filter(Boolean).map(transform);
      }
    `,
  });
  const evidence = Object.values(graph.mongoCallSites ?? {}).filter(site => site.path === "query.ts");
  assert.deepEqual(evidence.map(site => site.target), [
    "mongodb.FindCursor.skip", "mongodb.FindCursor.sort", "mongodb.Collection.find",
    "mongodb.FindCursor.toArray", "mongodb.FindCursor.limit",
  ]);
  const transform = graph.functions.find(fn => fn.name === "transform")!;
  assert.ok(graph.edges.some(edge => edge.to === transform.id && edge.sites.some(site => site.scheduled)));
});

test("MongoDB provenance stops at fake cache returns, replaced cursor methods and shadowed contracts", () => {
  const graph = analyze({
    "db.ts": `
      import { MongoClient, type Db } from "mongodb";
      function fakeClient() { new MongoClient("mongodb://localhost"); return fake; }
      async function falseDb(): Promise<Db> { return (await fakeClient()).db(); }
      function fakeDb<Db>(): Db { return fake.db(); }
      export async function run() {
        (await falseDb()).collection("items").find().toArray();
        fakeDb().collection("items").find().toArray();
        const collection = new MongoClient("mongodb://localhost").db().collection("items");
        const cursor = collection.find();
        const same = cursor.sort({ id: 1 }).limit(10);
        same.toArray = fake;
        cursor.toArray();
        const clean = collection.find();
        const result = await clean.toArray();
        result.map(() => {});
      }
    `,
  });
  const toArray = Object.values(graph.mongoCallSites ?? {}).filter(site => site.target === "mongodb.FindCursor.toArray");
  assert.equal(toArray.length, 1);
  assert.ok(graph.edges.some(edge => edge.sites.some(site => site.scheduled)));
});

test("guarded string returns cross module boundaries and retain source-linked split callbacks", () => {
  const graph = analyze({
    "text.ts": 'export function read(value: unknown) { return typeof value === "string" ? value.trim() : ""; }',
    "app.ts": `
      import { read } from "./text";
      function show(value: string) { return value; }
      export function run(input: unknown) {
        return read(input).toLowerCase().split(",").map(show);
      }
    `,
  });
  assert.deepEqual(Object.values(graph.stringCallSites ?? {}).map(site => site.target), [
    "String.prototype.trim", "String.prototype.split", "String.prototype.toLowerCase",
  ]);
  const target = graph.functions.find(fn => fn.name === "show")!;
  assert.ok(graph.edges.some(edge => edge.to === target.id && edge.sites.some(site => site.scheduled)));
});

test("string evidence follows exact branches and stops at unproven values and replacement hooks", () => {
  const graph = analyze({ "app.ts": `
    export function run(input: unknown, hook: any) {
      typeof input !== "string" || input.trim();
      typeof input !== "string" && (input as string).trim();
      (input as string).trim();
      String(input).replace(hook, "").trim();
      String(input).replace(/x/g, "").trim();
      JSON.stringify(undefined)?.trim();
      JSON.stringify({ toJSON() { return undefined; } })?.trim();
    }
  ` });
  const methods = Object.values(graph.stringCallSites ?? {}).map(site => [site.line, site.target]);
  assert.deepEqual(methods, [
    [3, "String.prototype.trim"], [6, "String.prototype.replace"],
    [7, "String.prototype.trim"], [7, "String.prototype.replace"],
  ]);
});

test("known intrinsic writes invalidate string proofs across workspace files", () => {
  const graph = analyze({
    "patch.ts": 'Object.defineProperty(RegExp.prototype, Symbol.replace, { value: customReplace });',
    "app.ts": 'export const a = String(1).replace(/x/g, "").trim(); export const b = String(2).trim();',
  });
  assert.deepEqual(Object.values(graph.stringCallSites ?? {}).map(site => site.target), [
    "String.prototype.replace", "String.prototype.trim",
  ]);
});

test("a fresh local array accumulator supplies callbacks and built-ins across a return", () => {
  const graph = analyze({
    "collect.ts": `
      export function collect(input: string) {
        const values = [];
        values.push(input);
        return values;
      }
      export function escaped(input: string) {
        const values = [];
        expose(values);
        values.push(input);
        return values;
      }
    `,
    "app.ts": `
      import { collect, escaped } from "./collect";
      function known(value: string) { return value; }
      function unknown(value: string) { return value; }
      collect("x").filter(Boolean).map(known).join(",");
      escaped("x").map(unknown);
    `,
  });
  const target = graph.functions.find(fn => fn.name === "known")!;
  const scheduled = graph.edges.filter(edge => edge.sites.some(site => site.scheduled));
  assert.deepEqual(scheduled.map(edge => edge.to), [target.id]);
  const builtins = Object.values(graph.arrayCallSites ?? {}).filter(site => site.path === "app.ts");
  assert.deepEqual(builtins.map(site => site.target), ["Array.prototype.join", "Array.prototype.filter"]);
});

test("native Promise.all slots carry exact callback evidence and ignore shadowed or spread tuples", () => {
  const graph = analyze({ "app.ts": `
    async function list() { return Array.of("x"); }
    async function object() { return { map() {} }; }
    function known(value: string) { return value; }
    function unknown(value: string) { return value; }
    async function run() {
      const [ , values ] = await Promise.all([null, list().catch(() => [])]);
      values.map(known);
      const [foreign] = await Promise.all([object().catch(() => [])]);
      foreign.map(unknown);
      const [spread] = await Promise.all([...inputs, list()]);
      spread.map(unknown);
    }
    async function shadow(Promise: any) {
      const [values] = await Promise.all([list()]);
      values.map(unknown);
    }
  ` });
  const target = graph.functions.find(fn => fn.name === "known")!;
  const scheduled = graph.edges.filter(edge => edge.sites.some(site => site.scheduled) && edge.to === target.id);
  assert.equal(scheduled.length, 1);
  assert.ok(!graph.edges.some(edge => edge.to === graph.functions.find(fn => fn.name === "unknown")?.id));
});

test("cross-file Array and String prototype writes invalidate the corresponding array proof", () => {
  const graph = analyze({
    "patch.ts": 'String.prototype.split = custom; Array.prototype.map = another;',
    "a.ts": 'function target() {} function run() { [1].map(target); "one".split(",").join(","); }',
  });
  assert.ok(!graph.edges.some(edge => edge.sites.some(site => site.scheduled)));
  assert.equal(Object.values(graph.arrayCallSites ?? {}).length, 0);
});

test("DOM producers retain exact receiver evidence through aliases and guarded elements", () => {
  const graph = analyze({ "app.ts": `
    document.body.style.color = "blue";
    function selected() {
      const selection = window.getSelection();
      if (!selection) return null;
      const node = selection.anchorNode;
      const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
      return element?.closest("a") ?? null;
    }
    export function editor(input: unknown, root: Node) {
      document.createTreeWalker(root).nextNode();
      const container = document.createElement("section");
      container.innerHTML = "<h1>Test</h1>";
      container.querySelector("h1")?.remove();
      selected()?.getAttribute("href");
      if (!(input instanceof HTMLImageElement)) return;
      input.closest("figure")?.querySelector("figcaption");
    }
  ` });
  const sites = Object.values(graph.runtimeCallSites ?? {});
  assert.ok(sites.some(site => site.line === 11 && site.target === "TreeWalker.nextNode"));
  assert.ok(sites.some(site => site.line === 14 && site.target === "Element.remove"));
  assert.ok(sites.some(site => site.line === 15 && site.target === "Element.getAttribute"));
  assert.ok(sites.some(site => site.line === 17 && site.target === "Element.querySelector"));
});

test("runtime evidence stops at rebound receivers, prototype writes and remapped imports", () => {
  const files = [
    { path: "tsconfig.json", language: "json", content: '{"compilerOptions":{"paths":{"crypto":["./fake.ts"]}}}' },
    { path: "fake.ts", language: "typescript", content: "export function createHash(name: string){ return custom; }" },
    { path: "patch.ts", language: "typescript", content: 'Reflect.defineProperty(Element.prototype, "remove", descriptor);' },
    { path: "app.ts", language: "typescript", content: `
      import { createHash } from "crypto";
      function shadow(document: any) { document.createElement("div").remove(); }
      document.createElement("div").remove();
      const element = document.createElement("div");
      element.remove = custom;
      element.remove();
      createHash("sha256").update("example").digest("hex");
    ` },
  ];
  const graph = new SourceAnalyzer().analyzeProject(files).callGraph!;
  assert.ok(Object.values(graph.runtimeCallSites ?? {}).every(site => site.target === "Document.createElement"));
});

test("exact Node factory bindings, Math and fresh Sets preserve receiver identity", () => {
  const graph = analyze({ "app.ts": `
    import { createHash as hash } from "node:crypto";
    function collect() { return new Set(); }
    collect().add("item");
    Math.floor(3.4).toString();
    hash("sha256").update("text").digest("hex");
  ` });
  assert.deepEqual(Object.values(graph.runtimeCallSites ?? {}).map(site => site.target), [
    "Set.prototype.add", "Number.prototype.toString", "Math.floor", "node:crypto.Hash.digest", "node:crypto.Hash.update",
  ]);
});

test("direct host calls and built-in instances retain exact identities", () => {
  const graph = analyze({ "app.ts": `
    export async function run() {
      Boolean(1);
      Math.max(0, 3);
      globalThis.clearTimeout(0);
      (/abc/).test("abc");
      const url = new URL("https://example.test");
      url.searchParams.set("key", "value");
      url.hostname.endsWith(".test");
      const response = await fetch(url);
      (await response.text()).slice(0, 5);
      const document = new DOMParser().parseFromString("<p>Test</p>", "text/html");
      document.querySelectorAll("p").forEach(() => {});
      new Map().get("key");
      new FormData().append("key", "value");
      new Intl.DateTimeFormat("en").format(new Date());
      const tags = [];
      tags.push("first");
      for (const tag of tags) publish(tag);
    }
  ` });
  const targets = Object.values(graph.runtimeCallSites ?? {}).map(site => site.target);
  for (const target of ["Boolean", "Math.max", "globalThis.clearTimeout", "RegExp.prototype.test",
    "URLSearchParams.set", "fetch", "Response.text", "DOMParser.parseFromString", "Document.querySelectorAll",
    "Map.prototype.get", "FormData.append", "Intl.DateTimeFormat.format"]) {
    assert.ok(targets.includes(target), target);
  }
  assert.ok(graph.edges.some(edge => edge.sites.some(site => site.line === 13 && site.scheduled)));
  assert.deepEqual(Object.values(graph.stringCallSites ?? {}).map(site => site.target), [
    "String.prototype.endsWith", "String.prototype.slice",
  ]);
  assert.ok(Object.values(graph.arrayCallSites ?? {}).some(site => site.target === "Array.prototype.push"));
});

test("runtime contracts refuse shadows, patchable receivers and unawaited results", () => {
  const graph = analyze({
    "patched.ts": 'RegExp.prototype.test = alternate; window.clearTimeout = alternate; Date.prototype.getTime = alternate;',
    "app.ts": `
      export async function run(Boolean: any, Math: any, URL: any) {
        Boolean(1);
        Math.max(1, 2);
        new URL("https://example.test").toString();
        /abc/.test("abc");
        globalThis.clearTimeout(42);
        new Date().getTime();
        const form = new FormData();
        form.append = alternate;
        form.append("key", "value");
        fetch("/").json();
        const response = await fetch("/");
        response.text = alternate;
        (await response.text()).slice(0, 5);
      }
    `,
  });
  assert.deepEqual(Object.values(graph.runtimeCallSites ?? {}).map(site => site.target), ["fetch", "fetch"]);
  assert.deepEqual(Object.values(graph.stringCallSites ?? {}), []);
});

test("React dispatch, cache wrappers and package methods require exact imports", () => {
  const app = `
    import { cache as memo, useState } from "react";
    import { NextResponse } from "next/server";
    import { ObjectId } from "mongodb";
    import { headers, cookies } from "next/headers";
    const read = memo((id: string) => id);
    export async function load() {
      const [, select] = useState(null);
      select(read("row"));
      (await headers()).get("content-type");
      (await cookies()).has("session");
      ObjectId.isValid("row");
      NextResponse.json({});
    }
  `;
  const graph = analyze({ "app.ts": app });
  assert.deepEqual(Object.values(graph.runtimeCallSites ?? {}).map(site => site.target), [
    "React.useState setState", "Headers.get", "Next.js Cookies.has", "mongodb.ObjectId.isValid", "NextResponse.json",
  ]);
  assert.ok(graph.edges.some(edge => edge.sites.some(site => site.line === 9 && !site.scheduled)));
  const remapped = analyze({
    "app.ts": app,
    "fake.ts": "export const cache = any, useState = any, NextResponse = any, ObjectId = any, headers = any, cookies = any;",
    "tsconfig.json": '{"compilerOptions":{"paths":{"react":["./fake.ts"],"next/server":["./fake.ts"],"next/headers":["./fake.ts"],"mongodb":["./fake.ts"]}}}',
  });
  assert.deepEqual(Object.values(remapped.runtimeCallSites ?? {}), []);
  assert.ok(!remapped.edges.some(edge => edge.sites.some(site => site.line === 9)));
});

test("imported literal arrays keep callback evidence until any consumer can alter their methods", () => {
  const files = {
    "data.ts": 'export const records = [{ id: 1 }];',
    "client.ts": 'import { records } from "./data"; export const ids = records.map(row => row.id);',
  };
  const graph = analyze(files);
  assert.ok(graph.edges.some(edge => edge.from === "client.ts:module" && edge.sites.some(site => site.scheduled)));
  for (const usage of [
    'import { records } from "./data"; records.map = custom;',
    'import { records } from "./data"; publish(records);',
    'import { records } from "./data"; records.map((value, index, source) => publish(source));',
    'import * as data from "./data"; publish(data);',
    'import { records } from "./data"; export { records };',
    'export { records as forwarded } from "./data";',
    'const data = require("./data"); publish(data);',
    'const loaded = import("./data");',
  ]) {
    const changed = analyze({ ...files, "other.ts": usage });
    assert.ok(!changed.edges.some(edge => edge.from === "client.ts:module" && edge.sites.some(site => site.scheduled)), usage);
  }
});

test("closed helpers retain string and array argument evidence across direct callers", () => {
  const app = `
    function clean(input: unknown) { return input.trim().toLowerCase(); }
    function select(rows: unknown) { return rows.filter(row => row); }
    export function run(unknown: any) {
      clean("a").startsWith("a");
      clean("b");
      select([1, 2]).join(",");
      select([3]);
    }
  `;
  const graph = analyze({ "app.ts": app });
  assert.deepEqual(Object.values(graph.stringCallSites ?? {}).map(site => site.target), [
    "String.prototype.toLowerCase", "String.prototype.trim", "String.prototype.startsWith",
  ]);
  assert.ok(Object.values(graph.arrayCallSites ?? {}).some(site => site.target === "Array.prototype.join"));
  for (const extra of ["clean(unknown); select(unknown);", "publish(clean, select);", "clean(...unknown); select(...unknown);"]) {
    const changed = analyze({ "app.ts": app.replace("select([3]);", "select([3]);" + extra) });
    assert.equal(Object.keys(changed.stringCallSites ?? {}).length, 0, extra);
    assert.ok(!Object.values(changed.arrayCallSites ?? {}).some(site => site.target === "Array.prototype.join"), extra);
  }
});

test("native DOM collections prove elements and attributes in loops and callbacks", () => {
  const graph = analyze({ "app.ts": `
    export function run(custom: any) {
      for (const link of document.querySelectorAll("a")) link.getAttribute("href");
      const elements = Array.from(document.querySelectorAll("a"));
      elements.forEach(element => {
        element.removeAttribute("title");
        Array.from(element.attributes).forEach(attribute => attribute.name.toLowerCase());
      });
      for (const [index, element] of elements.entries()) element.remove();
      const changed = Array.from(document.querySelectorAll("a"));
      changed.push(custom);
      changed.forEach(element => element.remove());
      custom.forEach(element => element.removeAttribute("title"));
    }
  ` });
  const sites = Object.values(graph.runtimeCallSites ?? {});
  assert.equal(sites.filter(site => site.target === "Element.remove").length, 1);
  assert.equal(sites.filter(site => site.target === "Element.removeAttribute").length, 1);
  assert.equal(sites.filter(site => site.target === "Element.getAttribute").length, 1);
  assert.ok(Object.values(graph.stringCallSites ?? {}).some(site => site.target === "String.prototype.toLowerCase"));
});

test("React host clipboard events, callable returns and nullable native strings retain distinct proof", () => {
  const graph = analyze({ "app.tsx": `
    import { useState } from "react";
    const factory = () => (value: unknown) => value;
    const mixed = (choice: boolean) => choice ? (() => 1) : (() => 2);
    export function Editor() {
      const [, setValue] = useState("");
      factory()("known");
      mixed(true)();
      const link = document.createElement("a");
      (link.getAttribute("href") ?? "").startsWith("/");
      (link.getAttribute("href") ?? 1).startsWith("/");
      process.env.WEB_TITLE?.trim();
      const element = <Custom onPaste={event => event.preventDefault()} />;
      return <div onPaste={event => {
        event.preventDefault();
        setValue(event.clipboardData.getData("text/plain").trim());
      }}>{element}</div>;
    }
  ` });
  assert.equal(Object.values(graph.runtimeCallSites ?? {}).filter(site => site.target === "React.SyntheticEvent.preventDefault").length, 1);
  assert.ok(Object.values(graph.runtimeCallSites ?? {}).some(site => site.target === "DataTransfer.getData"));
  const strings = Object.values(graph.stringCallSites ?? {});
  assert.equal(strings.filter(site => site.target === "String.prototype.startsWith").length, 1);
  assert.equal(strings.filter(site => site.target === "String.prototype.trim").length, 2);
  assert.ok(graph.edges.some(edge => edge.sites.some(site => site.line === 7 && site.column === 7) &&
    graph.functions.find(fn => fn.id === edge.to)?.name === "(anonymous)"));
  assert.ok(graph.edges.filter(edge => edge.sites.some(site => site.line === 8)).every(edge =>
    graph.functions.find(fn => fn.id === edge.to)?.name === "mixed"));
});

test("a configured custom JSX runtime does not supply React event evidence", () => {
  const graph = analyze({
    "tsconfig.json": '{"compilerOptions":{"jsxImportSource":"other-jsx"}}',
    "app.tsx": `
      import { useState } from "react";
      export function Editor() {
        const [, set] = useState(false);
        return <button onClick={event => { event.preventDefault(); set(true); }} />;
      }
    `,
  });
  assert.deepEqual(Object.values(graph.runtimeCallSites ?? {}).map(site => site.target), ["React.useState setState"]);
});

test("DOM argument evidence crosses closed helpers but stops at unknown and escaped calls", () => {
  const graph = analyze({ "app.ts": `
    function selected(input: Range) {
      const node = input.commonAncestorContainer;
      return node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    }
    function toolbar(input: Range) { return selected(input)?.closest("a")?.getAttribute("rel"); }
    function maybe(input: Range) { return input.startContainer.parentElement?.closest("a"); }
    function escaped(input: Range) { return input.startContainer.parentElement?.closest("a"); }
    function spread(input: Range) { return input.startContainer.parentElement?.closest("a"); }
    export function exposed(input: Range) { return input.startContainer.parentElement?.closest("a"); }
    export function remember(unknown: Range) {
      const range = window.getSelection()?.getRangeAt(0);
      if (!range) return;
      toolbar(range);
      maybe(range);
      maybe(unknown);
      escaped(range);
      publish(escaped);
      spread(...args);
      exposed(range);
    }
  ` });
  const sites = Object.values(graph.runtimeCallSites ?? {}).filter(site => site.target.startsWith("Element."));
  assert.deepEqual(sites.map(site => [site.line, site.target]), [
    [6, "Element.getAttribute"], [6, "Element.closest"],
  ]);
});

function analyzeReactStateField({ seed = "", patch = "", extra = "", body = "", imports = {} }: {
  seed?: string; patch?: string; extra?: string; body?: string; imports?: Record<string, string>;
} = {}) {
  return analyze({ ...imports, "editor.tsx": `
    import { useState, useEffect } from "react";
    function ensureFrame(input: HTMLImageElement) {
      const parent = input.closest("figure");
      if (parent) return parent;
      const frame = document.createElement("div");
      frame.className = "crop";
      return frame;
    }
    export function Editor(unknown: any) {
      const [selected, setSelected] = useState(null);
      useEffect(() => {}, [selected]);
      function select(input: unknown) {
        if (!(input instanceof HTMLImageElement)) return;
        setSelected({ element: input, caption: "" });
        ${seed}
      }
      function update(next: object) {
        if (!selected) return;
        const updated = { ...selected, ...next };
        const { element } = updated;
        element.alt = "Description";
        ${body}
        ensureFrame(element).replaceWith(document.createElement("figure"));
        setSelected(updated);
      }
      update({ title: "title" });
      update({ caption: "caption" });
      ${patch}
      ensureFrame(unknown).replaceWith(unknown);
      ${extra}
      return <button onClick={select} />;
    }
  ` });
}

test("a React state field preserves DOM evidence through closed object-spread updates", () => {
  const graph = analyzeReactStateField();
  const sites = Object.values(graph.runtimeCallSites ?? {}).filter(site => site.target === "Element.replaceWith");
  assert.deepEqual(sites.map(site => [site.path, site.line]), [["editor.tsx", 24]]);
  assert.equal(Object.values(graph.unresolvedOtherSites ?? {}).filter(method => method === "replaceWith").length, 1);
});

test("state receiver evidence stops when a write or escape makes field provenance uncertain", () => {
  const changes = [
    { seed: "setSelected({ element: unknown });" },
    { patch: "update({ element: unknown });" },
    { patch: "update({ ...unknown });" },
    { patch: 'update({ ["element"]: unknown });' },
    { patch: "publish(update);" },
    { extra: "publish(setSelected);" },
    { extra: "publish(selected);" },
    { extra: "selected.element = unknown;" },
    { extra: 'Object.defineProperty(selected.element, "closest", unknown);' },
    { extra: "function change() { const { element } = selected; element.replaceWith = unknown; }" },
    { extra: "function change() { let { element } = selected; element.replaceWith = unknown; }" },
    { body: "element.closest = unknown;" },
    { imports: {
      "tsconfig.json": '{"compilerOptions":{"paths":{"react":["./other.ts"]}}}',
      "other.ts": "export function useState(initial) { return somethingElse; }",
    } },
  ];
  for (const change of changes) {
    const graph = analyzeReactStateField(change);
    assert.ok(!Object.values(graph.runtimeCallSites ?? {}).some(site => site.target === "Element.replaceWith"),
      JSON.stringify(change));
  }
});

test("a genuine React host media ref links the play rejection callback", () => {
  const graph = analyze({ "video.tsx": `
    import { useRef } from "react";
    function rejected() {}
    function unknown() {}
    export function Video() {
      const video = useRef<HTMLVideoElement>(null);
      video.current?.play().catch(rejected);
      return <video ref={video} />;
    }
    export function Custom() {
      const video = useRef<HTMLVideoElement>(null);
      video.current?.play().catch(unknown);
      return <Player ref={video} />;
    }
    export function Replaced() {
      const video = useRef<HTMLVideoElement>(null);
      const instance = video.current;
      instance.play = alternative;
      video.current?.play().catch(unknown);
      return <video ref={video} />;
    }
    export function Escaped() {
      const video = useRef<HTMLVideoElement>(null);
      publish(video);
      video.current?.play().catch(unknown);
      return <video ref={video} />;
    }
  ` });
  const scheduled = graph.edges.filter(edge => edge.sites.some(site => site.scheduled));
  assert.deepEqual(scheduled.map(edge => graph.functions.find(fn => fn.id === edge.to)?.name), ["rejected"]);
  assert.deepEqual(Object.values(graph.runtimeCallSites ?? {}).map(site => [site.line, site.target]), [
    [7, "HTMLMediaElement.play"],
  ]);
});
