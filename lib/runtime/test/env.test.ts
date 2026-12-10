import { describe, expect, it } from "vitest";
import {
  apiEnvSchema,
  ConfigError,
  coingeckoEnvSchema,
  llmEnvSchema,
  parseEnv,
  redisEnvSchema,
  runtimeEnvSchema,
  supabaseEnvSchema,
} from "../src/env.ts";

describe("parseEnv", () => {
  it("applies defaults when values are missing or blank", () => {
    expect(parseEnv(runtimeEnvSchema, { LOG_LEVEL: "" })).toEqual({
      NODE_ENV: "development",
      LOG_LEVEL: "info",
    });
    expect(parseEnv(coingeckoEnvSchema, { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "" })).toEqual({
      COINGECKO_API_KEY: "k",
      COINGECKO_PLAN: "demo",
    });
  });

  it("treats a blank secret as missing and names the variable", () => {
    expect(() => parseEnv(coingeckoEnvSchema, { COINGECKO_API_KEY: "  " })).toThrowError(
      ConfigError,
    );
    expect(() => parseEnv(coingeckoEnvSchema, {})).toThrowError(/COINGECKO_API_KEY/);
  });

  it("rejects unknown enum values", () => {
    expect(() =>
      parseEnv(coingeckoEnvSchema, { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "free" }),
    ).toThrowError(/COINGECKO_PLAN/);
  });

  it("coerces numbers and validates URLs", () => {
    const parsed = parseEnv(llmEnvSchema, {
      LLM_BASE_URL: "https://api.deepseek.com/v1",
      LLM_API_KEY: "k",
      LLM_MODEL: "deepseek-chat",
      LLM_TIMEOUT_MS: "1500",
    });
    expect(parsed.LLM_TIMEOUT_MS).toBe(1500);
    expect(() =>
      parseEnv(llmEnvSchema, { LLM_BASE_URL: "not a url", LLM_API_KEY: "k", LLM_MODEL: "m" }),
    ).toThrowError(/LLM_BASE_URL/);
  });

  it("requires a postgres URL and both Supabase keys", () => {
    const valid = {
      DATABASE_URL:
        "postgresql://postgres.ref:pw@aws-0-eu-west-1.pooler.supabase.com:5432/postgres",
      SUPABASE_URL: "https://ref.supabase.co",
      SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x",
      SUPABASE_SECRET_KEY: "sb_secret_x",
    };
    expect(parseEnv(supabaseEnvSchema, valid)).toEqual(valid);
    expect(() =>
      parseEnv(supabaseEnvSchema, { ...valid, DATABASE_URL: "redis://localhost:6379" }),
    ).toThrowError(/DATABASE_URL/);
    expect(() => parseEnv(supabaseEnvSchema, { ...valid, SUPABASE_SECRET_KEY: "" })).toThrowError(
      /SUPABASE_SECRET_KEY/,
    );
  });

  it("requires the Upstash REST endpoint over https", () => {
    const valid = {
      UPSTASH_REDIS_REST_URL: "https://eu1-sweet-cat-12345.upstash.io",
      UPSTASH_REDIS_REST_TOKEN: "token",
    };
    expect(parseEnv(redisEnvSchema, valid)).toEqual(valid);
    expect(() =>
      parseEnv(redisEnvSchema, {
        ...valid,
        UPSTASH_REDIS_REST_URL: "rediss://default:pw@eu1-sweet-cat-12345.upstash.io:6379",
      }),
    ).toThrowError(/UPSTASH_REDIS_REST_URL/);
  });

  it("splits CORS origins", () => {
    expect(parseEnv(apiEnvSchema, { API_CORS_ORIGINS: "http://a.test, http://b.test,," })).toEqual({
      API_HOST: "127.0.0.1",
      API_PORT: 4000,
      API_CORS_ORIGINS: ["http://a.test", "http://b.test"],
    });
  });
});
