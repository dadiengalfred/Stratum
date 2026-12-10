import { type Exposure, engineAssets, runScenario } from "@keel/core";
import { applyCustodianRule, type CustodianMode } from "./custodians.ts";

export interface MatrixParams {
  shock: number;
  alpha: number;
  liquidityWithdrawal: number;
  custodians: CustodianMode;
}

/** One row per origin, one column per affected token. null means not applicable or unknown. */
export interface ExposureMatrix {
  params: MatrixParams;
  assets: { mint: string; symbol: string; holdersMissing: boolean }[];
  /**
   * Observed: percent of the column token's total supply held by sampled top-holder wallets that
   * also hold the row token. Directional; null when either token's holders could not be read.
   */
  overlapPct: (number | null)[][];
  /** Observed: number of such shared wallets. */
  sharedOwners: (number | null)[][];
  /** Modeled: the column token's price fall when the row token is shocked, 0–1. */
  modeledDrawdown: (number | null)[][];
  definitions: Record<"overlapPct" | "sharedOwners" | "modeledDrawdown", string>;
}

/**
 * The exposure matrix. Observed overlap and modeled loss are separate grids with their own units:
 * one is a measurement, the other a scenario output, and neither is a probability.
 */
export function exposureMatrix(observed: Exposure, params: MatrixParams): ExposureMatrix {
  const exposure = applyCustodianRule(observed, params.custodians);
  const engine = engineAssets(exposure);
  const holding = new Map(exposure.holdings.map((h) => [h.mint, h]));
  const assets = engine.map((a) => ({
    mint: a.mint,
    symbol: a.symbol,
    holdersMissing: holding.get(a.mint)?.holdersUnavailable ?? true,
  }));
  const link = (row: string, col: string) =>
    exposure.links.find((l) => (l.a === row && l.b === col) || (l.a === col && l.b === row));

  const overlapPct: (number | null)[][] = [];
  const sharedOwners: (number | null)[][] = [];
  const modeledDrawdown: (number | null)[][] = [];
  for (const row of assets) {
    const result = runScenario(engine, {
      origin: row.mint,
      shock: params.shock,
      alpha: params.alpha,
      liquidityWithdrawal: params.liquidityWithdrawal,
    });
    const last = result.rounds.at(-1)?.assets ?? [];
    overlapPct.push(
      assets.map((col) => {
        if (col.mint === row.mint || row.holdersMissing || col.holdersMissing) return null;
        const l = link(row.mint, col.mint);
        if (!l) return 0;
        const colIsA = l.a === col.mint;
        return l.sharedWallets.reduce((s, w) => s + (colIsA ? w.shareOfAPct : w.shareOfBPct), 0);
      }),
    );
    sharedOwners.push(
      assets.map((col) => {
        if (col.mint === row.mint || row.holdersMissing || col.holdersMissing) return null;
        return link(row.mint, col.mint)?.sharedWallets.length ?? 0;
      }),
    );
    modeledDrawdown.push(
      assets.map((col) =>
        col.mint === row.mint ? null : (last.find((x) => x.mint === col.mint)?.drawdown ?? null),
      ),
    );
  }

  return {
    params,
    assets,
    overlapPct,
    sharedOwners,
    modeledDrawdown,
    definitions: {
      overlapPct:
        "Share of the column token's total supply held by wallets that are in the 20 largest accounts of both tokens. Programs excluded. A sample, not all holders.",
      sharedOwners: "Wallets in the 20 largest accounts of both tokens. Programs excluded.",
      modeledDrawdown:
        "Modeled price fall of the column token after the row token is shocked, at the stated shock, holder response and liquidity withdrawal. A conditional scenario, not a forecast.",
    },
  };
}
