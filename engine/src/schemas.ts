/** Zod schemas for snapshots read back from storage. Typed against the TS types so they can't drift. */
import { Provenance } from "@repo/contracts";
import { z } from "zod";
import type { Exposure } from "./exposure.ts";
import type { Portfolio } from "./wallet.ts";

const Position = z.object({
  mint: z.string(),
  symbol: z.string().nullable(),
  name: z.string().nullable(),
  amountRaw: z.string().regex(/^\d+$/),
  decimals: z.number().int().min(0).max(18),
  amount: z.string(),
  tokenAccounts: z.number().int(),
  program: z.enum(["native", "spl", "token2022"]),
  priceUsd: z.string().nullable(),
  valueUsd: z.number().nullable(),
});

export const PortfolioSchema: z.ZodType<Portfolio> = z.object({
  owner: z.string(),
  slot: z.number().int(),
  observedAt: z.string(),
  positions: z.array(Position),
  knownValueUsd: z.number(),
  pricedCount: z.number().int(),
  unpricedCount: z.number().int(),
  provenance: z.array(Provenance),
});

const PoolRef = z.object({
  address: z.string(),
  name: z.string(),
  dex: z.string().nullable(),
  reserveUsd: z.number(),
  pairedMint: z.string().nullable(),
  tokenPriceUsd: z.number().nullable(),
});

const Holding = z.object({
  mint: z.string(),
  marketMint: z.string(),
  symbol: z.string(),
  valueUsd: z.number().nullable(),
  status: z.enum(["modeled", "unmodeled"]),
  reason: z.string().nullable(),
  priceUsd: z.number().nullable(),
  decimals: z.number().int().min(0).max(18),
  amountRaw: z.string().regex(/^\d+$/),
  liquidityUsd: z.number(),
  pools: z.array(PoolRef),
  otherPools: z.array(PoolRef),
  supplyRaw: z.string().nullable(),
  holders: z.array(
    z.object({
      owner: z.string(),
      kind: z.enum(["wallet", "program", "unknown", "self"]),
      amountRaw: z.string(),
      sharePct: z.number(),
    }),
  ),
  // Absent on analyses stored before exchange depth was modeled.
  exchangeDepthUsd: z.number().default(0),
  exchangeVenues: z.array(z.string()).default([]),
  isStablecoin: z.boolean().default(false),
  holdersUnavailable: z.boolean(),
  // Absent on analyses stored before it existed.
  holdersNote: z.string().nullable().default(null),
  pairedWith: z.array(z.object({ mint: z.string(), sharePct: z.number() })),
  evidenceIds: z.array(z.string()),
});

export const ExposureSchema: z.ZodType<Exposure> = z.object({
  owner: z.string(),
  observedAt: z.string(),
  holdings: z.array(Holding),
  links: z.array(
    z.object({
      a: z.string(),
      b: z.string(),
      sharedWallets: z.array(
        z.object({ owner: z.string(), shareOfAPct: z.number(), shareOfBPct: z.number() }),
      ),
      sharedPools: z.array(PoolRef),
      commonPair: z
        .object({ mint: z.string(), shareOfAPct: z.number(), shareOfBPct: z.number() })
        .nullable(),
      evidenceIds: z.array(z.string()),
    }),
  ),
  coverage: z.object({
    modeledValueUsd: z.number(),
    unmodeledValueUsd: z.number(),
    unpricedCount: z.number().int(),
    modeledCount: z.number().int(),
    unmodeledCount: z.number().int(),
  }),
  evidence: z.array(z.object({ id: z.string(), text: z.string(), provenance: Provenance })),
});

export const SHOCK_RANGE = { min: 0.01, max: 0.95 } as const;
export const WITHDRAWAL_RANGE = { min: 0, max: 0.9 } as const;

/** User-chosen scenario grid; bounds match the engine's validation. */
export const GridSchema = z.object({
  origin: z.string().min(1),
  shock: z.number().min(SHOCK_RANGE.min).max(SHOCK_RANGE.max),
  liquidityWithdrawal: z.number().min(WITHDRAWAL_RANGE.min).max(WITHDRAWAL_RANGE.max),
});

export const PolicySchema = z.object({
  maxNotionalUsd: z.number().positive(),
  maxTurnoverUsd: z.number().positive(),
  maxSlippageBps: z.number().int().min(1).max(5_000),
  allowedMints: z.array(z.string()).max(50).optional(),
});

/** Grid stored with an analysis; origin is null when nothing in the wallet could be modeled. */
export const StoredGridSchema = GridSchema.extend({ origin: z.string().nullable() });
