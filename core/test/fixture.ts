import type { Exposure, Holder, HoldingExposure, OwnerKind } from "@keel/core";

/** Supply of every fixture token, in whole tokens (decimals 0), so sharePct maps to amounts. */
export const SUPPLY = 1_000_000;

const holder = (owner: string, sharePct: number, kind: OwnerKind = "wallet"): Holder => ({
  owner,
  kind,
  amountRaw: String(Math.round((SUPPLY * sharePct) / 100)),
  sharePct,
});

function holding(mint: string, holders: Holder[], liquidityUsd = 200_000): HoldingExposure {
  return {
    mint,
    marketMint: mint,
    symbol: mint.toUpperCase(),
    valueUsd: 1_000,
    status: "modeled",
    reason: null,
    priceUsd: 1,
    decimals: 0,
    amountRaw: "1000",
    liquidityUsd,
    pools: [
      {
        address: `pool-${mint}`,
        name: `${mint.toUpperCase()} / SOL`,
        dex: "orca",
        reserveUsd: liquidityUsd,
        pairedMint: "So11111111111111111111111111111111111111112",
        tokenPriceUsd: 1,
      },
    ],
    otherPools: [],
    supplyRaw: String(SUPPLY),
    holders,
    exchangeDepthUsd: 0,
    exchangeVenues: [],
    isStablecoin: false,
    holdersUnavailable: false,
    holdersNote: null,
    pairedWith: [],
    evidenceIds: [],
  };
}

/**
 * Four tokens. "shared" holds a and b; "cust" is in the top holders of all four (custodian rule);
 * "treas" holds 20% of a (treasury rule); "prog" is a program and never sells.
 */
export function fixtureExposure(): Exposure {
  const holdings = [
    holding("a", [
      holder("treas", 20),
      holder("prog", 10, "program"),
      holder("solo-a", 5),
      holder("shared", 3),
      holder("cust", 2),
    ]),
    holding("b", [holder("solo-b", 5), holder("shared", 4), holder("cust", 1)], 80_000),
    holding("c", [holder("solo-c", 6), holder("cust", 1)]),
    holding("d", [holder("solo-d", 6), holder("cust", 1)]),
  ];
  const share = (mint: string, owner: string) =>
    holdings.find((h) => h.mint === mint)?.holders.find((x) => x.owner === owner)?.sharePct ?? 0;
  const pairs: [string, string][] = [
    ["a", "b"],
    ["a", "c"],
    ["a", "d"],
    ["b", "c"],
    ["b", "d"],
    ["c", "d"],
  ];
  return {
    owner: "reference",
    observedAt: "2026-12-10T00:00:00.000Z",
    holdings,
    links: pairs.map(([a, b]) => ({
      a,
      b,
      sharedWallets: ["shared", "cust"]
        .filter((o) => share(a, o) > 0 && share(b, o) > 0)
        .map((owner) => ({ owner, shareOfAPct: share(a, owner), shareOfBPct: share(b, owner) })),
      sharedPools: [],
      commonPair: null,
      evidenceIds: [],
    })),
    coverage: {
      modeledValueUsd: 4_000,
      unmodeledValueUsd: 0,
      unpricedCount: 0,
      modeledCount: 4,
      unmodeledCount: 0,
    },
    evidence: [],
  };
}

export const snapshot = () => ({ id: "snap-1", hash: "hash-1", exposure: fixtureExposure() });
