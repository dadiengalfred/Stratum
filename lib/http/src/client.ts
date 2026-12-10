import type { z } from "zod";
import { UpstreamError } from "./errors.ts";
import { defaultSleep, type RateLimiter, type Sleep } from "./rate-limiter.ts";
import { redactUrl } from "./redact.ts";

export type QueryValue = string | number | boolean | undefined;

export interface HttpClientOptions {
  /** Name used in errors and logs, e.g. "coingecko". */
  service: string;
  baseUrl: string;
  headers?: Record<string, string>;
  /** Merged into every request; used for providers that authenticate via query string. */
  defaultQuery?: Record<string, QueryValue>;
  timeoutMs?: number;
  /** Total attempts including the first. */
  maxAttempts?: number;
  baseBackoffMs?: number;
  rateLimiter?: RateLimiter;
  fetch?: typeof fetch;
  sleep?: Sleep;
  random?: () => number;
}

export interface RequestOptions<T> {
  method?: "GET" | "POST" | "PUT";
  path: string;
  /** Per-request headers, e.g. a user's own token; merged over the client defaults. */
  headers?: Record<string, string>;
  query?: Record<string, QueryValue>;
  body?: unknown;
  schema: z.ZodType<T>;
  signal?: AbortSignal;
  /** Defaults to true. Turn off for requests that must never be sent twice. */
  retry?: boolean;
}

const MAX_ERROR_BODY = 500;
const MAX_RETRY_AFTER_MS = 30_000;

export class HttpClient {
  readonly service: string;
  readonly #baseUrl: string;
  readonly #headers: Record<string, string>;
  readonly #defaultQuery: Record<string, QueryValue>;
  readonly #timeoutMs: number;
  readonly #maxAttempts: number;
  readonly #baseBackoffMs: number;
  readonly #rateLimiter: RateLimiter | undefined;
  readonly #fetch: typeof fetch;
  readonly #sleep: Sleep;
  readonly #random: () => number;

  constructor(options: HttpClientOptions) {
    this.service = options.service;
    this.#baseUrl = options.baseUrl.endsWith("/") ? options.baseUrl : `${options.baseUrl}/`;
    this.#headers = options.headers ?? {};
    this.#defaultQuery = options.defaultQuery ?? {};
    this.#timeoutMs = options.timeoutMs ?? 15_000;
    this.#maxAttempts = Math.max(1, options.maxAttempts ?? 3);
    this.#baseBackoffMs = options.baseBackoffMs ?? 500;
    this.#rateLimiter = options.rateLimiter;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#sleep = options.sleep ?? defaultSleep;
    this.#random = options.random ?? Math.random;
  }

  async request<T>(options: RequestOptions<T>): Promise<T> {
    const url = this.#buildUrl(options.path, options.query);
    const attempts = options.retry === false ? 1 : this.#maxAttempts;

    for (let attempt = 1; ; attempt++) {
      try {
        return await this.#attempt(url, options);
      } catch (error) {
        if (
          !(error instanceof UpstreamError) ||
          !error.retryable ||
          attempt >= attempts ||
          options.signal?.aborted
        ) {
          throw error;
        }
        await this.#sleep(this.#backoffMs(attempt, error));
      }
    }
  }

  async #attempt<T>(url: URL, options: RequestOptions<T>): Promise<T> {
    await this.#rateLimiter?.acquire();

    const safeUrl = redactUrl(url);
    const timeout = AbortSignal.timeout(this.#timeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    const headers: Record<string, string> = {
      accept: "application/json",
      ...this.#headers,
      ...options.headers,
    };
    let body: string | undefined;
    if (options.body !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(options.body);
    }

    let response: Response;
    let text: string;
    try {
      response = await this.#fetch(url, { method: options.method ?? "GET", headers, body, signal });
      text = await response.text();
    } catch (error) {
      if (options.signal?.aborted) throw error;
      const timedOut = timeout.aborted;
      throw new UpstreamError(
        timedOut
          ? `${this.service} request timed out after ${this.#timeoutMs}ms`
          : `${this.service} request failed`,
        {
          service: this.service,
          kind: timedOut ? "timeout" : "network",
          url: safeUrl,
          cause: error,
        },
      );
    }

    if (!response.ok) {
      const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
      throw new UpstreamError(`${this.service} responded ${response.status}`, {
        service: this.service,
        kind: "http",
        url: safeUrl,
        status: response.status,
        body: text.slice(0, MAX_ERROR_BODY),
        ...(retryAfterMs !== undefined && { retryAfterMs }),
      });
    }

    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (error) {
      throw new UpstreamError(`${this.service} returned non-JSON`, {
        service: this.service,
        kind: "schema",
        url: safeUrl,
        body: text.slice(0, MAX_ERROR_BODY),
        cause: error,
      });
    }

    const parsed = options.schema.safeParse(json);
    if (!parsed.success) {
      throw new UpstreamError(`${this.service} response did not match expected shape`, {
        service: this.service,
        kind: "schema",
        url: safeUrl,
        body: text.slice(0, MAX_ERROR_BODY),
        cause: parsed.error,
      });
    }
    return parsed.data;
  }

  #buildUrl(path: string, query: Record<string, QueryValue> | undefined): URL {
    const url = new URL(path.replace(/^\/+/, ""), this.#baseUrl);
    for (const [key, value] of Object.entries({ ...this.#defaultQuery, ...query })) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    return url;
  }

  #backoffMs(attempt: number, error: UpstreamError): number {
    if (error.retryAfterMs !== undefined) return Math.min(error.retryAfterMs, MAX_RETRY_AFTER_MS);
    const exponential = this.#baseBackoffMs * 2 ** (attempt - 1);
    return exponential / 2 + this.#random() * (exponential / 2);
  }
}

function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}
