/**
 * Keel's scenario engine. One aggregate constant-product pool per asset, priced in USD, seeded
 * from observed DEX liquidity. Everything here is conditional modeling under stated assumptions:
 * outputs are "what would happen if", never forecasts.
 */
import {
  type Exposure,
  MAX_POOL_PRICE_DEVIATION,
  MIN_EXCHANGE_TRUST,
  REFERENCE_MINTS,
} from "./exposure.ts";
import { formatUnits } from "./units.ts";

// Stratum names its own copy so its snapshots and reports are not mistaken for Keel output.
export const ENGINE_MODEL = "stratum-cascade-cp-v2";
export const SWAP_FEE = 0.003;
export const MAX_ROUNDS = 5;
export const ALPHA_GRID = [0, 0.1, 0.3, 0.6] as const;
/** The price move CoinGecko measures order-book depth over. */
export const EXCHANGE_DEPTH_MOVE = 0.02;
/**
 * Total reserve (both sides, USD) of the constant-product pool in which selling the measured
 * depth moves the price by exactly EXCHANGE_DEPTH_MOVE: the quote side falls by depth when the
 * price falls 2%, so quote = depth / (1 − √0.98), and the pool holds twice that.
 */
export const exchangeEquivalentUsd = (depthUsd: number): number =>
  depthUsd > 0 ? (2 * depthUsd) / (1 - Math.sqrt(1 - EXCHANGE_DEPTH_MOVE)) : 0;
/** Market depth the cascade trades against: trusted DEX pools plus exchange order books. */
export const marketLiquidityUsd = (a: Pick<EngineAsset, "liquidityUsd" | "exchangeDepthUsd">) =>
  a.liquidityUsd + exchangeEquivalentUsd(a.exchangeDepthUsd);

/** Below this, a holder's extra drawdown is treated as no new stress (stops the cascade). */
const EPSILON = 1e-6;

const pctOf = (f: number) => `${Number((f * 100).toFixed(1))}%`;
const REFERENCE_SYMBOLS = Object.values(REFERENCE_MINTS);

// Built from the constants the engine runs on, so the printed assumptions cannot drift from the code.
export const ENGINE_ASSUMPTIONS: readonly string[] = [
  `Each asset's DEX liquidity is treated as one constant-product pool with half its reserve on each side, priced in USD, with a ${pctOf(SWAP_FEE)} swap fee.`,
  `Only DEX pools paired with ${REFERENCE_SYMBOLS.slice(0, -1).join(", ")} or ${REFERENCE_SYMBOLS.at(-1)} count as DEX liquidity, and only when the pool prices the asset within ${pctOf(MAX_POOL_PRICE_DEVIATION)} of its CoinGecko price.`,
  `Centralised exchange order books are added as one more constant-product pool, sized so that selling the bids CoinGecko reports within ${pctOf(EXCHANGE_DEPTH_MOVE)} of the price moves it exactly ${pctOf(EXCHANGE_DEPTH_MOVE)}. Only exchanges CoinGecko rates ${MIN_EXCHANGE_TRUST}/10 or higher count, without anomalous or stale tickers. A constant-product curve keeps adding depth further from the price, which real order books may not.`,
  "Your own exits are costed against DEX pools only, as an on-chain swap would be; their effect on the market price uses the full depth.",
  "Round 0 removes the chosen share of liquidity from every pool, then an external seller pushes the origin asset's price down by the chosen shock.",
  `In each later round, every wallet among an asset's top holders sells α × (its new drawdown) of each modeled asset it holds, where its drawdown is the worst price fall across the assets it holds. α runs over ${ALPHA_GRID.join(", ")}.`,
  "Only wallets are modeled as sellers. Pools, vaults and other program-owned accounts never sell; neither does the analysed wallet itself.",
  "Holder balances come from each asset's largest token accounts only, so holdings outside that list are not modeled. Wallets can include exchanges and custodians, which may not sell like individuals.",
  "Each asset is priced in USD on its own pool: when SOL moves, tokens paired against SOL are not repriced through that pair.",
  `At most ${MAX_ROUNDS} rounds. The cascade stops early when no holder faces new stress.`,
];

export interface Pool {
  /** Token units in the pool. A model quantity, not a ledger balance. */
  x: number;
  /** USD side of the pool. */
  y: number;
}

export const priceOf = (pool: Pool): number => pool.y / pool.x;

/** Pool seeded at the observed price with half the observed reserve on each side. */
export function seedPool(liquidityUsd: number, priceUsd: number): Pool {
  const y = liquidityUsd / 2;
  return { x: y / priceUsd, y };
}

/** Sells `tokens` into the pool; returns proceeds in USD. The fee stays in the pool. */
export function sell(pool: Pool, tokens: number, fee = SWAP_FEE): number {
  if (!(tokens > 0)) return 0;
  const k = pool.x * pool.y;
  const x = pool.x + tokens * (1 - fee);
  const y = k / x;
  const proceeds = pool.y - y;
  pool.x += tokens;
  pool.y = y;
  return proceeds;
}

/** Price-neutral removal of a share of both reserves. */
export function withdraw(pool: Pool, share: number): void {
  pool.x *= 1 - share;
  pool.y *= 1 - share;
}

/** Moves the price down by `shock` (0–1) as an external sale would; returns tokens sold. */
export function shockPrice(pool: Pool, shock: number): number {
  const factor = Math.sqrt(1 - shock);
  const before = pool.x;
  pool.x = pool.x / factor;
  pool.y = pool.y * factor;
  return pool.x - before;
}

export interface EngineAsset {
  mint: string;
  symbol: string;
  priceUsd: number;
  /** Trusted DEX liquidity, USD. */
  liquidityUsd: number;
  /** Bids within 2% on trusted exchanges, USD; 0 when none are counted. */
  exchangeDepthUsd: number;
  /** A stablecoin is never picked as the default shock; it can still be chosen (a depeg). */
  isStablecoin?: boolean;
  /** The analysed wallet's balance, in tokens. */
  userTokens: number;
  /** Wallet holders that may respond, with balances in tokens. */
  holders: { owner: string; tokens: number }[];
}

export interface ScenarioParams {
  origin: string;
  /** Initial price shock on the origin asset, 0–0.95. */
  shock: number;
  /** Holder response α, 0–1. */
  alpha: number;
  /** Share of liquidity withdrawn from every pool at round 0, 0–0.9. */
  liquidityWithdrawal: number;
  maxRounds?: number;
}

export interface RoundAsset {
  mint: string;
  priceUsd: number;
  /** Price fall from the start of the scenario, 0–1. */
  drawdown: number;
  /** Tokens sold into the pool this round, and their USD proceeds. */
  soldTokens: number;
  soldUsd: number;
}

export interface ScenarioResult {
  params: Required<ScenarioParams>;
  rounds: { round: number; assets: RoundAsset[] }[];
  /** Value of the user's modeled holdings at the start, and at the end of the cascade. */
  startValueUsd: number;
  endValueUsd: number;
  byAsset: { mint: string; startValueUsd: number; endValueUsd: number; drawdown: number }[];
}

export class EngineInputError extends Error {}

function validate(assets: EngineAsset[], p: ScenarioParams): void {
  if (!assets.some((a) => a.mint === p.origin)) {
    throw new EngineInputError("Origin must be one of the modeled holdings");
  }
  if (!(p.shock >= 0 && p.shock <= 0.95)) throw new EngineInputError("Shock must be 0–95%");
  if (!(p.alpha >= 0 && p.alpha <= 1)) throw new EngineInputError("α must be between 0 and 1");
  if (!(p.liquidityWithdrawal >= 0 && p.liquidityWithdrawal <= 0.9)) {
    throw new EngineInputError("Liquidity withdrawal must be 0–90%");
  }
  for (const a of assets) {
    if (!(a.priceUsd > 0) || !(a.liquidityUsd > 0)) {
      throw new EngineInputError(`${a.symbol} needs a positive price and liquidity`);
    }
  }
}

/**
 * Runs one cascade. `pools` lets a caller start from a state that already includes the user's own
 * trades (for response plans); otherwise pools are seeded from observed liquidity.
 */
export function runScenario(
  assets: EngineAsset[],
  params: ScenarioParams,
  start?: { pools: Map<string, Pool>; userTokens: Map<string, number> },
): ScenarioResult {
  validate(assets, params);
  const p: Required<ScenarioParams> = { maxRounds: MAX_ROUNDS, ...params };
  p.maxRounds = Math.min(Math.max(1, Math.floor(p.maxRounds)), MAX_ROUNDS);

  const pools = new Map<string, Pool>();
  for (const a of assets) {
    const from = start?.pools.get(a.mint);
    pools.set(a.mint, from ? { ...from } : seedPool(marketLiquidityUsd(a), a.priceUsd));
  }
  const pool = (mint: string): Pool => {
    const found = pools.get(mint);
    if (!found) throw new EngineInputError(`unknown asset ${mint}`);
    return found;
  };
  const startPrice = new Map(assets.map((a) => [a.mint, priceOf(pool(a.mint))]));
  const userTokens = new Map(
    assets.map((a) => [a.mint, start?.userTokens.get(a.mint) ?? a.userTokens]),
  );

  // Holder state: remaining tokens per asset, and the drawdown each has already responded to.
  const holdings = new Map<string, Map<string, number>>();
  for (const a of assets) {
    for (const h of a.holders) {
      if (!(h.tokens > 0)) continue;
      const own = holdings.get(h.owner) ?? new Map<string, number>();
      own.set(a.mint, (own.get(a.mint) ?? 0) + h.tokens);
      holdings.set(h.owner, own);
    }
  }
  const responded = new Map<string, number>();

  const drawdown = (mint: string) => 1 - priceOf(pool(mint)) / (startPrice.get(mint) ?? 1);
  const snapshot = (sold: Map<string, { tokens: number; usd: number }>): RoundAsset[] =>
    assets.map((a) => ({
      mint: a.mint,
      priceUsd: priceOf(pool(a.mint)),
      drawdown: drawdown(a.mint),
      soldTokens: sold.get(a.mint)?.tokens ?? 0,
      soldUsd: sold.get(a.mint)?.usd ?? 0,
    }));

  // Round 0: liquidity withdrawal everywhere, then the external shock on the origin.
  for (const a of assets) withdraw(pool(a.mint), p.liquidityWithdrawal);
  const origin = pool(p.origin);
  const yBefore = origin.y;
  const shockTokens = shockPrice(origin, p.shock);
  const rounds = [
    {
      round: 0,
      assets: snapshot(new Map([[p.origin, { tokens: shockTokens, usd: yBefore - origin.y }]])),
    },
  ];

  for (let round = 1; round <= p.maxRounds && p.alpha > 0; round++) {
    const toSell = new Map<string, number>();
    for (const [owner, own] of holdings) {
      let worst = 0;
      for (const mint of own.keys()) worst = Math.max(worst, drawdown(mint));
      const fresh = worst - (responded.get(owner) ?? 0);
      if (fresh <= EPSILON) continue;
      responded.set(owner, worst);
      for (const [mint, tokens] of own) {
        const amount = Math.min(tokens, p.alpha * fresh * tokens);
        own.set(mint, tokens - amount);
        toSell.set(mint, (toSell.get(mint) ?? 0) + amount);
      }
    }
    if (toSell.size === 0) break;
    const sold = new Map<string, { tokens: number; usd: number }>();
    for (const [mint, tokens] of toSell) sold.set(mint, { tokens, usd: sell(pool(mint), tokens) });
    rounds.push({ round, assets: snapshot(sold) });
  }

  const byAsset = assets.map((a) => {
    const tokens = userTokens.get(a.mint) ?? 0;
    return {
      mint: a.mint,
      startValueUsd: tokens * (startPrice.get(a.mint) ?? 0),
      endValueUsd: tokens * priceOf(pool(a.mint)),
      drawdown: drawdown(a.mint),
    };
  });
  return {
    params: p,
    rounds,
    startValueUsd: byAsset.reduce((s, a) => s + a.startValueUsd, 0),
    endValueUsd: byAsset.reduce((s, a) => s + a.endValueUsd, 0),
    byAsset,
  };
}

export interface GridParams {
  origin: string;
  shock: number;
  /** Extra withdrawal level to test alongside 0. */
  liquidityWithdrawal: number;
  alphas?: readonly number[];
  maxRounds?: number;
}

/**
 * The holding whose shock does the most modeled damage to the whole portfolio, under the
 * harshest grid point. This is the default origin: "where is this portfolio most fragile?"
 * Stablecoins are left out unless the portfolio holds nothing else.
 */
export function mostDamagingOrigin(
  assets: EngineAsset[],
  shock: number,
  liquidityWithdrawal: number,
): { mint: string; endValueUsd: number }[] {
  const alpha = Math.max(...ALPHA_GRID);
  // A 30% crash of a stablecoin is a depeg, not market stress: offer it only if nothing else is held.
  const volatile = assets.filter((a) => !a.isStablecoin);
  return (volatile.length > 0 ? volatile : assets)
    .map((a) => ({
      mint: a.mint,
      endValueUsd: runScenario(assets, { origin: a.mint, shock, alpha, liquidityWithdrawal })
        .endValueUsd,
    }))
    .sort((x, y) => x.endValueUsd - y.endValueUsd);
}

/** The common grid: every α, with and without the liquidity withdrawal. */
export function gridParams(g: GridParams): ScenarioParams[] {
  const withdrawals = g.liquidityWithdrawal > 0 ? [0, g.liquidityWithdrawal] : [0];
  return (g.alphas ?? ALPHA_GRID).flatMap((alpha) =>
    withdrawals.map((liquidityWithdrawal) => ({
      origin: g.origin,
      shock: g.shock,
      alpha,
      liquidityWithdrawal,
      ...(g.maxRounds !== undefined && { maxRounds: g.maxRounds }),
    })),
  );
}

const tokensOf = (raw: string, decimals: number) => Number(formatUnits(BigInt(raw), decimals));

/** Engine inputs from a K2 exposure: modeled holdings only, wallet holders only. */
export function engineAssets(exposure: Exposure): EngineAsset[] {
  return exposure.holdings
    .filter((h) => h.status === "modeled" && h.priceUsd !== null)
    .map((h) => ({
      mint: h.mint,
      symbol: h.symbol,
      priceUsd: h.priceUsd ?? 0,
      liquidityUsd: h.liquidityUsd,
      exchangeDepthUsd: h.exchangeDepthUsd,
      isStablecoin: h.isStablecoin,
      userTokens: tokensOf(h.amountRaw, h.decimals),
      holders: h.holders
        .filter((x) => x.kind === "wallet")
        .map((x) => ({ owner: x.owner, tokens: tokensOf(x.amountRaw, h.decimals) })),
    }));
}
