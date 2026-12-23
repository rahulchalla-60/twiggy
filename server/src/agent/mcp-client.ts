import type { LlmToolDefinition } from "./llm-client.js";

export interface McpCallOutcome {
  isError: boolean;
  rawText: string;
  data: Record<string, unknown>;
}

export interface InternalMcpClient {
  listTools(): Promise<LlmToolDefinition[]>;
  callTool(
    name: string,
    args: Record<string, unknown>,
  ): Promise<McpCallOutcome>;
}

interface RawMcpTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

async function postMcp(
  mcpUrl: string,
  bearerToken: string,
  id: number,
  method: string,
  params?: Record<string, unknown>,
): Promise<{
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}> {
  const res = await fetch(mcpUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${bearerToken}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      ...(params ? { params } : {}),
    }),
  });

  if (!res.ok) {
    throw new Error(`Internal /mcp call (${method}) failed: HTTP ${res.status}`);
  }

  const contentType = res.headers.get("content-type") ?? "";
  const rawBody = await res.text();
  let jsonText = rawBody;
  if (contentType.includes("text/event-stream")) {
    const dataLine = rawBody
      .split(/\r?\n/)
      .find((line) => line.startsWith("data:"));
    if (!dataLine) {
      throw new Error(`Internal /mcp SSE response missing data line`);
    }
    jsonText = dataLine.slice(5).trim();
  }

  return JSON.parse(jsonText) as {
    result?: Record<string, unknown>;
    error?: { code: number; message: string };
  };
}

/**
 * Genie dogfoods the exact same `/mcp` endpoint as external clients using the user's Bearer token.
 */
export function createInternalMcpClient(
  baseUrl: string,
  bearerToken: string,
): InternalMcpClient {
  const mcpUrl = `${baseUrl.replace(/\/+$/, "")}/mcp`;
  let nextId = 1;

  return {
    async listTools(): Promise<LlmToolDefinition[]> {
      const rpc = await postMcp(mcpUrl, bearerToken, nextId++, "tools/list");
      if (rpc.error) {
        throw new Error(`MCP tools/list error: ${rpc.error.message}`);
      }
      const tools = (rpc.result?.tools ?? []) as RawMcpTool[];
      return tools.map((tool) => ({
        type: "function",
        function: {
          name: tool.name,
          description: tool.description ?? "",
          parameters: tool.inputSchema ?? { type: "object", properties: {} },
        },
      }));
    },

    async callTool(
      name: string,
      args: Record<string, unknown>,
    ): Promise<McpCallOutcome> {
      const rpc = await postMcp(mcpUrl, bearerToken, nextId++, "tools/call", {
        name,
        arguments: args,
      });

      if (rpc.error) {
        const rawText = JSON.stringify({
          code: "MCP_ERROR",
          message: rpc.error.message,
        });
        return {
          isError: true,
          rawText,
          data: { code: "MCP_ERROR", message: rpc.error.message },
        };
      }

      const content = (rpc.result?.content ?? []) as Array<{
        type: string;
        text?: string;
      }>;
      const rawText = content[0]?.text ?? "{}";
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        data = { raw_error: rawText };
      }

      return {
        isError: Boolean(rpc.result?.isError),
        rawText,
        data,
      };
    },
  };
}
