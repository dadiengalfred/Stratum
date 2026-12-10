import { ENGINE_MODEL } from "@keel/core";
import {
  type CaseStudy,
  referencePortfolio,
  type SimulationParams,
  type SnapshotBody,
  snapshotBody,
  snapshotCoverage,
  snapshotHash,
} from "@stratum/core";
import pino from "pino";
import { describe, expect, it } from "vitest";
import { fixtureExposure } from "../../core/test/fixture.ts";
import { buildApp } from "../src/app.ts";
import { LiveTracker } from "../src/live.ts";
import type { CaseRow, ReportRow, SnapshotRow, StratumStoreLike } from "../src/store.ts";

const SNAPSHOT_ID = "11111111-1111-4111-8111-111111111111";
const universe = ["a", "b", "c", "d"].map((m) => ({
  mint: m,
  symbol: m.toUpperCase(),
  decimals: 0,
}));

function snapshotRow(): SnapshotRow {
  const exposure = fixtureExposure();
  const portfolio = referencePortfolio(universe, [], [], exposure.observedAt);
  const body: SnapshotBody = snapshotBody(universe, portfolio, exposure);
  return {
    id: SNAPSHOT_ID,
    created_at: "2026-12-10T00:00:00.000Z",
    model: ENGINE_MODEL,
    hash: snapshotHash(body),
    body,
    coverage: snapshotCoverage(exposure),
    validation: null,
  };
}

class MemoryStore implements StratumStoreLike {
  snapshots: SnapshotRow[] = [];
  reports: ReportRow[] = [];
  cases: CaseRow[] = [];
  async insertSnapshot(): Promise<SnapshotRow> {
    throw new Error("not used");
  }
  async setValidation(): Promise<void> {}
  async latestSnapshot() {
    return this.snapshots.at(-1) ?? null;
  }
  async getSnapshot(id: string) {
    return this.snapshots.find((s) => s.id === id) ?? null;
  }
  async listSnapshots() {
    return this.snapshots;
  }
  async insertReport(r: {
    snapshotId: string;
    params: SimulationParams;
    resultHash: string;
    summary: Record<string, unknown>;
  }) {
    const row: ReportRow = {
      id: `22222222-2222-4222-8222-${String(this.reports.length).padStart(12, "0")}`,
      created_at: "2026-12-10T01:00:00.000Z",
      snapshot_id: r.snapshotId,
      params: r.params,
      result_hash: r.resultHash,
      summary: r.summary,
    };
    this.reports.push(row);
    return row;
  }
  async getReport(id: string) {
    return this.reports.find((r) => r.id === id) ?? null;
  }
  async saveCase(c: { body: CaseStudy; hash: string }) {
    this.cases.push({ id: c.body.id, created_at: "2026-12-10T02:00:00.000Z", ...c });
  }
  async listCases() {
    return this.cases;
  }
  async getCase(id: string) {
    return this.cases.find((c) => c.id === id) ?? null;
  }
}

async function setup(withSnapshot = true, live?: LiveTracker) {
  const store = new MemoryStore();
  if (withSnapshot) store.snapshots.push(snapshotRow());
  const app = await buildApp({
    live,
    logger: pino({ level: "silent" }),
    corsOrigins: ["http://localhost:3200"],
    store,
    universe,
    sources: [],
    network: "Solana test",
    snapshotHours: 6,
  });
  return { app, store };
}

const params = {
  origin: "a".repeat(32),
  shock: 0.3,
  alpha: 0.3,
  liquidityWithdrawal: 0.25,
  rounds: 5,
};

describe("snapshots", () => {
  it("serves every scenario setting the dashboard needs, inside the accepted ranges", async () => {
    const { app } = await setup();
    const meta = (await app.inject({ url: "/v1/meta" })).json();
    expect(meta.panicLevels.at(-1).upTo).toBe(1);
    expect(meta.presets.length).toBeGreaterThan(0);
    for (const p of meta.presets) {
      expect(p.shock).toBeGreaterThanOrEqual(meta.ranges.shock.min);
      expect(p.shock).toBeLessThanOrEqual(meta.ranges.shock.max);
      expect(p.liquidityWithdrawal).toBeLessThanOrEqual(meta.ranges.liquidityWithdrawal.max);
    }
    expect(meta.matrixShocks).toContain(meta.defaults.shock);
  });

  it("says so while the first snapshot is being collected", async () => {
    const { app } = await setup(false);
    const res = await app.inject({ url: "/v1/snapshots/latest" });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: "no_snapshot" });
  });

  it("serves the latest snapshot with both disclosed rules", async () => {
    const { app } = await setup();
    const res = await app.inject({ url: "/v1/snapshots/latest" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.custodians).toEqual(["cust"]);
    expect(body.treasuries).toMatchObject([{ owner: "treas", mint: "a", sharePct: 20 }]);
    expect(body.assets).toHaveLength(4);
  });
});

describe("simulations", () => {
  it("rejects settings outside the documented ranges", async () => {
    const { app } = await setup();
    const res = await app.inject({
      method: "POST",
      url: "/v1/simulations",
      payload: { params: { ...params, shock: 2 } },
    });
    expect(res.statusCode).toBe(400);
  });

  it("rejects an origin that is not in the snapshot", async () => {
    const { app } = await setup();
    const res = await app.inject({ method: "POST", url: "/v1/simulations", payload: { params } });
    expect(res.statusCode).toBe(400);
  });
});

describe("reports", () => {
  it("creates a report that reproduces and exports, and 404s on unknown ids", async () => {
    const { app, store } = await setup();
    // POST requires real 32-44 character mints; the fixture's are short, so seed the store directly.
    const row = await store.insertReport({
      snapshotId: SNAPSHOT_ID,
      params: { ...params, origin: "a", custodians: "exclude" },
      resultHash: "",
      summary: {},
    });
    const first = await app.inject({ url: `/v1/reports/${row.id}` });
    expect(first.statusCode).toBe(200);
    // Stored with an empty hash, so the re-run must not claim to reproduce it.
    expect(first.json().reproduced).toBe(false);
    row.result_hash = first.json().simulation.hash;
    const second = await app.inject({ url: `/v1/reports/${row.id}` });
    expect(second.json().reproduced).toBe(true);

    const md = await app.inject({ url: `/v1/reports/${row.id}/export.md` });
    expect(md.headers["content-type"]).toContain("text/markdown");
    expect(md.body).toContain(row.result_hash);
    expect(md.body).toContain("not a forecast");

    const missing = await app.inject({ url: "/v1/reports/33333333-3333-4333-8333-333333333333" });
    expect(missing.statusCode).toBe(404);
  });
});

describe("matrix", () => {
  it("returns three grids with definitions and honours the custodian setting", async () => {
    const { app } = await setup();
    const held = (await app.inject({ url: "/v1/matrix" })).json();
    const free = (await app.inject({ url: "/v1/matrix?custodians=include" })).json();
    expect(Object.keys(held.definitions).sort()).toEqual([
      "modeledDrawdown",
      "overlapPct",
      "sharedOwners",
    ]);
    // The custodian is a shared wallet of every pair, so including it adds owners.
    expect(free.sharedOwners[2][3]).toBeGreaterThan(held.sharedOwners[2][3]);
  });

  it("serves live prices against the snapshot, or says live tracking is off", async () => {
    const off = await setup();
    expect((await off.app.inject({ url: "/v1/live" })).statusCode).toBe(503);

    const tracker = new LiveTracker(
      async (mints) => ({
        fetchedAt: "2026-12-10T01:00:00.000Z",
        endpoint: "onchain/networks/solana/tokens/multi",
        prices: mints.map((mint) => ({ mint, priceUsd: 1, volume24hUsd: null })),
      }),
      universe,
    );
    await tracker.tick();
    const { app } = await setup(true, tracker);
    const res = await app.inject({ url: "/v1/live" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.snapshot.id).toBe(SNAPSHOT_ID);
    expect(body.points).toHaveLength(1);
    expect(body.tokens).toHaveLength(universe.length);
  });
});
