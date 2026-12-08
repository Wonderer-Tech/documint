import test from "node:test";
import assert from "node:assert/strict";
import { SourceAnalyzer } from "../src/analyzer/sourceAnalyzer";
import { buildLocalDocumentationDocument } from "../src/services/localDocumentationDocument";
import { buildLocalDocumentationCacheKey } from "../src/services/localDocumentationCache";
import { normalizeMindMapMode } from "../src/services/mindMapPolicy";
import { buildLocalMindMap } from "../src/services/mindMapModel";
import { renderMindMapMarkdown } from "../src/services/mindMapMarkdown";
import manifest from "../package.json";

const files = [{
  path: "src/start.ts",
  language: "typescript",
  content: 'import { store } from "./lib/store";\nexport function start() { return store(); }',
}, {
  path: "src/lib/store.ts",
  language: "typescript",
  content: "/** Persists source records. */\nexport function store() { return 1; }",
}];
const project = new SourceAnalyzer().analyzeProject(files);

test("mind map setting follows documentation mode by default and supports explicit opt-out", () => {
  assert.equal(normalizeMindMapMode(undefined), "auto");
  assert.equal(normalizeMindMapMode("invalid"), "auto");
  assert.equal(normalizeMindMapMode("local"), "local");
  assert.equal(normalizeMindMapMode("off"), "off");
  const setting = manifest.contributes.configuration.properties["documint.mindMapMode"];
  assert.equal(setting.default, "auto");
  assert.deepEqual(setting.enum, ["auto", "local", "off"]);
});

test("complete Local artifacts include a source map and readable outline without AI inputs", () => {
  const document = buildLocalDocumentationDocument("Fixture", files, project);
  assert.match(document.html, /id="documint-mind-map"/);
  assert.match(document.html, /href="#documint-mind-map"/);
  assert.match(document.markdown, /## Project Map/);
  assert.match(document.markdown, /No AI interpretation is used/);
  assert.match(document.markdown, /2 of 2 scanned files/);
  assert.doesNotMatch(document.markdown, /```(?:json|mind-map)/);
  assert.doesNotMatch(document.html, /<script[^>]+src="https?:/);
});

test("disabling mind maps removes both HTML and Markdown surfaces", () => {
  const document = buildLocalDocumentationDocument("Fixture", files, project, { mindMap: false });
  assert.doesNotMatch(document.html, /id="documint-mind-map"/);
  assert.doesNotMatch(document.markdown, /## Project Map/);
  assert.match(document.html, /data-documint-local-code-map/);
});

test("Local output cache invalidates when map visibility changes, with default equivalent to enabled", () => {
  const enabled = buildLocalDocumentationCacheKey("Fixture", files, { mindMap: true });
  assert.equal(buildLocalDocumentationCacheKey("Fixture", files), enabled);
  assert.notEqual(buildLocalDocumentationCacheKey("Fixture", files, { mindMap: false }), enabled);
});

test("Markdown map escapes source text and emits portable source references", () => {
  const document = buildLocalDocumentationDocument("<img src=x onerror=alert(1)>", files, project);
  const data = buildLocalMindMap(document.model);
  const markdown = renderMindMapMarkdown(data);
  assert.doesNotMatch(markdown, /<img/);
  assert.match(markdown, /&lt;img/);
  assert.match(markdown, /\]\(\.\.\/src\/lib\/store\.ts/);
  assert.match(markdown, /Persists source records/);
});

test("Markdown outline exposes bounded output instead of silently hiding nodes", () => {
  const many = Array.from({ length: 70 }, (_, index) => ({
    path: `src/group/file${index}.ts`, language: "typescript", content: "export const value = 1;",
  }));
  const document = buildLocalDocumentationDocument("Large", many, new SourceAnalyzer().analyzeProject(many));
  assert.match(document.markdown, /This compact outline shows 48 of/);
  assert.match(document.markdown, /70 of 70 scanned files/);
});
