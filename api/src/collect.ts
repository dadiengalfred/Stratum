/**
 * Collection: the only code that calls providers. Everything downstream works on sealed snapshots
 * and stored cases, so a scenario never depends on what a provider returns at request time.
 */
import {
  buildExposure,
  type ExposureReader,
  gatherObservations,
  sha256,
  WSOL_MINT,
} from "@keel/core";
import type { Candle, CoinGeckoClient, OnchainPool } from "@repo/providers";
import {
  buildCase,
  type CaseStudy,
  type Comovement,
  chooseEvent,
  comovement,
  exposureMatrix,
  findEvents,
  referencePortfolio,
  type Series,
  type SnapshotBody,
  type SnapshotCoverage,
  snapshotBody,
  snapshotCoverage,
  snapshotHash,
  type UniverseToken,
  type Validation,
  validate,
} from "@stratum/core";
import type { QuoteRequest, QuoteView } from "./jupiter.ts";

const NETWORK = "solana";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
/** Pages of 1,000 fifteen-minute candles per token: about two months of history. */
const HISTORY_PAGES = 6;
/** Fifteen-minute candles for case studies; hourly candles (two pages, about 80 days) for co-movement. */
const CASE_HISTORY = { timeframe: "minute", aggregate: 15, pages: HISTORY_PAGES } as const;
const HOURLY_HISTORY = { timeframe: "hour", aggregate: 1, pages: 2 } as const;

export type MarketReader = Pick<
  CoinGeckoClient,
  "onchainTokensMulti" | "onchainTokenPools" | "poolOhlcv"
>;

export interface CollectDeps {
  universe: readonly UniverseToken[];
  market: MarketReader;
  /** Pools, holders, owners and exchange depth: the same reader Keel uses for a wallet. */
  exposure: ExposureReader;
  quote: (req: QuoteRequest) => Promise<QuoteView>;
  now?: () => Date;
}

export async function collectSnapshot(
  deps: CollectDeps,
): Promise<{ body: SnapshotBody; hash: string; coverage: SnapshotCoverage }> {
  const now = deps.now ?? (() => new Date());
  const observedAt = now().toISOString();
  const prices = await deps.market.onchainTokensMulti(
    NETWORK,
    deps.universe.map((u) => u.mint),
  );
  const portfolio = referencePortfolio(deps.universe, prices.data, [prices.provenance], observedAt);
  const observations = await gatherObservations(portfolio, deps.exposure, now);
  const exposure = buildExposure(portfolio, observations);
  const body = snapshotBody(deps.universe, portfolio, exposure);
  return { body, hash: snapshotHash(body), coverage: snapshotCoverage(exposure) };
}

/** Invariants, sensitivity and a live Jupiter check of the model's sale proceeds. */
export function validateSnapshot(
  snapshot: { id: string; hash: string; body: SnapshotBody },
  deps: Pick<CollectDeps, "quote">,
): Promise<Validation> {
  const decimals = new Map(snapshot.body.exposure.holdings.map((h) => [h.mint, h.decimals]));
  return validate(
    { id: snapshot.id, hash: snapshot.hash, exposure: snapshot.body.exposure },
    async (asset, sizeUsd) => {
      const d = decimals.get(asset.mint);
      if (d === undefined) return null;
      const tokens = sizeUsd / asset.priceUsd;
      const amountRaw = (BigInt(Math.round(tokens * 1e6)) * 10n ** BigInt(d)) / 1_000_000n;
      const q = await deps.quote({
        inputMint: asset.mint,
        outputMint: USDC_MINT,
        amountRaw: amountRaw.toString(),
        slippageBps: 100,
      });
      if (!q.available) return null;
      return {
        outUsd: Number(q.outAmountRaw) / 1e6,
        route: [...new Set(q.route.map((r) => r.label))].join(" → "),
      };
    },
  );
}

/**
 * The pool a token's history is read from: its most traded pool over the last 24 hours. Reported
 * reserves are easy to spoof (SOL's "largest" pool reports a $1.9B reserve and has no trades), so
 * reserve only breaks ties.
 */
function mainPool(pools: OnchainPool[]): OnchainPool | null {
  const volume = (p: OnchainPool) => Number(p.attributes.volume_usd?.h24 ?? 0);
  const reserve = (p: OnchainPool) => Number(p.attributes.reserve_in_usd ?? 0);
  return (
    [...pools].sort(
      (a, b) =>
        volume(b) - volume(a) ||
        reserve(b) - reserve(a) ||
        (a.attributes.address < b.attributes.address ? -1 : 1),
    )[0] ?? null
  );
}

async function history(
  deps: CollectDeps,
  mint: string,
  symbol: string,
  frame: typeof CASE_HISTORY | typeof HOURLY_HISTORY = CASE_HISTORY,
): Promise<Series | null> {
  const pools = await deps.market.onchainTokenPools(NETWORK, mint);
  const pool = mainPool(pools.data);
  if (!pool) return null;
  const candles = new Map<number, Candle>();
  let before: number | undefined;
  for (let page = 0; page < frame.pages; page++) {
    const res = await deps.market.poolOhlcv(NETWORK, pool.attributes.address, {
      timeframe: frame.timeframe,
      aggregate: frame.aggregate,
      token: mint,
      before,
    });
    if (res.data.length === 0) break;
    for (const c of res.data) candles.set(c.t, c);
    const oldest = res.data[0]?.t;
    if (oldest === undefined || oldest === before) break;
    before = oldest;
  }
  return {
    mint,
    symbol,
    pool: pool.attributes.address,
    poolName: pool.attributes.name,
    candles: [...candles.values()].sort((a, b) => a.t - b.t),
  };
}

/**
 * Finds the case to publish under the pre-registered rules. Returns null when no event qualifies:
 * a missing case is reported as missing, never filled with a weaker one.
 */
export async function collectCase(
  deps: CollectDeps,
): Promise<{ body: CaseStudy; hash: string } | null> {
  const series: Series[] = [];
  for (const u of deps.universe) {
    const s = await history(deps, u.mint, u.symbol);
    if (s) series.push(s);
  }
  const events = findEvents(series);
  const event = chooseEvent(events);
  if (!event) return null;
  const sol = await history(deps, WSOL_MINT, "SOL");
  const body = buildCase(event, series, sol, events.length);
  return { body, hash: sha256(body) };
}

/**
 * Tests the idea Stratum rests on against past prices: do the snapshot's tokens that share
 * holders (exchanges and treasuries aside) move together more than SOL's move explains?
 */
export async function collectComovement(
  deps: CollectDeps,
  snapshot: { body: SnapshotBody; createdAt: string },
): Promise<Comovement> {
  // Only the observed shared-wallet grid is read; the scenario settings do not affect it.
  const m = exposureMatrix(snapshot.body.exposure, {
    shock: 0.3,
    alpha: 0,
    liquidityWithdrawal: 0,
    custodians: "exclude",
  });
  const links = m.assets.flatMap((a, i) =>
    m.assets.flatMap((b, j) =>
      j > i ? [{ a: a.mint, b: b.mint, sharedWallets: m.sharedOwners[i]?.[j] ?? 0 }] : [],
    ),
  );
  const series: Series[] = [];
  for (const a of m.assets) {
    const s = await history(deps, a.mint, a.symbol, HOURLY_HISTORY);
    if (s) series.push(s);
  }
  const sol = await history(deps, WSOL_MINT, "SOL", HOURLY_HISTORY);
  if (!sol) throw new Error("no SOL pool to read market history from");
  return comovement(series, sol, links, snapshot.createdAt);
}
