import test from "node:test";
import assert from "node:assert/strict";
import {
  ollamaLoadedContext, ollamaModelContext, ollamaThinking, lmStudioThinking,
  selectLmStudioModel, resolveLocalContext, resolveLocalOutputLimit,
  resolveLocalConcurrency, resolveLocalTimeout, localBatchFits, parseNativeLocalResponse,
} from "../src/providers/localRuntimePolicy";

test("Ollama budget uses the exact loaded model, not another model or advertised maximum", () => {
  const models = { models: [
    { name: "other:latest", context_length: 65536 },
    { name: "qwen3:14b", context_length: 4096 },
  ] };
  assert.equal(ollamaLoadedContext(models, "qwen3:14b"), 4096);
  assert.equal(ollamaLoadedContext(models, "qwen3:8b"), undefined);
  assert.equal(ollamaLoadedContext({ models: [{ name: "qwen3:latest", context_length: 32768 }] }, "qwen3"), 32768);
  assert.equal(ollamaModelContext({ model_info: { "general.architecture": "qwen3", "qwen3.context_length": 40960 } }), 40960);
  assert.equal(resolveLocalContext(4096, undefined, 40960), 4096);
  assert.equal(resolveLocalContext(65536, undefined, 131072), 65536);
  assert.throws(() => resolveLocalContext(undefined), /did not report/);
  assert.throws(() => resolveLocalContext(4096, 16384, 40960), /exceeds/);
});

test("local output, concurrency and timeout are runtime-driven, without cloud defaults", () => {
  assert.equal(resolveLocalOutputLimit(32768, 0), 32768);
  assert.equal(resolveLocalOutputLimit(32768, 12000), 12000);
  assert.equal(resolveLocalOutputLimit(4096, 12000), 4096);
  assert.equal(resolveLocalConcurrency(0), 1);
  assert.equal(resolveLocalConcurrency(0, 4), 4);
  assert.equal(resolveLocalConcurrency(12, 2), 2);
  assert.equal(resolveLocalTimeout(0), 0);
  assert.equal(resolveLocalTimeout(900000), 900000);
});

test("reasoning controls are capability-aware and do not leak to unsupported models", () => {
  assert.equal(ollamaThinking({ thinking: { values: [true, false] } }, false), false);
  assert.equal(ollamaThinking({ capabilities: ["completion", "thinking"] }, false), false);
  assert.equal(ollamaThinking({ thinking: { values: ["low", "medium", "high"] } }, false), "low");
  assert.equal(ollamaThinking({ capabilities: ["completion"] }, false), undefined);
  assert.equal(ollamaThinking({ thinking: { values: [false] } }, true), undefined);
  assert.equal(lmStudioThinking({ capabilities: { reasoning: { allowed_options: ["off", "on"] } } }, false), "off");
});

test("LM Studio context selection distinguishes model keys from exact loaded instances", () => {
  const model = { key: "qwen", loaded_instances: [
    { id: "small", config: { context_length: 4096 } },
    { id: "large", config: { context_length: 32768 } },
  ] };
  assert.deepEqual(selectLmStudioModel({ models: [model] }, "large")?.instance, model.loaded_instances[1]);
  assert.throws(() => selectLmStudioModel({ models: [model] }, "qwen"), /exact loaded/);
  assert.equal(selectLmStudioModel({ models: [model] }, "missing"), undefined);
});

test("local batching reserves response room for each file without a fixed batch-size cap", () => {
  assert.equal(localBatchFits(4096, 4096, 1800, 2, "standard"), false);
  assert.equal(localBatchFits(32768, 32768, 9000, 10, "standard"), true);
  assert.equal(localBatchFits(32768, 4000, 9000, 10, "standard"), false);
});

test("native responses exclude reasoning and count input and output tokens", () => {
  assert.deepEqual(parseNativeLocalResponse({ message: { content: "Final", thinking: "secret" }, prompt_eval_count: 100, eval_count: 50 }, "ollama"), { documentation: "Final", tokensUsed: 150 });
  assert.deepEqual(parseNativeLocalResponse({ output: [{ type: "reasoning", content: "hidden" }, { type: "message", content: "Final" }], stats: { input_tokens: 100, total_output_tokens: 50 } }, "lmstudio-native"), { documentation: "Final", tokensUsed: 150 });
  assert.throws(() => parseNativeLocalResponse({ message: { thinking: "only reasoning" } }, "ollama"), /no final/);
});

// Exercise the actual provider and shared raw-prompt budget through a fake
// loopback transport. No server, GPU, or credentials are required.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import * as localRuntimePolicy from "../src/providers/localRuntimePolicy";
import * as localProviderPolicy from "../src/providers/localProviderPolicy";
import { ProviderRequestStartScheduler } from "../src/providers/providerRequestStartScheduler";
import { resolveContextOutputTokenBudget } from "../src/providers/contextOutputBudget";
import { resolveOutputTokenLimit } from "../src/providers/outputTokenLimitCore";
import { normalizeProviderRequestError } from "../src/providers/providerHttpError";
import { runProviderRequestWithRetry } from "../src/providers/providerRetry";
import { parseOpenAICompatibleResponse } from "../src/providers/openAICompatibleResponse";
import { generationRunContext } from "../src/services/generationRunContext";

function runtimeModule(filename: string, dependencies: Record<string, unknown>): Record<string, any> {
  const compiled = transformSync(readFileSync(filename, "utf8"), {
    loader: "ts", format: "cjs", target: "es2020",
    tsconfigRaw: { compilerOptions: { useDefineForClassFields: false } },
  }).code;
  const module = { exports: {} as Record<string, any> };
  runInNewContext(compiled, {
    module, exports: module.exports, AbortController, setTimeout, clearTimeout,
    require(id: string) {
      if (!(id in dependencies)) throw new Error("Unexpected runtime dependency: " + id);
      return dependencies[id];
    },
  });
  return module.exports;
}

function localProviderFixture(
  name: "ollama" | "lmstudio",
  settings: Record<string, unknown>,
  axios: Record<string, unknown>,
) {
  const configuration = { getDocuMintConfiguration: () => ({ get: (key: string) => settings[key] }) };
  const base = runtimeModule("src/providers/aiProvider.ts", {
    "../config/configuration": configuration,
    "../config/secretStorage": { SecretStorageManager: { getInstance: () => ({}) } },
    "./chunkDocumentationMerge": {},
    "./chunkTokenBudget": {},
    "./providerRequestStartScheduler": { ProviderRequestStartScheduler },
    "./contextOutputBudget": { resolveContextOutputTokenBudget },
    "./outputTokenLimitCore": { resolveOutputTokenLimit },
  });
  const provider = runtimeModule("src/providers/localOpenAICompatibleProvider.ts", {
    "../config/configuration": configuration,
    axios, "./aiProvider": base,
    "./localProviderPolicy": localProviderPolicy,
    "./localRuntimePolicy": localRuntimePolicy,
    "./openAICompatibleResponse": { parseOpenAICompatibleResponse },
    "./providerHttpError": { normalizeProviderRequestError },
    "./providerRetry": { runProviderRequestWithRetry },
    "../services/generationRunContext": { generationRunContext },
  });
  return new provider.LocalOpenAICompatibleProvider({}, name);
}

test("Ollama native preflight and raw generation share the measured context and ignore cloud output caps", async () => {
  let loaded = 4096;
  const posts: Array<{ url: string; body: any; options: any }> = [];
  const provider = localProviderFixture("ollama", {
    model: "qwen3:14b", localContextWindow: 16384, maxTokens: 4000,
  }, {
    async get(url: string) {
      assert.equal(url, "http://127.0.0.1:11434/api/ps");
      return { data: { models: [{ name: "qwen3:14b", context_length: loaded }] } };
    },
    async post(url: string, body: any, options: any) {
      posts.push({ url, body, options });
      if (url.endsWith("/api/show")) return { data: {
        capabilities: ["completion", "thinking"],
        model_info: { "general.architecture": "qwen3", "qwen3.context_length": 40960 },
      } };
      assert.equal(url, "http://127.0.0.1:11434/api/chat");
      if (!body.messages.length) {
        loaded = body.options.num_ctx;
        return { data: { done_reason: "load" } };
      }
      return { data: { message: { content: "Documentation", thinking: "not documentation" }, eval_count: 4 } };
    },
  });
  const runtime = await provider.prepareLocalRuntime("qwen3:14b");
  assert.equal(runtime.contextWindow, 16384);
  assert.equal(runtime.concurrency, 1);
  const result = await provider.generateMarkdownFromPrompt({ systemPrompt: "1234", userPrompt: "1234", model: "qwen3:14b" });
  assert.equal(result.documentation, "Documentation");
  const request = posts[posts.length - 1];
  assert.equal(request.body.options.num_ctx, 16384);
  assert.equal(request.body.options.num_predict, 16384 - 2 - 500);
  assert.equal(request.body.think, false);
  assert.equal(request.options.timeout, 0);
  assert.equal(request.options.maxRedirects, 0);
  assert.equal(request.options.proxy, false);
  assert.equal(posts.length, 3, "model metadata and preload must not repeat for each request");
});

test("LM Studio native inference is stateless, uses loaded slots and disables supported reasoning", async () => {
  const posts: Array<{ url: string; body: any }> = [];
  const provider = localProviderFixture("lmstudio", { model: "qwen" }, {
    async get(url: string) {
      assert.equal(url, "http://127.0.0.1:1234/api/v1/models");
      return { data: { models: [{
        key: "qwen", max_context_length: 65536,
        capabilities: { reasoning: { allowed_options: ["off", "on"] } },
        loaded_instances: [{ id: "loaded-qwen", config: { context_length: 32768, parallel: 3 } }],
      }] } };
    },
    async post(url: string, body: any) {
      posts.push({ url, body });
      return { data: { output: [{ type: "message", content: "Final" }] } };
    },
  });
  const runtime = await provider.prepareLocalRuntime("qwen");
  assert.equal(runtime.contextWindow, 32768);
  assert.equal(runtime.concurrency, 3);
  await provider.generateMarkdownFromPrompt({ systemPrompt: "System", userPrompt: "User", model: "qwen", maxTokens: 12000 });
  assert.equal(posts.length, 1);
  assert.equal(posts[0].url, "http://127.0.0.1:1234/api/v1/chat");
  assert.equal(posts[0].body.model, "loaded-qwen");
  assert.equal(posts[0].body.store, false);
  assert.equal(posts[0].body.integrations.length, 0);
  assert.equal(posts[0].body.reasoning, "off");
  assert.equal(posts[0].body.max_output_tokens, 12000);
});
