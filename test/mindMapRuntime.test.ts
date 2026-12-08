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
import * as mindMapGeneration from "../src/services/mindMapGeneration";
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
import type { MindMapData } from "../src/services/mindMapModel";

const files: WorkspaceFile[] = [
  { path: "src/main.ts", language: "typescript", content: 'import { store } from "./lib/store";\nexport function start() { return store(); }\n' },
  { path: "src/lib/store.ts", language: "typescript", content: "/** Stores source records. */\nexport function store() { return 1; }\n" },
];
const response = JSON.stringify({
  root: {
    label: "Runtime Fixture", sources: [], children: [
      { label: "Start the application", sources: [{ path: "src/main.ts", symbol: "start", line: 2 }], children: [] },
      { label: "Store source records", sources: [{ path: "src/lib/store.ts", symbol: "store", line: 2 }], children: [] },
    ],
  },
});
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
    "./mindMapGeneration": mindMapGeneration,
    "./mindMapMarkdown": { renderMindMapMarkdown },
    "./mindMapPolicy": { normalizeMindMapMode },
    "../providers/localProviderPolicy": { getLocalPresetDefinition },
    "./htmlOfflineHardening": { hardenGeneratedHtmlForOffline },
    "./outputSanitizerCore": { sanitizeMarkdown },
    // The AI constructor/legacy documentation preparation are intentionally
    // outside these integration cases; actual map orchestration is not stubbed.
    "./documentationValidator": {},
  };
  dependencies["./outputSanitizer"] = runtimeModule("src/services/outputSanitizer.ts", dependencies);
  return { storage, writes, settings, token, dependencies };
}

function aiRuntime() {
  const state = boundary();
  const rawCalls: Array<Record<string, any>> = [];
  const selectedProviders: string[] = [];
  let duringRawRequest = () => {};
  let beforeMap = () => {};
  const provider = {
    name: "custom", isLocal: true,
    getMaxContextWindow: () => 8192,
    getTokenCount: (text: string) => Math.ceil(text.length / 4),
    async generateMarkdownFromPrompt(params: Record<string, any>) {
      rawCalls.push(params);
      duringRawRequest();
      return { documentation: response, tokensUsed: 100, model: "test-model" };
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
  generator.generateProjectSummary = async () => "## Project overview\n\nRuntime integration fixture.";
  generator.generateAiFileDocumentationSections = async () => {
    beforeMap();
    return files.map((file) => generator.formatFileDocumentationSection(file, "## Overview\n\nSource documentation."));
  };
  generator.saveDocumentationCache = async () => {};
  generator.saveProjectVisualCache = async () => {};
  const run = (mode: "auto" | "local" | "off" = "auto") => generator.generateDocumentation(workspace, {
    provider: "custom", model: "test-model", contextWindow: 8192, outputFormat: "both", mindMapMode: mode,
  });
  return {
    ...state, rawCalls, selectedProviders, run,
    duringRequest(callback: () => void) { duringRawRequest = callback; },
    beforeMap(callback: () => void) { beforeMap = callback; },
  };
}

function mapFromHtml(storage: Map<string, Buffer>): MindMapData | undefined {
  const html = storage.get(outputDirectory + "documentation.html")?.toString("utf8") ?? "";
  const payload = /<script\b[^>]*id="dm-mindmap-data"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1];
  return payload ? JSON.parse(payload) : undefined;
}

test("AI generator writes both real rendered map surfaces and a reusable validated cache", async () => {
  const runtime = aiRuntime();
  const paths = await runtime.run();
  assert.equal(paths.markdown, outputDirectory + "documentation.md");
  assert.equal(paths.html, outputDirectory + "documentation.html");
  assert.deepEqual(runtime.selectedProviders, ["custom"]);
  assert.equal(runtime.rawCalls.length, 1);
  assert.equal(runtime.rawCalls[0].model, "test-model");
  assert.equal(runtime.rawCalls[0].cancellationToken, runtime.token);
  const map = mapFromHtml(runtime.storage)!;
  assert.equal(map.local.mappedFileCount, 2);
  assert.equal(map.ai?.mappedFileCount, 2);
  assert.deepEqual(map.ai?.root.children[0].sources, [{ path: "src/main.ts", symbol: "start", line: 2 }]);
  assert.match(runtime.storage.get(paths.markdown)!.toString("utf8"), /AI interpretation with source references checked/);
  const cachePath = outputDirectory + mindMapGeneration.MIND_MAP_CACHE_FILE;
  const cache = mindMapGeneration.parseMindMapCache(runtime.storage.get(cachePath)!.toString("utf8"));
  assert.equal(cache?.response, response);
  const firstCacheWrites = runtime.writes.filter((name) => name === cachePath).length;
  await runtime.run();
  assert.equal(mindMapGeneration.parseMindMapCache(runtime.storage.get(cachePath)!.toString("utf8"))?.key, cache?.key, "identical runtime inputs need an identical persisted cache key");
  assert.equal(runtime.rawCalls.length, 1, "unchanged source and settings must reuse the persisted raw response");
  assert.equal(runtime.writes.filter((name) => name === cachePath).length, firstCacheWrites, "a validated cache hit needs no cache rewrite");
  assert.equal(mapFromHtml(runtime.storage)?.ai?.mappedFileCount, 2);
});

test("AI documentation source-only and disabled map modes do not call the raw map provider", async () => {
  for (const mode of ["local", "off"] as const) {
    const runtime = aiRuntime();
    await runtime.run(mode);
    assert.equal(runtime.rawCalls.length, 0);
    assert.equal(runtime.storage.has(outputDirectory + mindMapGeneration.MIND_MAP_CACHE_FILE), false);
    const map = mapFromHtml(runtime.storage);
    const markdown = runtime.storage.get(outputDirectory + "documentation.md")!.toString("utf8");
    if (mode === "local") {
      assert.equal(map?.local.mappedFileCount, 2);
      assert.equal(map?.ai, undefined);
      assert.match(markdown, /No AI interpretation is used/);
    } else {
      assert.equal(map, undefined);
      assert.doesNotMatch(markdown, /## Project Map/);
    }
  }
});

test("cancelling the map request stops the real AI generator before output or map-cache writes", async () => {
  const runtime = aiRuntime();
  runtime.duringRequest(() => { runtime.token.isCancellationRequested = true; });
  await assert.rejects(runtime.run(), /Generation cancelled/);
  assert.equal(runtime.rawCalls.length, 1);
  for (const name of ["documentation.md", "documentation.html", mindMapGeneration.MIND_MAP_CACHE_FILE]) {
    assert.equal(runtime.storage.has(outputDirectory + name), false, name);
  }
});

test("AI runtime detects settings drift before the map request and keeps source-only output", async () => {
  const runtime = aiRuntime();
  runtime.beforeMap(() => { runtime.settings.customApiEndpoint = "http://127.0.0.1:9876/v1/chat/completions"; });
  await runtime.run();
  assert.equal(runtime.rawCalls.length, 0);
  assert.equal(mapFromHtml(runtime.storage)?.local.mappedFileCount, 2);
  assert.equal(mapFromHtml(runtime.storage)?.ai, undefined);
  assert.equal(runtime.storage.has(outputDirectory + mindMapGeneration.MIND_MAP_CACHE_FILE), false);
});

test("Local generator honors configured map visibility and invalidates then reuses actual output caches", async () => {
  const state = boundary();
  const exports = runtimeModule("src/services/localDocumentationGenerator.ts", state.dependencies);
  const generator = new exports.LocalDocumentationGenerator();
  generator.setCancellationToken(state.token);
  await generator.generateDocumentation(workspace, { outputFormat: "both" });
  assert.equal(mapFromHtml(state.storage)?.local.mappedFileCount, 2);
  assert.equal(mapFromHtml(state.storage)?.ai, undefined);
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
  assert.equal(state.storage.has(outputDirectory + mindMapGeneration.MIND_MAP_CACHE_FILE), false);
});

test("hybrid local run uses CPU overview, preserves every file, retries only missing semantics and caches successful sections", async () => {
  const state = boundary();
  const inputFiles: WorkspaceFile[] = [...files,
    { path: "config.json", language: "json", content: '{"enabled":true}' },
  ];
  const calls: Array<{ userPrompt: string; maxTokens: number }> = [];
  const progress: string[] = [];
  const runtime = {
    provider: "ollama", model: "test-model", requestModel: "test-model",
    contextWindow: 16384, maxOutputTokens: 16384, concurrency: 1,
    timeoutMs: 0, transport: "ollama", thinking: false, temperature: 0.2, fingerprint: "fixture-runtime",
  };
  const provider = {
    name: "ollama", isLocal: true,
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
    ProviderFactory: { resolveProviderName: () => "ollama", create: () => provider },
  };
  const exports = runtimeModule("src/services/docGeneratorBase.ts", state.dependencies);
  const generator = Object.create(exports.DocGeneratorService.prototype);
  generator.context = {};
  generator.scanner = { scanWorkspace: async () => inputFiles };
  generator.sourceAnalyzer = new SourceAnalyzer();
  generator.ensureDocumentationAssets = async () => ({});
  generator.setCancellationToken(state.token);
  generator.setProgressCallback((event: { message: string }) => progress.push(event.message));
  const options = { provider: "ollama", model: "test-model", contextWindow: 16384, mindMapMode: "off", outputFormat: "both" };
  const paths = await generator.generateDocumentation(workspace, options);
  assert.equal(calls.length, 2);
  assert.doesNotMatch(calls.map(call => call.userPrompt).join("\n"), /config\.json|VERIFIED CONTEXT/);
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
});
