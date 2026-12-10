import { type Logger, pino } from "pino";
import type { RuntimeEnv } from "./env.ts";

export type { Logger };

const REDACT_PATHS = [
  "*.apiKey",
  "*.api_key",
  "*.authorization",
  "req.headers.authorization",
  'req.headers["x-cg-demo-api-key"]',
  'req.headers["x-cg-pro-api-key"]',
];

export function createLogger(service: string, env: RuntimeEnv): Logger {
  return pino({
    name: service,
    level: env.LOG_LEVEL,
    redact: { paths: REDACT_PATHS, censor: "[redacted]" },
  });
}
