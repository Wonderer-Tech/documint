import test from "node:test";
import assert from "node:assert/strict";
import { SourceAnalyzer } from "../src/analyzer/sourceAnalyzer";
import { buildLocalDocumentationModel, type LocalDocumentationModel } from "../src/services/localDocumentationModel";
import {
  buildLocalMindMap,
  MIND_MAP_LIMITS,
  parseAiMindMapResponse,
  validateAiMindMap,
  type MindMapNode,
} from "../src/services/mindMapModel";
import { buildMindMapPrompt } from "../src/services/mindMapPrompt";
import type { WorkspaceFile } from "../src/types";

function fixture(files?: WorkspaceFile[]): LocalDocumentationModel {
  const source: WorkspaceFile[] = files ?? [
    { path: "src/index.ts", language: "typescript", content: 'import { run } from "./services/run";\nexport { run };\n' },
    { path: "src/services/run.ts", language: "typescript", content: '/** Runs the pipeline. */\nexport function run() { return 1; }\n' },
    { path: "src/config/settings.ts", language: "typescript", content: "export const defaults = {};\n" },
  ];
  return buildLocalDocumentationModel("Example", source, new SourceAnalyzer().analyzeProject(source));
}

function wire(reference: Record<string, unknown> = { path: "src/services/run.ts", symbol: "run", line: 2 }): any {
  return {
    root: {
      label: "Example",
      sources: [],
      children: [{ label: "Run pipeline", description: "Coordinates the available pipeline entry.", sources: [reference], children: [] }],
    },
  };
}

function allNodes(root: MindMapNode): MindMapNode[] {
  return [root, ...root.children.flatMap(allNodes)];
}

test("local mind map derives structural branches and complete file evidence without semantic guesses", () => {
  const model = fixture();
  const map = buildLocalMindMap(model);
  assert.equal(map.local.mappedFileCount, 3);
  assert.equal(map.local.omittedFileCount, 0);
  assert.equal(map.ai, undefined);
  assert.deepEqual(map.local.root.children.map((node) => node.label), ["src", "src/config", "src/services"]);
  const runNode = allNodes(map.local.root).find((node) => node.sources.some((source) => source.path === "src/services/run.ts"));
  assert.equal(runNode?.description, "Runs the pipeline.");
  const settings = allNodes(map.local.root).find((node) => node.sources.some((source) => source.path === "src/config/settings.ts"));
  assert.equal(settings?.description, undefined);
  assert.equal(map.local.nodeCount, allNodes(map.local.root).length);
  assert.ok(allNodes(map.local.root).every((node) => node.provenance === "source"));
  const evidence = map.files.find((file) => file.path === "src/services/run.ts")!;
  assert.deepEqual(evidence.usedBy, ["src/index.ts"]);
  assert.equal(evidence.description?.source, "declaration-comment");
  assert.ok(evidence.symbols.some((symbol) => symbol.name === "run" && symbol.line === 2));
});

test("local mind map is deterministic under input reordering and does not mutate the canonical model", () => {
  const model = fixture();
  const original = structuredClone(model);
  const reversed = { ...model, files: [...model.files].reverse(), modules: [...model.modules].reverse() };
  assert.deepEqual(buildLocalMindMap(model), buildLocalMindMap(reversed));
  assert.deepEqual(model, original);
});

test("bounded source canvas fairly represents modules and retains omitted file evidence", () => {
  const model = fixture();
  const exemplar = model.files[0];
  model.files = Array.from({ length: 1200 }, (_, index) => ({
    ...exemplar,
    path: `src/${index < 1000 ? "large" : "small"}/file-${String(index).padStart(4, "0")}.ts`,
    module: index < 1000 ? "src/large" : "src/small",
    entryPoint: false,
    uses: [],
    usedBy: [],
  }));
  model.modules = [];
  const map = buildLocalMindMap(model);
  assert.ok(map.local.nodeCount <= MIND_MAP_LIMITS.localNodes && map.local.nodeCount >= MIND_MAP_LIMITS.localNodes - 2);
  assert.equal(map.local.nodeCount, allNodes(map.local.root).length);
  assert.equal(map.local.mappedFileCount + map.local.omittedFileCount, 1200);
  assert.equal(map.files.length, 1200);
  const small = map.local.root.children.find((node) => node.label === "src/small")!;
  assert.equal(allNodes(small).filter(node => node.kind === "file").length, 200);
  assert.ok(small.children.every(node => node.children.length <= 24));
  assert.match(map.notice!, /complete source index/);
});

test("source map also bounds pathological projects containing a module per file", () => {
  const model = fixture();
  model.files = Array.from({ length: 1000 }, (_, index) => ({
    ...model.files[0], path: `packages/p${index}/index.ts`, module: `packages/p${index}`, entryPoint: false,
  }));
  const map = buildLocalMindMap(model);
  assert.ok(map.local.nodeCount <= MIND_MAP_LIMITS.localNodes);
  assert.equal(map.local.mappedFileCount + map.local.omittedFileCount, 1000);
  assert.ok(map.local.root.children.every((node) => node.children.length > 0));
  assert.ok(map.local.root.children.length <= 24);
  assert.equal(map.local.nodeCount, allNodes(map.local.root).length);
});

test("source-derived markup-like prose remains plain data in the model", () => {
  const model = fixture();
  model.projectName = '</script><script>alert("x")</script>';
  model.files[0].description = { text: '<img src=x onerror="alert(1)">', source: "readme" };
  const map = buildLocalMindMap(model);
  assert.equal(map.projectName, model.projectName);
  assert.equal(map.files[0].description?.text, model.files[0].description.text);
  assert.equal(map.local.root.label, model.projectName);
});

test("AI validation resolves actual file and symbol evidence while deriving trusted counts and provenance", () => {
  const model = fixture();
  const raw = wire();
  raw.root.id = "forged-id";
  raw.root.provenance = "source";
  raw.nodeCount = 100000;
  raw.root.children[0].sources.push({ path: "src/services/run.ts", symbol: "run" });
  const result = validateAiMindMap(raw, model);
  assert.equal(result.nodeCount, 2);
  assert.equal(result.mappedFileCount, 1);
  assert.equal(result.omittedFileCount, 2);
  assert.equal(result.root.id, "ai-0");
  assert.equal(result.root.provenance, "ai");
  assert.deepEqual(result.root.children[0].sources, [{ path: "src/services/run.ts", symbol: "run", line: 2 }]);
  assert.deepEqual(validateAiMindMap(result, model), result, "a cached tree must be revalidated without trusting its metadata");
});

test("AI validation rejects invented files, unsafe paths, and mismatched symbols or lines", () => {
  const model = fixture();
  for (const source of [
    { path: "src/invented.ts" },
    { path: "../src/services/run.ts" },
    { path: "/src/services/run.ts" },
    { path: "https://example.com/run.ts" },
    { path: "src\\services\\run.ts" },
    { path: "src/services/run.ts", symbol: "invented" },
    { path: "src/services/run.ts", symbol: "run", line: 1 },
    { path: "src/services/run.ts", line: 9999 },
    { path: "src/services/run.ts", line: 0 },
    { path: "src/services/run.ts", line: 1.5 },
  ]) assert.throws(() => validateAiMindMap(wire(source), model));
});

test("AI references disambiguate duplicate symbol names using their actual declaration lines", () => {
  const model = fixture();
  const file = model.files.find((entry) => entry.path === "src/services/run.ts")!;
  file.lineCount = 30;
  file.symbols.push({ ...file.symbols.find((symbol) => symbol.name === "run")!, line: 20 });
  assert.throws(() => validateAiMindMap(wire({ path: file.path, symbol: "run" }), model), /ambiguous/);
  const valid = validateAiMindMap(wire({ path: file.path, symbol: "run", line: 20 }), model);
  assert.equal(valid.root.children[0].sources[0].line, 20);
});

test("AI validation accepts exact unusual source paths without inventing URL links", () => {
  const model = fixture([{ path: "src/app/(private)/[slug]/hello world#1.ts", language: "typescript", content: "export const greeting = 1;" }]);
  const raw = wire({ path: model.files[0].path });
  assert.equal(validateAiMindMap(raw, model).root.children[0].sources[0].path, model.files[0].path);
  raw.root.children[0].sources[0].href = "javascript:alert(1)";
  assert.throws(() => validateAiMindMap(raw, model), /unsupported property/);
});

test("AI validation rejects empty, oversized, cyclic, deeply nested, and unsupported node shapes", () => {
  const model = fixture();
  const empty = wire();
  empty.root.children[0].sources = [];
  assert.throws(() => validateAiMindMap(empty, model), /source evidence/);
  assert.throws(() => validateAiMindMap({}, model));
  assert.throws(() => validateAiMindMap({ root: { label: "Example", sources: [{ path: model.files[0].path }], children: [] } }, model), /branch/);
  const longLabel = wire();
  longLabel.root.label = "a".repeat(MIND_MAP_LIMITS.labelCharacters + 1);
  assert.throws(() => validateAiMindMap(longLabel, model), /label/);
  const manyNodes = wire();
  manyNodes.root.children = Array.from({ length: 120 }, () => structuredClone(wire().root.children[0]));
  assert.throws(() => validateAiMindMap(manyNodes, model), /120 nodes/);
  const manySources = wire();
  manySources.root.children[0].sources = Array.from({ length: 25 }, () => ({ path: model.files[0].path }));
  assert.throws(() => validateAiMindMap(manySources, model), /24 references/);
  const deep = wire();
  for (let i = 0; i < 8; i++) deep.root = { label: "Nested", sources: [], children: [deep.root] };
  assert.throws(() => validateAiMindMap(deep, model), /levels/);
  const cycle = wire();
  cycle.root.children.push(cycle.root);
  assert.throws(() => validateAiMindMap(cycle, model), /cycle/);
  const prototypeKey = JSON.parse(JSON.stringify(wire()).replace('"label":"Example"', '"label":"Example","__proto__":{"polluted":true}'));
  assert.throws(() => validateAiMindMap(prototypeKey, model), /unsupported property/);
  const accessor = wire();
  Object.defineProperty(accessor.root, "label", { get() { throw new Error("getter executed"); } });
  assert.throws(() => validateAiMindMap(accessor, model), /accessors/);
});

test("AI response parser accepts complete JSON or one JSON fence and rejects prose or partial responses", () => {
  const model = fixture();
  const json = JSON.stringify(wire());
  assert.deepEqual(parseAiMindMapResponse(json, model), parseAiMindMapResponse("\n```json\n" + json + "\n```\n", model));
  for (const text of ["", "Here is your map: " + json, json.slice(0, -1), json + json, "x".repeat(250_001)]) {
    assert.throws(() => parseAiMindMapResponse(text, model));
  }
});

test("mind map prompts contain bounded source metadata instead of raw source bodies or signatures", () => {
  const model = fixture([{ path: "src/index.ts", language: "typescript", content: 'const privateToken = "do-not-transmit-this-literal";\nexport function run(password = "also-private") { return privateToken; }' }]);
  const prompt = buildMindMapPrompt(model);
  assert.ok(prompt.userPrompt.includes('"name":"run"'));
  assert.ok(!prompt.userPrompt.includes("do-not-transmit-this-literal"));
  assert.ok(!prompt.userPrompt.includes("also-private"));
  assert.ok(!prompt.userPrompt.includes("signature"));
  assert.match(prompt.systemPrompt, /untrusted DATA/);
  const payload = JSON.parse(prompt.userPrompt.slice(prompt.userPrompt.indexOf("\n") + 1));
  assert.equal(payload.totalFiles, 1);
  assert.equal(payload.suppliedFiles, 1);
  assert.equal(payload.omittedFiles, 0);
});

test("mind map prompt sampling is deterministic, module-balanced, and honors its combined character budget", () => {
  const model = fixture();
  const template = model.files[0];
  model.files = Array.from({ length: 500 }, (_, index) => ({
    ...template,
    path: `src/module-${index % 5}/file-${index}.ts`,
    module: `src/module-${index % 5}`,
    entryPoint: index === 12,
    description: { text: "Source description ".repeat(80), source: "readme" as const },
  }));
  for (const limit of [3500, 5000, 12_000, 48_000]) {
    const prompt = buildMindMapPrompt(model, limit);
    assert.ok(prompt.systemPrompt.length + prompt.userPrompt.length <= limit);
    assert.deepEqual(prompt, buildMindMapPrompt({ ...model, files: [...model.files].reverse() }, limit));
    const payload = JSON.parse(prompt.userPrompt.slice(prompt.userPrompt.indexOf("\n") + 1));
    assert.equal(payload.suppliedFiles + payload.omittedFiles, 500);
    if (limit >= 12_000) assert.equal(new Set(payload.files.map((file: any) => file.module)).size, 5);
  }
  for (const limit of [0, -1, NaN, Infinity, 100]) assert.throws(() => buildMindMapPrompt(model, limit));
});

test("empty projects produce an honest empty source map and cannot trigger an evidence-free AI prompt", () => {
  const model = fixture([]);
  const map = buildLocalMindMap(model);
  assert.equal(map.files.length, 0);
  assert.equal(map.local.nodeCount, 1);
  assert.equal(map.local.mappedFileCount, 0);
  assert.equal(map.local.omittedFileCount, 0);
  assert.throws(() => buildMindMapPrompt(model), /No scanned source/);
});

test("prompt sampling preserves small modules alongside one disproportionately large module", () => {
  const model = fixture();
  const exemplar = model.files[0];
  model.files = Array.from({ length: 10_000 }, (_, index) => ({
    ...exemplar,
    path: `src/large/file-${index}.ts`,
    module: "src/large",
    entryPoint: false,
    symbols: [],
    uses: [],
    usedBy: [],
  }));
  model.files.push(...Array.from({ length: 40 }, (_, index) => ({
    ...exemplar,
    path: `packages/small-${index}/index.ts`,
    module: `packages/small-${index}`,
    entryPoint: false,
    symbols: [],
    uses: [],
    usedBy: [],
  })));
  const prompt = buildMindMapPrompt(model, 48_000);
  const payload = JSON.parse(prompt.userPrompt.slice(prompt.userPrompt.indexOf("\n") + 1));
  assert.ok(payload.suppliedFiles <= 180);
  assert.equal(new Set(payload.files.map((file: any) => file.module)).size, 41);
  assert.equal(payload.suppliedFiles + payload.omittedFiles, 10_040);
  assert.ok(prompt.systemPrompt.length + prompt.userPrompt.length <= 48_000);
});

test("generic web page files show meaningful route labels without replacing source paths", () => {
  const model = fixture([
    { path: "src/app/page.jsx", language: "javascript", content: "export default function Home() { return null; }" },
    { path: "src/app/(shop)/products/[id]/page.tsx", language: "typescript", content: "export default function Product() { return null; }" },
    { path: "pages/about-us.jsx", language: "javascript", content: "export default function About() { return null; }" },
  ]);
  const map = buildLocalMindMap(model);
  const leaves = allNodes(map.local.root).filter(node => node.kind === "file");
  assert.equal(leaves.find(node => node.sources[0].path === "src/app/page.jsx")?.label, "Home");
  assert.equal(leaves.find(node => node.sources[0].path === "src/app/(shop)/products/[id]/page.tsx")?.label, "Products / ID");
  assert.equal(leaves.find(node => node.sources[0].path === "pages/about-us.jsx")?.label, "About Us");
});

test("AI generic page labels are repaired from verified single-file references", () => {
  const model = fixture([{ path: "src/app/(marketing)/contact-us/page.jsx", language: "javascript", content: "export default function Contact() { return null; }" }]);
  const tree = validateAiMindMap({ root: { label: "Site", sources: [], children: [
    { label: "page.jsx", sources: [{ path: model.files[0].path }], children: [] },
    { label: "Contact workflow", sources: [{ path: model.files[0].path }], children: [] },
  ] } }, model);
  assert.equal(tree.root.children[0].label, "Contact Us");
  assert.equal(tree.root.children[1].label, "Contact workflow");
  assert.equal(tree.root.children[0].sources[0].path, "src/app/(marketing)/contact-us/page.jsx");
});
