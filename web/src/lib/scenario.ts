import { api, useLoad, useMeta } from "./api.ts";
import type { Meta, SensitivityRow, Validation } from "./schemas.ts";

/** The API's name for a panic level (α), so every page uses the same words. */
export function panicName(levels: Meta["panicLevels"], alpha: number) {
  return (levels.find((l) => alpha <= l.upTo) ?? levels[levels.length - 1])?.name ?? "";
}

/** The scenario the API applies when a request sets nothing. */
export type Defaults = Meta["defaults"];

export const matrixKey = (d: Defaults) =>
  `matrix:${d.shock}:${d.alpha}:${d.liquidityWithdrawal}:${d.custodians}`;

/** The matrix at the API's default scenario; pages that show it share one request. */
export function useDefaultMatrix() {
  const d = useMeta().data?.defaults ?? null;
  return useLoad(d ? matrixKey(d) : null, () =>
    d
      ? api.matrix({
          shock: d.shock,
          alpha: d.alpha,
          w: d.liquidityWithdrawal,
          custodians: d.custodians,
        })
      : Promise.reject(new Error("settings not loaded")),
  );
}

/** Basket change for each origin at the default grid point, worst first. */
export function ranked(rows: SensitivityRow[], v: Validation, d: Defaults) {
  const ai = v.sensitivity.alphas.indexOf(d.alpha);
  const wi = v.sensitivity.withdrawals.indexOf(d.liquidityWithdrawal);
  return rows
    .map((r) => ({ origin: r.origin, symbol: r.symbol, change: r.basketChange[wi]?.[ai] ?? null }))
    .flatMap((r) => (r.change === null ? [] : [{ ...r, change: r.change }]))
    .sort((a, b) => a.change - b.change);
}
