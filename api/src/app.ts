import cors from "@fastify/cors";
import { ALPHA_GRID, ENGINE_ASSUMPTIONS, ENGINE_MODEL, EngineInputError, sha256 } from "@keel/core";
import {
  buildGraph,
  CUSTODIAN_MIN_TOKENS,
  exposureMatrix,
  INCIDENT_RULES,
  likelyCustodians,
  likelyTreasuries,
  REFERENCE_USD,
  ROUND_LIMIT,
  type Simulation,
  SimulationParamsSchema,
  scoreboard,
  simulate,
  TREASURY_MIN_SHARE_PCT,
  type UniverseToken,
  WARNING_RULES,
} from "@stratum/core";
import Fastify, { type FastifyReply } from "fastify";
import type { Logger } from "pino";
import { z } from "zod";
import { type LiveTracker, liveView } from "./live.ts";
import type { AlertRow, AlertStoreLike, SnapshotRow, StratumStoreLike } from "./store.ts";
import type { Watcher } from "./watch.ts";

export interface AppDeps {
  logger: Logger;
  corsOrigins: string[];
  store: StratumStoreLike;
  universe: readonly UniverseToken[];
  sources: { name: string; use: string }[];
  network: string;
  /** Snapshot age after which collection runs again; shown so readers know how fresh data is. */
  snapshotHours: number;
  /** Absent when the API serves stored data only. */
  live?: LiveTracker;
  /** Early warning: stored alerts, and the watcher's current list. Absent when it is off. */
  alerts?: AlertStoreLike;
  watcher?: Pick<Watcher, "status">;
  now?: () => number;
}

export const DEFAULTS = {
  shock: 0.3,
  alpha: 0.3,
  liquidityWithdrawal: 0.25,
  rounds: 5,
  custodians: "exclude",
} as const;
/** Plain-language names for panic levels: a level is named by the first entry whose `upTo` it does not exceed. */
export const PANIC_LEVELS = [
  { upTo: 0, name: "Calm" },
  { upTo: 0.15, name: "Mild" },
  { upTo: 0.4, name: "Nervous" },
  { upTo: 0.7, name: "Panicking" },
  { upTo: 1, name: "Full panic" },
] as const;
/** Ready-made scenarios offered in the lab. */
export const PRESETS = [
  {
    label: "A wobble",
    hint: "Small drop, calm holders",
    shock: 0.15,
    alpha: 0.1,
    liquidityWithdrawal: 0,
  },
  { label: "A bad day", hint: "The default", shock: 0.3, alpha: 0.3, liquidityWithdrawal: 0.25 },
  {
    label: "A panic",
    hint: "Big drop, scared holders",
    shock: 0.5,
    alpha: 0.6,
    liquidityWithdrawal: 0.5,
  },
  {
    label: "A meltdown",
    hint: "Everything goes wrong",
    shock: 0.7,
    alpha: 1,
    liquidityWithdrawal: 0.7,
  },
] as const;
/** Shock sizes the exposure matrix page offers. */
export const MATRIX_SHOCKS = [0.1, 0.3, 0.5] as const;
const LIMITS = {
  simulations: { max: 300, windowMs: 5 * 60_000 },
  reports: { max: 20, windowMs: 10 * 60_000 },
};
const CACHE_LIMIT = 64;

const IdParam = z.object({ id: z.uuid() });
const CaseParam = z.object({ id: z.string().regex(/^[a-z0-9-]{3,80}$/) });
const SnapshotQuery = z.object({ snapshot: z.uuid().optional() });
const MatrixQuery = SnapshotQuery.extend({
  shock: z.coerce.number().min(0.01).max(0.95).default(DEFAULTS.shock),
  alpha: z.coerce.number().min(0).max(1).default(DEFAULTS.alpha),
  w: z.coerce.number().min(0).max(0.9).default(DEFAULTS.liquidityWithdrawal),
  custodians: z.enum(["exclude", "include"]).default(DEFAULTS.custodians),
});
const SimulationBody = z.object({
  snapshotId: z.uuid().optional(),
  params: SimulationParamsSchema,
});

/** A small fixed-window limiter per client address; the API is public and runs real computation. */
function limiter(max: number, windowMs: number, now: () => number) {
  const hits = new Map<string, number[]>();
  return (key: string) => {
    const t = now();
    const recent = (hits.get(key) ?? []).filter((x) => t - x < windowMs);
    if (recent.length >= max) return false;
    recent.push(t);
    hits.set(key, recent);
    if (hits.size > 10_000) hits.clear();
    return true;
  };
}

function bounded<V>() {
  const m = new Map<string, V>();
  return {
    get: (k: string) => m.get(k),
    set: (k: string, v: V) => {
      if (m.size >= CACHE_LIMIT) {
        const first = m.keys().next().value;
        if (first !== undefined) m.delete(first);
      }
      m.set(k, v);
    },
  };
}

const deny = (reply: FastifyReply, status: number, error: string, message: string) =>
  reply.status(status).send({ error, message });

/** The table view of a snapshot: derived values only, with sources and coverage. */
export function snapshotView(row: SnapshotRow) {
  const { exposure, portfolio } = row.body;
  const modeled = exposure.holdings.filter((h) => h.status === "modeled");
  const linksFor = (mint: string) =>
    exposure.links.filter((l) => (l.a === mint || l.b === mint) && l.sharedWallets.length > 0)
      .length;
  const latest = new Map<
    string,
    { source: string; endpoint: string; fetchedAt: string; isFixture: boolean }
  >();
  for (const p of [...portfolio.provenance, ...exposure.evidence.map((e) => e.provenance)]) {
    const key = `${p.source}:${p.endpoint.replace(/\/[A-Za-z0-9]{32,44}(?=\/|$)/g, "/{mint}")}`;
    const prev = latest.get(key);
    if (!prev || p.fetchedAt > prev.fetchedAt) {
      latest.set(key, {
        source: p.source,
        endpoint: p.endpoint.replace(/\/[A-Za-z0-9]{32,44}(?=\/|$)/g, "/{mint}"),
        fetchedAt: p.fetchedAt,
        isFixture: p.isFixture,
      });
    }
  }
  return {
    id: row.id,
    createdAt: row.created_at,
    model: row.model,
    hash: row.hash,
    coverage: row.coverage,
    validated: row.validation !== null,
    custodians: likelyCustodians(exposure),
    treasuries: likelyTreasuries(exposure),
    custodianRule: `Owners in the top holders of ${CUSTODIAN_MIN_TOKENS} or more of the ${row.body.universe.length} tokens are treated as likely custodians and do not sell by default`,
    treasuryRule: `A wallet holding ${TREASURY_MIN_SHARE_PCT}% or more of a token's supply is treated as a likely treasury, team or vesting allocation and does not sell that token by default`,
    assets: exposure.holdings.map((h) => {
      const wallets = h.holders.filter((x) => x.kind === "wallet");
      return {
        mint: h.mint,
        symbol: h.symbol,
        status: h.status,
        reason: h.reason,
        priceUsd: h.priceUsd,
        liquidityUsd: h.liquidityUsd,
        exchangeDepthUsd: h.exchangeDepthUsd,
        exchangeVenues: h.exchangeVenues,
        pools: h.pools.length,
        holdersSampled: h.holders.length,
        walletHolders: wallets.length,
        programHolders: h.holders.filter((x) => x.kind === "program").length,
        walletSharePct: wallets.reduce((s, x) => s + x.sharePct, 0),
        linkedTokens: linksFor(h.mint),
        holdersNote: h.holdersNote,
      };
    }),
    modeledCount: modeled.length,
    sources: [...latest.values()].sort((a, b) =>
      a.source + a.endpoint < b.source + b.endpoint ? -1 : 1,
    ),
  };
}

function reportSummary(sim: Simulation) {
  const origin = sim.impacts.find((i) => i.mint === sim.params.origin);
  const others = sim.impacts.filter((i) => i.mint !== sim.params.origin);
  const worst = [...others].sort((a, b) => b.drawdown - a.drawdown)[0];
  return {
    origin: origin?.symbol ?? sim.params.origin,
    basketChange: sim.basket.startUsd > 0 ? sim.basket.endUsd / sim.basket.startUsd - 1 : 0,
    baselineBasketChange:
      sim.basket.startUsd > 0 ? sim.basket.baselineEndUsd / sim.basket.startUsd - 1 : 0,
    worstOther: worst ? { symbol: worst.symbol, drawdown: worst.drawdown } : null,
    rounds: sim.rounds.length - 1,
  };
}

function reportMarkdown(
  report: { id: string; createdAt: string },
  snapshot: SnapshotRow,
  sim: Simulation,
): string {
  const p = sim.params;
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  const origin = sim.impacts.find((i) => i.mint === p.origin)?.symbol ?? p.origin;
  const rows = sim.impacts
    .map((i) => {
      const base = sim.baseline.find((b) => b.mint === i.mint);
      return `| ${i.symbol} | ${pct(-(base?.drawdown ?? 0))} | ${pct(-i.drawdown)} | $${Math.round(i.soldUsd).toLocaleString("en-US")} |`;
    })
    .join("\n");
  return `# Stratum report ${report.id}

Conditional scenario, not a forecast.

- Origin: ${origin} (${p.origin}), shock −${pct(p.shock)}
- Holder response α = ${p.alpha}, liquidity withdrawn ${pct(p.liquidityWithdrawal)}, up to ${p.rounds} rounds
- Likely custodians and treasuries: ${p.custodians === "exclude" ? "do not sell" : "included as sellers"}
- Snapshot ${snapshot.id}, observed ${snapshot.created_at}, hash ${snapshot.hash}
- Model ${sim.model}; result hash ${sim.hash}
- Report created ${report.createdAt}

| Token | Price change, no holder response | Price change, α = ${p.alpha} | Holder selling |
|---|---|---|---|
${rows}

Equal-weight reference basket ($${REFERENCE_USD.toLocaleString("en-US")} per token): ${pct(sim.basket.endUsd / sim.basket.startUsd - 1)} (no holder response: ${pct(sim.basket.baselineEndUsd / sim.basket.startUsd - 1)}).

## Assumptions

${ENGINE_ASSUMPTIONS.map((a) => `- ${a}`).join("\n")}

Market data from CoinGecko; on-chain data from Helius. Reproduce by running the same settings on snapshot ${snapshot.id}: the result hash must match.
`;
}

export async function buildApp(deps: AppDeps) {
  const now = deps.now ?? Date.now;
  // trustProxy: on the server the API is reachable only through Caddy, so X-Forwarded-For names
  // the real client and the per-client limits apply per visitor, not to Caddy as a whole.
  const app = Fastify({ loggerInstance: deps.logger, bodyLimit: 16_384, trustProxy: true });
  // "*" is allowed because nothing here is private and no request carries credentials.
  await app.register(cors, {
    origin: deps.corsOrigins.includes("*") ? "*" : deps.corsOrigins,
    methods: ["GET", "POST"],
  });
  const simulationLimit = limiter(LIMITS.simulations.max, LIMITS.simulations.windowMs, now);
  const reportLimit = limiter(LIMITS.reports.max, LIMITS.reports.windowMs, now);
  const graphs = bounded<ReturnType<typeof buildGraph>>();
  const matrices = bounded<ReturnType<typeof exposureMatrix>>();

  const snapshotFor = async (id?: string) =>
    id ? deps.store.getSnapshot(id) : deps.store.latestSnapshot();
  const asInput = (row: SnapshotRow) => ({
    id: row.id,
    hash: row.hash,
    exposure: row.body.exposure,
  });

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof EngineInputError) {
      return deny(reply, 400, "bad_request", err.message);
    }
    request.log.error({ err }, "request failed");
    return deny(reply, 500, "internal", "Something went wrong; try again");
  });

  app.get("/health", async () => ({ ok: true, service: "stratum-api" }));

  app.get("/v1/meta", async () => ({
    product: "Stratum",
    network: deps.network,
    model: ENGINE_MODEL,
    assumptions: ENGINE_ASSUMPTIONS,
    universe: deps.universe,
    referenceUsd: REFERENCE_USD,
    custodianMinTokens: CUSTODIAN_MIN_TOKENS,
    treasuryMinSharePct: TREASURY_MIN_SHARE_PCT,
    defaults: DEFAULTS,
    ranges: {
      shock: { min: 0.01, max: 0.95 },
      alpha: { min: 0, max: 1, grid: ALPHA_GRID },
      liquidityWithdrawal: { min: 0, max: 0.9 },
      rounds: ROUND_LIMIT,
    },
    panicLevels: PANIC_LEVELS,
    presets: PRESETS,
    matrixShocks: MATRIX_SHOCKS,
    incidentRules: INCIDENT_RULES,
    snapshotHours: deps.snapshotHours,
    sources: deps.sources,
    limits: {
      simulations: `${LIMITS.simulations.max} per ${LIMITS.simulations.windowMs / 60_000} min per client`,
      reports: `${LIMITS.reports.max} per ${LIMITS.reports.windowMs / 60_000} min per client`,
    },
  }));

  app.get("/v1/snapshots", async () => {
    const rows = await deps.store.listSnapshots(20);
    return rows.map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      model: r.model,
      hash: r.hash,
      coverage: r.coverage,
    }));
  });

  app.get("/v1/snapshots/latest", async (_request, reply) => {
    const row = await deps.store.latestSnapshot();
    if (!row) return deny(reply, 404, "no_snapshot", "The first snapshot is still being collected");
    return snapshotView(row);
  });

  app.get("/v1/snapshots/:id", async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    const row = params.success ? await deps.store.getSnapshot(params.data.id) : null;
    if (!row) return deny(reply, 404, "not_found", "Snapshot not found");
    return snapshotView(row);
  });

  const alertView = (a: AlertRow) => ({
    id: a.id,
    at: a.at,
    signature: a.signature,
    wallet: a.wallet,
    move: a.body.move,
    holds: a.body.wallet.holds,
    reason: a.body.wallet.reason,
    estimate: a.body.estimate,
    snapshot: a.body.snapshot,
    score: a.score,
    scoredAt: a.scored_at,
  });

  app.get("/v1/alerts", async (_request, reply) => {
    if (!deps.alerts) return deny(reply, 503, "watch_off", "The early warning is not running here");
    const [rows, scores] = await Promise.all([deps.alerts.listAlerts(50), deps.alerts.allScores()]);
    const status = deps.watcher?.status() ?? { snapshotId: null, wallets: [], lastTick: null };
    return {
      watching: {
        running: deps.watcher !== undefined,
        snapshotId: status.snapshotId,
        lastPass: status.lastTick,
        wallets: status.wallets,
      },
      rules: WARNING_RULES,
      scoreboard: scoreboard(scores),
      alerts: rows.map(alertView),
    };
  });

  app.get("/v1/alerts/:id", async (request, reply) => {
    if (!deps.alerts) return deny(reply, 503, "watch_off", "The early warning is not running here");
    const p = z.object({ id: z.uuid() }).safeParse(request.params);
    if (!p.success) return deny(reply, 404, "not_found", "Alert not found");
    const row = await deps.alerts.getAlert(p.data.id);
    if (!row) return deny(reply, 404, "not_found", "Alert not found");
    return alertView(row);
  });

  app.get("/v1/live", async (_request, reply) => {
    const row = await deps.store.latestSnapshot();
    if (!row) return deny(reply, 404, "no_snapshot", "The first snapshot is still being collected");
    if (!deps.live) return deny(reply, 503, "live_off", "Live prices are not tracked here");
    const view = snapshotView(row);
    return liveView(deps.live.readings(), view, REFERENCE_USD);
  });

  app.get("/v1/graph", async (request, reply) => {
    const q = SnapshotQuery.safeParse(request.query);
    if (!q.success) return deny(reply, 400, "bad_request", "Unknown snapshot id");
    const row = await snapshotFor(q.data.snapshot);
    if (!row) return deny(reply, 404, "not_found", "Snapshot not found");
    let graph = graphs.get(row.id);
    if (!graph) {
      graph = buildGraph(row.body.exposure);
      graphs.set(row.id, graph);
    }
    return { snapshotId: row.id, snapshotHash: row.hash, observedAt: row.created_at, ...graph };
  });

  app.post("/v1/simulations", async (request, reply) => {
    const body = SimulationBody.safeParse(request.body);
    if (!body.success) return deny(reply, 400, "bad_request", "Check the scenario settings");
    if (!simulationLimit(request.ip)) {
      return deny(reply, 429, "rate_limited", "Too many scenarios; try again in a few minutes");
    }
    const row = await snapshotFor(body.data.snapshotId);
    if (!row) return deny(reply, 404, "not_found", "Snapshot not found");
    // Runs in milliseconds on a stored snapshot, so the job completes within the request.
    return { status: "completed", simulation: simulate(asInput(row), body.data.params) };
  });

  app.get("/v1/matrix", async (request, reply) => {
    const q = MatrixQuery.safeParse(request.query);
    if (!q.success) return deny(reply, 400, "bad_request", "Check the matrix settings");
    const row = await snapshotFor(q.data.snapshot);
    if (!row) return deny(reply, 404, "not_found", "Snapshot not found");
    const params = {
      shock: q.data.shock,
      alpha: q.data.alpha,
      liquidityWithdrawal: q.data.w,
      custodians: q.data.custodians,
    };
    const key = `${row.id}:${params.shock}:${params.alpha}:${params.liquidityWithdrawal}:${params.custodians}`;
    let matrix = matrices.get(key);
    if (!matrix) {
      matrix = exposureMatrix(row.body.exposure, params);
      matrices.set(key, matrix);
    }
    return { snapshotId: row.id, snapshotHash: row.hash, observedAt: row.created_at, ...matrix };
  });

  app.get("/v1/research/validation", async (request, reply) => {
    const q = SnapshotQuery.safeParse(request.query);
    if (!q.success) return deny(reply, 400, "bad_request", "Unknown snapshot id");
    const row = await snapshotFor(q.data.snapshot);
    if (!row) return deny(reply, 404, "not_found", "Snapshot not found");
    return {
      snapshotId: row.id,
      snapshotHash: row.hash,
      observedAt: row.created_at,
      model: row.model,
      validation: row.validation,
    };
  });

  app.get("/v1/research/cases", async () => {
    const rows = await deps.store.listCases();
    return rows.map((r) => ({
      id: r.id,
      title: r.body.title,
      at: r.body.event.at,
      symbol: r.body.event.symbol,
      drop: r.body.event.drop,
      createdAt: r.created_at,
      hash: r.hash,
    }));
  });

  app.get("/v1/research/cases/:id", async (request, reply) => {
    const params = CaseParam.safeParse(request.params);
    const row = params.success ? await deps.store.getCase(params.data.id) : null;
    if (!row) return deny(reply, 404, "not_found", "Case not found");
    const snapshot = await deps.store.latestSnapshot();
    const inUniverse = snapshot?.body.exposure.holdings.some(
      (h) => h.mint === row.body.event.mint && h.status === "modeled",
    );
    // Today's holders and pools under the observed shock: a present-state scenario, dated as such.
    const scenario =
      snapshot && inUniverse
        ? simulate(asInput(snapshot), {
            origin: row.body.event.mint,
            shock: Math.min(0.95, Math.round(row.body.event.drop * 100) / 100),
            alpha: DEFAULTS.alpha,
            liquidityWithdrawal: DEFAULTS.liquidityWithdrawal,
            rounds: DEFAULTS.rounds,
            custodians: DEFAULTS.custodians,
          })
        : null;
    return {
      case: row.body,
      hash: row.hash,
      publishedAt: row.created_at,
      scenario:
        scenario && snapshot
          ? { snapshotObservedAt: snapshot.created_at, simulation: scenario }
          : null,
    };
  });

  app.post("/v1/reports", async (request, reply) => {
    const body = SimulationBody.required({ snapshotId: true }).safeParse(request.body);
    if (!body.success) return deny(reply, 400, "bad_request", "Check the scenario settings");
    if (!reportLimit(request.ip)) {
      return deny(reply, 429, "rate_limited", "Too many reports; try again in a few minutes");
    }
    const row = await deps.store.getSnapshot(body.data.snapshotId);
    if (!row) return deny(reply, 404, "not_found", "Snapshot not found");
    const sim = simulate(asInput(row), body.data.params);
    const report = await deps.store.insertReport({
      snapshotId: row.id,
      params: body.data.params,
      resultHash: sim.hash,
      summary: reportSummary(sim),
    });
    return reply.status(201).send({ id: report.id, resultHash: report.result_hash });
  });

  const loadReport = async (id: string) => {
    const report = await deps.store.getReport(id);
    if (!report) return null;
    const snapshot = await deps.store.getSnapshot(report.snapshot_id);
    if (!snapshot) return null;
    // Re-run, never replay: the stored hash must match what the engine computes today.
    const simulation = simulate(asInput(snapshot), report.params);
    return { report, snapshot, simulation };
  };

  app.get("/v1/reports/:id", async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    const found = params.success ? await loadReport(params.data.id) : null;
    if (!found) return deny(reply, 404, "not_found", "Report not found");
    const { report, snapshot, simulation } = found;
    return {
      id: report.id,
      createdAt: report.created_at,
      params: report.params,
      resultHash: report.result_hash,
      reproduced: simulation.hash === report.result_hash,
      snapshot: {
        id: snapshot.id,
        hash: snapshot.hash,
        observedAt: snapshot.created_at,
        coverage: snapshot.coverage,
      },
      simulation,
      assumptions: ENGINE_ASSUMPTIONS,
      sources: deps.sources,
      manifestHash: sha256({
        params: report.params,
        snapshot: snapshot.hash,
        result: report.result_hash,
      }),
    };
  });

  app.get("/v1/reports/:id/export.md", async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    const found = params.success ? await loadReport(params.data.id) : null;
    if (!found) return deny(reply, 404, "not_found", "Report not found");
    return reply
      .type("text/markdown; charset=utf-8")
      .header("content-disposition", `attachment; filename="stratum-report-${found.report.id}.md"`)
      .send(
        reportMarkdown(
          { id: found.report.id, createdAt: found.report.created_at },
          found.snapshot,
          found.simulation,
        ),
      );
  });

  return app;
}
