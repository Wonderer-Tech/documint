import test from "node:test";
import assert from "node:assert/strict";
import { SourceAnalyzer } from "../src/analyzer/sourceAnalyzer";
import { IncrementalDocumentation } from "../src/services/incrementalDocumentation";
import { buildLocalDocumentationModel } from "../src/services/localDocumentationModel";
import { renderLocalFileDocumentationFromModel } from "../src/services/localFileDocumentation";
import { buildFlowReport } from "../src/services/d2Flows";
import type { WorkspaceFile } from "../src/types";

const file = (path: string, content: string, language = "typescript"): WorkspaceFile => ({ path, content, language });
const json = (value: unknown) => JSON.parse(JSON.stringify(value));
const initial = [
  file("main.ts", 'import { work } from "./work"; export function run() { return work(); }'),
  file("work.ts", "export function work() { return 1; }"),
  file("other.ts", "export function other() { return 3; }"),
];
function verify(cache: IncrementalDocumentation, files: WorkspaceFile[], full = true) {
  const analyzer = new SourceAnalyzer();
  const actual = cache.analyze(analyzer, files, full);
  const cold = analyzer.analyzeProject(files);
  assert.deepEqual(json(actual), json(cold), "incremental source graph must equal a clean analysis");
  const model = buildLocalDocumentationModel("fixture", files, actual);
  for (const f of model.files) assert.equal(cache.renderFile(f), renderLocalFileDocumentationFromModel(f));
  return actual;
}
test("persistent incremental facts reparse only changed sources and relink fresh cross-file graphs", () => {
  const fresh = new IncrementalDocumentation();
  verify(fresh, initial);
  assert.equal(fresh.stats.parsed, 3);
  const cache = IncrementalDocumentation.deserialize(fresh.serialize());
  const edited = [initial[0], file("work.ts", "export function renamed() { return 2; }"), initial[2]];
  const graph = verify(cache, edited);
  assert.equal(cache.stats.parsed, 1);
  assert.equal(cache.stats.reused, 2);
  assert.equal(graph.callGraph?.edges.length, 0);
  assert.equal(cache.stats.rendered, 2, "the caller summary must drop its stale resolved call");
  assert.equal(cache.stats.sectionsReused, 1);
  const warm = IncrementalDocumentation.deserialize(cache.serialize());
  verify(warm, edited);
  assert.equal(warm.stats.parsed, 0);
  assert.equal(warm.stats.sectionsReused, 3);
  assert.equal(warm.dirty, false);
});
test("added, removed and scoped files refresh both dependency directions without evicting unrelated scoped entries", () => {
  const fresh = new IncrementalDocumentation();
  verify(fresh, initial);
  const cache = IncrementalDocumentation.deserialize(fresh.serialize());
  const added = [...initial, file("consumer.ts", 'import { work } from "./work"; export function consume() { return work(); }')];
  verify(cache, added);
  assert.equal(cache.stats.parsed, 1);
  assert.equal(cache.stats.reused, 3);
  assert.equal(cache.stats.rendered, 2, "new source and existing dependency have changed local facts");
  const scoped = IncrementalDocumentation.deserialize(cache.serialize());
  verify(scoped, [initial[0]], false);
  assert.equal(scoped.stats.parsed, 0);
  assert.equal(scoped.stats.rendered, 1, "scope removes resolved import");
  const restored = IncrementalDocumentation.deserialize(scoped.serialize());
  verify(restored, added);
  assert.equal(restored.stats.parsed, 0);
  const deleted = IncrementalDocumentation.deserialize(restored.serialize());
  const graph = verify(deleted, added.filter(f => f.path !== "work.ts"));
  assert.equal(graph.internalDependencies.length, 0);
  assert.equal(graph.callGraph?.edges.length, 0);
  const readded = IncrementalDocumentation.deserialize(deleted.serialize());
  verify(readded, added);
  assert.equal(readded.stats.parsed, 1, "deleted path was pruned on full scan");
});
test("corrupt and stale cache cold-start; same-length edits invalidate by content, not timestamp", () => {
  const cache = new IncrementalDocumentation();
  verify(cache, initial);
  const serialized = cache.serialize()!;
  const envelope = JSON.parse(serialized);
  envelope.payload += " ";
  const corrupt = IncrementalDocumentation.deserialize(JSON.stringify(envelope));
  verify(corrupt, initial);
  assert.equal(corrupt.stats.parsed, 3);
  const stale = IncrementalDocumentation.deserialize(serialized.replace("incremental-v24", "old-version"));
  verify(stale, initial);
  assert.equal(stale.stats.parsed, 3);
  const changed = IncrementalDocumentation.deserialize(serialized);
  verify(changed, [initial[0], file("work.ts", initial[1].content.replace("1", "2")), initial[2]]);
  assert.equal(changed.stats.parsed, 1);
});
test("warm D2 and non-JS language flow geometry is reused while chart content equals cold output", async () => {
  const sources = [...initial, file("calc.py", "def calc(x):\n    if x:\n        return 1\n    return 0\n", "python")];
  const cache = new IncrementalDocumentation();
  const project = verify(cache, sources);
  const cold = await buildFlowReport(project, () => false, sources, cache);
  assert.equal(cold.partial, false);
  assert.ok(cache.stats.layoutsCompiled > 0);
  assert.equal(cache.stats.flowsParsed, 1);
  const warm = IncrementalDocumentation.deserialize(cache.serialize());
  const current = await buildFlowReport(verify(warm, sources), () => false, sources, warm);
  assert.deepEqual(json(current), json(cold));
  assert.equal(warm.stats.layoutsCompiled, 0);
  assert.ok(warm.stats.layoutsReused > 0);
  assert.equal(warm.stats.flowsParsed, 0);
  assert.equal(warm.stats.flowsReused, 1);
});

test("large projects retain more than 2048 previously compiled layouts in a bounded cache", () => {
  const cache = new IncrementalDocumentation();
  const geometry = { positions: [{x:1,y:2}], routes: [] };
  for (let n = 0; n < 4000; n++) cache.setLayout("layout-" + n, geometry);
  const warm = IncrementalDocumentation.deserialize(cache.serialize());
  for (let n = 0; n < 4000; n++) assert.deepEqual(warm.getLayout("layout-" + n,1,0),geometry);
  assert.equal(warm.stats.layoutsReused,4000);
});

test("large repetitive cache payloads are stored compactly and preserve source and layout facts", () => {
  const cache = new IncrementalDocumentation();
  const geometry = { positions: Array.from({length:100},(_,i)=>({x:i,y:2*i})), routes: [] };
  for (let n = 0; n < 3000; n++) cache.setLayout("large-layout-" + n, geometry);
  verify(cache, initial);
  const serialized = cache.serialize()!;
  assert.ok(Buffer.byteLength(serialized) < 1024 * 1024);
  const warm = IncrementalDocumentation.deserialize(serialized);
  verify(warm, initial);
  assert.equal(warm.stats.reused,3);
  assert.deepEqual(warm.getLayout("large-layout-0",100,0),geometry);
});
