import {
  ENGINE_MODEL,
  type Exposure,
  formatUnits,
  type Portfolio,
  type Position,
  sha256,
} from "@keel/core";
import type { Provenance } from "@repo/contracts";
import type { OnchainToken } from "@repo/providers";
import { REFERENCE_OWNER, REFERENCE_USD, type UniverseToken } from "./universe.ts";

/** Everything a scenario needs, frozen: re-running on a stored snapshot never calls a provider. */
export interface SnapshotBody {
  universe: UniverseToken[];
  portfolio: Portfolio;
  exposure: Exposure;
  model: string;
}

export interface SnapshotCoverage {
  tokens: number;
  modeled: number;
  /** Tokens whose holder list could not be read: no holder can respond for them. */
  holdersMissing: string[];
  /** Distinct wallets (not programs) among the sampled top holders. */
  wallets: number;
  /** Wallets in the sampled top holders of two or more tokens. */
  sharedWallets: number;
  programsExcluded: number;
  pools: number;
  links: number;
  errors: string[];
}

/**
 * The reference basket as a Portfolio: REFERENCE_USD of each priced token. Unpriced tokens stay in
 * with a null value and are reported as not modeled, never valued at $0.
 */
export function referencePortfolio(
  universe: readonly UniverseToken[],
  prices: OnchainToken[],
  provenance: Provenance[],
  observedAt: string,
): Portfolio {
  const byMint = new Map(prices.map((t) => [t.attributes.address, t]));
  const positions: Position[] = universe.map((u) => {
    const priceUsd = byMint.get(u.mint)?.attributes.price_usd ?? null;
    const price = priceUsd === null ? 0 : Number(priceUsd);
    // Scaled integer maths: tokens × 10^decimals can exceed float precision for cheap tokens.
    const raw =
      price > 0
        ? (BigInt(Math.round((REFERENCE_USD / price) * 1e6)) * 10n ** BigInt(u.decimals)) /
          1_000_000n
        : 0n;
    return {
      mint: u.mint,
      symbol: u.symbol,
      name: byMint.get(u.mint)?.attributes.name ?? u.symbol,
      amountRaw: raw.toString(),
      decimals: u.decimals,
      amount: formatUnits(raw, u.decimals),
      tokenAccounts: 0,
      program: "spl",
      priceUsd,
      valueUsd: price > 0 ? REFERENCE_USD : null,
    };
  });
  const priced = positions.filter((p) => p.valueUsd !== null);
  return {
    owner: REFERENCE_OWNER,
    slot: 0,
    observedAt,
    positions,
    knownValueUsd: priced.length * REFERENCE_USD,
    pricedCount: priced.length,
    unpricedCount: positions.length - priced.length,
    provenance,
  };
}

export function snapshotCoverage(exposure: Exposure): SnapshotCoverage {
  const modeled = exposure.holdings.filter((h) => h.status === "modeled");
  const holders = modeled.flatMap((h) => h.holders);
  const walletAssets = new Map<string, number>();
  for (const h of modeled) {
    for (const owner of new Set(h.holders.filter((x) => x.kind === "wallet").map((x) => x.owner))) {
      walletAssets.set(owner, (walletAssets.get(owner) ?? 0) + 1);
    }
  }
  return {
    tokens: exposure.holdings.length,
    modeled: modeled.length,
    holdersMissing: modeled.filter((h) => h.holdersUnavailable).map((h) => h.symbol),
    wallets: walletAssets.size,
    sharedWallets: [...walletAssets.values()].filter((n) => n >= 2).length,
    programsExcluded: new Set(holders.filter((x) => x.kind === "program").map((x) => x.owner)).size,
    pools: modeled.reduce((n, h) => n + h.pools.length, 0),
    links: exposure.links.length,
    errors: exposure.holdings.flatMap((h) =>
      h.status === "modeled" ? [] : [`${h.symbol}: ${h.reason ?? "not modeled"}`],
    ),
  };
}

export function snapshotBody(
  universe: readonly UniverseToken[],
  portfolio: Portfolio,
  exposure: Exposure,
): SnapshotBody {
  return { universe: [...universe], portfolio, exposure, model: ENGINE_MODEL };
}

/** sha256 of the canonical JSON: the same observations always give the same hash. */
export const snapshotHash = (body: SnapshotBody): string => sha256(body);
