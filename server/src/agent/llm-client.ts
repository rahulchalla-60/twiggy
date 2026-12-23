import type { AppConfig } from "../config.js";

export interface LlmToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface LlmToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

export interface LlmChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: LlmToolCall[];
  tool_call_id?: string;
}

export interface LlmUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface LlmTurnResponse {
  content: string | null;
  toolCalls: LlmToolCall[];
  usage: LlmUsage;
  model: string;
  latencyMs: number;
}

export interface LlmClient {
  readonly model: string;
  readonly inputCostPer1M: number;
  readonly outputCostPer1M: number;
  complete(
    messages: readonly LlmChatMessage[],
    tools: readonly LlmToolDefinition[],
    options?: { temperature?: number; timeoutMs?: number },
  ): Promise<LlmTurnResponse>;
}

export function estimateCostUsd(
  usage: LlmUsage,
  inputCostPer1M: number,
  outputCostPer1M: number,
): number {
  const cost =
    (usage.promptTokens * inputCostPer1M +
      usage.completionTokens * outputCostPer1M) /
    1_000_000;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

export function createLlmClientFromConfig(
  config: Pick<
    AppConfig,
    | "LLM_BASE_URL"
    | "LLM_API_KEY"
    | "LLM_MODEL"
    | "LLM_INPUT_COST_PER_1M"
    | "LLM_OUTPUT_COST_PER_1M"
  >,
  overrideModel?: string,
): LlmClient | null {
  if (!config.LLM_BASE_URL || !config.LLM_API_KEY || !config.LLM_MODEL) {
    return null;
  }

  const baseUrl = config.LLM_BASE_URL.replace(/\/+$/, "");
  const apiKey = config.LLM_API_KEY;
  const model = overrideModel ?? config.LLM_MODEL;

  return {
    model,
    inputCostPer1M: config.LLM_INPUT_COST_PER_1M,
    outputCostPer1M: config.LLM_OUTPUT_COST_PER_1M,
    async complete(
      messages: readonly LlmChatMessage[],
      tools: readonly LlmToolDefinition[],
      options?: { temperature?: number; timeoutMs?: number },
    ): Promise<LlmTurnResponse> {
      const startedAt = Date.now();
      const body: Record<string, unknown> = {
        model,
        messages,
        temperature: options?.temperature ?? 0,
      };
      if (tools.length > 0) {
        body.tools = tools;
        body.tool_choice = "auto";
      }

      const timeoutMs = options?.timeoutMs ?? 30_000;
      const maxAttempts = 3;
      let lastError: Error | null = null;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        let retryable = true;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const res = await fetch(`${baseUrl}/chat/completions`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify(body),
            signal: controller.signal,
          });

          if (!res.ok) {
            const errText = await res.text().catch(() => "");
            // Provider bodies may echo private request data. Use them only for retry timing.
            const msg = `LLM request failed (${model}): HTTP ${res.status}`;
            retryable = res.status === 429 || res.status >= 500;
            if (attempt < maxAttempts && retryable) {
              lastError = new Error(msg);
              const retryAfterSec = Number(res.headers.get("retry-after"));
              const bodyRetryMatch = /try again in\s+([\d.]+)\s*s/i.exec(errText);
              const parsedBodySec = bodyRetryMatch
                ? Number(bodyRetryMatch[1])
                : Number.NaN;
              const hintSec =
                Number.isFinite(retryAfterSec) && retryAfterSec > 0
                  ? retryAfterSec
                  : Number.isFinite(parsedBodySec) && parsedBodySec > 0
                    ? parsedBodySec
                    : 0;
              const waitMs =
                hintSec > 0
                  ? Math.min(20_000, Math.ceil(hintSec * 1000) + 400)
                  : 1500 * attempt;
              await new Promise((r) => setTimeout(r, waitMs));
              continue;
            }
            throw new Error(msg);
          }

          const json = (await res.json()) as {
            model?: string;
            choices?: Array<{
              message?: {
                content?: string | null;
                tool_calls?: LlmToolCall[];
              };
            }>;
            usage?: {
              prompt_tokens?: number;
              completion_tokens?: number;
              total_tokens?: number;
            };
          };

          const msg = json.choices?.[0]?.message;
          const promptTokens = json.usage?.prompt_tokens ?? 0;
          const completionTokens = json.usage?.completion_tokens ?? 0;

          return {
            content: msg?.content ?? null,
            toolCalls: msg?.tool_calls ?? [],
            usage: {
              promptTokens,
              completionTokens,
              totalTokens:
                json.usage?.total_tokens ?? promptTokens + completionTokens,
            },
            model: json.model ?? model,
            latencyMs: Date.now() - startedAt,
          };
        } catch (err) {
          lastError =
            err instanceof Error ? err : new Error("Unknown LLM error");
          if (!retryable || attempt >= maxAttempts) {
            throw lastError;
          }
        } finally {
          clearTimeout(timer);
        }
      }

      throw lastError ?? new Error("LLM request failed");
    },
  };
}
