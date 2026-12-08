import * as vscode from "vscode";
import axios from "axios";
import { getDocuMintConfiguration } from "../config/configuration";
import { DocumentationContext, DocumentationResult } from "../types";
import { ApiCallParams, BaseAIProvider, RawMarkdownPromptParams } from "./aiProvider";
import { parseOpenAICompatibleResponse } from "./openAICompatibleResponse";
import { normalizeProviderRequestError } from "./providerHttpError";
import {
  getLocalPresetDefinition, LocalPresetProviderName,
  localPresetModelRequiredMessage, resolveLocalPresetModel,
} from "./localProviderPolicy";
import { runProviderRequestWithRetry } from "./providerRetry";
import { generationRunContext } from "../services/generationRunContext";
import {
  type LocalRuntimeInfo, record, records, positiveInteger, ollamaLoadedContext,
  ollamaModelContext, ollamaThinking, lmStudioThinking, selectLmStudioModel,
  resolveLocalContext, resolveLocalOutputLimit, resolveLocalConcurrency,
  resolveLocalTimeout, parseNativeLocalResponse, emptyLocalInferenceMetrics,
  recordLocalInference, type LocalInferenceMetrics,
} from "./localRuntimePolicy";

const OLLAMA = "http://127.0.0.1:11434";
const LM_STUDIO = "http://127.0.0.1:1234";

interface RuntimeProbe {
  contextWindow: number;
  requestModel: string;
  transport: LocalRuntimeInfo["transport"];
  thinking?: boolean | string;
  parallel?: number;
}

const metadataOptions = (signal?: AbortSignal) => ({
  timeout: 10_000, maxRedirects: 0, proxy: false as const, maxContentLength: 8_000_000, signal,
});

/**
 * Run-scoped local runtime. Model metadata is obtained exclusively from the
 * fixed loopback server; no cloud catalogue or guessed model ceiling is used.
 */
export class LocalOpenAICompatibleProvider extends BaseAIProvider {
  public readonly isLocal = true;
  public readonly name: LocalPresetProviderName;
  private runtime?: LocalRuntimeInfo;
  private preparation?: Promise<LocalRuntimeInfo>;
  private preparedModel?: string;
  private readonly inferenceMetrics = emptyLocalInferenceMetrics();

  public getLocalInferenceMetrics(): LocalInferenceMetrics { return { ...this.inferenceMetrics }; }

  constructor(context: vscode.ExtensionContext, provider: LocalPresetProviderName) {
    super(context);
    this.name = provider;
  }

  protected defaultModel(): string { return ""; }

  public async prepareLocalRuntime(
    requestedModel?: string, contextWindow?: number, cancellationToken?: vscode.CancellationToken,
  ): Promise<LocalRuntimeInfo> {
    const model = this.resolveLocalModel(requestedModel);
    if (cancellationToken?.isCancellationRequested) throw new Error("Generation cancelled");
    if (this.preparation) {
      if (model !== this.preparedModel) throw new Error("Local model changed during a generation run; start a new run.");
      const runtime = await this.preparation;
      if (positiveInteger(contextWindow) && contextWindow !== runtime.contextWindow) {
        throw new Error("Local context changed during a generation run; start a new run.");
      }
      return runtime;
    }
    this.preparedModel = model;
    this.preparation = this.probeRuntime(model, contextWindow, cancellationToken);
    try {
      this.runtime = await this.preparation;
      return this.runtime;
    } catch (error) {
      this.preparation = undefined;
      this.preparedModel = undefined;
      throw error;
    }
  }

  public async generateDocumentation(context: DocumentationContext): Promise<DocumentationResult> {
    const runtime = await this.prepareLocalRuntime(context.model, context.contextWindow, context.cancellationToken);
    return this.generateWithMessages({ ...context, model: runtime.model, rateLimitDelay: 0 }, runtime.model, "");
  }

  public async generateMarkdownFromPrompt(params: RawMarkdownPromptParams): Promise<DocumentationResult> {
    const runtime = await this.prepareLocalRuntime(params.model, generationRunContext.getContextWindow(), params.cancellationToken);
    return super.generateMarkdownFromPrompt({ ...params, model: runtime.model, rateLimitDelay: 0 });
  }

  getMaxContextWindow(model?: string): number {
    return this.requireRuntime(model).contextWindow;
  }

  protected getMaxOutputTokens(model?: string): number {
    return this.requireRuntime(model).maxOutputTokens;
  }

  private requireRuntime(model?: string): LocalRuntimeInfo {
    if (!this.runtime || (model && model !== this.runtime.model)) {
      throw new Error("Local runtime context is not initialized for the selected model.");
    }
    return this.runtime;
  }

  private async probeRuntime(
    model: string, explicitWindow?: number, cancellationToken?: vscode.CancellationToken,
  ): Promise<LocalRuntimeInfo> {
    const cfg = getDocuMintConfiguration();
    const requested = positiveInteger(explicitWindow) ?? positiveInteger(cfg.get<number>("localContextWindow"));
    const thinking = cfg.get<boolean>("localThinking") === true;
    const timeoutMs = resolveLocalTimeout(cfg.get<number>("localRequestTimeoutMs"));
    const configuredOutput = cfg.get<number>("localMaxTokens");
    const configuredParallel = cfg.get<number>("localConcurrentRequests");
    const configuredTemperature = cfg.get<number>("temperature");
    const temperature = typeof configuredTemperature === "number" && Number.isFinite(configuredTemperature)
      ? configuredTemperature : 0.3;
    const controller = new AbortController();
    const subscription = cancellationToken?.onCancellationRequested(() => controller.abort());
    if (cancellationToken?.isCancellationRequested) controller.abort();
    try {
      const probe = this.name === "ollama"
        ? await this.probeOllama(model, requested, thinking, timeoutMs, controller.signal)
        : await this.probeLmStudio(model, requested, thinking, timeoutMs, controller.signal);
      controller.signal.throwIfAborted();
      const maxOutputTokens = resolveLocalOutputLimit(probe.contextWindow, configuredOutput);
      const concurrency = resolveLocalConcurrency(configuredParallel, probe.parallel);
      const identity = {
        provider: this.name, model, ...probe, maxOutputTokens, concurrency, temperature,
      };
      return {
        ...identity, timeoutMs,
        fingerprint: JSON.stringify({
          policy: "local-runtime-v1", provider: this.name, model,
          requestModel: probe.requestModel, contextWindow: probe.contextWindow,
          transport: probe.transport, thinking: probe.thinking, maxOutputTokens, temperature,
        }),
      };
    } catch (error) {
      throw normalizeProviderRequestError(error, getLocalPresetDefinition(this.name).label, false);
    } finally {
      subscription?.dispose();
    }
  }

  private async probeOllama(
    model: string, requested: number | undefined, thinking: boolean, timeout: number, signal: AbortSignal,
  ): Promise<RuntimeProbe> {
    const metadata = metadataOptions(signal);
    const show = (await axios.post(OLLAMA + "/api/show", { model }, metadata)).data;
    const maximum = ollamaModelContext(show);
    if (requested && maximum && requested > maximum) {
      throw new Error("Requested Ollama context exceeds the model's reported maximum (" + maximum + " tokens).");
    }
    const readLoaded = async () => ollamaLoadedContext(
      (await axios.get(OLLAMA + "/api/ps", metadata)).data, model,
    );
    let loaded = await readLoaded();
    if (!loaded || (requested && requested > loaded)) {
      // An empty native request loads the model without spending generation tokens.
      await axios.post(OLLAMA + "/api/chat", {
        model, messages: [], stream: false,
        ...(requested ? { options: { num_ctx: requested } } : {}),
      }, { ...metadata, timeout });
      loaded = await readLoaded();
    }
    return {
      contextWindow: resolveLocalContext(loaded, requested, maximum),
      requestModel: model, transport: "ollama",
      thinking: ollamaThinking(show, thinking),
    };
  }

  private async probeLmStudio(
    model: string, requested: number | undefined, thinking: boolean, timeout: number, signal: AbortSignal,
  ): Promise<RuntimeProbe> {
    const metadata = metadataOptions(signal);
    let data: unknown;
    try {
      data = (await axios.get(LM_STUDIO + "/api/v1/models", metadata)).data;
    } catch (error) {
      // Only an absent native endpoint permits the older compatibility API.
      if (record(record(error)?.response)?.status !== 404) throw error;
      const legacy = (await axios.get(LM_STUDIO + "/api/v0/models", metadata)).data;
      const entry = records(record(legacy)?.data).find(item => item.id === model);
      const loaded = entry?.state === "loaded" ? positiveInteger(entry.context_length) : undefined;
      // Older runtimes may not expose the loaded context. An explicit value is
      // an operator-supplied budget, never an inferred hardware capacity.
      return {
        contextWindow: resolveLocalContext(loaded ?? requested, requested, positiveInteger(entry?.max_context_length)),
        requestModel: model, transport: "lmstudio-compatible",
      };
    }
    const selection = selectLmStudioModel(data, model);
    if (!selection) throw new Error("LM Studio did not report the selected model or loaded instance.");
    const maximum = positiveInteger(selection.model.max_context_length);
    if (requested && maximum && requested > maximum) throw new Error("Requested LM Studio context exceeds the model maximum.");
    let config = record(selection.instance?.config);
    let requestModel = typeof selection.instance?.id === "string" ? selection.instance.id : model;
    if (!selection.instance) {
      const loaded = record((await axios.post(LM_STUDIO + "/api/v1/models/load", {
        model, echo_load_config: true, ...(requested ? { context_length: requested } : {}),
      }, { ...metadata, timeout })).data);
      config = record(loaded?.load_config);
      if (typeof loaded?.instance_id === "string" && loaded.instance_id) requestModel = loaded.instance_id;
    }
    return {
      contextWindow: resolveLocalContext(config?.context_length, requested, maximum),
      requestModel, transport: "lmstudio-native",
      thinking: lmStudioThinking(selection.model, thinking),
      parallel: positiveInteger(config?.parallel),
    };
  }

  protected async callApi(params: ApiCallParams): Promise<DocumentationResult> {
    const definition = getLocalPresetDefinition(this.name);
    const runtime = this.requireRuntime(params.model);
    const { requestModel: model, contextWindow, transport, thinking, temperature } = runtime;
    const maxTokens = Math.min(params.maxTokens, runtime.maxOutputTokens);
    let endpoint = definition.chatCompletionsEndpoint;
    let body: Record<string, unknown> = { model, messages: params.messages, temperature, max_tokens: maxTokens, stream: false };
    if (transport === "ollama") {
      endpoint = OLLAMA + "/api/chat";
      body = {
        model, messages: params.messages, stream: false, truncate: false, shift: false,
        ...(thinking !== undefined ? { think: thinking } : {}),
        options: { num_ctx: contextWindow, num_predict: maxTokens, temperature },
      };
    } else if (transport === "lmstudio-native") {
      endpoint = LM_STUDIO + "/api/v1/chat";
      body = {
        model, stream: false, store: false, integrations: [],
        system_prompt: params.messages.filter(message => message.role === "system").map(message => message.content).join("\n\n"),
        input: params.messages.filter(message => message.role === "user").map(message => message.content).join("\n\n"),
        context_length: contextWindow, temperature, max_output_tokens: maxTokens,
        ...(thinking !== undefined ? { reasoning: thinking } : {}),
      };
    }
    const started = Date.now();
    let data: unknown;
    let failed = true;
    try {
      const response = await runProviderRequestWithRetry(
        () => axios.post(endpoint, body, {
          headers: { "Content-Type": "application/json" },
          timeout: runtime.timeoutMs, maxRedirects: 0, proxy: false, signal: params.signal,
        }),
        // Do not automatically repeat potentially minutes of local GPU work.
        { signal: params.signal, maxRetries: 0 },
      );
      data = response.data;
      const parsed = transport === "lmstudio-compatible"
        ? parseOpenAICompatibleResponse(data, definition.label)
        : parseNativeLocalResponse(data, transport);
      failed = false;
      return { ...parsed, model: params.model };
    } catch (error) {
      throw normalizeProviderRequestError(error, definition.label, false);
    } finally {
      recordLocalInference(this.inferenceMetrics, transport, data, Date.now() - started, failed);
    }
  }

  private resolveLocalModel(requestedModel?: string): string {
    const model = resolveLocalPresetModel(requestedModel, getDocuMintConfiguration().get<string>("model"));
    if (!model) throw new Error(localPresetModelRequiredMessage(this.name));
    return model;
  }
}
