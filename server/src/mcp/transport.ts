import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Router, type RequestHandler, type Response } from "express";
import {
  type AuthenticatedRequest,
  requireAuthUser,
} from "../modules/auth/auth.middleware.js";
import { createTwiggyMcpServer } from "./server.js";
import type { McpToolServices } from "./tools.js";

export function createMcpRouter(
  services: McpToolServices,
  authMiddleware: RequestHandler,
): Router {
  const router = Router();

  // Stateless Streamable HTTP: fresh McpServer + transport per request bound to authenticated user.
  router.post(
    "/",
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response): Promise<void> => {
      const user = requireAuthUser(req);
      const server = createTwiggyMcpServer(user, services);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      });

      res.on("close", () => {
        void transport.close();
        void server.close();
      });

      try {
        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
      } catch (err) {
        console.error(
          "MCP transport error:",
          err instanceof Error ? err.message : "Unknown error",
        );
        if (!res.headersSent) {
          res.status(500).json({
            jsonrpc: "2.0",
            error: {
              code: -32603,
              message: "Internal server error",
            },
            id: null,
          });
        }
      }
    },
  );

  // Per MCP stateless Streamable HTTP spec and PLAN.md §4B.
  const methodNotAllowed: RequestHandler = (_req, res): void => {
    res.status(405).json({
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message: "Method not allowed in stateless MCP mode.",
      },
      id: null,
    });
  };

  router.get("/", methodNotAllowed);
  router.delete("/", methodNotAllowed);

  return router;
}
