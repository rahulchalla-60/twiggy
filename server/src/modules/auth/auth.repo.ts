import { and, eq, gt, inArray, sql } from "drizzle-orm";
import type { City, Diet } from "../../constants.js";
import type { Database } from "../../db/client.js";
import { authTokens, orderConfirmations, restaurants, users } from "../../db/schema.js";

export interface AuthUser {
  id: string;
  email: string;
  address: string;
  city: City;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  budget: number | null;
}

export interface CreateUserParams {
  email: string;
  passwordHash: string;
  address: string;
  city: City;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  budget: number | null;
}

type ProfileFields = Omit<AuthUser, "email" | "id">;

export interface AuthRepository {
  updateProfile(userId: string, fields: ProfileFields): Promise<AuthUser>;
  getCityCentroid(city: City): Promise<{ lat: number; lng: number } | null>;
  findUserByEmail(
    email: string,
  ): Promise<(AuthUser & { passwordHash: string }) | null>;
  createUserWithToken(
    params: CreateUserParams,
    tokenHash: string,
    expiresAt: Date,
  ): Promise<AuthUser>;
  createTokenForUser(
    userId: string,
    tokenHash: string,
    expiresAt: Date,
  ): Promise<void>;
  findUserByTokenHash(tokenHash: string): Promise<AuthUser | null>;
  cleanupExpiredTokensAndEvalUsers(): Promise<{
    deletedTokens: number;
    deletedEvalUsers: number;
  }>;
}

function toAuthUser(row: typeof users.$inferSelect): AuthUser {
  return {
    id: row.id,
    email: row.email,
    address: row.address,
    city: row.city as City,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet as Diet,
    allergens: row.allergens,
    budget: row.budget,
  };
}

export function createAuthRepository(db: Database): AuthRepository {
  return {
    async updateProfile(userId, fields): Promise<AuthUser> {
      return db.transaction(async (tx) => {
        await tx.update(orderConfirmations).set({ status: "superseded" }).where(and(
          eq(orderConfirmations.userId, userId),
          inArray(orderConfirmations.status, ["ready", "awaiting_high_value_confirm"]),
        ));
        const [row] = await tx.update(users).set(fields).where(eq(users.id, userId)).returning();
        if (!row) throw new Error("Profile unavailable");
        return toAuthUser(row);
      });
    },

    async getCityCentroid(
      city: City,
    ): Promise<{ lat: number; lng: number } | null> {
      const [row] = await db
        .select({
          lat: sql<number>`avg(${restaurants.lat})::float8`,
          lng: sql<number>`avg(${restaurants.lng})::float8`,
        })
        .from(restaurants)
        .where(eq(restaurants.city, city));

      if (!row || row.lat === null || row.lng === null) {
        return null;
      }
      return { lat: row.lat, lng: row.lng };
    },

    async findUserByEmail(
      email: string,
    ): Promise<(AuthUser & { passwordHash: string }) | null> {
      const [row] = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      if (!row) {
        return null;
      }
      return {
        ...toAuthUser(row),
        passwordHash: row.passwordHash,
      };
    },

    async createUserWithToken(
      params: CreateUserParams,
      tokenHash: string,
      expiresAt: Date,
    ): Promise<AuthUser> {
      return db.transaction(async (tx) => {
        const [created] = await tx
          .insert(users)
          .values({
            email: params.email,
            passwordHash: params.passwordHash,
            address: params.address,
            city: params.city,
            lat: params.lat,
            lng: params.lng,
            diet: params.diet,
            allergens: params.allergens,
            budget: params.budget,
          })
          .returning();

        if (!created) {
          throw new Error("Failed to insert user");
        }

        await tx.insert(authTokens).values({
          tokenHash,
          userId: created.id,
          expiresAt,
        });

        return toAuthUser(created);
      });
    },

    async createTokenForUser(
      userId: string,
      tokenHash: string,
      expiresAt: Date,
    ): Promise<void> {
      await db.insert(authTokens).values({
        tokenHash,
        userId,
        expiresAt,
      });
    },

    async findUserByTokenHash(tokenHash: string): Promise<AuthUser | null> {
      const [row] = await db
        .select({ user: users })
        .from(authTokens)
        .innerJoin(users, eq(authTokens.userId, users.id))
        .where(
          and(
            eq(authTokens.tokenHash, tokenHash),
            gt(authTokens.expiresAt, sql`now()`),
          ),
        )
        .limit(1);

      return row ? toAuthUser(row.user) : null;
    },

    async cleanupExpiredTokensAndEvalUsers(): Promise<{
      deletedTokens: number;
      deletedEvalUsers: number;
    }> {
      const deletedTokensRows = await db
        .delete(authTokens)
        .where(sql`${authTokens.expiresAt} <= now()`)
        .returning({ tokenHash: authTokens.tokenHash });

      const deletedUsersRows = await db
        .delete(users)
        .where(
          sql`${users.email} like 'eval\\_%@twiggy.local' escape '\\'
              and not exists (
                select 1 from ${authTokens}
                where ${authTokens.userId} = ${users.id}
                  and ${authTokens.expiresAt} > now()
              )`,
        )
        .returning({ id: users.id });

      return {
        deletedTokens: deletedTokensRows.length,
        deletedEvalUsers: deletedUsersRows.length,
      };
    },
  };
}
