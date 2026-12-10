/**
 * K5: paper execution. A candidate's legs are simulated against the analysis snapshot's pools and
 * written as ledger entries in raw integer units. Nothing here can reach a chain or a wallet.
 */
import { type EngineAsset, priceOf, SWAP_FEE, seedPool, sell } from "./engine.ts";
import type { Exposure } from "./exposure.ts";
import type { Candidate } from "./plans.ts";
import { formatUnits } from "./units.ts";

/** Paper proceeds are credited as simulated USDC: a ledger unit, not a real token balance. */
export const PAPER_USDC = {
  mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  symbol: "USDC",
  decimals: 6,
} as const;
const BPS = 10_000n;

export interface Balance {
  mint: string;
  symbol: string;
  decimals: number;
  raw: bigint;
}

export interface LedgerEntry {
  mint: string;
  symbol: string;
  decimals: number;
  kind: "opening" | "debit" | "credit";
  deltaRaw: bigint;
}

export interface FillLeg {
  mint: string;
  symbol: string;
  fraction: number;
  soldRaw: string;
  soldAmount: string;
  markUsd: number;
  proceedsUsd: number;
  proceedsRaw: string;
  /** Swap fee paid, already inside the proceeds: shown, never charged twice. */
  feeUsd: number;
  slippageBps: number;
}

export interface PaperFill {
  candidateId: string;
  label: string;
  legs: FillLeg[];
  entries: LedgerEntry[];
  proceedsUsd: number;
  costUsd: number;
}

export class PaperError extends Error {}

/** Opening balances: the modeled holdings of the analysis, in raw units. */
export function openingBalances(exposure: Exposure): Balance[] {
  return exposure.holdings
    .filter((h) => h.status === "modeled")
    .map((h) => ({
      mint: h.mint,
      symbol: h.symbol,
      decimals: h.decimals,
      raw: BigInt(h.amountRaw),
    }));
}

/** Sums entries per asset; throws if any balance would go negative. */
export function reconcile(entries: LedgerEntry[]): Balance[] {
  const byMint = new Map<string, Balance>();
  for (const e of entries) {
    const b = byMint.get(e.mint) ?? {
      mint: e.mint,
      symbol: e.symbol,
      decimals: e.decimals,
      raw: 0n,
    };
    b.raw += e.deltaRaw;
    byMint.set(e.mint, b);
  }
  for (const b of byMint.values()) {
    if (b.raw < 0n) throw new PaperError(`${b.symbol} balance would go negative`);
  }
  return [...byMint.values()];
}

/**
 * Simulates a candidate's legs in order on a fresh copy of the snapshot pools. Sold amounts are
 * exact fractions of raw balances; proceeds are floored to whole USDC micro-units.
 */
export function simulateFill(
  assets: EngineAsset[],
  balances: Balance[],
  candidate: Candidate,
): PaperFill {
  if (candidate.kind === "hold") throw new PaperError("Hold has nothing to execute");
  if (candidate.rejected.length > 0) {
    throw new PaperError(`Plan was rejected: ${candidate.rejected.join("; ")}`);
  }
  const pools = new Map(assets.map((a) => [a.mint, seedPool(a.liquidityUsd, a.priceUsd)]));
  const remaining = new Map(balances.map((b) => [b.mint, b.raw]));
  const legs: FillLeg[] = [];
  const entries: LedgerEntry[] = [];

  for (const leg of candidate.legs) {
    const balance = balances.find((b) => b.mint === leg.mint);
    const pool = pools.get(leg.mint);
    const have = remaining.get(leg.mint) ?? 0n;
    if (!balance || !pool) throw new PaperError(`${leg.symbol} is not in this paper account`);
    const fractionBps = BigInt(Math.round(leg.fraction * 10_000));
    const soldRaw = (balance.raw * fractionBps) / BPS;
    if (soldRaw <= 0n) throw new PaperError(`${leg.symbol} sale rounds to zero`);
    if (soldRaw > have) throw new PaperError(`${leg.symbol} sale exceeds the balance`);

    const tokens = Number(formatUnits(soldRaw, balance.decimals));
    const price = priceOf(pool);
    const markUsd = tokens * price;
    const proceedsUsd = sell(pool, tokens);
    const proceedsRaw = BigInt(Math.floor(proceedsUsd * 10 ** PAPER_USDC.decimals));
    remaining.set(leg.mint, have - soldRaw);

    legs.push({
      mint: leg.mint,
      symbol: leg.symbol,
      fraction: leg.fraction,
      soldRaw: soldRaw.toString(),
      soldAmount: formatUnits(soldRaw, balance.decimals),
      markUsd,
      proceedsUsd,
      proceedsRaw: proceedsRaw.toString(),
      feeUsd: tokens * SWAP_FEE * price,
      slippageBps: markUsd > 0 ? (1 - proceedsUsd / markUsd) * 10_000 : 0,
    });
    entries.push(
      {
        mint: leg.mint,
        symbol: leg.symbol,
        decimals: balance.decimals,
        kind: "debit",
        deltaRaw: -soldRaw,
      },
      { ...PAPER_USDC, kind: "credit", deltaRaw: proceedsRaw },
    );
  }

  const opening: LedgerEntry[] = balances.map((b) => ({
    mint: b.mint,
    symbol: b.symbol,
    decimals: b.decimals,
    kind: "opening",
    deltaRaw: b.raw,
  }));
  reconcile([...opening, ...entries]);

  const proceedsUsd = legs.reduce((s, l) => s + l.proceedsUsd, 0);
  return {
    candidateId: candidate.id,
    label: candidate.label,
    legs,
    entries,
    proceedsUsd,
    costUsd: legs.reduce((s, l) => s + l.markUsd, 0) - proceedsUsd,
  };
}
