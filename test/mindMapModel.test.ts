import test from "node:test";
import assert from "node:assert/strict";
import { SourceAnalyzer } from "../src/analyzer/sourceAnalyzer";
import { buildLocalDocumentationModel, type LocalDocumentationModel } from "../src/services/localDocumentationModel";
import {
  buildLocalMindMap,
  MIND_MAP_LIMITS,
  type MindMapNode,
} from "../src/services/mindMapModel";
import type { WorkspaceFile } from "../src/types";

function fixture(files?: WorkspaceFile[]): LocalDocumentationModel {
  const source: WorkspaceFile[] = files ?? [
    { path: "src/index.ts", language: "typescript", content: 'import { run } from "./services/run";\nexport { run };\n' },
    { path: "src/services/run.ts", language: "typescript", content: '/** Runs the pipeline. */\nexport function run() { return 1; }\n' },
    { path: "src/config/settings.ts", language: "typescript", content: "export const defaults = {};\n" },
  ];
  return buildLocalDocumentationModel("Example", source, new SourceAnalyzer().analyzeProject(source));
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

test("empty projects produce an honest empty source map", () => {
  const model = fixture([]);
  const map = buildLocalMindMap(model);
  assert.equal(map.files.length, 0);
  assert.equal(map.local.nodeCount, 1);
  assert.equal(map.local.mappedFileCount, 0);
  assert.equal(map.local.omittedFileCount, 0);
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
