/** Every API response is parsed here before a page sees it. */
import { z } from "zod";

const Num = z.number();
const Unit = z.number();
const Custodians = z.enum(["exclude", "include"]);

export const ApiError = z.object({ error: z.string(), message: z.string() });

export const Meta = z.object({
  product: z.string(),
  network: z.string(),
  model: z.string(),
  assumptions: z.array(z.string()),
  universe: z.array(z.object({ mint: z.string(), symbol: z.string(), decimals: z.number() })),
  referenceUsd: Num,
  custodianMinTokens: z.number(),
  treasuryMinSharePct: z.number(),
  defaults: z.object({
    shock: Unit,
    alpha: Unit,
    liquidityWithdrawal: Unit,
    rounds: z.number(),
    custodians: Custodians,
  }),
  ranges: z.object({
    shock: z.object({ min: Num, max: Num }),
    alpha: z.object({ min: Num, max: Num, grid: z.array(Num) }),
    liquidityWithdrawal: z.object({ min: Num, max: Num }),
    rounds: z.object({ min: Num, max: Num }),
  }),
  panicLevels: z.array(z.object({ upTo: Unit, name: z.string() })).min(1),
  presets: z.array(
    z.object({
      label: z.string(),
      hint: z.string(),
      shock: Unit,
      alpha: Unit,
      liquidityWithdrawal: Unit,
    }),
  ),
  matrixShocks: z.array(Unit).min(1),
  incidentRules: z.record(z.string(), Num),
  snapshotHours: Num,
  sources: z.array(z.object({ name: z.string(), use: z.string() })),
  limits: z.record(z.string(), z.string()),
});
export type Meta = z.infer<typeof Meta>;

export const Coverage = z.object({
  tokens: z.number(),
  modeled: z.number(),
  holdersMissing: z.array(z.string()),
  wallets: z.number(),
  sharedWallets: z.number(),
  programsExcluded: z.number(),
  pools: z.number(),
  links: z.number(),
  errors: z.array(z.string()),
});
export type Coverage = z.infer<typeof Coverage>;

export const Asset = z.object({
  mint: z.string(),
  symbol: z.string(),
  status: z.string(),
  reason: z.string().nullable().optional(),
  priceUsd: Num.nullable(),
  liquidityUsd: Num,
  exchangeDepthUsd: Num,
  exchangeVenues: z.array(z.string()),
  pools: z.number(),
  holdersSampled: z.number(),
  walletHolders: z.number(),
  programHolders: z.number(),
  walletSharePct: Num,
  linkedTokens: z.number(),
  holdersNote: z.string().nullable().optional(),
});
export type Asset = z.infer<typeof Asset>;

export const Snapshot = z.object({
  id: z.string(),
  createdAt: z.string(),
  model: z.string(),
  hash: z.string(),
  coverage: Coverage,
  validated: z.boolean(),
  custodians: z.array(z.string()),
  custodianRule: z.string(),
  treasuries: z.array(
    z.object({ owner: z.string(), mint: z.string(), symbol: z.string(), sharePct: z.number() }),
  ),
  treasuryRule: z.string(),
  assets: z.array(Asset),
  modeledCount: z.number(),
  sources: z.array(
    z.object({
      source: z.string(),
      endpoint: z.string(),
      fetchedAt: z.string(),
      isFixture: z.boolean(),
    }),
  ),
});
export type Snapshot = z.infer<typeof Snapshot>;

const SnapshotRef = { snapshotId: z.string(), snapshotHash: z.string(), observedAt: z.string() };

export const GraphNode = z.discriminatedUnion("type", [
  z.object({
    id: z.string(),
    type: z.literal("asset"),
    label: z.string(),
    priceUsd: Num.nullable(),
    liquidityUsd: Num,
    exchangeDepthUsd: Num,
    holdersSampled: z.number(),
    holdersMissing: z.boolean(),
  }),
  z.object({
    id: z.string(),
    type: z.literal("owner"),
    label: z.string(),
    kind: z.enum(["wallet", "program", "unknown", "self"]),
    assets: z.number(),
    custodian: z.boolean(),
    treasury: z.boolean(),
  }),
  z.object({
    id: z.string(),
    type: z.literal("pool"),
    label: z.string(),
    dex: z.string().nullable(),
    reserveUsd: Num,
  }),
]);
export type GraphNode = z.infer<typeof GraphNode>;

export const GraphEdge = z.discriminatedUnion("type", [
  z.object({
    id: z.string(),
    type: z.literal("holds"),
    source: z.string(),
    target: z.string(),
    sharePct: Num,
    amountRaw: z.string(),
  }),
  z.object({
    id: z.string(),
    type: z.literal("pool"),
    source: z.string(),
    target: z.string(),
    reserveUsd: Num,
  }),
]);
export type GraphEdge = z.infer<typeof GraphEdge>;

export const Graph = z.object({
  ...SnapshotRef,
  nodes: z.array(GraphNode),
  edges: z.array(GraphEdge),
  truncated: z.object({ owners: z.number(), pools: z.number() }),
  legend: z.record(z.string(), z.string()),
});
export type Graph = z.infer<typeof Graph>;

export const Params = z.object({
  origin: z.string(),
  shock: Unit,
  alpha: Unit,
  liquidityWithdrawal: Unit,
  rounds: z.number(),
  custodians: Custodians,
});
export type Params = z.infer<typeof Params>;

const Impact = z.object({
  mint: z.string(),
  symbol: z.string(),
  startPriceUsd: Num,
  endPriceUsd: Num,
  drawdown: Num,
  soldUsd: Num,
});
export type Impact = z.infer<typeof Impact>;

export const Simulation = z.object({
  snapshotId: z.string(),
  snapshotHash: z.string(),
  model: z.string(),
  params: Params,
  rounds: z.array(
    z.object({
      round: z.number(),
      assets: z.array(
        z.object({
          mint: z.string(),
          symbol: z.string(),
          priceUsd: Num,
          drawdown: Num,
          soldTokens: Num,
          soldUsd: Num,
        }),
      ),
    }),
  ),
  impacts: z.array(Impact),
  baseline: z.array(Impact),
  basket: z.object({ startUsd: Num, endUsd: Num, baselineEndUsd: Num }),
  hash: z.string(),
  label: z.string(),
});
export type Simulation = z.infer<typeof Simulation>;

export const SimulationResponse = z.object({
  status: z.literal("completed"),
  simulation: Simulation,
});

const Grid = z.array(z.array(Num.nullable()));
export const Matrix = z.object({
  ...SnapshotRef,
  params: z.object({
    shock: Unit,
    alpha: Unit,
    liquidityWithdrawal: Unit,
    custodians: Custodians,
  }),
  assets: z.array(z.object({ mint: z.string(), symbol: z.string(), holdersMissing: z.boolean() })),
  overlapPct: Grid,
  sharedOwners: Grid,
  modeledDrawdown: Grid,
  definitions: z.object({
    overlapPct: z.string(),
    sharedOwners: z.string(),
    modeledDrawdown: z.string(),
  }),
});
export type Matrix = z.infer<typeof Matrix>;

const SensitivityRow = z.object({
  origin: z.string(),
  symbol: z.string(),
  basketChange: z.array(z.array(Num)),
});
export type SensitivityRow = z.infer<typeof SensitivityRow>;

const Group = z.object({
  pairs: z.number(),
  residual: Num.nullable(),
  raw: Num.nullable(),
  tail: Num.nullable(),
});

export const Comovement = z.object({
  status: z.enum(["tested", "untestable"]),
  reason: z.string().nullable(),
  rules: z.object({ minCommonHours: z.number(), tailQuantile: Num, significance: Num }),
  window: z.object({ from: z.string().nullable(), to: z.string().nullable(), hours: z.number() }),
  market: z.object({ symbol: z.string(), poolName: z.string() }),
  tokens: z.array(
    z.object({ mint: z.string(), symbol: z.string(), hours: z.number(), beta: Num.nullable() }),
  ),
  pairs: z.array(
    z.object({
      a: z.string(),
      b: z.string(),
      aSymbol: z.string(),
      bSymbol: z.string(),
      sharedWallets: z.number(),
      hours: z.number(),
      rawCorrelation: Num.nullable(),
      residualCorrelation: Num.nullable(),
      tailCoFall: Num.nullable(),
    }),
  ),
  linked: Group,
  unlinked: Group,
  test: z.object({
    statistic: z.string(),
    observed: Num.nullable(),
    pValue: Num.nullable(),
    permutations: z.number(),
    exact: z.boolean(),
  }),
  finding: z.string(),
  caveats: z.array(z.string()),
});
export type Comovement = z.infer<typeof Comovement>;

export const Validation = z.object({
  checks: z.array(z.object({ name: z.string(), passed: z.boolean(), detail: z.string() })),
  sensitivity: z.object({
    alphas: z.array(Num),
    withdrawals: z.array(Num),
    shock: Num,
    rows: z.array(SensitivityRow),
    withCustodians: z.array(SensitivityRow),
  }),
  quotes: z.object({
    rows: z.array(
      z.object({
        mint: z.string(),
        symbol: z.string(),
        sizeUsd: Num,
        modelUsd: Num,
        quoteUsd: Num.nullable(),
        relativeError: Num.nullable(),
        route: z.string().nullable(),
      }),
    ),
    medianAbsError: Num.nullable(),
    maxAbsError: Num.nullable(),
    compared: z.number(),
    missing: z.number(),
  }),
  predictive: z.object({ status: z.string(), reason: z.string() }),
  comovement: Comovement.nullable().optional(),
});
export type Validation = z.infer<typeof Validation>;

export const ValidationResponse = z.object({
  ...SnapshotRef,
  model: z.string(),
  validation: Validation.nullable(),
});

export const CaseSummary = z.object({
  id: z.string(),
  title: z.string(),
  at: z.string(),
  symbol: z.string(),
  drop: Num,
  createdAt: z.string(),
  hash: z.string(),
});
export type CaseSummary = z.infer<typeof CaseSummary>;

const Move = { change: Num.nullable(), worst: Num.nullable() };
export const CaseStudy = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  rules: z.record(z.string(), Num),
  selection: z.object({
    universe: z.array(z.string()),
    historyFrom: z.string(),
    historyTo: z.string(),
    eventsFound: z.number(),
    chosen: z.string(),
  }),
  event: z.object({
    mint: z.string(),
    symbol: z.string(),
    pool: z.string(),
    poolName: z.string(),
    t: Num,
    drop: Num,
    candles: z.number(),
    at: z.string(),
    volumeUsd: Num,
  }),
  chronology: z.array(
    z.object({ at: z.string(), open: Num, high: Num, low: Num, close: Num, volumeUsd: Num }),
  ),
  followOn: z.array(
    z.object({
      mint: z.string(),
      symbol: z.string(),
      ...Move,
      fellPastThreshold: z.boolean().nullable(),
    }),
  ),
  market: z.object({ symbol: z.string(), ...Move }),
  observed: z.array(z.string()),
  counterevidence: z.array(z.string()),
  cannotConclude: z.array(z.string()),
  sources: z.array(z.object({ name: z.string(), detail: z.string() })),
});
export type CaseStudy = z.infer<typeof CaseStudy>;

export const CaseDetail = z.object({
  case: CaseStudy,
  hash: z.string(),
  publishedAt: z.string(),
  scenario: z.object({ snapshotObservedAt: z.string(), simulation: Simulation }).nullable(),
});
export type CaseDetail = z.infer<typeof CaseDetail>;

export const ReportCreated = z.object({ id: z.string(), resultHash: z.string() });

export const Report = z.object({
  id: z.string(),
  createdAt: z.string(),
  params: Params,
  resultHash: z.string(),
  reproduced: z.boolean(),
  snapshot: z.object({
    id: z.string(),
    hash: z.string(),
    observedAt: z.string(),
    coverage: Coverage,
  }),
  simulation: Simulation,
  assumptions: z.array(z.string()),
  sources: z.array(z.object({ name: z.string(), use: z.string() })),
  manifestHash: z.string(),
});
export type Report = z.infer<typeof Report>;

export const Live = z.object({
  snapshot: z.object({ id: z.string(), hash: z.string(), createdAt: z.string() }),
  observedAt: z.string().nullable(),
  provenance: z
    .object({
      source: z.string(),
      endpoint: z.string(),
      fetchedAt: z.string(),
      isFixture: z.boolean(),
    })
    .nullable(),
  basket: z.object({ startUsd: Num, nowUsd: Num.nullable() }),
  tokens: z.array(
    z.object({
      mint: z.string(),
      symbol: z.string(),
      snapshotPriceUsd: Num.nullable(),
      priceUsd: Num.nullable(),
      volume24hUsd: Num.nullable(),
      change: Num.nullable(),
    }),
  ),
  points: z.array(
    z.object({
      t: z.string(),
      basketUsd: Num.nullable(),
      changes: z.record(z.string(), Num.nullable()),
    }),
  ),
});
export type Live = z.infer<typeof Live>;

const ScoredToken = z.object({
  mint: z.string(),
  symbol: z.string(),
  change: z.number(),
  excess: z.number(),
});

export const AlertScore = z.object({
  status: z.enum(["scored", "unscorable"]),
  reason: z.string().nullable(),
  window: z.object({ from: z.string(), to: z.string() }),
  market: z.object({ change: z.number().nullable() }),
  sold: ScoredToken.nullable(),
  linked: z.array(ScoredToken),
  others: z.array(ScoredToken),
  linkedMeanExcess: z.number().nullable(),
  othersMeanExcess: z.number().nullable(),
  gap: z.number().nullable(),
  verdict: z.string(),
});
export type AlertScore = z.infer<typeof AlertScore>;

const Holding = z.object({
  mint: z.string(),
  symbol: z.string(),
  sharePct: z.number(),
  tokens: z.number(),
});

export const Alert = z.object({
  id: z.string(),
  at: z.string(),
  signature: z.string(),
  wallet: z.string(),
  reason: z.enum(["holds several", "top holder"]),
  holds: z.array(Holding),
  move: z.object({
    kind: z.enum(["sold", "to exchange", "sent"]),
    mint: z.string(),
    symbol: z.string(),
    tokens: z.number(),
    valueUsd: z.number(),
    received: z.array(z.object({ mint: z.string(), tokens: z.number() })),
    to: z.array(z.string()),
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
  snapshot: z.object({ id: z.string(), hash: z.string() }),
  score: AlertScore.nullable(),
  scoredAt: z.string().nullable(),
});
export type Alert = z.infer<typeof Alert>;

export const Alerts = z.object({
  watching: z.object({
    running: z.boolean(),
    snapshotId: z.string().nullable(),
    lastPass: z.string().nullable(),
    wallets: z.array(
      z.object({
        owner: z.string(),
        reason: z.enum(["holds several", "top holder"]),
        holds: z.array(Holding),
      }),
    ),
  }),
  rules: z.object({
    minMoveUsd: z.number(),
    topHoldersPerToken: z.number(),
    maxWallets: z.number(),
    scoreAfterMinutes: z.number(),
    priceToleranceMinutes: z.number(),
    noiseBand: z.number(),
  }),
  scoreboard: z.object({
    alerts: z.number(),
    scored: z.number(),
    comparable: z.number(),
    linkedFellMore: z.number(),
    meanGap: z.number().nullable(),
    finding: z.string(),
  }),
  alerts: z.array(Alert),
});
export type Alerts = z.infer<typeof Alerts>;
