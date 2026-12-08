import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { marked } from "marked";
import { SourceAnalyzer } from "../src/analyzer/sourceAnalyzer";
import { buildLocalDocumentationModel } from "../src/services/localDocumentationModel";
import {
  generateMindMap,
  MIND_MAP_CACHE_VERSION,
  parseMindMapCache,
  type MindMapGenerationOptions,
  type MindMapProvider,
} from "../src/services/mindMapGeneration";
import { resolveContextOutputTokenBudget } from "../src/providers/contextOutputBudget";
import { resolveOutputTokenLimit } from "../src/providers/outputTokenLimitCore";
import { ProviderRequestStartScheduler } from "../src/providers/providerRequestStartScheduler";
import { buildLocalMindMap } from "../src/services/mindMapModel";
import { escapeRawHtmlOutsideMarkdownCode } from "../src/services/markdownEscaping";
import { sanitizeRenderedMarkdownUrls } from "../src/services/htmlMarkdownSafety";

const files = [
  {
    path: "src/main.ts",
    language: "typescript",
    content: 'import { format } from "../lib/format";\nexport function run() { return format("body-must-not-be-sent"); }',
  },
  {
    path: "lib/format.ts",
    language: "typescript",
    content: "export function format(value: string) { return value.trim(); }",
  },
];
const source = buildLocalDocumentationModel(
  "Test Project",
  files,
  new SourceAnalyzer().analyzeProject(files),
);
const response = JSON.stringify({
  root: {
    label: "Test Project",
    sources: [],
    children: [
      { label: "Application entry", sources: [{ path: "src/main.ts", symbol: "run", line: 2 }], children: [] },
      { label: "Formatting", sources: [{ path: "lib/format.ts", symbol: "format", line: 1 }], children: [] },
    ],
  },
});

function providerFixture(documentation = response): {
  provider: MindMapProvider;
  calls: Array<Parameters<MindMapProvider["generateMarkdownFromPrompt"]>[0]>;
} {
  const calls: Array<Parameters<MindMapProvider["generateMarkdownFromPrompt"]>[0]> = [];
  return {
    calls,
    provider: {
      getMaxContextWindow: () => 32_768,
      getTokenCount: (text) => Math.ceil(text.length / 4),
      async generateMarkdownFromPrompt(params) {
        calls.push(params);
        return { documentation, model: params.model ?? "test-model", tokensUsed: 50 };
      },
    },
  };
}

function generationOptions(provider: MindMapProvider): MindMapGenerationOptions {
  return {
    source,
    provider,
    providerName: "custom",
    model: "test-model",
    endpoint: "http://127.0.0.1:4567/v1/chat/completions",
    contextWindow: 8_192,
    temperature: 0.2,
    maxTokens: 4_000,
    rateLimitDelay: 123,
    sourceFingerprint: "source-version-one",
  };
}

test("off and source-only map modes do not inspect or invoke a provider", async () => {
  const unavailable = {
    getMaxContextWindow() { throw new Error("provider touched"); },
    getTokenCount() { throw new Error("provider touched"); },
    async generateMarkdownFromPrompt() { throw new Error("provider touched"); },
  } as MindMapProvider;
  assert.deepEqual(await generateMindMap({ ...generationOptions(unavailable), mode: "off" }), { status: "off" });
  const local = await generateMindMap({ ...generationOptions(unavailable), mode: "local" });
  assert.equal(local.status, "local");
  assert.equal(local.data?.local.mappedFileCount, 2);
  assert.equal(local.data?.ai, undefined);
  assert.equal(local.cache, undefined);
});

test("one AI request forwards selected settings and validates references while retaining the source map", async () => {
  const { provider, calls } = providerFixture();
  const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) };
  const result = await generateMindMap({ ...generationOptions(provider), cancellationToken: token });
  assert.equal(result.status, "generated");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, "test-model");
  assert.equal(calls[0].rateLimitDelay, 123);
  assert.equal(calls[0].maxTokens, 4_000);
  assert.equal(calls[0].cancellationToken, token);
  assert.match(calls[0].userPrompt, /src\/main\.ts/);
  assert.doesNotMatch(calls[0].userPrompt, /body-must-not-be-sent/);
  assert.ok(calls[0].systemPrompt.length + calls[0].userPrompt.length <= 16_384);
  assert.equal(result.data?.ai?.mappedFileCount, 2);
  assert.equal(result.data?.ai?.root.provenance, "ai");
  assert.equal(result.data?.local.mappedFileCount, 2);
  assert.equal(result.data?.local.root.provenance, "source");
  assert.equal(result.cache?.response, response);
  assert.equal(result.cache?.version, MIND_MAP_CACHE_VERSION);
});

test("an unchanged validated cache reuses the AI map without another request", async () => {
  const firstProvider = providerFixture();
  const first = await generateMindMap(generationOptions(firstProvider.provider));
  const secondProvider = providerFixture();
  const second = await generateMindMap({ ...generationOptions(secondProvider.provider), cache: first.cache });
  assert.equal(second.status, "cached");
  assert.equal(secondProvider.calls.length, 0);
  assert.deepEqual(second.data, first.data);
  assert.equal(second.cache, undefined, "a hit needs no cache rewrite");
});

test("provider, model, endpoint, budgets, source and interpretation settings isolate map caches", async () => {
  const first = await generateMindMap(generationOptions(providerFixture().provider));
  const variants: Array<Partial<MindMapGenerationOptions>> = [
    { providerName: "ollama" },
    { model: "different-model" },
    { endpoint: "http://127.0.0.1:9876/v1/chat/completions" },
    { contextWindow: 16_384 },
    { temperature: 0.1 },
    { maxTokens: 2_000 },
    { sourceFingerprint: "source-version-two" },
    { runtimeFingerprint: "local-runtime-changed" },
    { source: { ...source, projectName: "Renamed project" } },
    { source: { ...source, files: source.files.map((file) => ({ ...file, description: { text: "Updated source description", source: "file-comment" } })) } },
  ];
  for (const variant of variants) {
    const { provider, calls } = providerFixture();
    const result = await generateMindMap({ ...generationOptions(provider), ...variant, cache: first.cache });
    assert.equal(result.status, "generated", JSON.stringify(variant));
    assert.equal(calls.length, 1, JSON.stringify(variant));
    assert.notEqual(result.cache?.key, first.cache?.key);
  }
});

test("matching cache entries are revalidated against the source before reuse", async () => {
  const initial = await generateMindMap(generationOptions(providerFixture().provider));
  assert.ok(initial.cache);
  for (const poisonedResponse of [
    "not json",
    response.replace("src/main.ts", "outside/not-in-project.ts"),
    response.replace('"run"', '"inventedFunction"'),
  ]) {
    const { provider, calls } = providerFixture();
    const result = await generateMindMap({
      ...generationOptions(provider),
      cache: { ...initial.cache, response: poisonedResponse },
    });
    assert.equal(result.status, "generated");
    assert.equal(calls.length, 1);
    assert.equal(result.cache?.response, response);
  }
});

test("malformed or unsupported AI output falls back without caching the failure", async () => {
  for (const malformed of [
    "Here is an answer instead of JSON",
    response.replace("src/main.ts", "invented.ts"),
    response.replace('"run"', '"missingSymbol"'),
    JSON.stringify({ root: { label: "Empty", sources: [], children: [] } }),
    "x".repeat(250_001),
  ]) {
    const { provider, calls } = providerFixture(malformed);
    const result = await generateMindMap(generationOptions(provider));
    assert.equal(result.status, "fallback");
    assert.equal(calls.length, 1);
    assert.equal(result.cache, undefined);
    assert.equal(result.data?.ai, undefined);
    assert.equal(result.data?.local.mappedFileCount, 2);
    assert.match(result.data?.notice ?? "", /source map remains available/);
  }
});

test("provider failures keep a usable source map without leaking error details", async () => {
  const { provider } = providerFixture();
  provider.generateMarkdownFromPrompt = async () => {
    throw new Error("secret-token at https://private-endpoint.example with private-code");
  };
  const result = await generateMindMap(generationOptions(provider));
  assert.equal(result.status, "fallback");
  assert.equal(result.cache, undefined);
  assert.equal(result.data?.local.mappedFileCount, 2);
  assert.doesNotMatch(JSON.stringify(result), /secret-token|private-endpoint|private-code/);
});

test("insufficient context and oversized token estimates avoid a doomed request", async () => {
  for (const contextWindow of [512, 2_048, 2_600]) {
    const { provider, calls } = providerFixture();
    const result = await generateMindMap({ ...generationOptions(provider), contextWindow });
    assert.equal(result.status, "fallback");
    assert.equal(calls.length, 0);
  }
  const { provider, calls } = providerFixture();
  provider.getTokenCount = () => 8_000;
  const result = await generateMindMap(generationOptions(provider));
  assert.equal(result.status, "fallback");
  assert.equal(calls.length, 0);
});

test("invalid context override falls back to the provider's bounded context", async () => {
  const { provider, calls } = providerFixture();
  const result = await generateMindMap({ ...generationOptions(provider), contextWindow: Number.NaN });
  assert.equal(result.status, "generated");
  assert.equal(calls.length, 1);
});

test("pre-cancelled generation never reads cache or calls the provider", async () => {
  const { provider, calls } = providerFixture();
  const token = { isCancellationRequested: true, onCancellationRequested: () => ({ dispose() {} }) };
  await assert.rejects(generateMindMap({ ...generationOptions(provider), cancellationToken: token }), /Generation cancelled/);
  assert.equal(calls.length, 0);
});

test("cancellation while waiting for the provider propagates instead of producing fallback or cache", async () => {
  const { provider } = providerFixture();
  const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) };
  provider.generateMarkdownFromPrompt = async () => {
    token.isCancellationRequested = true;
    return { documentation: response, tokensUsed: 1, model: "test-model" };
  };
  await assert.rejects(generateMindMap({ ...generationOptions(provider), cancellationToken: token }), /Generation cancelled/);
});

test("provider AbortError and transport cancellation are not silently converted into success", async () => {
  for (const error of [
    Object.assign(new Error("aborted"), { name: "AbortError" }),
    Object.assign(new Error("cancelled"), { name: "CanceledError" }),
    Object.assign(new Error("cancelled"), { code: "ERR_CANCELED" }),
  ]) {
    const { provider } = providerFixture();
    provider.generateMarkdownFromPrompt = async () => { throw error; };
    await assert.rejects(generateMindMap(generationOptions(provider)), (received) => received === error);
  }
});

test("cache parser rejects corrupt, stale and oversized entries before reference validation", async () => {
  const first = await generateMindMap(generationOptions(providerFixture().provider));
  assert.ok(first.cache);
  assert.deepEqual(parseMindMapCache(JSON.stringify(first.cache)), first.cache);
  for (const corrupt of [
    "null", "[]", "{}", "not json",
    JSON.stringify({ ...first.cache, version: "obsolete" }),
    JSON.stringify({ ...first.cache, key: "wrong" }),
    JSON.stringify({ ...first.cache, response: "" }),
    JSON.stringify({ ...first.cache, response: "x".repeat(250_001) }),
  ]) {
    assert.equal(parseMindMapCache(corrupt), undefined);
  }
});

test("configuration drift before generation prevents requests and stale cache reuse", async () => {
  const initial = await generateMindMap(generationOptions(providerFixture().provider));
  const { provider, calls } = providerFixture();
  const result = await generateMindMap({
    ...generationOptions(provider),
    cache: initial.cache,
    isConfigurationCurrent: () => false,
  });
  assert.equal(result.status, "fallback");
  assert.equal(calls.length, 0);
  assert.equal(result.cache, undefined);
  assert.equal(result.data?.ai, undefined);
});

test("configuration drift during the request discards AI output and its cache", async () => {
  const { provider } = providerFixture();
  let current = true;
  let requests = 0;
  provider.generateMarkdownFromPrompt = async () => {
    requests++;
    current = false;
    return { documentation: response, tokensUsed: 1, model: "test-model" };
  };
  const result = await generateMindMap({
    ...generationOptions(provider),
    isConfigurationCurrent: () => current,
  });
  assert.equal(requests, 1);
  assert.equal(result.status, "fallback");
  assert.equal(result.cache, undefined);
  assert.equal(result.data?.ai, undefined);
  assert.equal(result.data?.local.mappedFileCount, 2);
});

test("raw provider prompts honor per-request output ceilings and stricter context limits", async () => {
  // Execute the real BaseAIProvider raw-request method with only its VS Code
  // boundary substituted. No HTTP transport or user credentials are involved.
  const compiled = transformSync(readFileSync("src/providers/aiProvider.ts", "utf8"), {
    loader: "ts", format: "cjs", target: "es2020", sourcefile: "src/providers/aiProvider.ts",
    tsconfigRaw: { compilerOptions: { useDefineForClassFields: false } },
  }).code;
  const module = { exports: {} as Record<string, any> };
  const dependencies: Record<string, unknown> = {
    "../config/configuration": { getDocuMintConfiguration: () => ({ get: () => undefined }) },
    "../config/secretStorage": { SecretStorageManager: { getInstance: () => ({}) } },
    "./chunkDocumentationMerge": {},
    "./chunkTokenBudget": {},
    "./providerRequestStartScheduler": { ProviderRequestStartScheduler },
    "./contextOutputBudget": { resolveContextOutputTokenBudget },
    "./outputTokenLimitCore": { resolveOutputTokenLimit },
  };
  runInNewContext(compiled, {
    module, exports: module.exports,
    require(id: string) {
      if (!(id in dependencies)) throw new Error(`Unexpected provider dependency: ${id}`);
      return dependencies[id];
    },
    AbortController,
    setTimeout,
    clearTimeout,
  });
  class CapturingProvider extends module.exports.BaseAIProvider {
    name = "test";
    isLocal = true;
    contextWindow = 20_000;
    requested: number[] = [];
    getMaxContextWindow() { return this.contextWindow; }
    async callApi(params: { maxTokens: number }) {
      this.requested.push(params.maxTokens);
      return { documentation: "{}", tokensUsed: 1, model: "test-model" };
    }
  }
  const provider = new CapturingProvider({});
  const prompt = { systemPrompt: "1234", userPrompt: "1234", rateLimitDelay: 0 };
  await provider.generateMarkdownFromPrompt({ ...prompt, maxTokens: 4_000 });
  await provider.generateMarkdownFromPrompt({ ...prompt, maxTokens: 30_000 });
  await provider.generateMarkdownFromPrompt(prompt);
  await provider.generateMarkdownFromPrompt({ ...prompt, maxTokens: -1 });
  provider.contextWindow = 1_000;
  await provider.generateMarkdownFromPrompt({ ...prompt, maxTokens: 4_000 });
  assert.deepEqual(provider.requested, [4_000, 8_192, 8_192, 8_192, 498]);
});

test("actual AI conversion maps only scanned file metadata to navigable headings and TOC entries", () => {
  const paths = ['src/(route)/[id] &quote" _name_.ts', "src/failed.ts"];
  const sourceFiles = paths.map((path) => ({ path, language: "typescript", content: "export const value = 1;" }));
  const model = buildLocalDocumentationModel("Converter fixture", sourceFiles, new SourceAnalyzer().analyzeProject(sourceFiles));
  const map = buildLocalMindMap(model);
  const compiled = transformSync(readFileSync("src/services/docGeneratorBase.ts", "utf8"), {
    loader: "ts", format: "cjs", target: "es2020", sourcefile: "src/services/docGeneratorBase.ts",
    tsconfigRaw: { compilerOptions: { useDefineForClassFields: false } },
  }).code;
  let options: { contentHtml: string; tocHtml: string; mindMap: unknown } | undefined;
  const module = { exports: {} as Record<string, any> };
  const dependencies: Record<string, unknown> = {
    marked: { marked },
    "./markdownEscaping": { escapeRawHtmlOutsideMarkdownCode },
    "./htmlMarkdownSafety": { sanitizeRenderedMarkdownUrls },
    "./htmlTemplate": { generateHtmlTemplate(value: typeof options) { options = value; return "rendered"; } },
  };
  runInNewContext(compiled, {
    module, exports: module.exports,
    require: (id: string) => dependencies[id] ?? {},
    Buffer,
  });
  // Bypass the VS Code constructor but execute the real formatter and converter.
  const generator = Object.create(module.exports.DocGeneratorService.prototype);
  const markdown = "# Project title\n\n# src/failed.ts\n\nProvider prose alone is not a source heading.\n\n" +
    generator.formatFileDocumentationSection(sourceFiles[0], "## Overview\n\nSource-backed details.") +
    generator.formatFailedFileDocumentationSection(sourceFiles[1], new Error("Unavailable")) +
    generator.formatFileDocumentationSection({ path: "outside.ts", language: "typescript", content: "" }, "Unknown file metadata.");
  assert.equal(generator.convertMarkdownToHtml(markdown, model.projectName, { languages: ["typescript"], totalLines: 2, fileCount: 2 }, undefined, map), "rendered");
  assert.ok(options);
  const headings = Array.from(options.contentHtml.matchAll(/<h1([^>]*)>([\s\S]*?)<\/h1>/g));
  assert.equal(headings.length, 5);
  assert.doesNotMatch(headings[0][1], /data-documint-file-path/, "project title stays unbound");
  assert.doesNotMatch(headings[1][1], /data-documint-file-path/, "provider heading alone stays unbound");
  assert.match(headings[2][1], /data-documint-file-path="src\/\(route\)\/\[id\] &amp;quote&quot; _name_\.ts"/);
  assert.match(headings[3][1], /data-documint-file-path="src\/failed\.ts"/);
  assert.doesNotMatch(headings[4][1], /data-documint-file-path/, "unknown metadata cannot create a source target");
  assert.equal((options.tocHtml.match(/data-documint-file-path=/g) ?? []).length, 2);
  assert.ok(options.tocHtml.includes('src/(route)/[id] &amp;quote&quot; _name_.ts'));
  assert.equal(options.mindMap, map);
});
