import type { LocalPresetProviderName } from "./localProviderPolicy";
import { LOCAL_PROVIDER_REQUEST_TIMEOUT_MS } from "./providerRequestPolicy";

export interface LocalRuntimeInfo {
  provider: LocalPresetProviderName;
  model: string;
  requestModel: string;
  contextWindow: number;
  maxOutputTokens: number;
  concurrency: number;
  timeoutMs: number;
  transport: "ollama" | "lmstudio-native" | "lmstudio-compatible";
  thinking?: boolean | string;
  temperature: number;
  fingerprint: string;
}

export function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

export function positiveInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? value : undefined;
}

export function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.flatMap(item => { const entry = record(item); return entry ? [entry] : []; })
    : [];
}

function ollamaName(name: unknown): string {
  if (typeof name !== "string" || !name.trim()) return "";
  const normalized = name.trim().toLowerCase();
  return normalized.slice(normalized.lastIndexOf("/") + 1).includes(":")
    ? normalized : normalized + ":latest";
}

export function ollamaLoadedContext(data: unknown, model: string): number | undefined {
  const target = ollamaName(model);
  const matches = records(record(data)?.models).filter(
    entry => ollamaName(entry.name) === target || ollamaName(entry.model) === target,
  );
  const contexts = matches.map(entry => positiveInteger(entry.context_length));
  return contexts.length && contexts.every(value => value !== undefined)
    ? Math.min(...contexts as number[]) : undefined;
}

export function ollamaModelContext(data: unknown): number | undefined {
  const info = record(record(data)?.model_info);
  if (!info) return undefined;
  const architecture = info["general.architecture"];
  if (typeof architecture === "string") {
    return positiveInteger(info[architecture + ".context_length"]);
  }
  const values = Object.entries(info).filter(([key]) => key.endsWith(".context_length"))
    .map(([, value]) => positiveInteger(value)).filter((value): value is number => value !== undefined);
  return values.length === 1 ? values[0] : undefined;
}

/** Never send unsupported reasoning flags to non-thinking or named-only models. */
export function ollamaThinking(data: unknown, enabled: boolean): boolean | string | undefined {
  const root = record(data);
  const values = record(root?.thinking)?.values;
  if (Array.isArray(values)) {
    if (values.includes(enabled) && (enabled || values.some(value => value !== false))) return enabled;
    if (!enabled && values.includes("low")) return "low";
    return undefined;
  }
  if (Array.isArray(root?.capabilities) && root.capabilities.includes("thinking")) {
    const family = record(root?.details)?.family;
    if (family === "gptoss") return enabled ? undefined : "low";
    return enabled;
  }
  return undefined;
}

export function lmStudioThinking(data: unknown, enabled: boolean): string | undefined {
  const values = record(record(record(data)?.capabilities)?.reasoning)?.allowed_options;
  if (!Array.isArray(values)) return undefined;
  const desired = enabled ? "on" : "off";
  if (values.includes(desired)) return desired;
  return !enabled && values.includes("low") ? "low" : undefined;
}

export interface LmStudioSelection {
  model: Record<string, unknown>;
  instance?: Record<string, unknown>;
}

/** Match exact instance IDs first. Never borrow another model's context. */
export function selectLmStudioModel(data: unknown, id: string): LmStudioSelection | undefined {
  const models = records(record(data)?.models);
  const exact = models.flatMap(model => records(model.loaded_instances)
    .filter(instance => instance.id === id).map(instance => ({ model, instance })));
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) throw new Error("LM Studio returned duplicate model instance IDs.");
  const matched = models.filter(model => model.key === id);
  if (matched.length !== 1) return undefined;
  const instances = records(matched[0].loaded_instances);
  if (instances.length > 1) throw new Error("Select the exact loaded LM Studio instance ID to disambiguate context settings.");
  return { model: matched[0], instance: instances[0] };
}

export function resolveLocalContext(
  actual: unknown, requested?: number, modelMaximum?: number,
): number {
  const available = positiveInteger(actual);
  if (!available) throw new Error("The local runtime did not report a loaded context length. Update the runtime or load the selected model with a known context.");
  const maximum = positiveInteger(modelMaximum);
  const supported = maximum ? Math.min(available, maximum) : available;
  if (requested !== undefined && requested > supported) {
    throw new Error("The requested local context exceeds the loaded/model capacity (" + supported + " tokens). Increase the runtime context or lower documint.localContextWindow.");
  }
  return requested ?? supported;
}

export function resolveLocalOutputLimit(contextWindow: number, configured: unknown): number {
  return Math.min(contextWindow, positiveInteger(configured) ?? contextWindow);
}

export function resolveLocalConcurrency(configured: unknown, advertised?: number): number {
  // Ollama does not advertise parallel slots through /api/ps. One is the safe
  // automatic baseline; LM Studio can report loaded instance parallelism.
  const actual = positiveInteger(advertised);
  const requested = positiveInteger(configured);
  return Math.min(requested ?? actual ?? 1, actual ?? 15, 15);
}

export function resolveLocalTimeout(configured: unknown): number {
  // Axios treats zero as no inference timeout. Cancellation remains available.
  return positiveInteger(configured) ?? LOCAL_PROVIDER_REQUEST_TIMEOUT_MS;
}

/** Output reservation determines batch membership, not a generation cap. */
export function localBatchFits(
  contextWindow: number, outputLimit: number, inputTokens: number,
  fileCount: number, depth: "simple" | "basic" | "standard" | "comprehensive",
): boolean {
  const perFile = { simple: 256, basic: 512, standard: 1024, comprehensive: 1536 }[depth];
  const response = perFile * fileCount;
  return response <= outputLimit && inputTokens + response + 500 <= contextWindow;
}

export function parseNativeLocalResponse(
  data: unknown, transport: "ollama" | "lmstudio-native",
): { documentation: string; tokensUsed: number } {
  const root = record(data);
  const content = transport === "ollama"
    ? record(root?.message)?.content
    : records(root?.output).filter(item => item.type === "message" && typeof item.content === "string")
        .map(item => item.content as string).join("\n\n");
  const stats = record(root?.stats);
  const input = transport === "ollama" ? root?.prompt_eval_count : stats?.input_tokens;
  const output = transport === "ollama" ? root?.eval_count : stats?.total_output_tokens;
  const documentation = typeof content === "string" ? content.trim() : "";
  if (!documentation) throw new Error("Local model returned no final documentation content.");
  return { documentation, tokensUsed: (positiveInteger(input) ?? 0) + (positiveInteger(output) ?? 0) };
}

export interface LocalInferenceMetrics {
  requests: number;
  failed: number;
  reportedRequests: number;
  inputTokens: number;
  outputTokens: number;
  elapsedMs: number;
  decodeMs: number;
  decodeTokens: number;
}

export function emptyLocalInferenceMetrics(): LocalInferenceMetrics {
  return { requests: 0, failed: 0, reportedRequests: 0, inputTokens: 0, outputTokens: 0, elapsedMs: 0, decodeMs: 0, decodeTokens: 0 };
}

export function recordLocalInference(
  metrics: LocalInferenceMetrics, transport: LocalRuntimeInfo["transport"],
  data: unknown, elapsedMs: number, failed: boolean,
): void {
  metrics.requests++;
  metrics.elapsedMs += Math.max(0, elapsedMs);
  if (failed) metrics.failed++;
  const root = record(data);
  const stats = record(root?.stats);
  const usage = record(root?.usage);
  const rawInput = transport === "ollama" ? root?.prompt_eval_count :
    transport === "lmstudio-native" ? stats?.input_tokens : usage?.prompt_tokens;
  const rawOutput = transport === "ollama" ? root?.eval_count :
    transport === "lmstudio-native" ? stats?.total_output_tokens : usage?.completion_tokens;
  const valid = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  if (valid(rawInput) && valid(rawOutput)) {
    metrics.reportedRequests++;
    metrics.inputTokens += rawInput;
    metrics.outputTokens += rawOutput;
  }
  if (transport === "ollama" && valid(rawOutput) &&
      typeof root?.eval_duration === "number" && Number.isFinite(root.eval_duration) && root.eval_duration > 0) {
    metrics.decodeMs += root.eval_duration / 1_000_000;
    metrics.decodeTokens += rawOutput;
  }
}
