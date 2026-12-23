import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { LLM_PROVIDERS } from "./constants.js";

// Resolve repo-root .env relative to this file (works identically under src/ and dist/,
// regardless of process.cwd()). Existing process.env values take precedence.
const thisDir = path.dirname(fileURLToPath(import.meta.url));
const repoEnvPath = path.resolve(thisDir, "../../.env");
dotenv.config({ path: repoEnvPath, override: false });

const emptyToUndefined = (value: unknown): unknown =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const optionalString = z.preprocess(emptyToUndefined, z.string().min(1).optional());

const EnvSchema = z
  .object({
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    CONFIRM_TTL_MS: z.coerce.number().int().positive().default(300_000),
    SIM_ACCEPTED_MS: z.coerce.number().int().positive().default(15_000),
    SIM_PREPARING_MS: z.coerce.number().int().positive().default(30_000),
    SIM_OUT_FOR_DELIVERY_MS: z.coerce.number().int().positive().default(60_000),
    SIM_DELIVERED_MS: z.coerce.number().int().positive().default(90_000),
    AUTH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),
    EVAL_TOKEN_TTL_HOURS: z.coerce.number().int().positive().default(24),
    EVAL_MODE: z
      .enum(["true", "false"])
      .optional()
      .default("true")
      .transform((value: string) => value === "true"),
    LLM_PROVIDER: z.preprocess(
      emptyToUndefined,
      z.enum(LLM_PROVIDERS).optional(),
    ),
    LLM_MODEL: optionalString,
    GEMINI_API_KEY: optionalString,
    OPENAI_API_KEY: optionalString,
    GROQ_API_KEY: optionalString,
    OPENROUTER_API_KEY: optionalString,
  })
  .superRefine((env, ctx) => {
    if (
      !(
        env.SIM_ACCEPTED_MS < env.SIM_PREPARING_MS &&
        env.SIM_PREPARING_MS < env.SIM_OUT_FOR_DELIVERY_MS &&
        env.SIM_OUT_FOR_DELIVERY_MS < env.SIM_DELIVERED_MS
      )
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["SIM_ACCEPTED_MS"],
        message:
          "Simulator delays must strictly increase: SIM_ACCEPTED_MS < SIM_PREPARING_MS < SIM_OUT_FOR_DELIVERY_MS < SIM_DELIVERED_MS",
      });
    }

    if (env.LLM_PROVIDER) {
      const keyByProvider = {
        gemini: ["GEMINI_API_KEY", env.GEMINI_API_KEY],
        openai: ["OPENAI_API_KEY", env.OPENAI_API_KEY],
        groq: ["GROQ_API_KEY", env.GROQ_API_KEY],
        openrouter: ["OPENROUTER_API_KEY", env.OPENROUTER_API_KEY],
      } as const;
      const [keyName, keyValue] = keyByProvider[env.LLM_PROVIDER];
      if (!keyValue) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [keyName],
          message: `${keyName} is required when LLM_PROVIDER="${env.LLM_PROVIDER}"`,
        });
      }
    }
  });

export type AppConfig = z.infer<typeof EnvSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return parsed.data;
}
