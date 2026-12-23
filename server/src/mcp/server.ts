import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AuthUser } from "../modules/auth/auth.repo.js";
import { type McpToolServices, registerTwiggyTools } from "./tools.js";

export function createTwiggyMcpServer(
  user: AuthUser,
  services: McpToolServices,
): McpServer {
  const server = new McpServer({
    name: "twiggy-genie",
    version: "1.0.0",
  });

  registerTwiggyTools(server, user, services);
  return server;
}
