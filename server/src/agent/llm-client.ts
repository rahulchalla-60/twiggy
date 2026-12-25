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
    options?: { temperature?: number; timeoutMs?: number; requireTool?: boolean; json?: boolean; onText?: (text: string) => void },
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

async function readCompletion(response: Response, onText: (text: string) => void, started: number, model: string): Promise<LlmTurnResponse> {
  if (!response.body) throw new Error("Missing model stream");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const calls = new Map<number, LlmToolCall>();
  let pending = "";
  let content = "";
  let finished = false;
  let usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  try {
    while (true) {
      const { done, value } = await reader.read();
      pending += value ?? "";
      const lines = pending.split("\n");
      pending = done ? "" : lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload) continue;
        if (payload === "[DONE]") { finished = true; break; }
        const part = JSON.parse(payload) as {
          error?: unknown;
          usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
          choices?: Array<{ delta?: { content?: string; tool_calls?: Array<{
            index: number; id?: string; function?: { name?: string; arguments?: string }
          }> } }>;
        };
        if (part.error) throw new Error("Model stream failed");
        if (part.usage) usage = { promptTokens: part.usage.prompt_tokens, completionTokens: part.usage.completion_tokens, totalTokens: part.usage.total_tokens };
        const delta = part.choices?.[0]?.delta;
        if (delta?.content) {
          content += delta.content;
          onText(delta.content);
        }
        for (const fragment of delta?.tool_calls ?? []) {
          const call: LlmToolCall = calls.get(fragment.index) ?? { id: "", type: "function", function: { name: "", arguments: "" } };
          if (fragment.id) call.id = fragment.id;
          call.function.name += fragment.function?.name ?? "";
          call.function.arguments += fragment.function?.arguments ?? "";
          calls.set(fragment.index, call);
        }
      }
      if (finished || done) break;
    }
    if (!finished) throw new Error("Incomplete reply. Please retry.");
    return { model, usage, content, toolCalls: [...calls.values()], latencyMs: Date.now() - started };
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
export function createLlmClientFromConfig(
  config: Pick<
    AppConfig,
    | "LLM_BASE_URL"
    | "LLM_API_KEY"
    | "LLM_API_KEY_2"
    | "LLM_BASE_URL_2"
    | "LLM_MODEL_2"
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
  const primaryKey = config.LLM_API_KEY;
  const model = overrideModel ?? config.LLM_MODEL;
  const endpoints = [{ baseUrl, model, apiKey: primaryKey, availableAt: 0 }];
  if (config.LLM_API_KEY_2 && config.LLM_API_KEY_2 !== primaryKey) {
    endpoints.push({
      baseUrl: (config.LLM_BASE_URL_2 ?? baseUrl).replace(/\/+$/, ""),
      model: overrideModel ?? config.LLM_MODEL_2 ?? model,
      apiKey: config.LLM_API_KEY_2, availableAt: 0,
    });
  }
  let cursor = 0;

  return {
    model,
    inputCostPer1M: config.LLM_INPUT_COST_PER_1M,
    outputCostPer1M: config.LLM_OUTPUT_COST_PER_1M,
    async complete(
      messages: readonly LlmChatMessage[],
      tools: readonly LlmToolDefinition[],
      options?: { temperature?: number; timeoutMs?: number; requireTool?: boolean; json?: boolean; onText?: (text: string) => void },
    ): Promise<LlmTurnResponse> {
      const startedAt = Date.now();
      const body: Record<string, unknown> = {
        model,
        messages,
        temperature: options?.temperature ?? 0,
      };
      if (options?.json) body.response_format = { type: "json_object" };
      if (options?.onText) {
        body.stream = true;
        body.stream_options = { include_usage: true };
      }
      if (tools.length > 0) {
        body.tools = tools;
        body.tool_choice = options?.requireTool ? "required" : "auto";
      }

      const timeoutMs = options?.timeoutMs ?? 30_000;
      const maxAttempts = 3;
      let lastError: Error | null = null;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        // Pick synchronously before awaiting network I/O so concurrent requests alternate.
        const index = endpoints[cursor]!.availableAt <= Date.now() ? cursor
          : endpoints.findIndex((endpoint) => endpoint.availableAt <= Date.now());
        if (index < 0) {
          const delay = Math.min(...endpoints.map((endpoint) => endpoint.availableAt)) - Date.now();
          if (delay > 20000) throw new Error("Model rate limit reached. Please retry in " + Math.ceil(delay / 1000) + " seconds.");
          await new Promise((resolve) => setTimeout(resolve, Math.max(1, delay)));
          attempt -= 1;
          continue;
        }
        cursor = (index + 1) % endpoints.length;
        const endpoint = endpoints[index]!;
        const { apiKey, baseUrl, model } = endpoint;
        body.model = model;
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
            if (retryable) {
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
              const waitMs = hintSec > 0 ? Math.ceil(hintSec * 1000) + 400 : 1500 * attempt;
              endpoint.availableAt = Date.now() + waitMs;
              if (attempt < maxAttempts) continue;
            }
            throw new Error(msg);
          }

          if (options?.onText && res.headers.get("content-type")?.includes("text/event-stream")) {
            retryable = false;
            return await readCompletion(res, options.onText, startedAt, model);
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
