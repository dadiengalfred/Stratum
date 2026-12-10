import type { Exposure } from "@keel/core";

/**
 * An owner in the sampled top holders of at least this many universe tokens is treated as a likely
 * custodian: an exchange or protocol wallet holding other people's tokens. Such wallets hold a
 * little of everything, so they look like the strongest contagion channel, but they do not sell
 * because a price fell.
 */
export const CUSTODIAN_MIN_TOKENS = 4;

/**
 * A wallet holding at least this share of one token's total supply is treated as a likely treasury,
 * team or vesting allocation for that token. Left in, a single such wallet selling a fraction of a
 * quarter of the supply into a few million dollars of liquidity dominates every scenario.
 */
export const TREASURY_MIN_SHARE_PCT = 10;

/**
 * "exclude" (the default) holds likely custodians and treasuries back from selling; "include"
 * treats them like any other wallet. Both are disclosed rules, not identifications: no address is
 * labelled as belonging to anyone.
 */
export type CustodianMode = "exclude" | "include";

/** Wallet owners that meet the custodian rule, sorted. */
export function likelyCustodians(exposure: Exposure, minTokens = CUSTODIAN_MIN_TOKENS): string[] {
  const count = new Map<string, number>();
  for (const h of exposure.holdings) {
    if (h.status !== "modeled") continue;
    for (const owner of new Set(h.holders.filter((x) => x.kind === "wallet").map((x) => x.owner))) {
      count.set(owner, (count.get(owner) ?? 0) + 1);
    }
  }
  return [...count]
    .filter(([, n]) => n >= minTokens)
    .map(([owner]) => owner)
    .sort();
}

export interface TreasuryHolding {
  owner: string;
  mint: string;
  symbol: string;
  sharePct: number;
}

/** Wallet balances that meet the treasury rule, largest share first. */
export function likelyTreasuries(
  exposure: Exposure,
  minSharePct = TREASURY_MIN_SHARE_PCT,
): TreasuryHolding[] {
  return exposure.holdings
    .filter((h) => h.status === "modeled")
    .flatMap((h) =>
      h.holders
        .filter((x) => x.kind === "wallet" && x.sharePct >= minSharePct)
        .map((x) => ({ owner: x.owner, mint: h.mint, symbol: h.symbol, sharePct: x.sharePct })),
    )
    .sort((a, b) => b.sharePct - a.sharePct || (a.owner < b.owner ? -1 : 1));
}

/**
 * The exposure the engine and the matrix see. "exclude" stops likely custodians from selling
 * anything and likely treasuries from selling the token they hold in bulk, and drops custodians
 * from shared-wallet links; "include" leaves the observation untouched.
 */
export function applyCustodianRule(exposure: Exposure, mode: CustodianMode): Exposure {
  if (mode === "include") return exposure;
  const custodians = new Set(likelyCustodians(exposure));
  const held = (x: { kind: string; owner: string; sharePct: number }) =>
    x.kind === "wallet" && (custodians.has(x.owner) || x.sharePct >= TREASURY_MIN_SHARE_PCT);
  return {
    ...exposure,
    holdings: exposure.holdings.map((h) => ({
      ...h,
      holders: h.holders.map((x) => (held(x) ? { ...x, kind: "unknown" as const } : x)),
    })),
    links: exposure.links.map((l) => ({
      ...l,
      sharedWallets: l.sharedWallets.filter((w) => !custodians.has(w.owner)),
    })),
  };
}
