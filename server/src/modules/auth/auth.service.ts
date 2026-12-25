import crypto from "node:crypto";
import type { AppConfig } from "../../config.js";
import { DomainError, UnauthorizedError } from "../../errors.js";
import { findUnverifiedAllergens } from "../../guardrails/allergen.js";
import type { EvalTokenInput } from "../../schemas.js";
import type { AuthRepository, AuthUser } from "./auth.repo.js";
import {
  generateOpaqueToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from "./password.js";

export interface SignupParams {
  email: string;
  password: string;
  address: string;
  city: EvalTokenInput["city"];
  diet: EvalTokenInput["diet"];
  allergens: string[];
  budget?: number | null;
}

export interface AuthTokenResult {
  token: string;
  user: AuthUser;
}

export interface EvalTokenResult {
  token: string;
  user_id: string;
  unverified_allergens: string[];
}

export interface AuthService {
  updateProfile(userId: string, fields: Omit<SignupParams, "email" | "password">): Promise<AuthUser>;
  signup(params: SignupParams): Promise<AuthTokenResult>;
  login(email: string, password: string): Promise<AuthTokenResult>;
  createEvalToken(input: EvalTokenInput): Promise<EvalTokenResult>;
  authenticateBearer(rawToken: string): Promise<AuthUser>;
}

const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

function isPgUniqueViolation(err: unknown): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  const direct = err as { code?: unknown; cause?: unknown };
  if (direct.code === "23505") {
    return true;
  }
  if (typeof direct.cause === "object" && direct.cause !== null) {
    return (direct.cause as { code?: unknown }).code === "23505";
  }
  return false;
}

function isEvalEmail(email: string): boolean {
  return email.startsWith("eval_") && email.endsWith("@twiggy.local");
}

export function createAuthService(
  repo: AuthRepository,
  config: Pick<
    AppConfig,
    "AUTH_TOKEN_TTL_DAYS" | "EVAL_TOKEN_TTL_HOURS" | "EVAL_MODE"
  >,
): AuthService {
  async function requireCentroid(
    city: EvalTokenInput["city"],
  ): Promise<{ lat: number; lng: number }> {
    const centroid = await repo.getCityCentroid(city);
    if (!centroid) {
      throw new Error(
        `No restaurants seeded for city "${city}". Run db:seed before starting the server.`,
      );
    }
    return centroid;
  }

  return {
    async updateProfile(userId, fields): Promise<AuthUser> {
      const { lat, lng } = await requireCentroid(fields.city);
      return repo.updateProfile(userId, {
        address: fields.address, city: fields.city, lat, lng,
        diet: fields.diet, allergens: fields.allergens, budget: fields.budget ?? null,
      });
    },

    async signup(params: SignupParams): Promise<AuthTokenResult> {
      const existing = await repo.findUserByEmail(params.email);
      if (existing) {
        throw new DomainError(
          "VALIDATION_ERROR",
          "An account with this email already exists.",
          409,
        );
      }

      const centroid = await requireCentroid(params.city);
      const passwordHash = await hashPassword(params.password);
      const rawToken = generateOpaqueToken();
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(
        Date.now() + config.AUTH_TOKEN_TTL_DAYS * MS_PER_DAY,
      );

      let user: AuthUser;
      try {
        user = await repo.createUserWithToken(
          {
            email: params.email,
            passwordHash,
            address: params.address,
            city: params.city,
            lat: centroid.lat,
            lng: centroid.lng,
            diet: params.diet,
            allergens: params.allergens,
            budget: params.budget ?? null,
          },
          tokenHash,
          expiresAt,
        );
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          throw new DomainError(
            "VALIDATION_ERROR",
            "An account with this email already exists.",
            409,
          );
        }
        throw err;
      }

      return { token: rawToken, user };
    },

    async login(email: string, password: string): Promise<AuthTokenResult> {
      const existing = await repo.findUserByEmail(email);
      if (!existing) {
        throw new UnauthorizedError("Invalid email or password.");
      }

      const valid = await verifyPassword(password, existing.passwordHash);
      if (!valid) {
        throw new UnauthorizedError("Invalid email or password.");
      }

      const rawToken = generateOpaqueToken();
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(
        Date.now() + config.AUTH_TOKEN_TTL_DAYS * MS_PER_DAY,
      );

      await repo.createTokenForUser(existing.id, tokenHash, expiresAt);

      const { passwordHash: _omitted, ...user } = existing;
      return { token: rawToken, user };
    },

    async createEvalToken(input: EvalTokenInput): Promise<EvalTokenResult> {
      const centroid = await requireCentroid(input.city);
      // Random unique email + unguessable password guarantee total isolation from real accounts.
      const email = `eval_${crypto.randomUUID()}@twiggy.local`;
      const passwordHash = await hashPassword(generateOpaqueToken());
      const rawToken = generateOpaqueToken();
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(
        Date.now() + config.EVAL_TOKEN_TTL_HOURS * MS_PER_HOUR,
      );

      const user = await repo.createUserWithToken(
        {
          email,
          passwordHash,
          address: input.address ?? `${input.city} City Center (eval)`,
          city: input.city,
          lat: centroid.lat,
          lng: centroid.lng,
          diet: input.diet,
          allergens: input.allergens,
          budget: input.budget ?? null,
        },
        tokenHash,
        expiresAt,
      );

      return {
        token: rawToken,
        user_id: user.id,
        unverified_allergens: findUnverifiedAllergens(user.allergens),
      };
    },

    async authenticateBearer(rawToken: string): Promise<AuthUser> {
      if (rawToken.trim().length === 0) {
        throw new UnauthorizedError();
      }
      const user = await repo.findUserByTokenHash(hashToken(rawToken));
      if (!user) {
        throw new UnauthorizedError("Invalid or expired bearer token.");
      }
      if (!config.EVAL_MODE && isEvalEmail(user.email)) {
        throw new UnauthorizedError("Eval mode is disabled.");
      }
      return user;
    },
  };
}
