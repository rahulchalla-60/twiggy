import { SignupInputSchema } from "./schemas.js";
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAgentRouter } from "./agent/agent.routes.js";
import { createAgentService } from "./agent/agent.service.js";
import { createChatRepository } from "./agent/chat.repo.js";
import { createLlmClientFromConfig } from "./agent/llm-client.js";
import type { AppConfig } from "./config.js";
import type { Database } from "./db/client.js";
import { DomainError } from "./errors.js";
import { findUnverifiedAllergens } from "./guardrails/allergen.js";
import { createMcpRouter } from "./mcp/transport.js";
import {
  type AuthenticatedRequest,
  createAuthMiddleware,
  requireAuthUser,
} from "./modules/auth/auth.middleware.js";
import { createAuthRepository } from "./modules/auth/auth.repo.js";
import { createAuthRouter } from "./modules/auth/auth.routes.js";
import { createAuthService } from "./modules/auth/auth.service.js";
import { createCartRepository } from "./modules/cart/cart.repo.js";
import { createCartRouter } from "./modules/cart/cart.routes.js";
import { createCartService } from "./modules/cart/cart.service.js";
import { createCatalogRepository } from "./modules/catalog/catalog.repo.js";
import { createCatalogRouter } from "./modules/catalog/catalog.routes.js";
import { createCatalogService } from "./modules/catalog/catalog.service.js";
import { createEvalRouter } from "./modules/eval/eval.routes.js";
import { createOrderRepository } from "./modules/orders/order.repo.js";
import { createOrderRouter } from "./modules/orders/order.routes.js";
import { createOrderService } from "./modules/orders/order.service.js";

export interface AppDependencies {
  db: Database;
  config: AppConfig;
}

export function createApp({ db, config }: AppDependencies): Express {
  const app = express();

  // Trust single reverse proxy (Railway / Render / Fly) so rate limiter uses real client IP.
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(express.json({ limit: "256kb" }));

  const authRepo = createAuthRepository(db);
  const authService = createAuthService(authRepo, config);
  const authMiddleware = createAuthMiddleware(authService);

  const catalogRepo = createCatalogRepository(db);
  const catalogService = createCatalogService(catalogRepo);

  const cartRepo = createCartRepository(db);
  const cartService = createCartService(cartRepo, catalogRepo, catalogService);

  const orderRepo = createOrderRepository(db);
  const orderService = createOrderService(orderRepo, cartRepo, config);

  const chatRepo = createChatRepository(db);
  const llmClient = createLlmClientFromConfig(config);
  const agentService = llmClient ? createAgentService(chatRepo, llmClient) : null;

  // Register MCP, API and health routes before any SPA fallback.
  app.get("/health", (_req: Request, res: Response): void => {
    res.json({ status: "ok" });
  });

  app.get("/api/meta", (_req: Request, res: Response): void => {
    res.json({
      eval_mode: config.EVAL_MODE,
      llm_configured: agentService !== null,
    });
  });

  app.use(
    "/mcp",
    createMcpRouter(
      { catalogService, cartService, orderService },
      authMiddleware,
    ),
  );

  app.use("/api/auth", createAuthRouter(authService));
  const profileInput = SignupInputSchema.omit({ email: true, password: true });
  app.put("/api/profile", authMiddleware, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const parsed = profileInput.safeParse(req.body);
    if (!parsed.success || !["diet", "allergens", "budget"].every((key) => Object.hasOwn(req.body, key))) {
      res.status(400).json({
        code: "VALIDATION_ERROR",
        message: parsed.success ? "Please include all profile fields." : parsed.error.issues[0]?.message,
      });
      return;
    }
    const user = await authService.updateProfile(requireAuthUser(req).id, parsed.data);
    res.json({ user, unverified_allergens: findUnverifiedAllergens(user.allergens) });
  });
  app.get(
    "/api/profile",
    authMiddleware,
    (req: AuthenticatedRequest, res: Response): void => {
      const user = requireAuthUser(req);
      res.json({
        user,
        unverified_allergens: findUnverifiedAllergens(user.allergens),
      });
    },
  );
  app.use(
    "/api/eval",
    createEvalRouter(authService, { evalMode: config.EVAL_MODE }),
  );
  app.use("/api/restaurants", createCatalogRouter(catalogService, authMiddleware));
  app.use("/api/cart", createCartRouter(cartService, authMiddleware));
  app.use("/api/orders", createOrderRouter(orderService, authMiddleware));
  app.use(
    "/api/chat",
    createAgentRouter(agentService, authMiddleware, {
      allowAblationFlag: config.NODE_ENV !== "production",
      resolveBaseUrl: () => `http://127.0.0.1:${config.PORT}`,
    }),
  );

  // Serve built React SPA (web/dist) on the same origin in production.
  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  const webDistDir = path.resolve(thisDir, "../../web/dist");
  const indexHtmlPath = path.join(webDistDir, "index.html");
  if (fs.existsSync(indexHtmlPath)) {
    app.use(express.static(webDistDir));
    app.get(/^(?!\/(?:api|mcp|health)(?:\/|$)).*/, (_req: Request, res: Response): void => {
      res.sendFile(indexHtmlPath);
    });
  }

  app.use((_req: Request, res: Response): void => {
    res.status(404).json({ code: "NOT_FOUND", message: "Route not found." });
  });

  app.use(
    (err: unknown, _req: Request, res: Response, _next: NextFunction): void => {
      if (err instanceof DomainError) {
        res.status(err.httpStatus).json(err.toPayload());
        return;
      }

      if (
        typeof err === "object" &&
        err !== null &&
        "type" in err &&
        err.type === "entity.too.large"
      ) {
        res.status(413).json({
          code: "PAYLOAD_TOO_LARGE",
          message: "Request body exceeds the 256 KB limit.",
        });
        return;
      }

      if (
        err instanceof SyntaxError &&
        "status" in err &&
        err.status === 400
      ) {
        res.status(400).json({
          code: "VALIDATION_ERROR",
          message: "Malformed JSON request body.",
        });
        return;
      }

      // Never log raw request headers/tokens or secrets.
      console.error(
        "Unhandled error:",
        err instanceof Error ? err.message || err.name : "Unknown error",
      );
      res.status(500).json({
        code: "INTERNAL_ERROR",
        message: "Internal server error.",
      });
    },
  );

  return app;
}
