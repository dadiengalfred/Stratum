/**
 * K4: candidate responses. Every candidate is executed against the same starting pools and then
 * run through the same scenario grid, so they are compared on identical assumptions. The score is
 * model output under those assumptions, not advice.
 */
import {
  type EngineAsset,
  type GridParams,
  gridParams,
  marketLiquidityUsd,
  type Pool,
  priceOf,
  runScenario,
  type ScenarioResult,
  seedPool,
  sell,
} from "./engine.ts";

export const EXIT_FRACTIONS = [0.1, 0.25, 0.5] as const;
export const MAX_CANDIDATES = 30;
/** An asset needs at least this share of holding's worst-case loss to get exit candidates. */
export const MIN_LOSS_SHARE = 0.01;

export interface Policy {
  /** Largest single sale, USD at mark. */
  maxNotionalUsd: number;
  /** Total of all sales in a plan, USD at mark. */
  maxTurnoverUsd: number;
  /** Worst acceptable execution shortfall per leg, including the swap fee. */
  maxSlippageBps: number;
  /** When set, only these mints may be sold. */
  allowedMints?: string[];
}

export const DEFAULT_POLICY: Policy = {
  maxNotionalUsd: 100_000,
  maxTurnoverUsd: 250_000,
  maxSlippageBps: 100,
};

/** Starting limits as shares of the modeled value, so they fit any wallet size. */
export const POLICY_SHARES = { perToken: 0.1, turnover: 0.25, maxSlippageBps: 100 } as const;

/** Rounds down to 1, 2 or 5 × a power of ten, so limits read like numbers a person would pick. */
function nice(n: number): number {
  const p = 10 ** Math.floor(Math.log10(n));
  const m = n / p;
  return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * p;
}

/** Default limits for a wallet whose modeled holdings are worth `modeledValueUsd`. */
export function policyForValue(modeledValueUsd: number): Policy {
  return {
    maxNotionalUsd: nice(Math.max(1_000, modeledValueUsd * POLICY_SHARES.perToken)),
    maxTurnoverUsd: nice(Math.max(2_500, modeledValueUsd * POLICY_SHARES.turnover)),
    maxSlippageBps: POLICY_SHARES.maxSlippageBps,
  };
}

export interface Leg {
  mint: string;
  symbol: string;
  fraction: number;
  tokens: number;
  markUsd: number;
  proceedsUsd: number;
  slippageBps: number;
}

export interface Candidate {
  id: string;
  label: string;
  kind: "hold" | "exit";
  legs: Leg[];
  turnoverUsd: number;
  /** Mark value given up minus proceeds: fees plus price impact. */
  costUsd: number;
  proceedsUsd: number;
  /** Worst and best modeled portfolio value across the grid (cash + remaining holdings). */
  worstValueUsd: number;
  bestValueUsd: number;
  /** Worst value relative to the starting mark of the modeled holdings. */
  worstLossUsd: number;
  /** Worst value compared with holding; positive means this plan does better in the worst case. */
  vsHoldWorstUsd: number;
  rejected: string[];
  /** 1 is best among accepted candidates; null when rejected. */
  rank: number | null;
}

export interface PlanReport {
  startMarkUsd: number;
  grid: GridParams;
  scenarios: number;
  /** Assets ordered by modeled loss under holding's worst scenario, most exposed first. */
  exposed: { mint: string; symbol: string; worstLossUsd: number }[];
  candidates: Candidate[];
}

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const pct = (f: number) => `${Math.round(f * 100)}%`;

function evaluate(
  assets: EngineAsset[],
  grid: GridParams,
  cash: number,
  pools: Map<string, Pool>,
  userTokens: Map<string, number>,
): { worst: number; best: number; results: ScenarioResult[] } {
  const results = gridParams(grid).map((params) =>
    runScenario(assets, params, { pools, userTokens }),
  );
  const values = results.map((r) => cash + r.endValueUsd);
  return { worst: Math.min(...values), best: Math.max(...values), results };
}

function execute(assets: EngineAsset[], plan: { mint: string; fraction: number }[]) {
  // The market reacts with its full depth, but the user's swap fills on-chain: DEX pools only.
  const pools = new Map(assets.map((a) => [a.mint, seedPool(marketLiquidityUsd(a), a.priceUsd)]));
  const dex = new Map(assets.map((a) => [a.mint, seedPool(a.liquidityUsd, a.priceUsd)]));
  const userTokens = new Map(assets.map((a) => [a.mint, a.userTokens]));
  const legs: Leg[] = [];
  for (const step of plan) {
    const asset = assets.find((a) => a.mint === step.mint);
    const pool = pools.get(step.mint);
    const fill = dex.get(step.mint);
    if (!asset || !pool || !fill) continue;
    const tokens = asset.userTokens * step.fraction;
    const markUsd = tokens * priceOf(pool);
    sell(pool, tokens);
    const proceedsUsd = sell(fill, tokens);
    userTokens.set(step.mint, (userTokens.get(step.mint) ?? 0) - tokens);
    legs.push({
      mint: asset.mint,
      symbol: asset.symbol,
      fraction: step.fraction,
      tokens,
      markUsd,
      proceedsUsd,
      slippageBps: markUsd > 0 ? (1 - proceedsUsd / markUsd) * 10_000 : 0,
    });
  }
  return { pools, userTokens, legs };
}

function violations(legs: Leg[], policy: Policy): string[] {
  const out: string[] = [];
  const turnover = legs.reduce((s, l) => s + l.markUsd, 0);
  for (const leg of legs) {
    if (policy.allowedMints && !policy.allowedMints.includes(leg.mint)) {
      out.push(`${leg.symbol} is not on the allowed list`);
    }
    if (leg.markUsd > policy.maxNotionalUsd) {
      out.push(
        `${leg.symbol} sale of ${usd(leg.markUsd)} exceeds the ${usd(policy.maxNotionalUsd)} limit`,
      );
    }
    if (leg.slippageBps > policy.maxSlippageBps) {
      out.push(
        `${leg.symbol} execution costs ${Math.round(leg.slippageBps)} bps, above the ${policy.maxSlippageBps} bps limit`,
      );
    }
  }
  if (turnover > policy.maxTurnoverUsd) {
    out.push(`Turnover ${usd(turnover)} exceeds the ${usd(policy.maxTurnoverUsd)} limit`);
  }
  return out;
}

/** Compares holding with partial exits of the most exposed assets, all on the same grid. */
export function comparePlans(
  assets: EngineAsset[],
  grid: GridParams,
  policy: Policy = DEFAULT_POLICY,
): PlanReport {
  const hold = execute(assets, []);
  const holdEval = evaluate(assets, grid, 0, hold.pools, hold.userTokens);
  const startMarkUsd = assets.reduce((s, a) => s + a.userTokens * a.priceUsd, 0);

  // Exposure ranking: loss per asset in holding's worst scenario.
  const worstHold = holdEval.results.reduce((w, r) => (r.endValueUsd < w.endValueUsd ? r : w));
  const exposed = worstHold.byAsset
    .map((b) => ({
      mint: b.mint,
      symbol: assets.find((a) => a.mint === b.mint)?.symbol ?? b.mint,
      worstLossUsd: b.startValueUsd - b.endValueUsd,
    }))
    .filter((e) => e.worstLossUsd > 0)
    .sort((a, b) => b.worstLossUsd - a.worstLossUsd);
  // Only assets carrying a real share of the modeled loss get exit candidates; the rest is noise.
  const totalLoss = exposed.reduce((s, e) => s + e.worstLossUsd, 0);
  const top = exposed.filter((e) => e.worstLossUsd >= MIN_LOSS_SHARE * totalLoss).slice(0, 3);

  const plans: { id: string; label: string; steps: { mint: string; fraction: number }[] }[] = [];
  for (const e of top) {
    for (const f of EXIT_FRACTIONS) {
      plans.push({
        id: `exit-${e.mint}-${f}`,
        label: `Sell ${pct(f)} of ${e.symbol}`,
        steps: [{ mint: e.mint, fraction: f }],
      });
    }
  }
  for (let i = 0; i < top.length; i++) {
    for (let j = i + 1; j < top.length; j++) {
      const a = top[i];
      const b = top[j];
      if (!a || !b) continue;
      plans.push({
        id: `pair-${a.mint}-${b.mint}`,
        label: `Sell 25% of ${a.symbol} and 25% of ${b.symbol}`,
        steps: [
          { mint: a.mint, fraction: 0.25 },
          { mint: b.mint, fraction: 0.25 },
        ],
      });
    }
  }

  const candidates: Candidate[] = [
    {
      id: "hold",
      label: "Hold (no action)",
      kind: "hold",
      legs: [],
      turnoverUsd: 0,
      costUsd: 0,
      proceedsUsd: 0,
      worstValueUsd: holdEval.worst,
      bestValueUsd: holdEval.best,
      worstLossUsd: startMarkUsd - holdEval.worst,
      vsHoldWorstUsd: 0,
      rejected: [],
      rank: null,
    },
  ];
  for (const plan of plans.slice(0, MAX_CANDIDATES - 1)) {
    const run = execute(assets, plan.steps);
    const proceeds = run.legs.reduce((s, l) => s + l.proceedsUsd, 0);
    const turnover = run.legs.reduce((s, l) => s + l.markUsd, 0);
    const ev = evaluate(assets, grid, proceeds, run.pools, run.userTokens);
    candidates.push({
      id: plan.id,
      label: plan.label,
      kind: "exit",
      legs: run.legs,
      turnoverUsd: turnover,
      costUsd: turnover - proceeds,
      proceedsUsd: proceeds,
      worstValueUsd: ev.worst,
      bestValueUsd: ev.best,
      worstLossUsd: startMarkUsd - ev.worst,
      vsHoldWorstUsd: ev.worst - holdEval.worst,
      rejected: violations(run.legs, policy),
      rank: null,
    });
  }

  // Rank accepted candidates by worst-case value, then by lower cost. Hold is always accepted.
  const accepted = candidates
    .filter((c) => c.rejected.length === 0)
    .sort((a, b) => b.worstValueUsd - a.worstValueUsd || a.costUsd - b.costUsd);
  accepted.forEach((c, i) => {
    c.rank = i + 1;
  });

  return {
    startMarkUsd,
    grid,
    scenarios: gridParams(grid).length,
    exposed,
    candidates,
  };
}
