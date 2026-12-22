import { Router, type Response } from "express";
import rateLimit from "express-rate-limit";
import { LoginInputSchema, SignupInputSchema } from "../../schemas.js";
import type { AuthService } from "./auth.service.js";

export function createAuthRouter(authService: AuthService): Router {
  const router = Router();

  // Protect expensive scrypt hashing and block password guessing.
  router.use(
    rateLimit({
      windowMs: 60_000,
      limit: 10,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        code: "RATE_LIMITED",
        message: "Too many attempts. Try again shortly.",
      },
    }),
  );

  router.post("/signup", async (req, res: Response, next): Promise<void> => {
    try {
      const parsed = SignupInputSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          code: "VALIDATION_ERROR",
          message: parsed.error.issues
            .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
            .join("; "),
        });
        return;
      }
      const result = await authService.signup(parsed.data);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post("/login", async (req, res: Response, next): Promise<void> => {
    try {
      const parsed = LoginInputSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          code: "VALIDATION_ERROR",
          message: parsed.error.issues
            .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
            .join("; "),
        });
        return;
      }
      const result = await authService.login(
        parsed.data.email,
        parsed.data.password,
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
