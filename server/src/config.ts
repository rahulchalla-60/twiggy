import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

// Resolve repo-root .env relative to this file (works identically under src/ and dist/,
// regardless of process.cwd()). Existing process.env values take precedence.
const thisDir = path.dirname(fileURLToPath(import.meta.url));
const repoEnvPath = path.resolve(thisDir, "../../.env");
dotenv.config({ path: repoEnvPath, override: false });

const emptyToUndefined = (value: unknown): unknown =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const optionalString = z.preprocess(
  emptyToUndefined,
  z.string().min(1).optional(),
);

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
      .default("false")
      .transform((value) => value === "true"),
    // Provider-agnostic OpenAI-compatible LLM config (swap providers via env only).
    LLM_BASE_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
    LLM_API_KEY: optionalString,
    LLM_API_KEY_2: optionalString,
    LLM_BASE_URL_2: z.preprocess(emptyToUndefined, z.string().url().optional()),
    LLM_MODEL_2: optionalString,
    LLM_MODEL: optionalString,
    LLM_INPUT_COST_PER_1M: z.coerce.number().min(0).default(0),
    LLM_OUTPUT_COST_PER_1M: z.coerce.number().min(0).default(0),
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

    const anyLlmVar = Boolean(
      env.LLM_BASE_URL || env.LLM_API_KEY || env.LLM_MODEL || env.LLM_API_KEY_2,
    );
    if (anyLlmVar) {
      if (!env.LLM_BASE_URL) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["LLM_BASE_URL"],
          message: "LLM_BASE_URL is required when LLM env vars are set",
        });
      }
      if (!env.LLM_API_KEY) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["LLM_API_KEY"],
          message: "LLM_API_KEY is required when LLM env vars are set",
        });
      }
      if (!env.LLM_MODEL) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["LLM_MODEL"],
          message: "LLM_MODEL is required when LLM env vars are set",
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
