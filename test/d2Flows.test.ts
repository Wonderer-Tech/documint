import test from "node:test";
import assert from "node:assert/strict";
import { SourceAnalyzer } from "../src/analyzer/sourceAnalyzer";
import { buildFlowReport } from "../src/services/d2Flows";
import { flowFragments } from "../src/services/htmlFlows";

const analyze = (content: string, path = "src/form.ts") =>
  new SourceAnalyzer().analyzeProject([{ path, content, language: "typescript" }]);

test("D2 compiles real branch routes and shares identical layouts without evaluating labels", async () => {
  const project = analyze(`
    function submit(valid) { if (!valid) return reject(); save("secret"); return ok(); }
    function other(valid) { if (!valid) return reject(); save("secret"); return ok(); }
  `, "src/</script><script>alert(1)</script>.ts");
  const report = await buildFlowReport(project);
  assert.equal(report.partial, false);
  const charts = report.charts.filter(c => c.group === "Execution");
  assert.equal(charts.length, 2);
  assert.equal(charts[0].layout, charts[1].layout);
  const { nodes, edges, layout } = charts[0];
  assert.deepEqual(nodes.map(n => n.label), ["submit", "!valid", "Return reject()", "save()", "Return ok()"]);
  assert.deepEqual(edges.filter(e => e.from === 1).map(e => e.label), ["Yes", "No"]);
  assert.ok(!edges.some(e => e.from === 2));
  assert.equal(report.layouts[layout].routes.length, edges.length);
  assert.ok(report.layouts[layout].routes.every(route => route.length >= 2));
  const { script } = flowFragments(report, "fixture");
  assert.doesNotMatch(script, /secret|<script>alert/);
  assert.equal(script.match(/<\/script>/g)?.length, 4);
  assert.match(script, /id="df-chart-0"/);
  assert.match(script, /id="df-layout-0"/);
});

test("loops, catch handlers and early exits retain control flow without unrelated calls", () => {
  const f = analyze(`
    function process() {
      while (pending()) { if (stop()) break; work(); }
      try { throw failure(); } catch (error) { return recover(); }
      unreachable();
    }`).files[0].flows![0];
  const edge = (a: string, b: string) => f.edges.some(e =>
    f.nodes[e.from].label === a && f.nodes[e.to].label === b);
  assert.ok(edge("work()", "pending()"));
  assert.ok(edge("Break", "Try"));
  assert.ok(edge("Throw failure()", "Catch"));
  assert.ok(edge("Catch", "Return recover()"));
  assert.ok(!f.nodes.some(n => n.label === "unreachable()"));
});

test("static-only eligibility requires complete declarations and no executable statements", () => {
  const types = 'import type { A } from "./a"; export interface B { a: A } export type C = B;';
  assert.equal(analyze(types).files[0].declarationsOnly, true);
  for (const code of ['\nrun();', '\nimport "./init";', '\nconst broken = "']) {
    assert.ok(!analyze(types + code).files[0].declarationsOnly);
  }
});

test("D2 cycle charts contain only edges within a circular component", async () => {
  const files = [
    { path: "a.ts", language: "typescript", content: 'import "./b";' },
    { path: "b.ts", language: "typescript", content: 'import "./a"; import "./c";' },
    { path: "c.ts", language: "typescript", content: 'export const c = 1;' },
  ];
  const report = await buildFlowReport(new SourceAnalyzer().analyzeProject(files));
  const cycles = report.charts.filter(chart => chart.group === "Cycles");
  assert.equal(report.partial, false);
  assert.equal(cycles.length, 1);
  assert.deepEqual(cycles[0].nodes.map(node => node.path), ["a.ts", "b.ts"]);
  assert.deepEqual(cycles[0].edges.map(edge => [edge.from, edge.to]), [[0, 1], [1, 0]]);
});

test("D2 resolves cross-file call charts and recursion with directional caller/callee evidence", async () => {
  const project = new SourceAnalyzer().analyzeProject([
    { path: "src/app.ts", language: "typescript", content: 'import {work} from "./util";\nfunction run() {work(); work();}' },
    { path: "src/util.ts", language: "typescript", content: "export function work() {work();}" },
  ]);
  const report = await buildFlowReport(project);
  const charts = report.charts.filter(c => c.group === "Calls");
  assert.equal(report.partial, false);
  assert.equal(charts.length, 2);
  const run = charts.find(c => c.nodes[0].label === "run")!;
  assert.deepEqual(run.nodes.map(n => n.path), ["src/app.ts", "src/util.ts"]);
  assert.deepEqual(run.edges[0].callSites, [{ line: 2, column: 17 }, { line: 2, column: 25 }]);
  assert.ok(charts.every(c => report.layouts[c.layout].routes.length === c.edges.length));
  assert.ok(charts.some(c => c.edges.some(e => e.from === e.to)));
});

test("large diagram generation exposes real stage and chart counts, including cached layouts", async () => {
  const project = analyze("export function run(x) { if (x) return 1; return 0; }");
  const events: import("../src/services/d2Flows").FlowBuildProgress[] = [];
  const report = await buildFlowReport(project, () => false, [], undefined, undefined, undefined,
    event => events.push(event));
  assert.equal(report.partial, false);
  assert.ok(events.some(event => event.stage === "analysis"));
  const layouts = events.filter(event => event.stage === "layouts");
  assert.equal(layouts[0].completed, 0);
  assert.equal(layouts.at(-1)!.completed, report.charts.length);
  assert.equal(layouts.at(-1)!.total, report.charts.length);
  assert.ok(layouts.every((event, i) => !i || event.completed >= layouts[i-1].completed));
});

test("cancellation during diagram progress never returns a complete report", async () => {
  const project = analyze("export function run(x) { if (x) return 1; return 0; }");
  let cancelled = false;
  const report = await buildFlowReport(project, () => cancelled, [], undefined, undefined, undefined,
    event => { if (event.stage === "layouts" && event.completed === 0) cancelled = true; });
  assert.equal(report.partial, true);
  assert.equal(report.charts.length, 0);
});

test("stalled workers restart once and fail explicitly without substitute geometry", {timeout:5000}, async () => {
  const project = analyze("export function run(x) { if (x) return 1; return 0; }");
  let attempts = 0, disposed = 0;
  const stalled = () => new Promise<never>(() => {});
  await assert.rejects(buildFlowReport(project, () => false, [], undefined, undefined, undefined, undefined, {
    timeoutMs: 30,
    create: () => ({compile: () => { attempts++; return stalled(); }, dispose: () => { disposed++; return stalled(); }})
  }), /D2 layout 1.*D2 timeout/);
  assert.equal(attempts, 2);
  assert.equal(disposed, 2);
});

test("packaged D2 process compiles real WASM despite invalid inherited debug preload", async () => {
  const {startD2}=await import("../src/services/d2Process");
  const previous=process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS="--require=/missing-debug-preload.cjs";
  const engine=startD2("dist/d2/d2-process.cjs");
  if(previous===undefined)delete process.env.NODE_OPTIONS;
  else process.env.NODE_OPTIONS=previous;
  try {
    const {diagram}=await engine.compile("a -> b");
    assert.equal(diagram.shapes.length,2);
    assert.equal(diagram.connections?.length,1);
  } finally {await engine.dispose();}
});

test("parallel D2 keeps serial chart order and shares repeated topologies", {timeout: 30000}, async () => {
  const project = analyze("export function example(){ return 1; }");
  const flows = Array.from({length: 70}, (_, i) => ({
    title: "Branch " + i,
    nodes: Array.from({length: 10}, (_, n) => ({
      label: String(n), path: "src/form.ts", line: 1, kind: "action" as const,
    })),
    edges: [
      ...Array.from({length: 9}, (_, n) => ({from: n, to: n + 1, label: ""})),
      ...Array.from({length: 7}, (_, n) => n).filter(n => i & (1 << n))
        .map(n => ({from: n, to: 9, label: ""})),
    ],
  }));
  project.files[0].flows = [...flows, ...flows];
  const serial = await buildFlowReport(project);
  const parallel = await buildFlowReport(project, () => false, [], undefined, undefined, undefined,
    undefined, undefined, 2);
  assert.equal(parallel.partial, false);
  assert.ok(parallel.layouts.length >= 70);
  assert.deepEqual(parallel.charts, serial.charts);
  assert.deepEqual(parallel.layouts, serial.layouts);
});
