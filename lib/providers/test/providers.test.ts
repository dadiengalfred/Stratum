import { UpstreamError } from "@repo/http";
import { describe, expect, it, vi } from "vitest";
import { CoinGeckoClient } from "../src/coingecko.ts";
import { HeliusClient, SYSTEM_PROGRAM, TOKEN_PROGRAMS } from "../src/helius.ts";

const json = (body: unknown) => new Response(JSON.stringify(body));
const noSleep = async () => {};

describe("CoinGeckoClient", () => {
  it("reads pool candles oldest first, in USD for the given token", async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (url) => {
      calls.push(String(url));
      return json({
        data: {
          attributes: {
            ohlcv_list: [
              [1_700_000_900, 2, 2.1, 1.6, 1.7, 5000],
              [1_700_000_000, 2, 2, 1.9, 2, 1000],
            ],
          },
        },
      });
    });
    const client = new CoinGeckoClient(
      { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "pro" },
      { fetch: fetchImpl, sleep: noSleep },
    );
    const out = await client.poolOhlcv("solana", "PoolX", {
      timeframe: "minute",
      aggregate: 15,
      token: "MintX",
      before: 1_700_001_000,
    });
    expect(out.data.map((c) => c.t)).toEqual([1_700_000_000, 1_700_000_900]);
    expect(out.data[1]).toMatchObject({ open: 2, low: 1.6, close: 1.7, volumeUsd: 5000 });
    expect(calls[0]).toContain("pools/PoolX/ohlcv/minute");
    expect(calls[0]).toContain("before_timestamp=1700001000");
    expect(calls[0]).toContain("token=MintX");
  });

  it("finds a coin and its categories by contract, null when CoinGecko does not list it", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (url) =>
      String(url).includes("/contract/known")
        ? json({ id: "usd-coin", name: "USDC", categories: ["Stablecoins", null] })
        : new Response('{"error":"coin not found"}', { status: 404 }),
    );
    const client = new CoinGeckoClient(
      { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "pro" },
      { fetch: fetchImpl, sleep: noSleep },
    );
    expect(await client.coinByContract("solana", "known")).toEqual({
      id: "usd-coin",
      categories: ["Stablecoins"],
    });
    expect(String(fetchImpl.mock.calls[0]?.[0])).toContain("tickers=false");
    expect(await client.coinByContract("solana", "unknown")).toBeNull();
  });

  it("reads exchange tickers with depth and exchange trust scores", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (url) =>
      String(url).includes("/tickers")
        ? json({
            name: "Pyth",
            tickers: [
              {
                base: "PYTH",
                target: "USDT",
                market: { identifier: "binance", name: "Binance" },
                cost_to_move_down_usd: 43747.2,
                is_anomaly: false,
                is_stale: false,
              },
            ],
          })
        : json([{ id: "binance", name: "Binance", trust_score: 10 }]),
    );
    const client = new CoinGeckoClient(
      { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "pro" },
      { fetch: fetchImpl, sleep: noSleep },
    );
    const tickers = await client.coinTickers("pyth-network");
    expect(String(fetchImpl.mock.calls[0]?.[0])).toContain("depth=true");
    expect(tickers.data[0]?.cost_to_move_down_usd).toBe(43747.2);
    expect(tickers.provenance.endpoint).toBe("coins/pyth-network/tickers");
    expect((await client.exchanges()).data[0]?.trust_score).toBe(10);
  });

  it("uses the demo base URL and header", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => json({ solana: { usd: 123.45 } }));
    const client = new CoinGeckoClient(
      { COINGECKO_API_KEY: "demo-key", COINGECKO_PLAN: "demo" },
      { fetch: fetchImpl, sleep: noSleep },
    );

    const result = await client.simplePrice(["solana"]);

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(String(url)).toBe(
      "https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd",
    );
    expect(init?.headers).toMatchObject({ "x-cg-demo-api-key": "demo-key" });
    expect(result.data).toEqual({ solana: { usd: 123.45 } });
    expect(result.provenance).toMatchObject({
      source: "coingecko",
      endpoint: "simple/price",
      isFixture: false,
    });
  });

  it("uses the pro base URL and header", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => json({ gecko_says: "(V3) To the Moon!" }));
    const client = new CoinGeckoClient(
      { COINGECKO_API_KEY: "pro-key", COINGECKO_PLAN: "pro" },
      { fetch: fetchImpl, sleep: noSleep },
    );

    await client.ping();

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(String(url)).toBe("https://pro-api.coingecko.com/api/v3/ping");
    expect(init?.headers).toMatchObject({ "x-cg-pro-api-key": "pro-key" });
  });

  it("parses on-chain token responses and keeps decimals as strings", async () => {
    const client = new CoinGeckoClient(
      { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" },
      {
        sleep: noSleep,
        fetch: async () =>
          json({
            data: {
              id: "solana_EPjF",
              type: "token",
              attributes: {
                address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
                name: "USD Coin",
                symbol: "USDC",
                decimals: 6,
                price_usd: "0.9998123",
                extra_field: true,
              },
            },
          }),
      },
    );

    const token = await client.onchainToken(
      "solana",
      "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    );
    expect(token.data.attributes.price_usd).toBe("0.9998123");
    expect(token.provenance.endpoint).toBe(
      "onchain/networks/solana/tokens/EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    );
  });
});

describe("HeliusClient", () => {
  const env = { HELIUS_API_KEY: "helius-key", SOLANA_CLUSTER: "mainnet" as const };

  it("sends JSON-RPC with the key in the query string", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      json({ jsonrpc: "2.0", id: 1, result: 4242 }),
    );
    const client = new HeliusClient(env, { fetch: fetchImpl, sleep: noSleep });

    await expect(client.getSlot()).resolves.toBe(4242);

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(String(url)).toBe("https://mainnet.helius-rpc.com/?api-key=helius-key");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      jsonrpc: "2.0",
      method: "getSlot",
      params: [{ commitment: "confirmed" }],
    });
  });

  it("raises RPC errors as non-retryable UpstreamError", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      json({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "Invalid param" } }),
    );
    const client = new HeliusClient(env, { fetch: fetchImpl, sleep: noSleep });

    const error = await client.getTokenLargestAccounts("bad").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UpstreamError);
    expect(error).toMatchObject({ kind: "rpc", code: -32602, retryable: false });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("reads a transaction's balance changes with the fee payer and token owners", async () => {
    const result = {
      slot: 7,
      blockTime: 1_765_000_000,
      meta: {
        err: null,
        fee: 5000,
        preBalances: [10, 0],
        postBalances: [20, 0],
        preTokenBalances: [
          { accountIndex: 1, mint: "m", owner: "w", uiTokenAmount: { amount: "50", decimals: 6 } },
        ],
        postTokenBalances: [
          { accountIndex: 1, mint: "m", owner: "w", uiTokenAmount: { amount: "20", decimals: 6 } },
        ],
      },
      transaction: {
        signatures: ["s"],
        message: {
          accountKeys: [
            { pubkey: "w", signer: true },
            { pubkey: "ata", signer: false },
          ],
        },
      },
    };
    const fetchImpl = vi.fn<typeof fetch>(async () => json({ jsonrpc: "2.0", id: 1, result }));
    const client = new HeliusClient(env, { fetch: fetchImpl, sleep: noSleep });
    const tx = await client.getTransactionBalances("s");
    expect(tx).toMatchObject({ feePayer: "w", failed: false, accountKeys: ["w", "ata"] });
    expect(tx?.postTokenBalances[0]).toEqual({
      accountIndex: 1,
      mint: "m",
      owner: "w",
      amountRaw: "20",
      decimals: 6,
    });
    const body = JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body));
    expect(body.params[1]).toMatchObject({ maxSupportedTransactionVersion: 1 });
  });

  it("returns null for a transaction the RPC does not have yet", async () => {
    const client = new HeliusClient(env, {
      sleep: noSleep,
      fetch: async () => json({ jsonrpc: "2.0", id: 1, result: null }),
    });
    await expect(client.getTransactionBalances("s")).resolves.toBeNull();
  });

  it("validates the result shape", async () => {
    const client = new HeliusClient(env, {
      sleep: noSleep,
      fetch: async () => json({ jsonrpc: "2.0", id: 1, result: { value: "nope" } }),
    });
    await expect(client.getTokenLargestAccounts("mint")).rejects.toMatchObject({ kind: "schema" });
  });

  const parsedAccount = (mint: string, owner: string, amount: string) => ({
    program: "spl-token",
    parsed: {
      type: "account",
      info: { mint, owner, tokenAmount: { amount, decimals: 6, uiAmountString: "x" } },
    },
  });

  it("reads a wallet's token accounts and keeps raw amounts as strings", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      json({
        jsonrpc: "2.0",
        id: 1,
        result: {
          context: { slot: 7 },
          value: [
            {
              pubkey: "acc1",
              account: {
                data: parsedAccount("mintA", "wallet", "18446744073709551615"),
                owner: "Tokenkeg",
              },
            },
            {
              pubkey: "acc2",
              account: {
                data: { program: "x", parsed: { type: "mint", info: {} } },
                owner: "Tokenkeg",
              },
            },
          ],
        },
      }),
    );
    const client = new HeliusClient(env, { fetch: fetchImpl, sleep: noSleep });
    const result = await client.getTokenAccountsByOwner("wallet", TOKEN_PROGRAMS.spl);
    expect(result).toEqual({
      slot: 7,
      accounts: [
        {
          address: "acc1",
          mint: "mintA",
          owner: "wallet",
          amount: "18446744073709551615",
          decimals: 6,
          program: "Tokenkeg",
        },
      ],
    });
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body)).params).toEqual([
      "wallet",
      { programId: TOKEN_PROGRAMS.spl },
      { encoding: "jsonParsed", commitment: "confirmed" },
    ]);
  });

  it("returns lamports as bigint", async () => {
    const client = new HeliusClient(env, {
      sleep: noSleep,
      fetch: async () =>
        json({ jsonrpc: "2.0", id: 1, result: { context: { slot: 3 }, value: 1500000000 } }),
    });
    await expect(client.getBalance("wallet")).resolves.toEqual({ lamports: 1500000000n, slot: 3 });
  });

  it("reads account programs without fetching account data", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      json({
        jsonrpc: "2.0",
        id: 1,
        result: {
          context: { slot: 1 },
          value: [{ owner: SYSTEM_PROGRAM, lamports: 5 }, null],
        },
      }),
    );
    const client = new HeliusClient(env, { fetch: fetchImpl, sleep: noSleep });
    await expect(client.getAccountPrograms(["wallet", "pda"])).resolves.toEqual([
      { address: "wallet", program: SYSTEM_PROGRAM },
      { address: "pda", program: null },
    ]);
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body)).params[1]).toMatchObject({
      dataSlice: { offset: 0, length: 0 },
    });
  });

  it("resolves token account owners and marks unknown accounts as null", async () => {
    const client = new HeliusClient(env, {
      sleep: noSleep,
      fetch: async () =>
        json({
          jsonrpc: "2.0",
          id: 1,
          result: {
            context: { slot: 1 },
            value: [
              { owner: "Tokenkeg", data: parsedAccount("m", "holder1", "5") },
              null,
              { owner: "System", data: ["", "base64"] },
            ],
          },
        }),
    });
    await expect(client.getTokenAccountOwners(["a", "b", "c"])).resolves.toEqual([
      { address: "a", owner: "holder1" },
      { address: "b", owner: null },
      { address: "c", owner: null },
    ]);
  });
});
