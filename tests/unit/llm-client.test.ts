import { afterEach, describe, expect, it, vi } from "vitest";
import { createLlmClientFromConfig } from "../../server/src/agent/llm-client.js";

const client = createLlmClientFromConfig({
  LLM_BASE_URL: "https://provider.invalid", LLM_API_KEY: "fixture", LLM_MODEL: "test",
  LLM_INPUT_COST_PER_1M: 0, LLM_OUTPUT_COST_PER_1M: 0,
})!;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("model provider failures", () => {
  it("rejects permanent errors once and keeps provider details private", async () => {
    const request = vi.fn(async () => new Response("private request data", { status: 400 }));
    vi.stubGlobal("fetch", request);
    await expect(client.complete([], [])).rejects.toThrow(/^LLM request failed \(test\): HTTP 400$/);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("waits for a transient rate limit before retrying", async () => {
    vi.useFakeTimers();
    const request = vi.fn()
      .mockResolvedValueOnce(new Response("try again in 2s", { status: 429 }))
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: "ok" } }] }));
    vi.stubGlobal("fetch", request);
    const result = client.complete([], []);
    await vi.advanceTimersByTimeAsync(1999);
    expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(401);
    await expect(result).resolves.toMatchObject({ content: "ok" });
    expect(request).toHaveBeenCalledTimes(2);
  });
});