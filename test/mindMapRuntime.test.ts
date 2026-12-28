import { fork } from "node:child_process";
import {architectureFingerprint,type ArchitectureInputs} from "../src/services/architectureInputs";
import {coverageFingerprint,type CoverageInputs} from "../src/services/coverageReport";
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
import * as generationCacheIdentity from "../src/services/generationCacheIdentity";
import * as incrementalDocumentation from "../src/services/incrementalDocumentation";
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
    __dirname: path.resolve("dist"), process: {env: process.env},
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
        async rename(old: { fsPath: string }, target: { fsPath: string }) {
          const value = storage.get(old.fsPath);
          if (!value) throw new Error("File not found");
          storage.set(target.fsPath, value);
          storage.delete(old.fsPath);
          writes.push(target.fsPath);
        },
        async delete(target: { fsPath: string }) { storage.delete(target.fsPath); },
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
    "node:crypto": crypto,
    "node:child_process": { fork },
    "node:path": path,
    path,
    marked: { marked },
    "../config/configuration": { getDocuMintConfiguration: () => ({ get: (key: string) => settings[key] }) },
    "../scanner/workspaceScanner": { WorkspaceScanner },
    "../analyzer/sourceAnalyzer": { SourceAnalyzer },
    "../types": { DocumentationError },
    "../outputDirectory": { DOCUMINT_OUTPUT_DIRECTORY: "documint" },
    "./d2Flows": { buildFlowReport },
    "./architectureInputs": {resolveArchitectureSelection:async()=>undefined,readArchitectureInputs:async()=>undefined,architectureFingerprint},
    "./coverageInputs": {readCoverageInputs:async()=>({reports:[]})},
    "./coverageReport": {coverageFingerprint},
    "./gitHistory": { readGitHistory: async () => undefined, gitHistoryFingerprint: () => undefined },
    "./htmlTemplate": { generateHtmlTemplate },
    "./localDocumentationModel": { buildLocalDocumentationModel },
    "./localDocumentationDocument": { buildLocalDocumentationDocument },
    "./localDocumentationCache": localCache,
    "./generationCacheIdentity": generationCacheIdentity,
    "./incrementalDocumentation": incrementalDocumentation,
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
  dependencies["./incrementalDocumentationStorage"] = runtimeModule("src/services/incrementalDocumentationStorage.ts", dependencies);
  dependencies["./projectInputs"] = runtimeModule("src/services/projectInputs.ts", dependencies);
  dependencies["./outputSanitizer"] = runtimeModule("src/services/outputSanitizer.ts", dependencies);
  return { storage, writes, settings, token, dependencies };
}

function aiRuntime(history?: import("../src/services/gitHistory").GitHistory,coverage?:CoverageInputs,architecture?:ArchitectureInputs) {
  const state = boundary();
  if(architecture)state.dependencies["./architectureInputs"]={resolveArchitectureSelection:async()=>architecture.selection,readArchitectureInputs:async()=>architecture};
  if(coverage)state.dependencies["./coverageInputs"]={readCoverageInputs:async()=>coverage};
  if (history) state.dependencies["./gitHistory"] = { readGitHistory: async () => history };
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
  const flowIndex = JSON.parse(flowData(html)!);
  assert.ok(flowIndex.charts.every((chart: Record<string, unknown>) => !("nodes" in chart) && !("edges" in chart)));
  assert.equal(flowIndex.layouts, undefined);
  assert.match(html, /id="df-chart-0"/);
  assert.match(html, /id="df-layout-0"/);
  assert.equal(flowData(html), flowData(local.html));
  const complexityData = (value: string) => /id="cx-data">(.+?)<\/script>/.exec(value)?.[1];
  assert.ok(complexityData(html));
  assert.equal(complexityData(html), complexityData(local.html));
  const deadData = (value:string) => /id="dc-data">(.+?)<\/script>/.exec(value)?.[1];
  assert.ok(deadData(html));
  assert.equal(deadData(html),deadData(local.html));
  const cycleData = (value:string) => /id="cy-data">(.+?)<\/script>/.exec(value)?.[1];
  assert.ok(cycleData(html));
  assert.equal(cycleData(html),cycleData(local.html));
  const securityData = (value:string) => /id="sv-data">(.+?)<\/script>/.exec(value)?.[1];
  assert.ok(securityData(html));
  assert.equal(securityData(html),securityData(local.html));
  const coverageData=(value:string)=>/id="tc-data">(.+?)<\/script>/.exec(value)?.[1];
  assert.ok(coverageData(html));assert.equal(coverageData(html),coverageData(local.html));
  const searchData=(value:string)=>/id="cs-data">(.+?)<\/script>/.exec(value)?.[1];
  assert.ok(searchData(html));assert.equal(searchData(html),searchData(local.html));
  assert.ok(JSON.parse(searchData(html)!).terms.length>0);
  assert.ok(JSON.parse(flowData(html)!).impact.files.length > 0);
  assert.ok(JSON.parse(flowData(html)!).impact.functions.length > 0);
  assert.ok(JSON.parse(flowData(html)!).charts.some((chart: { group: string }) => chart.group === "Data flow"));
  assert.ok(JSON.parse(flowData(html)!).charts.some((chart: { group: string }) => chart.group === "Feature journey"));
  const calls = JSON.parse(flowData(html)!).charts.filter((chart: { group: string }) => chart.group === "Calls");
  assert.ok(calls.some((chart: { firstLabel: string; paths: string[] }) =>
    chart.firstLabel === "start" && chart.paths.includes("src/lib/store.ts")));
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
  assert.match(progress.at(-1)!, /AI semantic requests: 0/);
  inputFiles.push({ path: "consumer.ts", language: "typescript",
    content: 'import type { store } from "./src/lib/store"; export type Store = typeof store;' });
  await generator.generateDocumentation(workspace, options);
  assert.equal(calls.length, 2, "new type-only dependent must only refresh local facts");
  const refreshed = state.storage.get(paths.markdown)!.toString("utf8");
  assert.ok(refreshed.split("consumer.ts").length > 2);
  assert.match(refreshed, /AI semantic analysis/);
  // A same-length source edit needs only the edited file's semantic inference.
  inputFiles[1] = { ...inputFiles[1], content: inputFiles[1].content.replace("return 1", "return 2") };
  await generator.generateDocumentation(workspace, options);
  assert.equal(calls.length, 3);
  assert.match(calls[2].userPrompt, /src\/lib\/store.ts/);
  assert.doesNotMatch(calls[2].userPrompt, /src\/main.ts|consumer.ts/);
  assert.match(progress.at(-1)!, /1 source files parsed, 4 reused/);
  assert.match(progress.at(-1)!, /AI semantic requests: 1/);
  // Deletion changes the project facts, but not the surviving source prompts.
  inputFiles.splice(0, 1);
  await generator.generateDocumentation(workspace, options);
  assert.equal(calls.length, 3);
  const deleted = state.storage.get(paths.markdown)!.toString("utf8");
  assert.doesNotMatch(deleted, /# src\/main.ts/);
  const semanticCache = JSON.parse(state.storage.get(outputDirectory + ".documint-cache.json")!.toString());
  assert.equal(semanticCache.entries["src/main.ts"], undefined);
  // Direct generator invocations are safe even without the extension marker.
  state.settings.temperature = 0.8;
  await generator.generateDocumentation(workspace, options);
  assert.equal(calls.length, 4, "effective settings must invalidate incompatible notes");
  await generator.generateDocumentation(workspace, options);
  assert.equal(calls.length, 4);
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

test("cancelled partial semantic batch keeps successful siblings for the next run", async () => {
  const state = boundary();
  const calls: string[] = [];
  let cancelRetry = true;
  const provider = {
    name: "openai", isLocal: false, getMaxContextWindow: () => 16384,
    getTokenCount: (text: string) => Math.ceil(text.length / 4),
    async generateMarkdownFromPrompt(params: { userPrompt: string }) {
      calls.push(params.userPrompt);
      const ids = [...params.userPrompt.matchAll(/^FILE (\d+):/gm)].map(match => Number(match[1]));
      if (cancelRetry && calls.length === 2) {
        state.token.isCancellationRequested = true;
        throw new Error("cancelled");
      }
      const returned = calls.length === 1 ? ids.slice(0, 1) : ids;
      return { documentation: returned.map(id => `<!-- DOCUMINT_SEMANTIC_START:${id} -->\nBehavior ${id}.\n<!-- DOCUMINT_SEMANTIC_END:${id} -->`).join("\n") };
    },
  };
  state.dependencies["../providers/providerFactory"] = { ProviderFactory: { resolveProviderName: () => "openai", create: () => provider } };
  const { DocGeneratorService } = runtimeModule("src/services/docGeneratorBase.ts", state.dependencies);
  const generator = Object.create(DocGeneratorService.prototype);
  generator.context = {};
  generator.scanner = { scanWorkspace: async () => files };
  generator.sourceAnalyzer = new SourceAnalyzer();
  generator.ensureDocumentationAssets = async () => ({});
  generator.setCancellationToken(state.token);
  const options = { provider: "openai", model: "test-model", outputFormat: "markdown", contextWindow: 16384 };
  await assert.rejects(generator.generateDocumentation(workspace, options), /Generation cancelled/);
  const checkpoint = JSON.parse(state.storage.get(outputDirectory + ".documint-cache.json")!.toString());
  assert.equal(Object.keys(checkpoint.entries).length, 1);
  state.token.isCancellationRequested = false;
  cancelRetry = false;
  // The outer policy should not remove this checkpoint on a fresh/failed run.
  state.dependencies["./generationCachePolicy"] = runtimeModule("src/services/generationCachePolicy.ts", state.dependencies);
  await (state.dependencies["./generationCachePolicy"] as any).prepareGenerationCacheCompatibility(workspace, { providerName: "openai", model: "test-model" });
  assert.ok(state.storage.has(outputDirectory + ".documint-cache.json"));
  await generator.generateDocumentation(workspace, options);
  assert.equal(calls.length, 3);
  assert.equal([...calls[2].matchAll(/^FILE (\d+):/gm)].length, 1);
  assert.equal(Object.keys(JSON.parse(state.storage.get(outputDirectory + ".documint-cache.json")!.toString()).entries).length, 2);
});

test("Local output format switching preserves valid hashes and source cache survives a changed selection", async () => {
  const state = boundary();
  const { LocalDocumentationGenerator } = runtimeModule("src/services/localDocumentationGenerator.ts", state.dependencies);
  const generator = new LocalDocumentationGenerator();
  let input = [...files];
  generator.scanner = { scanWorkspace: async () => input };
  const progress: string[] = [];
  generator.setProgressCallback((event: {message:string}) => progress.push(event.message));
  await generator.generateDocumentation(workspace, {outputFormat:"markdown"});
  await generator.generateDocumentation(workspace, {outputFormat:"html"});
  const manifest = localCache.parseLocalDocumentationCacheManifest(state.storage.get(outputDirectory + localCache.LOCAL_DOCUMENTATION_CACHE_FILE)!.toString())!;
  assert.ok(manifest.outputs.markdown && manifest.outputs.html);
  const writes = state.writes.length;
  await generator.generateDocumentation(workspace, {outputFormat:"both"});
  assert.equal(state.writes.length,writes);
  input = [{...files[0],content:files[0].content.replace("start()", "begin()")},files[1]];
  await generator.generateDocumentation(workspace, {outputFormat:"markdown"});
  assert.ok(progress.some(message => message.includes("1 source files parsed, 1 reused")));
  assert.match(state.storage.get(outputDirectory + "documentation.md")!.toString(), /begin/);
});

test("long-file cancellation resumes only missing chunks of the same source and settings", async () => {
  const state = boundary();
  const source = {path:"large.ts",language:"typescript",content:"export function process() {\n" + "  console.log('example');\n".repeat(800) + "}\n"};
  const calls: string[] = [];
  let cancelSecond = true;
  const provider = {
    name:"openai",isLocal:false,getMaxContextWindow:()=>4096,
    getTokenCount:(text:string)=>Math.ceil(text.length/4),
    async generateMarkdownFromPrompt(params:{userPrompt:string}) {
      calls.push(params.userPrompt);
      if (cancelSecond && calls.length === 2) { state.token.isCancellationRequested = true; throw new Error("cancelled"); }
      const id = /^FILE (\d+):/m.exec(params.userPrompt)![1];
      return { documentation: `<!-- DOCUMINT_SEMANTIC_START:${id} -->\nBehavior.\n<!-- DOCUMINT_SEMANTIC_END:${id} -->` };
    },
  };
  state.dependencies["../providers/providerFactory"] = {ProviderFactory:{resolveProviderName:()=>"openai",create:()=>provider}};
  const {DocGeneratorService} = runtimeModule("src/services/docGeneratorBase.ts",state.dependencies);
  const generator = Object.create(DocGeneratorService.prototype);
  generator.context = {};
  generator.scanner = {scanWorkspace:async()=>[source]};
  generator.sourceAnalyzer = new SourceAnalyzer();
  generator.ensureDocumentationAssets = async()=>({});
  generator.setCancellationToken(state.token);
  const options = {provider:"openai",model:"test-model",outputFormat:"markdown",contextWindow:4096};
  await assert.rejects(generator.generateDocumentation(workspace,options),/Generation cancelled/);
  const cachePath = outputDirectory + ".documint-cache.json";
  const checkpoint = JSON.parse(state.storage.get(cachePath)!.toString()).entries[source.path];
  assert.equal(Object.keys(checkpoint.partialNotes).length,1);
  assert.equal(checkpoint.notes,undefined);
  cancelSecond = false;
  state.token.isCancellationRequested = false;
  await generator.generateDocumentation(workspace,options);
  const complete = JSON.parse(state.storage.get(cachePath)!.toString()).entries[source.path];
  assert.ok(complete.notes.length > 1);
  assert.equal(complete.partialNotes,undefined);
  assert.equal(calls.filter(prompt=>prompt===calls[0]).length,1);
  assert.equal(calls[2],calls[1],"resume begins with the previously cancelled chunk");
  const count = calls.length;
  await generator.generateDocumentation(workspace,options);
  assert.equal(calls.length,count);
});

test("Git history is identical in Local and AI HTML, never invokes inference, and HEAD-only changes invalidate Local output", async () => {
  const makeHistory = (head: string, subject: string): import("../src/services/gitHistory").GitHistory => ({
    state: "available",head,shallow:false,scoped:false,truncated:false,omittedChanges:0,inspected:1,
    commits:[{id:head,parents:[],date:"2025-01-01T00:00:00Z",author:"Fixture author",subject,changes:[]}],
  });
  let history = makeHistory("a".repeat(40),"History-only fixture");
  const ai = aiRuntime(history);
  const aiPaths = await ai.run();
  const state = boundary();
  state.dependencies["./gitHistory"] = {readGitHistory: async () => history,gitHistoryFingerprint: (h: unknown) => JSON.stringify(h)};
  const {LocalDocumentationGenerator} = runtimeModule("src/services/localDocumentationGenerator.ts",state.dependencies);
  const local = new LocalDocumentationGenerator();
  const paths = await local.generateDocumentation(workspace,{outputFormat:"html"});
  const getHistory = (html: string) => /id="gh-data">(.+?)<\/script>/.exec(html)?.[1];
  const aiPayload = getHistory(ai.storage.get(aiPaths.html)!.toString());
  assert.ok(aiPayload);
  assert.equal(getHistory(state.storage.get(paths.html)!.toString()),aiPayload);
  assert.equal(ai.rawCalls.length,0);
  assert.doesNotMatch(ai.storage.get(aiPaths.markdown)!.toString(),/History-only fixture/);
  const writes=state.writes.length;
  await local.generateDocumentation(workspace,{outputFormat:"html"});
  assert.equal(state.writes.length,writes);
  history=makeHistory("b".repeat(40),"New HEAD-only fixture");
  await local.generateDocumentation(workspace,{outputFormat:"html"});
  assert.match(getHistory(state.storage.get(paths.html)!.toString())!,/New HEAD-only fixture/);
});

test("Coverage report changes refresh Local HTML without new AI calls and both modes share exact measured data",async()=>{
 const input=(hits:number):CoverageInputs=>({reports:[{path:"coverage/lcov.info",content:"SF:src/main.ts\nDA:2,"+hits+"\nend_of_record\n"}]});
 let coverage=input(1);
 const ai=aiRuntime(undefined,coverage),ap=await ai.run();
 const state=boundary();
 state.dependencies["./coverageInputs"]={readCoverageInputs:async()=>coverage};
 const {LocalDocumentationGenerator}=runtimeModule("src/services/localDocumentationGenerator.ts",state.dependencies);
 const local=new LocalDocumentationGenerator();
 const lp=await local.generateDocumentation(workspace,{outputFormat:"html"});
 const payload=(html:string)=>JSON.parse(/id="tc-data">(.+?)<\/script>/.exec(html)![1]);
 const get=()=>payload(state.storage.get(lp.html)!.toString());
 assert.deepEqual(get(),payload(ai.storage.get(ap.html)!.toString()));
 assert.equal(get().views[0].summary.line.hit,1);
 assert.equal(ai.rawCalls.length,0);
 assert.doesNotMatch(ai.storage.get(ap.markdown)!.toString(),/DA:2/);
 const writes=state.writes.length;
 await local.generateDocumentation(workspace,{outputFormat:"html"});
 assert.equal(state.writes.length,writes);
 coverage=input(0);
 await local.generateDocumentation(workspace,{outputFormat:"html"});
 assert.equal(get().views[0].summary.line.hit,0);assert.equal(get().views[0].summary.line.total,1);
});

test("Architecture Comparison uses the same pinned snapshot evidence in both modes and changed refs invalidate Local HTML with zero AI calls",async()=>{
 const snap=(id:string,content:string)=>({id,files:[{path:"src/main.ts",language:"typescript",content}],blobs:{"src/main.ts":id}});
 const make=(base:string,head:string):ArchitectureInputs=>({selection:{state:"available",base,head,prefix:"",scope:[],extensions:["ts"],excludes:[],coveragePaths:[]},before:snap(base,"export function previous(){return 1;}"),after:snap(head,"export function newer(){return 2;}"),renames:[],omitted:[]});
 let input=make("a".repeat(40),"b".repeat(40));
 const ai=aiRuntime(undefined,undefined,input),ap=await ai.run();
 const state=boundary();
 state.dependencies["./architectureInputs"]={resolveArchitectureSelection:async()=>input.selection,readArchitectureInputs:async()=>input,architectureFingerprint};
 const {LocalDocumentationGenerator}=runtimeModule("src/services/localDocumentationGenerator.ts",state.dependencies);
 const local=new LocalDocumentationGenerator(),lp=await local.generateDocumentation(workspace,{outputFormat:"html"});
 const payload=(html:string)=>JSON.parse(/id="ac-data">(.+?)<\/script>/.exec(html)![1]);
 const get=()=>payload(state.storage.get(lp.html)!.toString());
 assert.deepEqual(get(),payload(ai.storage.get(ap.html)!.toString()));
 assert.equal(get().head,input.selection.head);assert.equal(ai.rawCalls.length,0);
 assert.doesNotMatch(ai.storage.get(ap.markdown)!.toString(),/previous\(\)/);
 const writes=state.writes.length;await local.generateDocumentation(workspace,{outputFormat:"html"});assert.equal(state.writes.length,writes);
 input=make("c".repeat(40),"b".repeat(40));await local.generateDocumentation(workspace,{outputFormat:"html"});assert.equal(get().base,input.selection.base);
});
