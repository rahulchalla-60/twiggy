import type { NextFunction, Request, RequestHandler, Response } from "express";
import { UnauthorizedError } from "../../errors.js";
import type { AuthUser } from "./auth.repo.js";
import type { AuthService } from "./auth.service.js";

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

export function extractBearerToken(
  authHeader: string | undefined,
): string | null {
  if (!authHeader) {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  return match?.[1] ?? null;
}

export function createAuthMiddleware(authService: AuthService): RequestHandler {
  return async (
    req: AuthenticatedRequest,
    _res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      if (!token) {
        next(new UnauthorizedError("Missing Bearer token."));
        return;
      }
      req.user = await authService.authenticateBearer(token);
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireAuthUser(req: AuthenticatedRequest): AuthUser {
  if (!req.user) {
    throw new UnauthorizedError();
  }
  return req.user;
}
