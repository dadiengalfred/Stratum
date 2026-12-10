import {
  ALPHA_GRID,
  type EngineAsset,
  type Exposure,
  engineAssets,
  runScenario,
  SWAP_FEE,
  seedPool,
  sell,
} from "@keel/core";
import type { Comovement } from "./comovement.ts";
import { applyCustodianRule } from "./custodians.ts";
import { type Simulation, simulate } from "./simulate.ts";

/** USD sizes each token is test-sold at when comparing the model with a live Jupiter quote. */
export const QUOTE_SIZES_USD = [1_000, 10_000, 50_000] as const;
export const VALIDATION_SHOCK = 0.3;
export const WITHDRAWAL_GRID = [0, 0.25] as const;

export interface CheckResult {
  name: string;
  passed: boolean;
  detail: string;
}

export interface SensitivityRow {
  origin: string;
  symbol: string;
  /** Equal-weight basket change at each α, per withdrawal level: [withdrawal][alpha]. */
  basketChange: number[][];
}

export interface QuoteComparison {
  mint: string;
  symbol: string;
  sizeUsd: number;
  modelUsd: number;
  quoteUsd: number | null;
  /** model ÷ quote − 1; null when there was no quote. Negative: the model is more pessimistic. */
  relativeError: number | null;
  route: string | null;
}

export interface Validation {
  checks: CheckResult[];
  sensitivity: {
    alphas: number[];
    withdrawals: number[];
    shock: number;
    rows: SensitivityRow[];
    /** The same grid with likely custodians and treasuries allowed to sell: how much the rules matter. */
    withCustodians: SensitivityRow[];
  };
  quotes: {
    rows: QuoteComparison[];
    medianAbsError: number | null;
    maxAbsError: number | null;
    compared: number;
    missing: number;
  };
  /** Prediction is not evaluated: there is no verified point-in-time history to test against. */
  predictive: { status: "not evaluated"; reason: string };
  /** Whether tokens that share holders moved together in past prices. Absent on older rows. */
  comovement?: Comovement | null;
}

/** What the engine expects to receive for selling `usd` of an asset into its DEX pools only. */
export function modelSaleUsd(asset: EngineAsset, usd: number): number {
  const pool = seedPool(asset.liquidityUsd, asset.priceUsd);
  return sell(pool, usd / asset.priceUsd, SWAP_FEE);
}

export type QuoteFn = (
  asset: EngineAsset,
  sizeUsd: number,
) => Promise<{ outUsd: number; route: string } | null>;

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? (s[mid] ?? null) : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2;
}

/** Numerical invariants and reproducibility, run on every snapshot. */
export function invariantChecks(snapshot: {
  id: string;
  hash: string;
  exposure: Exposure;
}): CheckResult[] {
  const assets = engineAssets(applyCustodianRule(snapshot.exposure, "exclude"));
  const checks: CheckResult[] = [];
  const origins = assets.map((a) => a.mint);
  const run = (origin: string, alpha: number): Simulation =>
    simulate(snapshot, {
      origin,
      shock: VALIDATION_SHOCK,
      alpha,
      liquidityWithdrawal: 0.25,
      rounds: 5,
      custodians: "exclude",
    });

  const repeat = origins.filter((o) => {
    const first = run(o, 0.3).hash;
    const second = run(o, 0.3).hash;
    return first === second;
  }).length;
  checks.push({
    name: "Deterministic",
    passed: repeat === origins.length,
    detail: `${repeat} of ${origins.length} origins gave an identical result hash on a second run`,
  });

  const reversed = [...assets].reverse();
  const orderFree = origins.filter((o) => {
    const a = runScenario(assets, {
      origin: o,
      shock: VALIDATION_SHOCK,
      alpha: 0.3,
      liquidityWithdrawal: 0.25,
    });
    const b = runScenario(reversed, {
      origin: o,
      shock: VALIDATION_SHOCK,
      alpha: 0.3,
      liquidityWithdrawal: 0.25,
    });
    const last = (r: typeof a) =>
      new Map((r.rounds.at(-1)?.assets ?? []).map((x) => [x.mint, x.drawdown]));
    const la = last(a);
    const lb = last(b);
    return [...la].every(([m, d]) => Math.abs(d - (lb.get(m) ?? Number.NaN)) < 1e-9);
  }).length;
  checks.push({
    name: "Independent of input order",
    passed: orderFree === origins.length,
    detail: `${orderFree} of ${origins.length} origins gave the same outcome with the token list reversed`,
  });

  let bounded = true;
  let silent = true;
  let monotone = true;
  for (const o of origins) {
    const calm = run(o, 0);
    for (const r of calm.rounds) {
      for (const x of r.assets)
        if (!(x.priceUsd > 0) || x.drawdown < -1e-9 || x.drawdown > 1) bounded = false;
      if (r.round > 0 && r.assets.some((x) => x.soldTokens > 0)) silent = false;
    }
    let previous = calm.basket.endUsd;
    for (const alpha of ALPHA_GRID.slice(1)) {
      const end = run(o, alpha).basket.endUsd;
      if (end > previous + 1e-6) monotone = false;
      previous = end;
    }
  }
  checks.push({
    name: "Prices stay positive, falls stay within 0–100%",
    passed: bounded,
    detail: "Every round of every origin at α = 0",
  });
  checks.push({
    name: "No holder sells when α = 0",
    passed: silent,
    detail: "With no holder response, only the outside shock moves prices",
  });
  checks.push({
    name: "Stronger holder response never helps",
    passed: monotone,
    detail: `Basket value is non-increasing across α = ${ALPHA_GRID.join(", ")} for every origin`,
  });
  return checks;
}

function sensitivityRows(exposure: Exposure): SensitivityRow[] {
  const assets = engineAssets(exposure);
  return assets.map((o) => ({
    origin: o.mint,
    symbol: o.symbol,
    basketChange: WITHDRAWAL_GRID.map((w) =>
      ALPHA_GRID.map((alpha) => {
        const r = runScenario(assets, {
          origin: o.mint,
          shock: VALIDATION_SHOCK,
          alpha,
          liquidityWithdrawal: w,
        });
        return r.startValueUsd > 0 ? r.endValueUsd / r.startValueUsd - 1 : 0;
      }),
    ),
  }));
}

export function sensitivity(exposure: Exposure): Validation["sensitivity"] {
  return {
    alphas: [...ALPHA_GRID],
    withdrawals: [...WITHDRAWAL_GRID],
    shock: VALIDATION_SHOCK,
    rows: sensitivityRows(applyCustodianRule(exposure, "exclude")),
    withCustodians: sensitivityRows(exposure),
  };
}

/** Model proceeds against a live Jupiter quote for the same sale, token by token. */
export async function compareQuotes(
  exposure: Exposure,
  quote: QuoteFn,
): Promise<Validation["quotes"]> {
  const assets = engineAssets(exposure);
  const rows: QuoteComparison[] = [];
  for (const asset of assets) {
    for (const sizeUsd of QUOTE_SIZES_USD) {
      const modelUsd = modelSaleUsd(asset, sizeUsd);
      const q = await quote(asset, sizeUsd);
      rows.push({
        mint: asset.mint,
        symbol: asset.symbol,
        sizeUsd,
        modelUsd,
        quoteUsd: q?.outUsd ?? null,
        relativeError: q && q.outUsd > 0 ? modelUsd / q.outUsd - 1 : null,
        route: q?.route ?? null,
      });
    }
  }
  const errors = rows.flatMap((r) => (r.relativeError === null ? [] : [Math.abs(r.relativeError)]));
  return {
    rows,
    medianAbsError: median(errors),
    maxAbsError: errors.length ? Math.max(...errors) : null,
    compared: errors.length,
    missing: rows.length - errors.length,
  };
}

export async function validate(
  snapshot: { id: string; hash: string; exposure: Exposure },
  quote: QuoteFn,
): Promise<Validation> {
  return {
    checks: invariantChecks(snapshot),
    sensitivity: sensitivity(snapshot.exposure),
    quotes: await compareQuotes(snapshot.exposure, quote),
    predictive: {
      status: "not evaluated",
      reason:
        "A fair test needs point-in-time holder and pool snapshots from before past events. Stratum only has snapshots from the day it started collecting, so predictive accuracy is not claimed.",
    },
  };
}
