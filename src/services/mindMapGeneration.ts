import { createHash } from "crypto";
import type { BaseAIProvider } from "../providers/aiProvider";
import type { RawMarkdownPromptParams } from "../providers/aiProvider";
import type { LocalDocumentationModel } from "./localDocumentationModel";
import {
  buildLocalMindMap,
  MIND_MAP_LIMITS,
  parseAiMindMapResponse,
  type MindMapData,
} from "./mindMapModel";
import { buildMindMapPrompt } from "./mindMapPrompt";
import { normalizeMindMapMode, type MindMapMode } from "./mindMapPolicy";

export const MIND_MAP_CACHE_FILE = ".documint-mind-map-cache.json";
export const MIND_MAP_CACHE_VERSION = "mind-map-cache-v1";
export const MAX_MIND_MAP_CACHE_BYTES = 2 * 1024 * 1024;
const PROMPT_VERSION = "mind-map-prompt-v2";
const MAX_PROMPT_CHARACTERS = 48_000;
const RESPONSE_RESERVE_TOKENS = 2_048;
const REQUEST_RESERVE_TOKENS = 500;

export interface MindMapCacheEntry {
  version: typeof MIND_MAP_CACHE_VERSION;
  key: string;
  response: string;
}

export type MindMapProvider = Pick<
  BaseAIProvider,
  "generateMarkdownFromPrompt" | "getMaxContextWindow" | "getTokenCount"
>;

export interface MindMapGenerationOptions {
  source: LocalDocumentationModel;
  mode?: MindMapMode;
  provider?: MindMapProvider;
  providerName: string;
  model?: string;
  contextWindow?: number;
  endpoint?: string;
  temperature?: number;
  maxTokens?: number;
  runtimeFingerprint?: string;
  /** Includes source bodies when the caller has them; never persisted verbatim. */
  sourceFingerprint?: string;
  rateLimitDelay?: number;
  cancellationToken?: RawMarkdownPromptParams["cancellationToken"];
  /** Rejects a map/cache if mutable provider settings drift during the run. */
  isConfigurationCurrent?: () => boolean;
  cache?: MindMapCacheEntry;
}

export interface MindMapGenerationResult {
  data?: MindMapData;
  status: "off" | "local" | "generated" | "cached" | "fallback";
  /** Only successful, validated responses are eligible for persistence. */
  cache?: MindMapCacheEntry;
}

/**
 * Generates one bounded conceptual map through the selected provider. The
 * provider transport retains its own rate limiting, retry and abort handling;
 * this layer only accepts source-validated JSON and never model-authored HTML.
 * It has no VS Code runtime or filesystem dependency so failures and cancellation
 * can be exercised without credentials or a live provider.
 */
export async function generateMindMap(
  options: MindMapGenerationOptions,
): Promise<MindMapGenerationResult> {
  throwIfCancelled(options);
  const mode = normalizeMindMapMode(options.mode);
  if (mode === "off") return { status: "off" };

  const data = buildLocalMindMap(options.source);
  if (mode === "local") return { data, status: "local" };

  const fallback = (): MindMapGenerationResult => ({
    data: {
      ...data,
      notice: [
        data.notice,
        "AI grouping is unavailable for this run. The source map remains available.",
      ].filter(Boolean).join(" "),
    },
    status: "fallback",
  });

  const provider = options.provider;
  if (!provider) return fallback();

  try {
    if (options.isConfigurationCurrent?.() === false) return fallback();
    const contextWindow = positiveInteger(options.contextWindow) ??
      positiveInteger(provider.getMaxContextWindow(options.model));
    if (!contextWindow) return fallback();
    const availableInputTokens = Math.min(
      Math.floor(contextWindow / 2),
      contextWindow - RESPONSE_RESERVE_TOKENS - REQUEST_RESERVE_TOKENS,
    );
    if (availableInputTokens <= 0) return fallback();

    const prompt = buildMindMapPrompt(
      options.source,
      Math.min(MAX_PROMPT_CHARACTERS, availableInputTokens * 4),
    );
    const inputTokens = provider.getTokenCount(prompt.systemPrompt) +
      provider.getTokenCount(prompt.userPrompt);
    if (!Number.isFinite(inputTokens) || inputTokens < 0 ||
        inputTokens + RESPONSE_RESERVE_TOKENS + REQUEST_RESERVE_TOKENS > contextWindow) {
      return fallback();
    }

    const key = createCacheKey(options, prompt, contextWindow);
    if (options.cache?.version === MIND_MAP_CACHE_VERSION && options.cache.key === key) {
      try {
        const ai = parseAiMindMapResponse(options.cache.response, options.source);
        throwIfCancelled(options);
        if (options.isConfigurationCurrent?.() === false) return fallback();
        return { data: { ...data, ai }, status: "cached" };
      } catch (error) {
        if (isCancellation(error, options)) throw error;
        // Even a matching cache is untrusted input. Discard invalid references
        // and request a replacement through the current provider.
      }
    }

    throwIfCancelled(options);
    if (options.isConfigurationCurrent?.() === false) return fallback();
    const result = await provider.generateMarkdownFromPrompt({
      ...prompt,
      model: options.model,
      maxTokens: options.maxTokens,
      rateLimitDelay: options.rateLimitDelay,
      cancellationToken: options.cancellationToken,
    });
    throwIfCancelled(options);
    if (options.isConfigurationCurrent?.() === false) return fallback();
    const ai = parseAiMindMapResponse(result.documentation, options.source);
    throwIfCancelled(options);
    return {
      data: { ...data, ai },
      status: "generated",
      cache: { version: MIND_MAP_CACHE_VERSION, key, response: result.documentation },
    };
  } catch (error) {
    if (isCancellation(error, options)) throw error;
    // Provider error messages may contain endpoint credentials or source text.
    // Keep them out of portable artifacts and retain the verified source view.
    return fallback();
  }
}

export function parseMindMapCache(text: string): MindMapCacheEntry | undefined {
  if (text.length > MIND_MAP_LIMITS.responseCharacters * 6 + 1_024) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    const entry = value as Partial<MindMapCacheEntry>;
    if (entry.version !== MIND_MAP_CACHE_VERSION ||
        typeof entry.key !== "string" || !/^[a-f0-9]{64}$/.test(entry.key) ||
        typeof entry.response !== "string" || !entry.response.trim() ||
        entry.response.length > MIND_MAP_LIMITS.responseCharacters) return undefined;
    return { version: entry.version, key: entry.key, response: entry.response };
  } catch {
    return undefined;
  }
}

function createCacheKey(
  options: MindMapGenerationOptions,
  prompt: { systemPrompt: string; userPrompt: string },
  contextWindow: number,
): string {
  return createHash("sha256").update(JSON.stringify({
    version: MIND_MAP_CACHE_VERSION,
    promptVersion: PROMPT_VERSION,
    provider: options.providerName,
    model: options.model ?? "",
    contextWindow,
    endpoint: options.endpoint ?? "",
    temperature: options.temperature ?? null,
    maxTokens: options.maxTokens ?? null,
    runtimeFingerprint: options.runtimeFingerprint,
    sourceFingerprint: options.sourceFingerprint ?? "",
    source: options.source,
    prompt,
  })).digest("hex");
}

function positiveInteger(value: number | undefined): number | undefined {
  return Number.isFinite(value) && value! > 0 ? Math.floor(value!) : undefined;
}

function throwIfCancelled(options: MindMapGenerationOptions): void {
  if (options.cancellationToken?.isCancellationRequested) {
    const error = new Error("Generation cancelled");
    error.name = "AbortError";
    throw error;
  }
}

function isCancellation(error: unknown, options: MindMapGenerationOptions): boolean {
  if (options.cancellationToken?.isCancellationRequested) return true;
  if (!error || typeof error !== "object") return false;
  const cancelled = error as { name?: string; code?: string };
  return cancelled.name === "AbortError" || cancelled.name === "CanceledError" ||
    cancelled.code === "ERR_CANCELED";
}
