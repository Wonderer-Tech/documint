import { buildLocalCodeMapData } from "../src/services/localCodeMapData";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { marked } from "marked";
import { SourceAnalyzer } from "../src/analyzer/sourceAnalyzer";
import { buildLocalDocumentationModel } from "../src/services/localDocumentationModel";
import { resolveContextOutputTokenBudget } from "../src/providers/contextOutputBudget";
import { resolveOutputTokenLimit } from "../src/providers/outputTokenLimitCore";
import { ProviderRequestStartScheduler } from "../src/providers/providerRequestStartScheduler";
import { escapeMarkdownPlainText, escapeRawHtmlOutsideMarkdownCode } from "../src/services/markdownEscaping";
import { sanitizeRenderedMarkdownUrls } from "../src/services/htmlMarkdownSafety";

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
  const compiled = transformSync(readFileSync("src/services/docGeneratorBase.ts", "utf8"), {
    loader: "ts", format: "cjs", target: "es2020", sourcefile: "src/services/docGeneratorBase.ts",
    tsconfigRaw: { compilerOptions: { useDefineForClassFields: false } },
  }).code;
  let options: { contentHtml: string; tocHtml: string; mindMap: unknown } | undefined;
  const module = { exports: {} as Record<string, any> };
  const dependencies: Record<string, unknown> = {
    marked: { marked },
    "./markdownEscaping": { escapeMarkdownPlainText, escapeRawHtmlOutsideMarkdownCode },
    "./htmlMarkdownSafety": { sanitizeRenderedMarkdownUrls },
    "./localCodeMapData": { buildLocalCodeMapData },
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
    generator.renderHybridFile({ file: sourceFiles[1], localFacts: "Verified facts." }, [], "Unavailable") +
    generator.formatFileDocumentationSection({ path: "outside.ts", language: "typescript", content: "" }, "Unknown file metadata.");
  assert.equal(generator.convertMarkdownToHtml(markdown, model.projectName, { languages: ["typescript"], totalLines: 2, fileCount: 2 }, undefined, undefined, model), "rendered");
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
  assert.equal(options.mindMap, undefined);
});
