import type { Provenance } from "@repo/contracts";
import { HttpClient, type HttpClientOptions, RateLimiter, UpstreamError } from "@repo/http";
import type { CoingeckoEnv } from "@repo/runtime";
import { z } from "zod";

const PLANS = {
  demo: { baseUrl: "https://api.coingecko.com/api/v3", header: "x-cg-demo-api-key", rpm: 30 },
  pro: { baseUrl: "https://pro-api.coingecko.com/api/v3", header: "x-cg-pro-api-key", rpm: 250 },
} as const;

/** On-chain endpoints return decimals as strings; keep them as strings to avoid float loss. */
const DecimalString = z.string().nullable();

const OnchainToken = z.object({
  data: z.object({
    id: z.string(),
    type: z.string(),
    attributes: z.looseObject({
      address: z.string(),
      name: z.string().nullable(),
      symbol: z.string().nullable(),
      decimals: z.number().int().nullable(),
      price_usd: DecimalString,
      total_reserve_in_usd: DecimalString.optional(),
      market_cap_usd: DecimalString.optional(),
      fdv_usd: DecimalString.optional(),
      volume_usd: z.looseObject({ h24: DecimalString.optional() }).optional(),
      image_url: z.string().nullable().optional(),
    }),
  }),
});

const OnchainPool = z.object({
  id: z.string(),
  type: z.string(),
  attributes: z.looseObject({
    address: z.string(),
    name: z.string(),
    pool_created_at: z.string().nullable().optional(),
    reserve_in_usd: DecimalString,
    base_token_price_usd: DecimalString.optional(),
    quote_token_price_usd: DecimalString.optional(),
    price_change_percentage: z
      .looseObject({ h1: DecimalString.optional(), h24: DecimalString.optional() })
      .optional(),
    volume_usd: z
      .looseObject({ h1: DecimalString.optional(), h24: DecimalString.optional() })
      .optional(),
    transactions: z
      .looseObject({
        h24: z.looseObject({ buys: z.number(), sells: z.number() }).optional(),
      })
      .optional(),
  }),
  relationships: z
    .looseObject({
      base_token: z.object({ data: z.object({ id: z.string() }) }).optional(),
      quote_token: z.object({ data: z.object({ id: z.string() }) }).optional(),
      dex: z.object({ data: z.object({ id: z.string() }) }).optional(),
    })
    .optional(),
});

const OnchainPools = z.object({ data: z.array(OnchainPool) });

/** One market on one exchange. Depth fields are the USD within 2% of the last price. */
const CoinTicker = z.looseObject({
  base: z.string(),
  target: z.string(),
  market: z.looseObject({ identifier: z.string(), name: z.string() }),
  converted_volume: z.looseObject({ usd: z.number().nullable().optional() }).optional(),
  cost_to_move_up_usd: z.number().nullable().optional(),
  cost_to_move_down_usd: z.number().nullable().optional(),
  is_anomaly: z.boolean().nullable().optional(),
  is_stale: z.boolean().nullable().optional(),
});
const CoinTickers = z.object({ tickers: z.array(CoinTicker) });
const Exchange = z.looseObject({
  id: z.string(),
  name: z.string(),
  trust_score: z.number().nullable(),
});

// [unix seconds, open, high, low, close, volume USD]; CoinGecko returns newest first.
const Candle = z.tuple([z.number(), z.number(), z.number(), z.number(), z.number(), z.number()]);
const OhlcvResponse = z.object({
  data: z.object({ attributes: z.object({ ohlcv_list: z.array(Candle) }) }),
});
export type OnchainToken = z.infer<typeof OnchainToken>["data"];
export type CoinTicker = z.infer<typeof CoinTicker>;
export type Exchange = z.infer<typeof Exchange>;
export interface Candle {
  /** Start of the candle, unix seconds. */
  t: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volumeUsd: number;
}
export interface CoinRef {
  id: string;
  /** CoinGecko's category names, e.g. "Stablecoins". */
  categories: string[];
}
export type OnchainPool = z.infer<typeof OnchainPool>;

export interface Observed<T> {
  data: T;
  provenance: Provenance;
}

/** Data source attribution required by CoinGecko's terms; render wherever their data is shown. */
export const COINGECKO_ATTRIBUTION = "Data provided by CoinGecko";

export class CoinGeckoClient {
  readonly plan: CoingeckoEnv["COINGECKO_PLAN"];
  readonly #http: HttpClient;

  constructor(env: CoingeckoEnv, overrides: Partial<HttpClientOptions> = {}) {
    const plan = PLANS[env.COINGECKO_PLAN];
    this.plan = env.COINGECKO_PLAN;
    this.#http = new HttpClient({
      service: "coingecko",
      baseUrl: plan.baseUrl,
      headers: { [plan.header]: env.COINGECKO_API_KEY },
      rateLimiter: new RateLimiter(plan.rpm),
      ...overrides,
    });
  }

  ping(signal?: AbortSignal): Promise<{ gecko_says: string }> {
    return this.#http.request({
      path: "ping",
      schema: z.object({ gecko_says: z.string() }),
      ...(signal && { signal }),
    });
  }

  async simplePrice(
    coinIds: string[],
    vsCurrencies: string[] = ["usd"],
  ): Promise<Observed<Record<string, Record<string, number>>>> {
    const fetchedAt = new Date().toISOString();
    const data = await this.#http.request({
      path: "simple/price",
      query: { ids: coinIds.join(","), vs_currencies: vsCurrencies.join(",") },
      schema: z.record(z.string(), z.record(z.string(), z.number())),
    });
    return { data, provenance: provenance("simple/price", fetchedAt) };
  }

  async onchainToken(network: string, address: string): Promise<Observed<OnchainToken>> {
    const path = `onchain/networks/${encodeURIComponent(network)}/tokens/${encodeURIComponent(address)}`;
    const fetchedAt = new Date().toISOString();
    const response = await this.#http.request({ path, schema: OnchainToken });
    return { data: response.data, provenance: provenance(path, fetchedAt) };
  }

  /** Up to 30 tokens in one call; tokens CoinGecko doesn't index are simply absent. */
  async onchainTokensMulti(
    network: string,
    addresses: string[],
  ): Promise<Observed<OnchainToken[]>> {
    const list = addresses.map(encodeURIComponent).join(",");
    const path = `onchain/networks/${encodeURIComponent(network)}/tokens/multi/${list}`;
    const fetchedAt = new Date().toISOString();
    const response = await this.#http.request({
      path,
      schema: z.object({ data: z.array(OnchainToken.shape.data) }),
    });
    return {
      data: response.data,
      provenance: provenance(`onchain/networks/${network}/tokens/multi`, fetchedAt),
    };
  }

  /** CoinGecko's coin for a token contract (id and categories), or null when it is not listed. */
  async coinByContract(platform: string, address: string): Promise<CoinRef | null> {
    const path = `coins/${encodeURIComponent(platform)}/contract/${encodeURIComponent(address)}`;
    try {
      const coin = await this.#http.request({
        path,
        // Only the id is needed; skip the heavy sections of the coin document.
        query: {
          localization: "false",
          tickers: "false",
          market_data: "false",
          community_data: "false",
          developer_data: "false",
          sparkline: "false",
        },
        schema: z.looseObject({
          id: z.string(),
          categories: z.array(z.string().nullable()).nullable().optional(),
        }),
      });
      return {
        id: coin.id,
        categories: (coin.categories ?? []).filter((c): c is string => typeof c === "string"),
      };
    } catch (error) {
      if (error instanceof UpstreamError && error.kind === "http" && error.status === 404) {
        return null;
      }
      throw error;
    }
  }

  /** The coin's 100 highest-volume markets, with order-book depth where CoinGecko has it. */
  async coinTickers(coinId: string): Promise<Observed<CoinTicker[]>> {
    const path = `coins/${encodeURIComponent(coinId)}/tickers`;
    const fetchedAt = new Date().toISOString();
    const response = await this.#http.request({
      path,
      query: { depth: "true", order: "volume_desc" },
      schema: CoinTickers,
    });
    return { data: response.tickers, provenance: provenance(path, fetchedAt) };
  }

  /** Exchanges with CoinGecko's trust score (1–10), highest first. */
  async exchanges(): Promise<Observed<Exchange[]>> {
    const fetchedAt = new Date().toISOString();
    const data = await this.#http.request({
      path: "exchanges",
      query: { per_page: "250", page: "1" },
      schema: z.array(Exchange),
    });
    return { data, provenance: provenance("exchanges", fetchedAt) };
  }

  /**
   * One pool's price candles in USD for `token`, oldest first. `aggregate` is in units of
   * `timeframe` (minute: 1, 5, 15). At most 1,000 candles per call, ending before `before`.
   */
  async poolOhlcv(
    network: string,
    pool: string,
    opts: {
      timeframe: "minute" | "hour" | "day";
      aggregate: number;
      token: string;
      before?: number;
      limit?: number;
    },
  ): Promise<Observed<Candle[]>> {
    const path = `onchain/networks/${encodeURIComponent(network)}/pools/${encodeURIComponent(pool)}/ohlcv/${opts.timeframe}`;
    const fetchedAt = new Date().toISOString();
    const query: Record<string, string> = {
      aggregate: String(opts.aggregate),
      limit: String(opts.limit ?? 1000),
      token: opts.token,
      currency: "usd",
    };
    if (opts.before !== undefined) query.before_timestamp = String(opts.before);
    const response = await this.#http.request({ path, query, schema: OhlcvResponse });
    const data = response.data.attributes.ohlcv_list
      .map(([t, open, high, low, close, volumeUsd]) => ({ t, open, high, low, close, volumeUsd }))
      .sort((x, y) => x.t - y.t);
    return { data, provenance: provenance(path, fetchedAt) };
  }

  async onchainTokenPools(network: string, address: string): Promise<Observed<OnchainPool[]>> {
    const path = `onchain/networks/${encodeURIComponent(network)}/tokens/${encodeURIComponent(address)}/pools`;
    const fetchedAt = new Date().toISOString();
    const response = await this.#http.request({ path, schema: OnchainPools });
    return { data: response.data, provenance: provenance(path, fetchedAt) };
  }
}

function provenance(endpoint: string, fetchedAt: string): Provenance {
  return { source: "coingecko", endpoint, fetchedAt, observedAt: null, isFixture: false };
}
