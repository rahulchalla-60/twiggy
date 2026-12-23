import { Router, type Response } from "express";
import rateLimit from "express-rate-limit";
import { EvalTokenInputSchema } from "../../schemas.js";
import type { AuthService } from "../auth/auth.service.js";

export interface EvalRouterOptions {
  evalMode: boolean;
}

export function createEvalRouter(
  authService: AuthService,
  options: EvalRouterOptions,
): Router {
  const router = Router();

  // 60 req/min/IP per AGENTS.md (grader calls this repeatedly from one IP).
  // Relies on app.set("trust proxy", 1) behind Railway/Render/Fly load balancers.
  const evalLimiter = rateLimit({
    windowMs: 60_000,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      code: "RATE_LIMITED",
      message: "Too many eval token requests. Limit is 60 per minute per IP.",
    },
  });

  router.post(
    "/token",
    evalLimiter,
    async (req, res: Response, next): Promise<void> => {
      try {
        if (!options.evalMode) {
          res.sendStatus(404);
          return;
        }

        const parsed = EvalTokenInputSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          res.status(400).json({
            code: "VALIDATION_ERROR",
            message: parsed.error.issues
              .map(
                (issue) => `${issue.path.join(".") || "body"}: ${issue.message}`,
              )
              .join("; "),
          });
          return;
        }

        const result = await authService.createEvalToken(parsed.data);
        res.json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
