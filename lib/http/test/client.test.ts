import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { HttpClient, type HttpClientOptions } from "../src/client.ts";
import { UpstreamError } from "../src/errors.ts";
import { RateLimiter } from "../src/rate-limiter.ts";
import { redactUrl } from "../src/redact.ts";

const Pong = z.object({ ok: z.boolean() });

function jsonResponse(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), { status: 200, ...init });
}

function makeClient(fetchImpl: typeof fetch, options: Partial<HttpClientOptions> = {}) {
  const sleep = vi.fn(async (_ms: number) => {});
  const client = new HttpClient({
    service: "test",
    baseUrl: "https://api.example.test/v3",
    fetch: fetchImpl,
    sleep,
    random: () => 0.5,
    ...options,
  });
  return { client, sleep };
}

describe("HttpClient", () => {
  it("joins base URL, path and query, and sends headers", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({ ok: true }));
    const { client } = makeClient(fetchImpl, {
      headers: { "x-key": "secret" },
      defaultQuery: { "api-key": "secret" },
    });

    await client.request({
      path: "/simple/price",
      query: { ids: "solana", skip: undefined },
      schema: Pong,
    });

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(String(url)).toBe("https://api.example.test/v3/simple/price?api-key=secret&ids=solana");
    expect(init?.headers).toMatchObject({ "x-key": "secret", accept: "application/json" });
  });

  it("retries 429 and 5xx, honouring Retry-After", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response("slow down", { status: 429, headers: { "retry-after": "2" } }),
      )
      .mockResolvedValueOnce(new Response("oops", { status: 503 }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }));
    const { client, sleep } = makeClient(fetchImpl);

    await expect(client.request({ path: "x", schema: Pong })).resolves.toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([2000, 750]);
  });

  it("does not retry client errors and exposes status without secrets", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response("bad key", { status: 401 }));
    const { client } = makeClient(fetchImpl, { defaultQuery: { "api-key": "secret" } });

    const error = await client.request({ path: "x", schema: Pong }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UpstreamError);
    expect(error).toMatchObject({ kind: "http", status: 401, retryable: false, body: "bad key" });
    expect((error as UpstreamError).url).not.toContain("secret");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("gives up after maxAttempts", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response("", { status: 500 }));
    const { client } = makeClient(fetchImpl, { maxAttempts: 2 });

    await expect(client.request({ path: "x", schema: Pong })).rejects.toMatchObject({
      status: 500,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("never retries when retry is disabled", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response("", { status: 503 }));
    const { client } = makeClient(fetchImpl);

    await expect(client.request({ path: "x", schema: Pong, retry: false })).rejects.toThrow();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("classifies network failures as retryable", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(jsonResponse({ ok: true }));
    const { client } = makeClient(fetchImpl);

    await expect(client.request({ path: "x", schema: Pong })).resolves.toEqual({ ok: true });
  });

  it("times out slow requests", async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    );
    const { client } = makeClient(fetchImpl, { timeoutMs: 10, maxAttempts: 1 });

    await expect(client.request({ path: "x", schema: Pong })).rejects.toMatchObject({
      kind: "timeout",
    });
  });

  it("does not retry after the caller aborts", async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      controller.abort();
      throw new DOMException("aborted", "AbortError");
    });
    const { client } = makeClient(fetchImpl);

    await expect(
      client.request({ path: "x", schema: Pong, signal: controller.signal }),
    ).rejects.toThrow();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("rejects responses that don't match the schema", async () => {
    const { client } = makeClient(async () => jsonResponse({ ok: "yes" }));
    await expect(client.request({ path: "x", schema: Pong })).rejects.toMatchObject({
      kind: "schema",
      retryable: false,
    });
  });

  it("rejects non-JSON bodies", async () => {
    const { client } = makeClient(async () => new Response("<html>"));
    await expect(client.request({ path: "x", schema: Pong })).rejects.toMatchObject({
      kind: "schema",
    });
  });
});

describe("RateLimiter", () => {
  it("spaces concurrent callers evenly", async () => {
    let now = 1_000;
    const waits: number[] = [];
    const limiter = new RateLimiter(
      60,
      () => now,
      async (ms) => {
        waits.push(ms);
      },
    );

    await Promise.all([limiter.acquire(), limiter.acquire(), limiter.acquire()]);
    expect(waits).toEqual([1000, 2000]);

    now += 10_000;
    waits.length = 0;
    await limiter.acquire();
    expect(waits).toEqual([]);
  });
});

describe("redactUrl", () => {
  it("masks credential query params and userinfo", () => {
    const redacted = redactUrl("https://user:pw@rpc.test/?api-key=abc&cluster=mainnet");
    expect(redacted).not.toContain("abc");
    expect(redacted).not.toContain("pw");
    expect(redacted).toContain("cluster=mainnet");
  });

  it("masks a bot token carried in the path", () => {
    const redacted = redactUrl("https://api.telegram.org/bot123456:AAH-secret_Value/sendMessage");
    expect(redacted).toBe("https://api.telegram.org/bot[redacted]/sendMessage");
  });
});
