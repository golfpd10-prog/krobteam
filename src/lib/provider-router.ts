import OpenAI from "openai";

import { db } from "@/lib/db";

/**
 * Shared Provider Router
 *
 * Every Department must go through this module to reach an LLM provider.
 * Phase 1 wires up a real OpenAI adapter and reuses the existing
 * ai_providers / ai_models / tenant_ai_provider_configs / tenant_ai_model_configs /
 * ai_request_logs tables for provider priority, model selection and usage
 * logging. Claude, Gemini, OpenRouter and Ollama are declared as first-class
 * providers but their adapters are placeholders until a later phase.
 */

// ---------------------------------------------------------------------------
// Shared interfaces
// ---------------------------------------------------------------------------

export type ProviderKey =
  | "openai"
  | "claude"
  | "gemini"
  | "openrouter"
  | "ollama";

const KNOWN_PROVIDER_KEYS: readonly ProviderKey[] = [
  "openai",
  "claude",
  "gemini",
  "openrouter",
  "ollama",
];

function isProviderKey(value: string): value is ProviderKey {
  return (KNOWN_PROVIDER_KEYS as readonly string[]).includes(value);
}

export type ChatRole = "system" | "user" | "assistant";

// Multi-part content -- only needed for messages that attach an image (the
// image QA check, see qa-image-reviewer.ts). Every existing call site keeps
// passing a plain string, unaffected. imageBase64 is sent as a data: URI,
// not a fetchable URL -- this app's /media/... route isn't guaranteed to be
// reachable from OpenAI's servers (no public domain in every deployment),
// so the image bytes travel in the request body instead.
export type ChatContentPart =
  | { type: "text"; text: string }
  | {
      type: "image";
      imageBase64: string;
      mimeType: string;
      detail?: "low" | "high" | "auto";
    };

export interface ChatMessage {
  role: ChatRole;
  content: string | ChatContentPart[];
}

export interface ChatJsonSchemaResponseFormat {
  type: "json_schema";
  jsonSchema: {
    name: string;
    strict?: boolean;
    schema: Record<string, unknown>;
  };
}

export type ChatResponseFormat =
  | { type: "text" }
  | { type: "json_object" }
  | ChatJsonSchemaResponseFormat;

export interface ChatRequest {
  tenantId?: number | null;
  departmentKey?: string | null;
  employeeKey?: string | null;
  model: string;
  temperature?: number;
  messages: ChatMessage[];
  responseFormat?: ChatResponseFormat;
}

export interface EmbeddingRequest {
  tenantId?: number | null;
  departmentKey?: string | null;
  employeeKey?: string | null;
  model: string;
  input: string[];
}

export interface ChatUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface EmbeddingUsage {
  promptTokens: number;
  totalTokens: number;
}

export interface ProviderCost {
  amountUsd: number | null;
}

export interface ChatResponse {
  provider: ProviderKey;
  model: string;
  content: string | null;
  usage: ChatUsage;
  cost: ProviderCost;
  latencyMs: number;
  retryAttempts: number;
}

export interface EmbeddingResultItem {
  index: number;
  embedding: number[];
}

export interface EmbeddingResponse {
  provider: ProviderKey;
  model: string;
  results: EmbeddingResultItem[];
  usage: EmbeddingUsage;
  cost: ProviderCost;
  latencyMs: number;
  retryAttempts: number;
}

export interface ProviderErrorOptions {
  retryable?: boolean;
  cause?: unknown;
}

export class ProviderError extends Error {
  readonly provider: ProviderKey;
  readonly retryable: boolean;

  constructor(
    provider: ProviderKey,
    message: string,
    options: ProviderErrorOptions = {},
  ) {
    super(
      message,
      options.cause !== undefined
        ? { cause: options.cause }
        : undefined,
    );
    this.name = "ProviderError";
    this.provider = provider;
    this.retryable = options.retryable ?? false;
  }
}

export interface RetryResult<T> {
  value: T;
  attempts: number;
}

interface ProviderChatResult {
  content: string | null;
  model: string;
  usage: ChatUsage;
}

interface ProviderEmbeddingResult {
  model: string;
  results: EmbeddingResultItem[];
  usage: EmbeddingUsage;
}

interface ProviderAdapter {
  key: ProviderKey;
  chat(request: ChatRequest): Promise<ProviderChatResult>;
  embeddings(
    request: EmbeddingRequest,
  ): Promise<ProviderEmbeddingResult>;
}

function notImplementedAdapter(
  key: ProviderKey,
): ProviderAdapter {
  return {
    key,
    async chat(): Promise<ProviderChatResult> {
      throw new ProviderError(
        key,
        `${key} chat adapter is not implemented yet`,
        { retryable: false },
      );
    },
    async embeddings(): Promise<ProviderEmbeddingResult> {
      throw new ProviderError(
        key,
        `${key} embeddings adapter is not implemented yet`,
        { retryable: false },
      );
    },
  };
}

// ---------------------------------------------------------------------------
// OpenAI adapter (the only provider implemented in this phase)
// ---------------------------------------------------------------------------

let openAIClient: OpenAI | null = null;

export function getOpenAIClient(): OpenAI {
  const apiKey = process.env.OPENAI_API_KEY;

  if (!apiKey) {
    throw new Error("OPENAI_API_KEY is not configured");
  }

  if (!openAIClient) {
    openAIClient = new OpenAI({
      apiKey,
    });
  }

  return openAIClient;
}

function toOpenAIResponseFormat(
  responseFormat: ChatResponseFormat | undefined,
): OpenAI.Chat.Completions.ChatCompletionCreateParams["response_format"] {
  if (!responseFormat) {
    return undefined;
  }

  if (responseFormat.type === "json_schema") {
    return {
      type: "json_schema",
      json_schema: {
        name: responseFormat.jsonSchema.name,
        strict: responseFormat.jsonSchema.strict,
        schema: responseFormat.jsonSchema.schema,
      },
    };
  }

  return { type: responseFormat.type };
}

function isRetryableOpenAIError(error: unknown): boolean {
  if (!(error instanceof OpenAI.APIError)) {
    return false;
  }

  if (error.status === 429) {
    return true;
  }

  return typeof error.status === "number" && error.status >= 500;
}

function toOpenAIMessageContent(
  content: string | ChatContentPart[],
) {
  if (typeof content === "string") {
    return content;
  }

  return content.map((part) =>
    part.type === "text"
      ? { type: "text" as const, text: part.text }
      : {
          type: "image_url" as const,
          image_url: {
            url: `data:${part.mimeType};base64,${part.imageBase64}`,
            detail: part.detail ?? "auto",
          },
        },
  );
}

const openAIAdapter: ProviderAdapter = {
  key: "openai",

  async chat(request: ChatRequest): Promise<ProviderChatResult> {
    const client = getOpenAIClient();

    const completion = await client.chat.completions.create({
      model: request.model,
      temperature: request.temperature,
      response_format: toOpenAIResponseFormat(
        request.responseFormat,
      ),
      messages: request.messages.map((message) => ({
        role: message.role,
        content: toOpenAIMessageContent(message.content),
      })) as OpenAI.Chat.ChatCompletionMessageParam[],
    });

    return {
      content:
        completion.choices[0]?.message?.content?.trim() ?? null,
      model: completion.model,
      usage: {
        promptTokens: completion.usage?.prompt_tokens ?? 0,
        completionTokens:
          completion.usage?.completion_tokens ?? 0,
        totalTokens: completion.usage?.total_tokens ?? 0,
      },
    };
  },

  async embeddings(
    request: EmbeddingRequest,
  ): Promise<ProviderEmbeddingResult> {
    const client = getOpenAIClient();

    const response = await client.embeddings.create({
      model: request.model,
      input: request.input,
      encoding_format: "float",
    });

    if (response.data.length !== request.input.length) {
      throw new Error(
        `OpenAI embedding count mismatch: requested ${request.input.length}, received ${response.data.length}`,
      );
    }

    return {
      model: response.model,
      results: response.data.map((item) => ({
        index: item.index,
        embedding: item.embedding,
      })),
      usage: {
        promptTokens: response.usage?.prompt_tokens ?? 0,
        totalTokens: response.usage?.total_tokens ?? 0,
      },
    };
  },
};

// ---------------------------------------------------------------------------
// Provider registry
// ---------------------------------------------------------------------------

const ADAPTERS: Record<ProviderKey, ProviderAdapter> = {
  openai: openAIAdapter,
  claude: notImplementedAdapter("claude"),
  gemini: notImplementedAdapter("gemini"),
  openrouter: notImplementedAdapter("openrouter"),
  ollama: notImplementedAdapter("ollama"),
};

// ---------------------------------------------------------------------------
// Tenant-aware provider / model resolution
// ---------------------------------------------------------------------------

interface ProviderCandidate {
  providerKey: ProviderKey;
  providerId: number | null;
  retryCount: number;
}

const DEFAULT_CANDIDATE: ProviderCandidate = {
  providerKey: "openai",
  providerId: null,
  retryCount: 2,
};

interface TenantProviderConfigRow {
  provider_key: string;
  provider_id: string;
  retry_count: number;
}

async function resolveProviderCandidates(
  tenantId: number | null | undefined,
): Promise<ProviderCandidate[]> {
  if (!tenantId) {
    return [DEFAULT_CANDIDATE];
  }

  try {
    const { rows } = await db.query<TenantProviderConfigRow>(
      `SELECT p.provider_key AS provider_key,
              p.id AS provider_id,
              c.retry_count AS retry_count
         FROM tenant_ai_provider_configs c
         JOIN ai_providers p ON p.id = c.provider_id
        WHERE c.tenant_id = $1
          AND c.enabled = true
          AND p.enabled = true
        ORDER BY c.priority ASC`,
      [tenantId],
    );

    const candidates = rows
      .filter((row) => isProviderKey(row.provider_key))
      .map((row) => ({
        providerKey: row.provider_key as ProviderKey,
        providerId: Number(row.provider_id),
        retryCount: row.retry_count,
      }));

    if (candidates.length > 0) {
      return candidates;
    }
  } catch (error) {
    console.error(
      "Provider Router: failed to resolve tenant provider config, falling back to default",
      error,
    );
  }

  return [DEFAULT_CANDIDATE];
}

async function lookupProviderId(
  providerKey: ProviderKey,
): Promise<number | null> {
  try {
    const { rows } = await db.query<{ id: string }>(
      `SELECT id FROM ai_providers WHERE provider_key = $1`,
      [providerKey],
    );

    return rows[0] ? Number(rows[0].id) : null;
  } catch {
    return null;
  }
}

interface ModelPricing {
  modelId: number | null;
  inputPricePerMillion: number | null;
  outputPricePerMillion: number | null;
}

async function lookupModelPricing(
  providerId: number | null,
  modelKey: string,
): Promise<ModelPricing> {
  if (!providerId) {
    return {
      modelId: null,
      inputPricePerMillion: null,
      outputPricePerMillion: null,
    };
  }

  try {
    const { rows } = await db.query<{
      id: string;
      input_price_per_million: string | null;
      output_price_per_million: string | null;
    }>(
      `SELECT id, input_price_per_million, output_price_per_million
         FROM ai_models
        WHERE provider_id = $1 AND model_key = $2
        LIMIT 1`,
      [providerId, modelKey],
    );

    const row = rows[0];

    if (!row) {
      return {
        modelId: null,
        inputPricePerMillion: null,
        outputPricePerMillion: null,
      };
    }

    return {
      modelId: Number(row.id),
      inputPricePerMillion:
        row.input_price_per_million !== null
          ? Number(row.input_price_per_million)
          : null,
      outputPricePerMillion:
        row.output_price_per_million !== null
          ? Number(row.output_price_per_million)
          : null,
    };
  } catch {
    return {
      modelId: null,
      inputPricePerMillion: null,
      outputPricePerMillion: null,
    };
  }
}

function computeChatCost(
  usage: ChatUsage,
  pricing: ModelPricing,
): number | null {
  if (
    pricing.inputPricePerMillion === null ||
    pricing.outputPricePerMillion === null
  ) {
    return null;
  }

  return (
    (usage.promptTokens / 1_000_000) *
      pricing.inputPricePerMillion +
    (usage.completionTokens / 1_000_000) *
      pricing.outputPricePerMillion
  );
}

function computeEmbeddingCost(
  usage: EmbeddingUsage,
  pricing: ModelPricing,
): number | null {
  if (pricing.inputPricePerMillion === null) {
    return null;
  }

  return (
    (usage.totalTokens / 1_000_000) * pricing.inputPricePerMillion
  );
}

// ---------------------------------------------------------------------------
// Retry
// ---------------------------------------------------------------------------

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withRetry<T>(
  maxAttempts: number,
  isRetryable: (error: unknown) => boolean,
  fn: () => Promise<T>,
): Promise<RetryResult<T>> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const value = await fn();
      return { value, attempts: attempt };
    } catch (error) {
      lastError = error;

      if (attempt === maxAttempts || !isRetryable(error)) {
        throw error;
      }

      await sleep(2 ** (attempt - 1) * 250);
    }
  }

  throw lastError;
}

function isRetryableProviderError(error: unknown): boolean {
  if (error instanceof ProviderError) {
    return error.retryable;
  }

  return isRetryableOpenAIError(error);
}

// ---------------------------------------------------------------------------
// Usage / cost / latency logging
// ---------------------------------------------------------------------------

interface RequestLogEntry {
  tenantId: number | null;
  providerId: number | null;
  modelId: number | null;
  departmentKey: string | null;
  employeeKey: string | null;
  requestType: "chat" | "embedding";
  success: boolean;
  retryAttempt: number;
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  estimatedCost: number | null;
  latencyMs: number;
  errorMessage: string | null;
}

async function logRequest(entry: RequestLogEntry): Promise<void> {
  try {
    await db.query(
      `INSERT INTO ai_request_logs (
         tenant_id, provider_id, model_id, department_key, employee_key,
         request_type, success, retry_attempt, prompt_tokens,
         completion_tokens, total_tokens, estimated_cost, latency_ms,
         error_message
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        entry.tenantId,
        entry.providerId,
        entry.modelId,
        entry.departmentKey,
        entry.employeeKey,
        entry.requestType,
        entry.success,
        entry.retryAttempt,
        entry.promptTokens,
        entry.completionTokens,
        entry.totalTokens,
        entry.estimatedCost,
        entry.latencyMs,
        entry.errorMessage,
      ],
    );
  } catch (error) {
    console.error(
      "Provider Router: failed to write ai_request_logs entry",
      error,
    );
  }
}

function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// ---------------------------------------------------------------------------
// Public router API
// ---------------------------------------------------------------------------

export async function routeChatCompletion(
  request: ChatRequest,
): Promise<ChatResponse> {
  const candidates = await resolveProviderCandidates(
    request.tenantId ?? null,
  );

  let lastError: unknown = null;

  for (const candidate of candidates) {
    const adapter = ADAPTERS[candidate.providerKey];
    const providerId =
      candidate.providerId ??
      (await lookupProviderId(candidate.providerKey));
    const startedAt = Date.now();

    try {
      const { value: result, attempts } = await withRetry(
        Math.max(1, candidate.retryCount + 1),
        isRetryableProviderError,
        () => adapter.chat(request),
      );

      const latencyMs = Date.now() - startedAt;
      const pricing = await lookupModelPricing(
        providerId,
        result.model,
      );
      const cost = computeChatCost(result.usage, pricing);

      await logRequest({
        tenantId: request.tenantId ?? null,
        providerId,
        modelId: pricing.modelId,
        departmentKey: request.departmentKey ?? null,
        employeeKey: request.employeeKey ?? null,
        requestType: "chat",
        success: true,
        retryAttempt: attempts - 1,
        promptTokens: result.usage.promptTokens,
        completionTokens: result.usage.completionTokens,
        totalTokens: result.usage.totalTokens,
        estimatedCost: cost,
        latencyMs,
        errorMessage: null,
      });

      return {
        provider: candidate.providerKey,
        model: result.model,
        content: result.content,
        usage: result.usage,
        cost: { amountUsd: cost },
        latencyMs,
        retryAttempts: attempts,
      };
    } catch (error) {
      lastError = error;

      await logRequest({
        tenantId: request.tenantId ?? null,
        providerId,
        modelId: null,
        departmentKey: request.departmentKey ?? null,
        employeeKey: request.employeeKey ?? null,
        requestType: "chat",
        success: false,
        retryAttempt: candidate.retryCount,
        promptTokens: null,
        completionTokens: null,
        totalTokens: null,
        estimatedCost: null,
        latencyMs: Date.now() - startedAt,
        errorMessage: errorMessageOf(error),
      });
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("All AI providers failed to complete the chat request");
}

export async function routeEmbeddings(
  request: EmbeddingRequest,
): Promise<EmbeddingResponse> {
  const candidates = await resolveProviderCandidates(
    request.tenantId ?? null,
  );

  let lastError: unknown = null;

  for (const candidate of candidates) {
    const adapter = ADAPTERS[candidate.providerKey];
    const providerId =
      candidate.providerId ??
      (await lookupProviderId(candidate.providerKey));
    const startedAt = Date.now();

    try {
      const { value: result, attempts } = await withRetry(
        Math.max(1, candidate.retryCount + 1),
        isRetryableProviderError,
        () => adapter.embeddings(request),
      );

      const latencyMs = Date.now() - startedAt;
      const pricing = await lookupModelPricing(
        providerId,
        result.model,
      );
      const cost = computeEmbeddingCost(result.usage, pricing);

      await logRequest({
        tenantId: request.tenantId ?? null,
        providerId,
        modelId: pricing.modelId,
        departmentKey: request.departmentKey ?? null,
        employeeKey: request.employeeKey ?? null,
        requestType: "embedding",
        success: true,
        retryAttempt: attempts - 1,
        promptTokens: result.usage.promptTokens,
        completionTokens: null,
        totalTokens: result.usage.totalTokens,
        estimatedCost: cost,
        latencyMs,
        errorMessage: null,
      });

      return {
        provider: candidate.providerKey,
        model: result.model,
        results: result.results,
        usage: result.usage,
        cost: { amountUsd: cost },
        latencyMs,
        retryAttempts: attempts,
      };
    } catch (error) {
      lastError = error;

      await logRequest({
        tenantId: request.tenantId ?? null,
        providerId,
        modelId: null,
        departmentKey: request.departmentKey ?? null,
        employeeKey: request.employeeKey ?? null,
        requestType: "embedding",
        success: false,
        retryAttempt: candidate.retryCount,
        promptTokens: null,
        completionTokens: null,
        totalTokens: null,
        estimatedCost: null,
        latencyMs: Date.now() - startedAt,
        errorMessage: errorMessageOf(error),
      });
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(
        "All AI providers failed to complete the embedding request",
      );
}
