import { buildFlowReport } from "../src/services/d2Flows";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as crypto from "node:crypto";
import * as path from "node:path";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { marked } from "marked";
import { SourceAnalyzer } from "../src/analyzer/sourceAnalyzer";
import { DocumentationError, type WorkspaceFile } from "../src/types";
import { generateHtmlTemplate } from "../src/services/htmlTemplate";
import { buildLocalDocumentationModel } from "../src/services/localDocumentationModel";
import { buildLocalDocumentationDocument } from "../src/services/localDocumentationDocument";
import * as localCache from "../src/services/localDocumentationCache";
import { renderMindMapMarkdown } from "../src/services/mindMapMarkdown";
import { normalizeMindMapMode } from "../src/services/mindMapPolicy";
import { escapeRawHtmlOutsideMarkdownCode, escapeMarkdownPlainText } from "../src/services/markdownEscaping";
import { renderLocalFileDocumentationFromModel } from "../src/services/localFileDocumentation";
import { renderLocalProjectDocumentationFromModel } from "../src/services/localProjectDocumentation";
import * as hybridLocalAi from "../src/services/hybridLocalAi";
import { sanitizeRenderedMarkdownUrls } from "../src/services/htmlMarkdownSafety";
import { hardenGeneratedHtmlForOffline } from "../src/services/htmlOfflineHardening";
import { sanitizeMarkdown } from "../src/services/outputSanitizerCore";
import { GENERATION_PROMPT_SCHEMA_VERSION } from "../src/services/generationCacheIdentity";
import { getLocalPresetDefinition } from "../src/providers/localProviderPolicy";
import { buildLocalCodeMapData } from "../src/services/localCodeMapData";
import { renderLocalArchitectureDocumentationFromModel } from "../src/services/localArchitectureDocumentation";
import { buildLocalMindMap, type MindMapData } from "../src/services/mindMapModel";

const files: WorkspaceFile[] = [
  { path: "src/main.ts", language: "typescript", content: 'import { store } from "./lib/store";\nexport function start() { return store(); }\n' },
  { path: "src/lib/store.ts", language: "typescript", content: "/** Stores source records. */\nexport function store() { return 1; }\n" },
];
const workspace = { name: "Runtime Fixture", uri: { fsPath: "/project", path: "/project", scheme: "file" } };
const outputDirectory = "/project/documint/";

// Execute the real runtime modules with explicit VS Code/provider boundaries.
// The pure analyzer, map generation, rendering, source validation and cache
// functions remain the production implementations.
const compiledModules = new Map<string, string>();
function runtimeModule(filename: string, dependencies: Record<string, unknown>): Record<string, any> {
  let compiled = compiledModules.get(filename);
  if (!compiled) {
    compiled = transformSync(readFileSync(filename, "utf8"), {
      loader: "ts", format: "cjs", target: "es2020", sourcefile: filename,
      tsconfigRaw: { compilerOptions: { useDefineForClassFields: false } },
    }).code;
    compiledModules.set(filename, compiled);
  }
  const module = { exports: {} as Record<string, any> };
  runInNewContext(compiled, {
    module, exports: module.exports, Buffer, Error, console, setTimeout, clearTimeout,
    require(id: string) {
      if (!(id in dependencies)) throw new Error(`Unexpected runtime dependency: ${id}`);
      return dependencies[id];
    },
  }, { filename });
  return module.exports;
}

function boundary() {
  const storage = new Map<string, Buffer>();
  const writes: string[] = [];
  const settings: Record<string, unknown> = {
    model: "test-model", temperature: 0.2, maxTokens: 4000,
    customApiEndpoint: "http://127.0.0.1:4567/v1/chat/completions",
    mindMapMode: "auto", concurrentRequests: 1, rateLimitDelay: 0,
  };
  const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) };
  const uri = (value: string) => ({ fsPath: value, path: value, scheme: "file" });
  const vscode = {
    Uri: {
      joinPath: (base: { fsPath: string }, ...parts: string[]) => uri(path.posix.join(base.fsPath, ...parts)),
      file: uri,
    },
    workspace: {
      fs: {
        async createDirectory() {},
        async stat(target: { fsPath: string }) {
          const value = storage.get(target.fsPath);
          if (!value) throw new Error("File not found");
          return { size: value.byteLength, type: 1 };
        },
        async readFile(target: { fsPath: string }) {
          const value = storage.get(target.fsPath);
          if (!value) throw new Error("File not found");
          return value;
        },
        async writeFile(target: { fsPath: string }, value: Uint8Array) {
          writes.push(target.fsPath);
          storage.set(target.fsPath, Buffer.from(value));
        },
      },
    },
  };
  class WorkspaceScanner {
    async scanWorkspace() { return files; }
  }
  const dependencies: Record<string, unknown> = {
    vscode,
    crypto,
    path,
    marked: { marked },
    "../config/configuration": { getDocuMintConfiguration: () => ({ get: (key: string) => settings[key] }) },
    "../scanner/workspaceScanner": { WorkspaceScanner },
    "../analyzer/sourceAnalyzer": { SourceAnalyzer },
    "../types": { DocumentationError },
    "../outputDirectory": { DOCUMINT_OUTPUT_DIRECTORY: "documint" },
    "./d2Flows": { buildFlowReport },
    "./htmlTemplate": { generateHtmlTemplate },
    "./localDocumentationModel": { buildLocalDocumentationModel },
    "./localDocumentationDocument": { buildLocalDocumentationDocument },
    "./localDocumentationCache": localCache,
    "./generationCacheIdentity": { GENERATION_PROMPT_SCHEMA_VERSION },
    "./markdownEscaping": { escapeRawHtmlOutsideMarkdownCode, escapeMarkdownPlainText },
    "./localFileDocumentation": { renderLocalFileDocumentationFromModel },
    "./localProjectDocumentation": { renderLocalProjectDocumentationFromModel },
    "./hybridLocalAi": hybridLocalAi,
    "./htmlMarkdownSafety": { sanitizeRenderedMarkdownUrls },
    "./mindMapModel": { buildLocalMindMap },
    "./localCodeMapData": { buildLocalCodeMapData },
    "./localArchitectureDocumentation": { renderLocalArchitectureDocumentationFromModel },
    "./mindMapMarkdown": { renderMindMapMarkdown },
    "./mindMapPolicy": { normalizeMindMapMode },
    "../providers/localProviderPolicy": { getLocalPresetDefinition },
    "./htmlOfflineHardening": { hardenGeneratedHtmlForOffline },
    "./outputSanitizerCore": { sanitizeMarkdown },
    // The AI constructor/legacy documentation preparation are intentionally
    // outside these integration cases; actual map orchestration is not stubbed.
    "./documentationValidator": {},
  };
  dependencies["./projectInputs"] = runtimeModule("src/services/projectInputs.ts", dependencies);
  dependencies["./outputSanitizer"] = runtimeModule("src/services/outputSanitizer.ts", dependencies);
  return { storage, writes, settings, token, dependencies };
}

function aiRuntime() {
  const state = boundary();
  const rawCalls: Array<Record<string, any>> = [];
  const selectedProviders: string[] = [];
  const provider = {
    name: "custom", isLocal: true,
    getMaxContextWindow: () => 8192,
    getTokenCount: (text: string) => Math.ceil(text.length / 4),
    async generateMarkdownFromPrompt(params: Record<string, any>) {
      rawCalls.push(params);
      throw new Error("Project Map must not call the provider");
    },
  };
  state.dependencies["../providers/providerFactory"] = {
    ProviderFactory: {
      resolveProviderName: (name: string) => name,
      create(name: string) { selectedProviders.push(name); return provider; },
    },
  };
  const exports = runtimeModule("src/services/docGeneratorBase.ts", state.dependencies);
  const generator = Object.create(exports.DocGeneratorService.prototype);
  generator.context = {};
  generator.scanner = { scanWorkspace: async () => files };
  generator.sourceAnalyzer = new SourceAnalyzer();
  generator.setCancellationToken(state.token);
  // Keep existing project/file AI requests out of these map-focused scenarios.
  generator.prepareFileDocumentationTasks = () => [];
  generator.ensureDocumentationAssets = async () => ({});
  generator.generateAiFileDocumentationSections = async () => {
    return files.map((file) => generator.formatFileDocumentationSection(file, "## Overview\n\nSource documentation."));
  };
  generator.saveDocumentationCache = async () => {};
  const run = (mode: "auto" | "local" | "off" = "auto") => generator.generateDocumentation(workspace, {
    provider: "custom", model: "test-model", contextWindow: 8192, outputFormat: "both", mindMapMode: mode,
  });
  return {
    ...state, rawCalls, selectedProviders, run,
  };
}

function mapFromHtml(storage: Map<string, Buffer>): MindMapData | undefined {
  const html = storage.get(outputDirectory + "documentation.html")?.toString("utf8") ?? "";
  const payload = /<script\b[^>]*id="dm-mindmap-data"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1];
  return payload ? JSON.parse(payload) : undefined;
}

test("AI and Local generate identical visual payloads without map inference, including on a warm run", async () => {
  const runtime = aiRuntime();
  const legacyCache = outputDirectory + ".documint-mind-map-cache.json";
  runtime.storage.set(legacyCache, Buffer.from("old AI map cache"));
  const paths = await runtime.run();
  const project = new SourceAnalyzer().analyzeProject(files);
  const local = buildLocalDocumentationDocument(workspace.name, files, project, { flows: await buildFlowReport(project) });
  const html = runtime.storage.get(paths.html)!.toString("utf8");
  const localMapStorage = new Map([[paths.html, Buffer.from(local.html)]]);
  assert.deepEqual(mapFromHtml(runtime.storage), mapFromHtml(localMapStorage));
  function architecturePayload(report: string) {
    const payload = /dataNode.textContent = (.+);$/.exec(report.split("\n").find(line => line.includes("dataNode.textContent = ")) ?? "")?.[1];
    assert.ok(payload);
    return JSON.parse(JSON.parse(payload));
  }
  assert.deepEqual(architecturePayload(html), architecturePayload(local.html));
  const flowData = (value: string) => /id="df-data">(.+?)<\/script>/.exec(value)?.[1];
  assert.ok(flowData(html));
  assert.equal(flowData(html), flowData(local.html));
  assert.ok(JSON.parse(flowData(html)!).impact.files.length > 0);
  assert.ok(JSON.parse(flowData(html)!).impact.functions.length > 0);
  assert.ok(JSON.parse(flowData(html)!).charts.some((chart: { group: string }) => chart.group === "Data flow"));
  assert.ok(JSON.parse(flowData(html)!).charts.some((chart: { group: string }) => chart.group === "Feature journey"));
  const calls = JSON.parse(flowData(html)!).charts.filter((chart: { group: string }) => chart.group === "Calls");
  assert.ok(calls.some((chart: { nodes: { label: string; path: string }[] }) =>
    chart.nodes[0].label === "start" && chart.nodes.some(node => node.path === "src/lib/store.ts")));
  assert.doesNotMatch(html, /<script[^>]+src="https?:/);
  assert.doesNotMatch(html, /data-mm-view=/);
  assert.match(runtime.storage.get(paths.markdown)!.toString("utf8"), /## Project Map/);
  await runtime.run();
  assert.equal(runtime.rawCalls.length, 0);
  assert.equal(runtime.storage.get(legacyCache)?.toString(), "old AI map cache");
  assert.ok(!runtime.writes.includes(legacyCache));
});

test("AI documentation source-only and disabled map modes do not call the raw map provider", async () => {
  for (const mode of ["local", "off"] as const) {
    const runtime = aiRuntime();
    await runtime.run(mode);
    assert.equal(runtime.rawCalls.length, 0);
    assert.equal(runtime.storage.has(outputDirectory + ".documint-mind-map-cache.json"), false);
    const map = mapFromHtml(runtime.storage);
    const markdown = runtime.storage.get(outputDirectory + "documentation.md")!.toString("utf8");
    if (mode === "local") {
      assert.equal(map?.local.mappedFileCount, 2);
      assert.match(markdown, /No AI interpretation is used/);
    } else {
      assert.equal(map, undefined);
      assert.doesNotMatch(markdown, /## Project Map/);
      const html = runtime.storage.get(outputDirectory + "documentation.html")!.toString("utf8");
      assert.match(html, /<a[^>]+data-documint-file-path="src\/lib\/store.ts"/);
      assert.match(html, /data-documint-local-code-map/);
    }
  }
});

test("Local generator honors configured map visibility and invalidates then reuses actual output caches", async () => {
  const state = boundary();
  const exports = runtimeModule("src/services/localDocumentationGenerator.ts", state.dependencies);
  const generator = new exports.LocalDocumentationGenerator();
  generator.setCancellationToken(state.token);
  await generator.generateDocumentation(workspace, { outputFormat: "both" });
  assert.equal(mapFromHtml(state.storage)?.local.mappedFileCount, 2);
  const cachePath = outputDirectory + localCache.LOCAL_DOCUMENTATION_CACHE_FILE;
  const initial = localCache.parseLocalDocumentationCacheManifest(state.storage.get(cachePath)!.toString("utf8"))!;
  state.settings.mindMapMode = "off";
  await generator.generateDocumentation(workspace, { outputFormat: "both" });
  assert.equal(mapFromHtml(state.storage), undefined);
  const disabled = localCache.parseLocalDocumentationCacheManifest(state.storage.get(cachePath)!.toString("utf8"))!;
  assert.notEqual(initial.key, disabled.key);
  const writesBeforeHit = state.writes.length;
  await generator.generateDocumentation(workspace, { outputFormat: "both" });
  assert.equal(state.writes.length, writesBeforeHit, "unchanged Local outputs should be reused without rewriting reports");
  await generator.generateDocumentation(workspace, { outputFormat: "both", mindMapMode: "auto" });
  assert.equal(mapFromHtml(state.storage)?.local.mappedFileCount, 2, "explicit run visibility must override the disabled setting");
  assert.equal(state.storage.has(outputDirectory + ".documint-mind-map-cache.json"), false);
});

for (const providerName of ["ollama", "openai"] as const) {
test(`${providerName} run uses CPU overview, preserves every file, retries only missing semantics and caches successful sections`, async () => {
  const state = boundary();
  const inputFiles: WorkspaceFile[] = [...files,
    { path: "config.json", language: "json", content: '{"enabled":true}' },
    { path: "types.ts", language: "typescript", content: 'export interface A {} export type B = A;' },
  ];
  const calls: Array<{ userPrompt: string; maxTokens: number }> = [];
  const progress: string[] = [];
  const runtime = {
    provider: "ollama", model: "test-model", requestModel: "test-model",
    contextWindow: 16384, maxOutputTokens: 16384, concurrency: 1,
    timeoutMs: 0, transport: "ollama", thinking: false, temperature: 0.2, fingerprint: "fixture-runtime",
  };
  const provider = {
    name: providerName, isLocal: providerName === "ollama",
    async prepareLocalRuntime() { return runtime; },
    getMaxContextWindow: () => runtime.contextWindow,
    getTokenCount: (text: string) => Math.ceil(text.length / 4),
    getLocalInferenceMetrics: () => undefined,
    async generateDocumentation() { throw new Error("Legacy full AI must not be called by hybrid"); },
    async generateMarkdownFromPrompt(params: { userPrompt: string; maxTokens: number }) {
      calls.push(params);
      const ids = [...params.userPrompt.matchAll(/^FILE (\d+):/gm)].map(match => Number(match[1]));
      assert.ok(ids.length > 0, "overview must not make an inference request");
      // First batch intentionally loses one section. Its completed sibling
      // must survive, and the next request must include only the missing file.
      const returned = calls.length === 1 ? ids.slice(0, 1) : ids;
      return {
        documentation: returned.map(id => `<!-- DOCUMINT_SEMANTIC_START:${id} -->\nBehavior ${id}.\n<!-- DOCUMINT_SEMANTIC_END:${id} -->`).join("\n"),
        tokensUsed: 10, model: "test-model",
      };
    },
  };
  state.dependencies["../providers/providerFactory"] = {
    ProviderFactory: { resolveProviderName: () => providerName, create: () => provider },
  };
  const exports = runtimeModule("src/services/docGeneratorBase.ts", state.dependencies);
  const generator = Object.create(exports.DocGeneratorService.prototype);
  generator.context = {};
  generator.scanner = { scanWorkspace: async () => inputFiles };
  generator.sourceAnalyzer = new SourceAnalyzer();
  generator.ensureDocumentationAssets = async () => ({});
  generator.setCancellationToken(state.token);
  generator.setProgressCallback((event: { message: string }) => progress.push(event.message));
  const options = { provider: providerName, model: "test-model", contextWindow: 16384, mindMapMode: "off", outputFormat: "both" };
  const paths = await generator.generateDocumentation(workspace, options);
  assert.equal(calls.length, 2);
  assert.doesNotMatch(calls.map(call => call.userPrompt).join("\n"), /config\.json|types\.ts|VERIFIED CONTEXT/);
  assert.equal([...calls[1].userPrompt.matchAll(/^FILE (\d+):/gm)].length, 1);
  const markdown = state.storage.get(paths.markdown)!.toString("utf8");
  for (const file of inputFiles) assert.ok(markdown.includes("# " + file.path), file.path);
  assert.match(markdown, /Verified source facts/);
  assert.match(markdown, /AI semantic analysis/);
  assert.match(markdown, /Valid JSON data/);
  assert.match(markdown, /Exported API/);
  assert.ok(progress.some(message => message.includes("CPU (no AI request)")));
  await generator.generateDocumentation(workspace, options);
  assert.equal(calls.length, 2, "same source and runtime must reuse semantic cache");
  inputFiles.push({ path: "consumer.ts", language: "typescript",
    content: 'import type { store } from "./src/lib/store"; export type Store = typeof store;' });
  await generator.generateDocumentation(workspace, options);
  assert.equal(calls.length, 2, "new type-only dependent must only refresh local facts");
  const refreshed = state.storage.get(paths.markdown)!.toString("utf8");
  assert.ok(refreshed.split("consumer.ts").length > 2);
  assert.match(refreshed, /AI semantic analysis/);
});
}

test("AI file batches checkpoint the cache without overlapping writes and keep completed work on cancellation", async () => {
  const state = boundary();
  state.dependencies["../providers/providerFactory"] = {};
  const { DocGeneratorService } = runtimeModule("src/services/docGeneratorBase.ts", state.dependencies);
  const generator = Object.create(DocGeneratorService.prototype);
  generator.setCancellationToken(state.token);
  let writes = 0;
  let activeWrites = 0;
  let peakWrites = 0;
  let persisted: string[] = [];
  generator.saveDocumentationCache = async (_folder: unknown, cache: { entries: object }) => {
    peakWrites = Math.max(peakWrites, ++activeWrites);
    const snapshot = Object.keys(cache.entries);
    await new Promise(resolve => setTimeout(resolve, 1));
    persisted = snapshot;
    activeWrites--;
    writes++;
  };

  const tasks = Array.from({ length: 33 }, (_, index) => ({
    index,
    file: { path: `src/file-${index}.ts` },
    cacheKey: "fixture",
  }));
  generator.createFileDocumentationJobs = () => tasks.map(task => ({ tasks: [task] }));
  generator.generateFileDocumentationJob = async ({ tasks: [task] }: { tasks: typeof tasks }) =>
    new Map([[task.index, `Documentation for ${task.file.path}`]]);
  const cache = { entries: {} };
  const sections = await generator.generateAiFileDocumentationSections(tasks, 4, cache, workspace.uri);
  assert.equal(sections.length, 33);
  assert.equal(peakWrites, 1);
  assert.equal(persisted.length, 33);
  assert.ok(writes >= 2 && writes <= 3, `unexpected cache write count: ${writes}`);

  const warmWrites = writes;
  await generator.generateAiFileDocumentationSections(tasks, 4, cache, workspace.uri);
  assert.equal(writes, warmWrites);

  generator.generateFileDocumentationJob = async ({ tasks: [task] }: { tasks: typeof tasks }) => {
    if (task.index === 4) {
      state.token.isCancellationRequested = true;
      throw new Error("Cancelled");
    }
    return new Map([[task.index, "Completed before cancellation"]]);
  };
  await assert.rejects(generator.generateAiFileDocumentationSections(tasks, 1, { entries: {} }, workspace.uri), /Generation cancelled/);
  assert.deepEqual(persisted, tasks.slice(0, 4).map(task => task.file.path));
});

test("Ollama plans code-heavy semantic requests with headroom beyond the generic estimator", () => {
  const state = boundary();
  state.dependencies["../providers/providerFactory"] = {};
  const { DocGeneratorService } = runtimeModule("src/services/docGeneratorBase.ts", state.dependencies);
  const generator = Object.create(DocGeneratorService.prototype);
  generator.localRuntime = { contextWindow: 8192, maxOutputTokens: 4096, transport: "ollama" };
  generator.aiProvider = { getMaxContextWindow: () => 8192, getTokenCount: (text: string) => Math.ceil(text.length / 4) };
  const budget = generator.hybridBudget({ model: "qwen3:14b" });
  const source = '<div data-key="x">{{ lookup[key] ?? [] }}</div>\n'.repeat(480);
  const parts = hybridLocalAi.splitHybridInput({ id: 0, path: "view.html", language: "html", source, depth: "simple" }, budget);
  assert.ok(parts.length > 1);
  assert.equal(parts.map(part => part.source).join(""), source);
  for (const part of parts) {
    const prompt = hybridLocalAi.buildHybridPrompt([part], budget);
    assert.ok(Math.ceil(Buffer.byteLength(prompt.userPrompt) / 2) + prompt.maxTokens + 500 < 8192);
  }
});
