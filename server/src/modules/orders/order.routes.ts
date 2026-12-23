import { Router, type RequestHandler, type Response } from "express";
import {
  OrderIdInputSchema,
  PlaceOrderInputSchema,
  PreviewOrderInputSchema,
} from "../../schemas.js";
import {
  type AuthenticatedRequest,
  requireAuthUser,
} from "../auth/auth.middleware.js";
import type { OrderService } from "./order.service.js";

const SSE_POLL_INTERVAL_MS = 2000;

export function createOrderRouter(
  orderService: OrderService,
  authMiddleware: RequestHandler,
): Router {
  const router = Router();

  router.post(
    "/preview",
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next): Promise<void> => {
      try {
        const user = requireAuthUser(req);
        const parsed = PreviewOrderInputSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          res.status(400).json({
            code: "VALIDATION_ERROR",
            message: parsed.error.issues
              .map((i) => `${i.path.join(".") || "body"}: ${i.message}`)
              .join("; "),
          });
          return;
        }
        const preview = await orderService.previewOrder(user, parsed.data);
        res.json(preview);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/",
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next): Promise<void> => {
      try {
        const user = requireAuthUser(req);
        const parsed = PlaceOrderInputSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          res.status(400).json({
            code: "VALIDATION_ERROR",
            message: parsed.error.issues
              .map((i) => `${i.path.join(".") || "body"}: ${i.message}`)
              .join("; "),
          });
          return;
        }
        const order = await orderService.placeOrder(user, parsed.data);
        res.status(201).json(order);
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/",
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next): Promise<void> => {
      try {
        const user = requireAuthUser(req);
        const list = await orderService.listOrders(user);
        res.json({ orders: list });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/:id",
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next): Promise<void> => {
      try {
        const user = requireAuthUser(req);
        const parsed = OrderIdInputSchema.safeParse({ order_id: req.params.id });
        if (!parsed.success) {
          res.status(400).json({
            code: "VALIDATION_ERROR",
            message: "Invalid order_id UUID.",
          });
          return;
        }
        const order = await orderService.trackOrder(user, parsed.data);
        res.json(order);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/:id/cancel",
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next): Promise<void> => {
      try {
        const user = requireAuthUser(req);
        const parsed = OrderIdInputSchema.safeParse({ order_id: req.params.id });
        if (!parsed.success) {
          res.status(400).json({
            code: "VALIDATION_ERROR",
            message: "Invalid order_id UUID.",
          });
          return;
        }
        const order = await orderService.cancelOrder(user, parsed.data);
        res.json(order);
      } catch (err) {
        next(err);
      }
    },
  );

  // SSE stream read by React via fetch() + ReadableStream (never EventSource with token in URL).
  router.get(
    "/:id/stream",
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next): Promise<void> => {
      try {
        const user = requireAuthUser(req);
        const parsed = OrderIdInputSchema.safeParse({ order_id: req.params.id });
        if (!parsed.success) {
          res.status(400).json({
            code: "VALIDATION_ERROR",
            message: "Invalid order_id UUID.",
          });
          return;
        }

        // Verify ownership and initial snapshot before switching to SSE headers.
        const initial = await orderService.trackOrder(user, parsed.data);

        res.setHeader("Content-Type", "text/event-stream");
        res.setHeader("Cache-Control", "no-cache, no-transform");
        res.setHeader("Connection", "keep-alive");
        res.flushHeaders();

        let closed = false;
        let lastStatus = initial.status;
        let lastEventCount = initial.timeline.length;

        const sendEvent = (event: string, data: unknown): void => {
          if (closed) return;
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        };

        sendEvent("status", initial);
        if (initial.status === "DELIVERED" || initial.status === "CANCELLED") {
          sendEvent("done", initial);
          res.end();
          return;
        }

        const timer = setInterval(async () => {
          if (closed) return;
          try {
            const latest = await orderService.trackOrder(user, parsed.data);
            if (
              latest.status !== lastStatus ||
              latest.timeline.length !== lastEventCount
            ) {
              lastStatus = latest.status;
              lastEventCount = latest.timeline.length;
              sendEvent("status", latest);
            }
            if (latest.status === "DELIVERED" || latest.status === "CANCELLED") {
              sendEvent("done", latest);
              closed = true;
              clearInterval(timer);
              res.end();
            }
          } catch (err) {
            sendEvent("error", {
              message: err instanceof Error ? err.message : "Stream error",
            });
            closed = true;
            clearInterval(timer);
            res.end();
          }
        }, SSE_POLL_INTERVAL_MS);

        req.on("close", () => {
          closed = true;
          clearInterval(timer);
        });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
