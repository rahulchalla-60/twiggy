import crypto from "node:crypto";
import { Router, type RequestHandler, type Response } from "express";
import { z } from "zod";
import {
  type AuthenticatedRequest,
  extractBearerToken,
  requireAuthUser,
} from "../modules/auth/auth.middleware.js";
import type { AgentService } from "./agent.service.js";

const ChatRequestSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  session_id: z.string().uuid().optional(),
  disable_sanitizer_wrapper: z.boolean().optional(),
});

const SessionIdParamSchema = z.object({
  sessionId: z.string().uuid(),
});

export interface AgentRouterOptions {
  allowAblationFlag?: boolean;
  /** Resolve internal base URL for Genie calling `/mcp`. */
  resolveBaseUrl?: (req: AuthenticatedRequest) => string;
}

export function createAgentRouter(
  agentService: AgentService | null,
  authMiddleware: RequestHandler,
  options: AgentRouterOptions = {},
): Router {
  const router = Router();

  router.get(
    "/:sessionId",
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next): Promise<void> => {
      try {
        if (!agentService) {
          res.status(503).json({
            code: "LLM_NOT_CONFIGURED",
            message: "Genie LLM provider is not configured on this server.",
          });
          return;
        }
        const user = requireAuthUser(req);
        const parsed = SessionIdParamSchema.safeParse({
          sessionId: req.params.sessionId,
        });
        if (!parsed.success) {
          res.status(400).json({
            code: "VALIDATION_ERROR",
            message: "Invalid sessionId UUID.",
          });
          return;
        }
        const history = await agentService.getHistory(
          user.id,
          parsed.data.sessionId,
        );
        res.json({ session_id: parsed.data.sessionId, messages: history });
      } catch (err) {
        next(err);
      }
    },
  );

  // SSE stream read by React via fetch() + ReadableStream (never EventSource with token in URL).
  router.post(
    "/",
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response): Promise<void> => {
      if (!agentService) {
        res.status(503).json({
          code: "LLM_NOT_CONFIGURED",
          message: "Genie LLM provider is not configured on this server.",
        });
        return;
      }

      const user = requireAuthUser(req);
      const token = extractBearerToken(req.headers.authorization);
      if (!token) {
        res.status(401).json({
          code: "UNAUTHORIZED",
          message: "Missing Bearer token.",
        });
        return;
      }

      const parsed = ChatRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          code: "VALIDATION_ERROR",
          message: parsed.error.issues
            .map((i) => `${i.path.join(".") || "body"}: ${i.message}`)
            .join("; "),
        });
        return;
      }

      const sessionId = parsed.data.session_id ?? crypto.randomUUID();
      // Always call loopback on our own port when no override is injected — never trust the Host header (prevents SSRF / token leak).
      const baseUrl = options.resolveBaseUrl?.(req);
      if (!baseUrl) {
        res.status(500).json({
          code: "INTERNAL_ERROR",
          message: "Internal MCP base URL is not configured.",
        });
        return;
      }

      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders();

      let closed = false;
      req.on("close", () => {
        closed = true;
      });

      const send = (event: string, data: unknown): void => {
        if (closed) return;
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      try {
        await agentService.runTurn({
          user,
          bearerToken: token,
          baseUrl,
          sessionId,
          message: parsed.data.message,
          disableSanitizerWrapper:
            options.allowAblationFlag === true &&
            parsed.data.disable_sanitizer_wrapper === true,
          onEvent: (ev) => send(ev.type, ev),
        });
      } catch (err) {
        send("error", {
          code: "AGENT_ERROR",
          message: err instanceof Error ? err.message : "Agent turn failed.",
        });
      } finally {
        if (!closed) {
          res.end();
        }
      }
    },
  );

  return router;
}
