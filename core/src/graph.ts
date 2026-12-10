import type { Exposure, OwnerKind } from "@keel/core";
import { likelyCustodians, TREASURY_MIN_SHARE_PCT } from "./custodians.ts";

export type GraphNode =
  | {
      id: string;
      type: "asset";
      label: string;
      priceUsd: number | null;
      liquidityUsd: number;
      exchangeDepthUsd: number;
      holdersSampled: number;
      holdersMissing: boolean;
    }
  | {
      id: string;
      type: "owner";
      label: string;
      kind: OwnerKind;
      /** How many universe tokens this owner is a sampled top holder of. */
      assets: number;
      /** Meets the likely-custodian rule: does not sell in scenarios by default. */
      custodian: boolean;
      /** Holds 10% or more of some token's supply: a likely treasury, held back by default. */
      treasury: boolean;
    }
  | { id: string; type: "pool"; label: string; dex: string | null; reserveUsd: number };

export type GraphEdge =
  | {
      id: string;
      type: "holds";
      source: string;
      target: string;
      /** The owner's balance as a share of the token's total supply, percent. */
      sharePct: number;
      amountRaw: string;
    }
  | { id: string; type: "pool"; source: string; target: string; reserveUsd: number };

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** What was left out to keep the graph readable; the full lists are in the snapshot. */
  truncated: { owners: number; pools: number };
  legend: Record<string, string>;
}

export interface GraphOptions {
  /** Owners kept per token beyond those shared between tokens. */
  ownersPerAsset?: number;
  poolsPerAsset?: number;
  maxNodes?: number;
}

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/**
 * The observed dependency graph: tokens, the owners in their sampled top holders, and the pools
 * they trade in. Deterministic for a snapshot: ties break on address, so the same snapshot always
 * draws the same graph. Owners shared by two or more tokens are always kept; they are the channel.
 */
export function buildGraph(exposure: Exposure, opts: GraphOptions = {}): Graph {
  const ownersPerAsset = opts.ownersPerAsset ?? 6;
  const poolsPerAsset = opts.poolsPerAsset ?? 2;
  const maxNodes = opts.maxNodes ?? 150;
  const modeled = exposure.holdings.filter((h) => h.status === "modeled");
  const custodians = new Set(likelyCustodians(exposure));
  const treasuryOwners = new Set(
    modeled.flatMap((h) =>
      h.holders
        .filter((x) => x.kind === "wallet" && x.sharePct >= TREASURY_MIN_SHARE_PCT)
        .map((x) => x.owner),
    ),
  );

  const ownerAssets = new Map<string, { kind: OwnerKind; assets: Set<string> }>();
  for (const h of modeled) {
    for (const holder of h.holders) {
      const e = ownerAssets.get(holder.owner) ?? { kind: holder.kind, assets: new Set<string>() };
      e.assets.add(h.mint);
      ownerAssets.set(holder.owner, e);
    }
  }

  const nodes: GraphNode[] = modeled.map((h) => ({
    id: h.mint,
    type: "asset",
    label: h.symbol,
    priceUsd: h.priceUsd,
    liquidityUsd: h.liquidityUsd,
    exchangeDepthUsd: h.exchangeDepthUsd,
    holdersSampled: h.holders.length,
    holdersMissing: h.holdersUnavailable,
  }));
  const edges: GraphEdge[] = [];
  const keptOwners = new Set<string>();
  const keptPools = new Set<string>();
  let droppedOwners = 0;
  let droppedPools = 0;

  const byShare = (
    x: { sharePct: number; owner: string },
    y: { sharePct: number; owner: string },
  ) => y.sharePct - x.sharePct || (x.owner < y.owner ? -1 : 1);

  for (const h of modeled) {
    const holders = [...h.holders].sort(byShare);
    let local = 0;
    for (const holder of holders) {
      const shared = (ownerAssets.get(holder.owner)?.assets.size ?? 0) >= 2;
      const room = nodes.length + (keptOwners.has(holder.owner) ? 0 : 1) <= maxNodes;
      if ((shared || local < ownersPerAsset) && room) {
        if (!keptOwners.has(holder.owner)) {
          const info = ownerAssets.get(holder.owner);
          keptOwners.add(holder.owner);
          nodes.push({
            id: holder.owner,
            type: "owner",
            label: short(holder.owner),
            kind: holder.kind,
            assets: info?.assets.size ?? 1,
            custodian: custodians.has(holder.owner),
            treasury: treasuryOwners.has(holder.owner),
          });
        }
        if (!shared) local += 1;
        edges.push({
          id: `holds:${holder.owner}:${h.mint}`,
          type: "holds",
          source: holder.owner,
          target: h.mint,
          sharePct: holder.sharePct,
          amountRaw: holder.amountRaw,
        });
      } else if (!keptOwners.has(holder.owner)) {
        droppedOwners += 1;
      }
    }

    const pools = [...h.pools].sort(
      (x, y) => y.reserveUsd - x.reserveUsd || (x.address < y.address ? -1 : 1),
    );
    pools.forEach((p, i) => {
      if (i >= poolsPerAsset || nodes.length + 1 > maxNodes) {
        droppedPools += 1;
        return;
      }
      if (!keptPools.has(p.address)) {
        keptPools.add(p.address);
        nodes.push({
          id: p.address,
          type: "pool",
          label: p.name,
          dex: p.dex,
          reserveUsd: p.reserveUsd,
        });
      }
      edges.push({
        id: `pool:${p.address}:${h.mint}`,
        type: "pool",
        source: p.address,
        target: h.mint,
        reserveUsd: p.reserveUsd,
      });
    });
  }

  return {
    nodes,
    edges,
    truncated: { owners: droppedOwners, pools: droppedPools },
    legend: {
      asset: "A token in the universe",
      owner:
        "An owner of one of the 20 largest token accounts. Programs (pools, vaults) are shown but never sell in scenarios",
      custodian:
        "A wallet in the top holders of four or more of the eight tokens: likely an exchange or protocol custodian. It does not sell in scenarios unless you include custodians and treasuries",
      treasury:
        "A wallet holding 10% or more of one token's supply: likely a treasury, team or vesting allocation. It does not sell that token in scenarios unless you include custodians and treasuries",
      pool: "A trusted DEX pool the token trades in, sized by observed USD reserve",
      holds: "Observed balance, as a share of the token's total supply",
    },
  };
}
