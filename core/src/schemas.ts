/** Zod schemas for rows read back from storage. Typed against the TS types so they can't drift. */
import { ExposureSchema, PortfolioSchema } from "@keel/core";
import { z } from "zod";
import type { Comovement } from "./comovement.ts";
import type { CaseStudy } from "./incident.ts";
import type { SimulationParams } from "./simulate.ts";
import type { SnapshotBody, SnapshotCoverage } from "./snapshot.ts";
import type { Validation } from "./validation.ts";
import type { AlertBody, AlertScore } from "./warning.ts";

const UniverseTokenSchema = z.object({
  mint: z.string(),
  symbol: z.string(),
  decimals: z.number().int().min(0).max(18),
});

export const SnapshotBodySchema: z.ZodType<SnapshotBody> = z.object({
  universe: z.array(UniverseTokenSchema),
  portfolio: PortfolioSchema,
  exposure: ExposureSchema,
  model: z.string(),
});

export const CoverageSchema: z.ZodType<SnapshotCoverage> = z.object({
  tokens: z.number().int(),
  modeled: z.number().int(),
  holdersMissing: z.array(z.string()),
  wallets: z.number().int(),
  sharedWallets: z.number().int(),
  programsExcluded: z.number().int(),
  pools: z.number().int(),
  links: z.number().int(),
  errors: z.array(z.string()),
});

const Group = z.object({
  pairs: z.number().int(),
  residual: z.number().nullable(),
  raw: z.number().nullable(),
  tail: z.number().nullable(),
});

export const ComovementSchema: z.ZodType<Comovement> = z.object({
  status: z.enum(["tested", "untestable"]),
  reason: z.string().nullable(),
  rules: z.object({
    candleMinutes: z.literal(60),
    minCommonHours: z.literal(168),
    tailQuantile: z.literal(0.05),
    significance: z.literal(0.05),
    maxExactPermutations: z.literal(400_000),
    sampledPermutations: z.literal(100_000),
  }),
  window: z.object({ from: z.string().nullable(), to: z.string().nullable(), hours: z.number() }),
  market: z.object({ symbol: z.string(), pool: z.string(), poolName: z.string() }),
  tokens: z.array(
    z.object({
      mint: z.string(),
      symbol: z.string(),
      poolName: z.string(),
      hours: z.number(),
      beta: z.number().nullable(),
    }),
  ),
  pairs: z.array(
    z.object({
      a: z.string(),
      b: z.string(),
      aSymbol: z.string(),
      bSymbol: z.string(),
      sharedWallets: z.number(),
      hours: z.number(),
      rawCorrelation: z.number().nullable(),
      residualCorrelation: z.number().nullable(),
      tailCoFall: z.number().nullable(),
    }),
  ),
  linked: Group,
  unlinked: Group,
  test: z.object({
    statistic: z.string(),
    observed: z.number().nullable(),
    pValue: z.number().nullable(),
    permutations: z.number(),
    exact: z.boolean(),
  }),
  finding: z.string(),
  caveats: z.array(z.string()),
});

const ScoredTokenSchema = z.object({
  mint: z.string(),
  symbol: z.string(),
  change: z.number(),
  excess: z.number(),
});

export const AlertScoreSchema: z.ZodType<AlertScore> = z.object({
  status: z.enum(["scored", "unscorable"]),
  reason: z.string().nullable(),
  window: z.object({ from: z.string(), to: z.string() }),
  market: z.object({ change: z.number().nullable() }),
  sold: ScoredTokenSchema.nullable(),
  linked: z.array(ScoredTokenSchema),
  others: z.array(ScoredTokenSchema),
  linkedMeanExcess: z.number().nullable(),
  othersMeanExcess: z.number().nullable(),
  gap: z.number().nullable(),
  verdict: z.string(),
});

export const AlertBodySchema: z.ZodType<AlertBody> = z.object({
  move: z.object({
    signature: z.string(),
    at: z.string(),
    wallet: z.string(),
    kind: z.enum(["sold", "to exchange", "sent"]),
    mint: z.string(),
    symbol: z.string(),
    amountRaw: z.string().regex(/^\d+$/),
    tokens: z.number(),
    valueUsd: z.number(),
    received: z.array(z.object({ mint: z.string(), tokens: z.number() })),
    to: z.array(z.string()),
  }),
  wallet: z.object({
    reason: z.enum(["holds several", "top holder"]),
    holds: z.array(
      z.object({ mint: z.string(), symbol: z.string(), sharePct: z.number(), tokens: z.number() }),
    ),
  }),
  estimate: z.object({
    alpha: z.number(),
    saleImpact: z.number(),
    knockOn: z.array(z.object({ mint: z.string(), symbol: z.string(), drawdown: z.number() })),
    stillHolds: z.array(
      z.object({
        mint: z.string(),
        symbol: z.string(),
        tokens: z.number(),
        valueUsd: z.number(),
        sharePct: z.number(),
        exitImpact: z.number(),
      }),
    ),
  }),
  pricesAtMove: z.array(z.object({ mint: z.string(), priceUsd: z.number() })).nullable(),
  snapshot: z.object({ id: z.string(), hash: z.string() }),
  rules: z.record(z.string(), z.number()),
});

export const ValidationSchema: z.ZodType<Validation> = z.object({
  checks: z.array(z.object({ name: z.string(), passed: z.boolean(), detail: z.string() })),
  sensitivity: z.object({
    alphas: z.array(z.number()),
    withdrawals: z.array(z.number()),
    shock: z.number(),
    rows: z.array(
      z.object({
        origin: z.string(),
        symbol: z.string(),
        basketChange: z.array(z.array(z.number())),
      }),
    ),
    withCustodians: z.array(
      z.object({
        origin: z.string(),
        symbol: z.string(),
        basketChange: z.array(z.array(z.number())),
      }),
    ),
  }),
  quotes: z.object({
    rows: z.array(
      z.object({
        mint: z.string(),
        symbol: z.string(),
        sizeUsd: z.number(),
        modelUsd: z.number(),
        quoteUsd: z.number().nullable(),
        relativeError: z.number().nullable(),
        route: z.string().nullable(),
      }),
    ),
    medianAbsError: z.number().nullable(),
    maxAbsError: z.number().nullable(),
    compared: z.number().int(),
    missing: z.number().int(),
  }),
  predictive: z.object({ status: z.literal("not evaluated"), reason: z.string() }),
  comovement: ComovementSchema.nullable().optional(),
});

const Unit = z.number().min(0).max(1);

export const SimulationParamsSchema: z.ZodType<SimulationParams> = z.object({
  origin: z.string().min(32).max(44),
  shock: z.number().min(0.01).max(0.95),
  alpha: Unit,
  liquidityWithdrawal: z.number().min(0).max(0.9),
  rounds: z.number().int().min(1).max(5),
  custodians: z.enum(["exclude", "include"]).default("exclude"),
});

const Candle = z.object({
  at: z.string(),
  open: z.number(),
  high: z.number(),
  low: z.number(),
  close: z.number(),
  volumeUsd: z.number(),
});

export const CaseStudySchema: z.ZodType<CaseStudy> = z.object({
  id: z.string(),
  title: z.string(),
  status: z.literal("observed"),
  rules: z.object({
    originDrop: z.literal(0.15),
    candleMinutes: z.literal(15),
    followDrop: z.literal(0.05),
    followMinutes: z.literal(60),
    mergeMinutes: z.literal(60),
  }),
  selection: z.object({
    universe: z.array(z.string()),
    historyFrom: z.string(),
    historyTo: z.string(),
    eventsFound: z.number().int(),
    chosen: z.string(),
  }),
  event: z.object({
    mint: z.string(),
    symbol: z.string(),
    pool: z.string(),
    poolName: z.string(),
    t: z.number(),
    drop: z.number(),
    candles: z.number().int(),
    at: z.string(),
    volumeUsd: z.number(),
  }),
  chronology: z.array(Candle),
  followOn: z.array(
    z.object({
      mint: z.string(),
      symbol: z.string(),
      change: z.number().nullable(),
      worst: z.number().nullable(),
      fellPastThreshold: z.boolean().nullable(),
    }),
  ),
  market: z.object({
    symbol: z.string(),
    change: z.number().nullable(),
    worst: z.number().nullable(),
  }),
  observed: z.array(z.string()),
  counterevidence: z.array(z.string()),
  cannotConclude: z.array(z.string()),
  sources: z.array(z.object({ name: z.string(), detail: z.string() })),
});
