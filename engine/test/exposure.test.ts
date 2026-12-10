import type { OnchainPool, TokenLargestAccounts } from "@repo/providers";
import { SYSTEM_PROGRAM } from "@repo/providers";
import { describe, expect, it } from "vitest";
import { engineAssets } from "../src/engine.ts";
import {
  buildExposure,
  type ExposureReader,
  exchangeDepthOf,
  gatherObservations,
  type HoldingObservation,
  MAX_MODELED,
} from "../src/exposure.ts";
import type { Portfolio, Position } from "../src/wallet.ts";

const ME = "MeWallet";
const SOL = "So11111111111111111111111111111111111111112";
const at = "2026-12-09T12:00:00.000Z";
const prov = {
  source: "coingecko" as const,
  endpoint: "pools",
  fetchedAt: at,
  observedAt: null,
  isFixture: false,
};

const position = (mint: string, valueUsd: number | null, symbol = mint): Position => ({
  mint,
  symbol,
  name: symbol,
  amountRaw: "1000000",
  decimals: 6,
  amount: "1",
  tokenAccounts: 1,
  program: "spl",
  priceUsd: valueUsd === null ? null : String(valueUsd),
  valueUsd,
});

/** Prices each pool quotes for its tokens; position() uses the same numbers as market prices. */
const PRICES: Record<string, string> = {
  A: "500",
  B: "300",
  So11111111111111111111111111111111111111112: "150",
};

const pool = (
  address: string,
  base: string,
  quote: string,
  reserve: number,
  priceOverride?: string,
): OnchainPool => ({
  id: `solana_${address}`,
  type: "pool",
  attributes: {
    address,
    name: `${base} / ${quote}`,
    reserve_in_usd: String(reserve),
    base_token_price_usd: priceOverride ?? PRICES[base] ?? "1",
    quote_token_price_usd: PRICES[quote] ?? "1",
  },
  relationships: {
    base_token: { data: { id: `solana_${base}` } },
    quote_token: { data: { id: `solana_${quote}` } },
    dex: { data: { id: "raydium" } },
  },
});

/** Top accounts: [account, owner, raw]. Owner programs decide wallet vs program. */
function obs(
  pools: OnchainPool[],
  top: [string, string | null, string][],
  programs: Record<string, string | null>,
): HoldingObservation {
  return {
    pools: { data: pools, provenance: prov },
    supply: { context: { slot: 1 }, value: { amount: "100000000", decimals: 6 } },
    largest: {
      context: { slot: 1 },
      value: top.map(([address, , amount]) => ({
        address,
        amount,
        decimals: 6,
        uiAmountString: "",
      })),
    },
    owners: top.map(([address, owner]) => ({ address, owner })),
    programs: Object.entries(programs).map(([address, program]) => ({ address, program })),
    exchange: null,
    categories: [],
    fetchedAt: at,
    errors: [],
  };
}

const portfolio = (positions: Position[]): Portfolio => ({
  owner: ME,
  slot: 1,
  observedAt: at,
  positions,
  knownValueUsd: positions.reduce((s, p) => s + (p.valueUsd ?? 0), 0),
  pricedCount: positions.filter((p) => p.valueUsd !== null).length,
  unpricedCount: positions.filter((p) => p.valueUsd === null).length,
  provenance: [],
});

describe("buildExposure", () => {
  const positions = [
    position("A", 500),
    position("B", 300),
    position("D", 0.2),
    position("U", null),
  ];
  const observations = new Map<string, HoldingObservation>([
    [
      "A",
      obs(
        [
          pool("pA1", "A", SOL, 60_000),
          pool("pAB", "A", "B", 20_000),
          // A junk token valued at a fake price makes this reserve meaningless.
          pool("pFAKE", "FAKE", "A", 9_000_000_000),
          // Paired with SOL but pricing A at $15,000 instead of $500: abandoned or broken.
          pool("pSTALE", "A", SOL, 150_000_000, "15000"),
        ],
        [
          ["a1", "whale", "30000000"],
          ["a2", "whale", "5000000"],
          ["a3", "vaultAuth", "20000000"],
          ["a4", ME, "1000000"],
          ["a5", null, "500000"],
        ],
        { whale: SYSTEM_PROGRAM, vaultAuth: "SomeAmmProgram", [ME]: SYSTEM_PROGRAM },
      ),
    ],
    [
      "B",
      obs(
        [pool("pB1", SOL, "B", 30_000), pool("pAB", "A", "B", 20_000)],
        [
          ["b1", "whale", "10000000"],
          ["b2", "pdaAuth", "40000000"],
        ],
        { whale: SYSTEM_PROGRAM, pdaAuth: null },
      ),
    ],
  ]);
  const e = buildExposure(portfolio(positions), observations);
  const a = e.holdings.find((h) => h.mint === "A");
  const b = e.holdings.find((h) => h.mint === "B");

  it("merges accounts per owner and tells wallets from programs", () => {
    expect(a?.holders[0]).toMatchObject({ owner: "whale", kind: "wallet", amountRaw: "35000000" });
    expect(a?.holders[0]?.sharePct).toBeCloseTo(35, 6);
    expect(a?.holders.find((h) => h.owner === "vaultAuth")?.kind).toBe("program");
    expect(a?.holders.find((h) => h.owner === ME)?.kind).toBe("self");
    expect(a?.holders.find((h) => h.owner === "a5")?.kind).toBe("unknown");
    expect(b?.holders.find((h) => h.owner === "pdaAuth")?.kind).toBe("unknown");
  });

  it("counts liquidity only against reference assets", () => {
    expect(a?.liquidityUsd).toBe(60_000);
    expect(a?.pools.map((p) => p.address)).toEqual(["pA1"]);
    expect(a?.otherPools.map((p) => p.address).sort()).toEqual(["pAB", "pFAKE", "pSTALE"]);
    expect(a?.pairedWith).toEqual([{ mint: SOL, sharePct: 100 }]);
    expect(b?.pools.find((p) => p.address === "pB1")?.pairedMint).toBe(SOL);
    const text = e.evidence.find((x) => a?.evidenceIds.includes(x.id))?.text ?? "";
    expect(text).toContain("3 other pools not counted");
  });

  it("leaves a holding unmodeled when only untrusted pools exist", () => {
    const only = buildExposure(
      portfolio([position("A", 500)]),
      new Map([["A", obs([pool("pFAKE", "FAKE", "A", 1e9)], [], {})]]),
    );
    expect(only.holdings[0]?.status).toBe("unmodeled");
    expect(only.holdings[0]?.reason).toContain("No trusted DEX liquidity");
  });

  it("links holdings through shared wallets, direct pools and a common pair", () => {
    expect(e.links).toHaveLength(1);
    const link = e.links[0];
    expect(link?.sharedWallets).toEqual([{ owner: "whale", shareOfAPct: 35, shareOfBPct: 10 }]);
    expect(link?.sharedPools.map((p) => p.address)).toEqual(["pAB"]);
    expect(link?.commonPair?.mint).toBe(SOL);
    expect(link?.evidenceIds.length).toBe(2);
    for (const id of [...(link?.evidenceIds ?? []), ...(a?.evidenceIds ?? [])]) {
      expect(e.evidence.some((x) => x.id === id)).toBe(true);
    }
  });

  it("keeps unpriced and dust holdings visible as unmodeled, never as zero", () => {
    expect(e.holdings.find((h) => h.mint === "U")).toMatchObject({
      status: "unmodeled",
      valueUsd: null,
      reason: "No price from CoinGecko",
    });
    expect(e.holdings.find((h) => h.mint === "D")?.reason).toBe("Below $1, not modeled");
    expect(e.coverage).toMatchObject({
      modeledValueUsd: 800,
      unpricedCount: 1,
      modeledCount: 2,
      unmodeledCount: 2,
    });
    expect(e.coverage.unmodeledValueUsd).toBeCloseTo(0.2, 9);
  });

  it("feeds only wallet holders to the engine", () => {
    const engine = engineAssets(e);
    expect(engine.map((x) => x.mint)).toEqual(["A", "B"]);
    expect(engine[0]?.holders).toEqual([{ owner: "whale", tokens: 35 }]);
    expect(engine[1]?.holders).toEqual([{ owner: "whale", tokens: 10 }]);
  });

  it("flags a holding CoinGecko lists as a stablecoin", () => {
    const listed = (categories: string[]) =>
      buildExposure(
        portfolio([position("B", 300)]),
        new Map([["B", { ...obs([pool("pB1", SOL, "B", 30_000)], [], {}), categories }]]),
      ).holdings[0]?.isStablecoin;
    expect(listed(["Stablecoins", "USD Stablecoin"])).toBe(true);
    expect(listed(["Meme"])).toBe(false);
  });

  it("marks a holding unmodeled when its pools are missing", () => {
    const only = buildExposure(portfolio([position("A", 500)]), new Map());
    expect(only.holdings[0]).toMatchObject({
      status: "unmodeled",
      reason: "Pool data unavailable",
    });
  });

  it(`models at most ${MAX_MODELED} holdings`, () => {
    const many = Array.from({ length: MAX_MODELED + 2 }, (_, i) => position(`M${i}`, 100 - i));
    const exp = buildExposure(portfolio(many), new Map());
    expect(exp.holdings.filter((h) => h.reason?.startsWith("Outside"))).toHaveLength(2);
  });
});

describe("gatherObservations", () => {
  const mints = ["M1", "M2", "M3", "M4", "M5", "M6"];
  const reader = (largest: (mint: string) => Promise<TokenLargestAccounts>) => {
    let active = 0;
    let peak = 0;
    const r: ExposureReader = {
      onchainTokenPools: async () => ({ data: [], provenance: prov }),
      getTokenSupply: async () => ({
        context: { slot: 1 },
        value: { amount: "100", decimals: 6 },
      }),
      getTokenLargestAccounts: async (mint) => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((res) => setTimeout(res, 5));
        try {
          return await largest(mint);
        } finally {
          active -= 1;
        }
      },
      getTokenAccountOwners: async () => [],
      getAccountPrograms: async () => [],
      coinByContract: async () => null,
      coinTickers: async () => ({ data: [], provenance: prov }),
      exchanges: async () => ({ data: [], provenance: prov }),
    };
    return { r, peak: () => peak };
  };
  const ok: TokenLargestAccounts = { context: { slot: 1 }, value: [] };
  const many = portfolio(mints.map((m) => position(m, 100)));

  it("runs at most 3 holder lookups at once and retries a throttled one", async () => {
    const calls = new Map<string, number>();
    const { r, peak } = reader(async (mint) => {
      calls.set(mint, (calls.get(mint) ?? 0) + 1);
      if (mint === "M2" && calls.get(mint) === 1) throw new Error("helius timed out");
      return ok;
    });
    const out = await gatherObservations(many, r);
    expect(peak()).toBeLessThanOrEqual(3);
    expect(calls.get("M2")).toBe(2);
    expect(out.get("M2")?.largest).not.toBeNull();
  });

  it("does not retry a mint the RPC refuses by size, and says why", async () => {
    const calls = new Map<string, number>();
    const { r } = reader(async (mint) => {
      calls.set(mint, (calls.get(mint) ?? 0) + 1);
      if (mint === "M1") throw new Error("Too many accounts requested (10000000 pubkeys)");
      return ok;
    });
    const out = await gatherObservations(many, r);
    expect(calls.get("M1")).toBe(1);
    const observed = out.get("M1");
    expect(observed?.largest).toBeNull();
    // The same refusal, as buildExposure sees it, on a holding that is otherwise modeled.
    const refused = {
      ...obs([pool("pB1", SOL, "B", 30_000)], [], {}),
      largest: null,
      errors: observed?.errors ?? [],
    };
    const e = buildExposure(portfolio([position("B", 300)]), new Map([["B", refused]]));
    expect(e.holdings[0]?.status).toBe("modeled");
    expect(e.holdings[0]?.holdersNote).toBe("Too widely held to list");
  });
});

describe("exchangeDepthOf", () => {
  const ticker = (venue: string, name: string, down: number | null, flags = {}) => ({
    base: "AAA",
    target: "USDT",
    market: { identifier: venue, name },
    cost_to_move_down_usd: down,
    is_anomaly: false,
    is_stale: false,
    ...flags,
  });

  it("sums bids within 2% on trusted exchanges only, skipping flagged tickers", () => {
    const depth = exchangeDepthOf({
      trusted: ["binance", "gdax"],
      tickers: {
        provenance: prov,
        data: [
          ticker("binance", "Binance", 40_000),
          ticker("binance", "Binance", 10_000),
          ticker("gdax", "Coinbase Exchange", 80_000),
          ticker("btcc", "BTCC", 2_500_000),
          ticker("gdax", "Coinbase Exchange", 900_000, { is_anomaly: true }),
          ticker("binance", "Binance", 70_000, { is_stale: true }),
          ticker("gdax", "Coinbase Exchange", null),
        ],
      },
    });
    expect(depth).toEqual({ usd: 130_000, venues: ["Coinbase Exchange", "Binance"] });
    expect(exchangeDepthOf(null)).toEqual({ usd: 0, venues: [] });
  });
});
