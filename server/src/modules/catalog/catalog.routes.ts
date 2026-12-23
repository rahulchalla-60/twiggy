import { Router, type RequestHandler, type Response } from "express";
import {
  GetMenuInputSchema,
  SearchRestaurantsInputSchema,
} from "../../schemas.js";
import {
  type AuthenticatedRequest,
  requireAuthUser,
} from "../auth/auth.middleware.js";
import type { CatalogService } from "./catalog.service.js";

function parseBool(value: unknown): boolean | undefined {
  if (typeof value !== "string") return undefined;
  if (value === "true") return true;
  if (value === "false") return false;
  return undefined;
}

function parseOptionalNumber(value: unknown): number | undefined {
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

export function createCatalogRouter(
  catalogService: CatalogService,
  authMiddleware: RequestHandler,
): Router {
  const router = Router();

  router.get(
    "/",
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next): Promise<void> => {
      try {
        const user = requireAuthUser(req);
        const parsed = SearchRestaurantsInputSchema.safeParse({
          city: typeof req.query.city === "string" ? req.query.city : undefined,
          cuisine:
            typeof req.query.cuisine === "string"
              ? req.query.cuisine
              : undefined,
          query:
            typeof req.query.query === "string" ? req.query.query : undefined,
          veg_only: parseBool(req.query.veg_only),
          jain_only: parseBool(req.query.jain_only),
          max_price: parseOptionalNumber(req.query.max_price),
          min_rating: parseOptionalNumber(req.query.min_rating),
          max_eta_minutes: parseOptionalNumber(req.query.max_eta_minutes),
          min_spice: parseOptionalNumber(req.query.min_spice),
          max_spice: parseOptionalNumber(req.query.max_spice),
          open_only: parseBool(req.query.open_only),
          safe_only: parseBool(req.query.safe_only),
          all_cities: parseBool(req.query.all_cities),
          limit: parseOptionalNumber(req.query.limit),
        });

        if (!parsed.success) {
          res.status(400).json({
            code: "VALIDATION_ERROR",
            message: parsed.error.issues
              .map((i) => `${i.path.join(".") || "query"}: ${i.message}`)
              .join("; "),
          });
          return;
        }

        const result = await catalogService.searchRestaurants(user, parsed.data);
        res.json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/:id/menu",
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next): Promise<void> => {
      try {
        const user = requireAuthUser(req);
        const parsed = GetMenuInputSchema.safeParse({
          restaurant_id: req.params.id,
          max_spice: parseOptionalNumber(req.query.max_spice),
          safe_only: parseBool(req.query.safe_only),
        });

        if (!parsed.success) {
          res.status(400).json({
            code: "VALIDATION_ERROR",
            message: parsed.error.issues
              .map((i) => `${i.path.join(".") || "params"}: ${i.message}`)
              .join("; "),
          });
          return;
        }

        const result = await catalogService.getMenu(user, parsed.data);
        res.json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
