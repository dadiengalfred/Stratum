import {
  ENGINE_MODEL,
  type EngineAsset,
  type Exposure,
  engineAssets,
  MAX_ROUNDS,
  type RoundAsset,
  runScenario,
  sha256,
} from "@keel/core";
import { applyCustodianRule, type CustodianMode } from "./custodians.ts";

export interface SimulationParams {
  origin: string;
  shock: number;
  alpha: number;
  liquidityWithdrawal: number;
  rounds: number;
  /** Whether likely custodians (see custodians.ts) can sell. */
  custodians: CustodianMode;
}

export interface AssetImpact {
  mint: string;
  symbol: string;
  startPriceUsd: number;
  endPriceUsd: number;
  /** Price fall from the start of the scenario, 0–1. */
  drawdown: number;
  /** Holder selling into this token's pools across all rounds, USD at fill prices. */
  soldUsd: number;
}

export interface Simulation {
  snapshotId: string;
  snapshotHash: string;
  model: string;
  params: SimulationParams;
  rounds: { round: number; assets: (RoundAsset & { symbol: string })[] }[];
  impacts: AssetImpact[];
  /** The same shock with no holder response (α = 0), for comparison. */
  baseline: AssetImpact[];
  /** Equal-weight reference basket, start and end: a one-number summary, not a market index. */
  basket: { startUsd: number; endUsd: number; baselineEndUsd: number };
  hash: string;
  label: "Conditional scenario, not a forecast";
}

export const ROUND_LIMIT = { min: 1, max: MAX_ROUNDS } as const;

function impacts(assets: EngineAsset[], result: ReturnType<typeof runScenario>): AssetImpact[] {
  const last = result.rounds.at(-1)?.assets ?? [];
  return assets.map((a) => {
    const end = last.find((x) => x.mint === a.mint);
    return {
      mint: a.mint,
      symbol: a.symbol,
      startPriceUsd: a.priceUsd,
      endPriceUsd: end?.priceUsd ?? a.priceUsd,
      drawdown: end?.drawdown ?? 0,
      // Round 0 is the outside seller that sets off the shock, not a holder.
      soldUsd: result.rounds
        .filter((r) => r.round > 0)
        .reduce((sum, r) => sum + (r.assets.find((x) => x.mint === a.mint)?.soldUsd ?? 0), 0),
    };
  });
}

/**
 * One Blast Radius run on a frozen snapshot. Pure: the same snapshot and parameters always give the
 * same rounds and the same hash, which is what makes a shared report reproducible.
 */
export function simulate(
  snapshot: { id: string; hash: string; exposure: Exposure },
  params: SimulationParams,
): Simulation {
  const assets = engineAssets(applyCustodianRule(snapshot.exposure, params.custodians));
  const run = (alpha: number) =>
    runScenario(assets, {
      origin: params.origin,
      shock: params.shock,
      alpha,
      liquidityWithdrawal: params.liquidityWithdrawal,
      maxRounds: params.rounds,
    });
  const result = run(params.alpha);
  const baseline = run(0);
  const symbol = new Map(assets.map((a) => [a.mint, a.symbol]));
  const rounds = result.rounds.map((r) => ({
    round: r.round,
    assets: r.assets.map((a) => ({ ...a, symbol: symbol.get(a.mint) ?? a.mint })),
  }));
  const body = {
    snapshotHash: snapshot.hash,
    model: ENGINE_MODEL,
    params,
    rounds: result.rounds,
  };
  return {
    snapshotId: snapshot.id,
    snapshotHash: snapshot.hash,
    model: ENGINE_MODEL,
    params,
    rounds,
    impacts: impacts(assets, result),
    baseline: impacts(assets, baseline),
    basket: {
      startUsd: result.startValueUsd,
      endUsd: result.endValueUsd,
      baselineEndUsd: baseline.endValueUsd,
    },
    hash: sha256(body),
    label: "Conditional scenario, not a forecast",
  };
}
