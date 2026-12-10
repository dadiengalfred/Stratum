import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";

export class ConfigError extends Error {
  override name = "ConfigError";
}

/**
 * Loads `<workspace root>/.env` if present. Variables already set in the
 * process environment win, so container/host config overrides the file.
 */
export function loadRootEnvFile(start: string = process.cwd()): string | undefined {
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) {
      const file = join(dir, ".env");
      if (!existsSync(file)) return undefined;
      process.loadEnvFile(file);
      return file;
    }
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

export function parseEnv<T extends z.ZodType>(
  schema: T,
  source: Record<string, string | undefined> = process.env,
): z.infer<T> {
  const result = schema.safeParse(source);
  if (!result.success) {
    throw new ConfigError(`Invalid environment configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

const blankToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

/** `KEY=` in a .env file means "unset", not "empty string". */
const env = <T extends z.ZodType>(schema: T) => z.preprocess(blankToUndefined, schema);

const requiredString = z.string().trim().min(1);

export const runtimeEnvSchema = z.object({
  NODE_ENV: env(z.enum(["development", "test", "production"]).default("development")),
  LOG_LEVEL: env(z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info")),
});

export const coingeckoEnvSchema = z.object({
  COINGECKO_API_KEY: env(requiredString),
  COINGECKO_PLAN: env(z.enum(["demo", "pro"]).default("demo")),
});

export const heliusEnvSchema = z.object({
  HELIUS_API_KEY: env(requiredString),
  SOLANA_CLUSTER: env(z.enum(["mainnet", "devnet"]).default("mainnet")),
});

export const llmEnvSchema = z.object({
  LLM_BASE_URL: env(z.url()),
  LLM_API_KEY: env(requiredString),
  LLM_MODEL: env(requiredString),
  LLM_TIMEOUT_MS: env(z.coerce.number().int().positive().default(60_000)),
  // Optional second OpenAI-compatible endpoint, used when the primary fails or runs out of credit.
  LLM_FALLBACK_BASE_URL: env(z.url().optional()),
  LLM_FALLBACK_API_KEY: env(z.string().trim().min(1).optional()),
  LLM_FALLBACK_MODEL: env(z.string().trim().min(1).optional()),
});

export const supabaseEnvSchema = z.object({
  DATABASE_URL: env(
    z.url({ protocol: /^postgres(ql)?$/, error: "DATABASE_URL must be a postgres:// URL" }),
  ),
  SUPABASE_URL: env(z.url()),
  SUPABASE_PUBLISHABLE_KEY: env(requiredString),
  SUPABASE_SECRET_KEY: env(requiredString),
});

export const redisEnvSchema = z.object({
  UPSTASH_REDIS_REST_URL: env(z.url({ protocol: /^https$/ })),
  UPSTASH_REDIS_REST_TOKEN: env(requiredString),
});

export const databaseEnvSchema = supabaseEnvSchema.pick({ DATABASE_URL: true });

/** Nexus agent schedule. Defaults suit CoinGecko Pro quota; demo keys should poll less often. */
export const nexusEnvSchema = z.object({
  NEXUS_INTERVAL_MINUTES: env(z.coerce.number().int().min(1).max(1440).default(10)),
  NEXUS_POLL_SECONDS: env(z.coerce.number().int().min(15).max(3600).default(60)),
  NEXUS_MANUAL_COOLDOWN_SECONDS: env(z.coerce.number().int().min(0).max(3600).default(60)),
  /** Gap Scanner: one CoinGecko pools call per watchlist token per scan. */
  NEXUS_GAP_SCAN_SECONDS: env(z.coerce.number().int().min(30).max(3600).default(120)),
  /** Gap alert threshold: net gap after fees (%) and modeled profit (USD); both must pass. */
  NEXUS_GAP_ALERT_NET_PCT: env(z.coerce.number().min(0).max(100).default(1)),
  NEXUS_GAP_ALERT_MIN_PROFIT_USD: env(z.coerce.number().min(0).default(1)),
  /** Morning brief time, UTC hour (6 = 07:00 Lagos). */
  NEXUS_BRIEF_HOUR_UTC: env(z.coerce.number().int().min(0).max(23).default(6)),
});

/** Optional outbound delivery. Both set = alerts and briefs are posted; both blank = off. */
export const telegramEnvSchema = z
  .object({
    TELEGRAM_BOT_TOKEN: env(
      z
        .string()
        .trim()
        .regex(/^\d+:[\w-]+$/)
        .optional(),
    ),
    TELEGRAM_CHAT_ID: env(
      z
        .string()
        .trim()
        .regex(/^(-?\d+|@\w{5,})$/)
        .optional(),
    ),
    /** Linked from Telegram messages; leave blank to omit the link. */
    PUBLIC_DASHBOARD_URL: env(z.url({ protocol: /^https?$/ }).optional()),
  })
  .refine((v) => (v.TELEGRAM_BOT_TOKEN === undefined) === (v.TELEGRAM_CHAT_ID === undefined), {
    message: "Set both TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID, or neither",
  });

export const apiEnvSchema = z.object({
  API_HOST: env(z.string().default("127.0.0.1")),
  API_PORT: env(z.coerce.number().int().min(1).max(65_535).default(4000)),
  API_CORS_ORIGINS: env(
    z
      .string()
      .default("")
      .transform((value) =>
        value
          .split(",")
          .map((origin) => origin.trim())
          .filter(Boolean),
      ),
  ),
  /** Bearer token for PUT /v1/settings. Unset = settings are read-only over the API. */
  NEXUS_ADMIN_TOKEN: env(z.string().trim().min(24).optional()),
});

export type RuntimeEnv = z.infer<typeof runtimeEnvSchema>;
export type CoingeckoEnv = z.infer<typeof coingeckoEnvSchema>;
export type HeliusEnv = z.infer<typeof heliusEnvSchema>;
export type LlmEnv = z.infer<typeof llmEnvSchema>;
export type ApiEnv = z.infer<typeof apiEnvSchema>;
export type SupabaseEnv = z.infer<typeof supabaseEnvSchema>;
export type RedisEnv = z.infer<typeof redisEnvSchema>;
export type NexusEnv = z.infer<typeof nexusEnvSchema>;
export type TelegramEnv = z.infer<typeof telegramEnvSchema>;
