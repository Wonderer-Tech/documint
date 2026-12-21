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
  assert.equal(script.match(/<\/script>/g)?.length, 2);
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
