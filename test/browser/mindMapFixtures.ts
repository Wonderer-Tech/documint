import { mkdirSync, writeFileSync } from "node:fs";
import { SourceAnalyzer } from "../../src/analyzer/sourceAnalyzer";
import { buildLocalDocumentationDocument } from "../../src/services/localDocumentationDocument";
import { buildLocalDocumentationModel } from "../../src/services/localDocumentationModel";
import { buildLocalMindMap, validateAiMindMap } from "../../src/services/mindMapModel";
import { generateHtmlTemplate } from "../../src/services/htmlTemplate";
import { sanitizeHtml } from "../../src/services/outputSanitizerCore";
import { hardenGeneratedHtmlForOffline } from "../../src/services/htmlOfflineHardening";
import { buildSidebarHtml } from "../../src/views/sidebarTemplate";
import type { WorkspaceFile } from "../../src/types";

const output = "test-results/mind-map-browser";
mkdirSync(output, { recursive: true });
const files: WorkspaceFile[] = [
  { path: "src/main.ts", language: "typescript", content: 'import { generate } from "./documents/generate";\nexport function start() { return generate(); }' },
  { path: "src/documents/generate.ts", language: "typescript", content: '/** Generates documentation from the scanned project. */\nimport { scan } from "../scanner/scan";\nimport { createProvider } from "../providers/factory";\nexport function generate() { return [scan(), createProvider()]; }' },
  { path: "src/documents/render.ts", language: "typescript", content: '/** Renders documentation for offline reading. */\nexport function render() { return "report"; }' },
  { path: "src/scanner/scan.ts", language: "typescript", content: '/** Collects selected source files. */\nexport function scan() { return []; }' },
  { path: "src/scanner/analyze.ts", language: "typescript", content: '/** Extracts declarations and import relationships. */\nexport function analyze() { return []; }' },
  { path: "src/providers/factory.ts", language: "typescript", content: '/** Selects the configured documentation provider. */\nimport { readKey } from "../security/credentials";\nexport function createProvider() { return readKey(); }' },
  { path: "src/providers/local.ts", language: "typescript", content: '/** Connects to a local model server. */\nexport function localProvider() { return "local"; }' },
  { path: "src/security/credentials.ts", language: "typescript", content: '/** Reads credentials from secret storage. */\nexport function readKey() { return ""; }' },
  { path: "src/maps/layout.ts", language: "typescript", content: '/** Positions nodes in the map. */\nexport function layout() { return []; }' },
  { path: "src/maps/export.ts", language: "typescript", content: '/** Exports diagrams as images. */\nexport function exportImage() { return null; }' },
  { path: "src/(notes)/[draft] <tag>.ts", language: "typescript", content: 'export const escaped = "literal text";' },
  { path: "package.json", language: "json", content: JSON.stringify({ name: "atlas-docs", scripts: { build: "tsc", test: "node --test" } }) },
];
const analyzer = new SourceAnalyzer();
const project = analyzer.analyzeProject(files);
const model = buildLocalDocumentationModel("Atlas Documentation", files, project);
const sourceMap = buildLocalMindMap(model);
function source(path: string, symbol?: string) {
  const file = model.files.find((candidate) => candidate.path === path)!;
  const declaration = symbol ? file.symbols.find((candidate) => candidate.name === symbol)! : undefined;
  return { path, ...(declaration ? { symbol: declaration.name, line: declaration.line } : {}) };
}
function leaf(label: string, path: string, symbol?: string) {
  return { label, sources: [source(path, symbol)], children: [] };
}
const ai = validateAiMindMap({ root: {
  label: "Atlas Documentation",
  description: "An interpretation of how this source supports generating and exploring documentation.",
  sources: [],
  children: [
    { label: "Discover source", description: "Collect files and extract their declarations.", sources: [], children: [
      leaf("Workspace scanning", "src/scanner/scan.ts", "scan"),
      leaf("Source analysis", "src/scanner/analyze.ts", "analyze"),
    ] },
    { label: "Generate explanations", description: "Coordinate documentation and the selected provider.", sources: [], children: [
      leaf("Generation pipeline", "src/documents/generate.ts", "generate"),
      leaf("Provider selection", "src/providers/factory.ts", "createProvider"),
      leaf("Local models", "src/providers/local.ts", "localProvider"),
    ] },
    { label: "Explore and share", sources: [], children: [
      leaf("Offline reports", "src/documents/render.ts", "render"),
      leaf("Map layout", "src/maps/layout.ts", "layout"),
      leaf("Image exports", "src/maps/export.ts", "exportImage"),
    ] },
    { label: "Project foundations", sources: [], children: [
      leaf("Entry point", "src/main.ts", "start"),
      leaf("Credential storage", "src/security/credentials.ts", "readKey"),
      leaf("Build and test", "package.json"),
      leaf("Literal source labels", "src/(notes)/[draft] <tag>.ts", "escaped"),
    ] },
  ],
} }, model);

function emit(name: string, html: string) {
  writeFileSync(`${output}/${name}.html`, hardenGeneratedHtmlForOffline(sanitizeHtml(html)));
}
const local = buildLocalDocumentationDocument(model.projectName, files, project);
emit("local", local.html);
const contentHtml = model.files.map((file, index) => `<h1 id="source-file-${index}" data-documint-file-path="${file.path.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;")}">Source file ${index}</h1>`).join("\n");
const template = { title: "Atlas — Mind Map", projectName: model.projectName, tocHtml: "", contentHtml, fileCount: files.length, generationDate: "2026-12-04T00:00:00Z", externalAssets: false };
emit("ai", generateHtmlTemplate({ ...template, mindMap: { ...sourceMap, ai } }));
emit("fallback", generateHtmlTemplate({ ...template, mindMap: { ...sourceMap, notice: "AI enrichment was unavailable. The source map is ready to explore." } }));
emit("empty", generateHtmlTemplate({ ...template, fileCount: 0, contentHtml: "", mindMap: buildLocalMindMap(buildLocalDocumentationModel("Empty project", [], analyzer.analyzeProject([]))) }));
const hostileMap = buildLocalMindMap(model);
hostileMap.local.root.label = '</script><img src=x onerror="window.mindMapInjected=true">';
hostileMap.local.root.description = '<svg onload="window.mindMapInjected=true"> & text';
emit("hostile", generateHtmlTemplate({ ...template, mindMap: hostileMap }));
const largeFiles = Array.from({ length: 700 }, (_, index) => ({ path: `src/module${index % 14}/file${index}.ts`, language: "typescript", content: `export const value${index} = ${index};` }));
const largeModel = buildLocalDocumentationModel("Large source map", largeFiles, analyzer.analyzeProject(largeFiles));
emit("large", generateHtmlTemplate({ ...template, fileCount: largeFiles.length, contentHtml: "", mindMap: buildLocalMindMap(largeModel) }));
writeFileSync(`${output}/sidebar.html`, buildSidebarHtml({ nonce: "mind-map-browser-fixture", cspSource: "'self'" }));
writeFileSync(`${output}/fixtures.json`, JSON.stringify({ files: files.length, aiNodes: ai.nodeCount, localNodes: sourceMap.local.nodeCount }, null, 2));
