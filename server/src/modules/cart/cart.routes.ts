import { Router, type RequestHandler, type Response } from "express";
import { AddToCartInputSchema } from "../../schemas.js";
import {
  type AuthenticatedRequest,
  requireAuthUser,
} from "../auth/auth.middleware.js";
import type { CartService } from "./cart.service.js";

export function createCartRouter(
  cartService: CartService,
  authMiddleware: RequestHandler,
): Router {
  const router = Router();

  router.get(
    "/",
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next): Promise<void> => {
      try {
        const user = requireAuthUser(req);
        const view = await cartService.viewCart(user);
        res.json(view);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/items",
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next): Promise<void> => {
      try {
        const user = requireAuthUser(req);
        const parsed = AddToCartInputSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          res.status(400).json({
            code: "VALIDATION_ERROR",
            message: parsed.error.issues
              .map((i) => `${i.path.join(".") || "body"}: ${i.message}`)
              .join("; "),
          });
          return;
        }
        const view = await cartService.addToCart(user, parsed.data);
        res.json(view);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
