import { ENGINE_MODEL, WSOL_MINT } from "@keel/core";
import {
  type AlertBody,
  type AlertScore,
  referencePortfolio,
  type SnapshotBody,
  snapshotBody,
  snapshotCoverage,
  snapshotHash,
  type TxBalances,
} from "@stratum/core";
import pino from "pino";
import { describe, expect, it } from "vitest";
import { fixtureExposure } from "../../core/test/fixture.ts";
import { buildApp } from "../src/app.ts";
import type { LiveReading } from "../src/live.ts";
import type { AlertRow, AlertStoreLike, SnapshotRow } from "../src/store.ts";
import { Watcher } from "../src/watch.ts";

const universe = ["a", "b", "c", "d"].map((m) => ({
  mint: m,
  symbol: m.toUpperCase(),
  decimals: 0,
}));

function snapshotRow(): SnapshotRow {
  const exposure = fixtureExposure();
  const body: SnapshotBody = snapshotBody(
    universe,
    referencePortfolio(universe, [], [], exposure.observedAt),
    exposure,
  );
  return {
    id: "11111111-1111-4111-8111-111111111111",
    created_at: "2026-12-10T00:00:00.000Z",
    model: ENGINE_MODEL,
    hash: snapshotHash(body),
    body,
    coverage: snapshotCoverage(exposure),
    validation: null,
  };
}

class MemoryAlerts implements AlertStoreLike {
  rows: AlertRow[] = [];
  async insertAlert(a: {
    at: string;
    signature: string;
    mint: string;
    wallet: string;
    body: AlertBody;
  }) {
    if (this.rows.some((r) => r.signature === a.signature && r.mint === a.mint)) return null;
    const row: AlertRow = {
      id: `00000000-0000-4000-8000-${String(this.rows.length).padStart(12, "0")}`,
      created_at: a.at,
      score: null,
      scored_at: null,
      ...a,
    };
    this.rows.push(row);
    return row;
  }
  async listAlerts() {
    return [...this.rows].reverse();
  }
  async getAlert(id: string) {
    return this.rows.find((r) => r.id === id) ?? null;
  }
  async dueForScoring(before: string) {
    return this.rows.filter((r) => r.score === null && r.at <= before);
  }
  async setAlertScore(id: string, score: AlertScore) {
    const r = this.rows.find((x) => x.id === id);
    if (r) r.score = score;
  }
  async allScores() {
    return this.rows.map((r) => r.score);
  }
}

const T = Date.parse("2026-12-10T10:00:00.000Z");

/** "shared" (holds a and b) sells 10,000 a for 60 SOL. */
const sale: TxBalances = {
  signature: "sale",
  blockTime: T / 1000,
  failed: false,
  feePayer: "shared",
  fee: 5000,
  accountKeys: ["shared"],
  preBalances: [1e9],
  postBalances: [1e9 - 5000 + 60e9],
  preTokenBalances: [
    { accountIndex: 1, mint: "a", owner: "shared", amountRaw: "30000", decimals: 0 },
  ],
  postTokenBalances: [
    { accountIndex: 1, mint: "a", owner: "shared", amountRaw: "20000", decimals: 0 },
  ],
};

const reading = (t: number, prices: Record<string, number>): LiveReading => ({
  fetchedAt: new Date(t).toISOString(),
  endpoint: "test",
  prices: Object.entries(prices).map(([mint, priceUsd]) => ({
    mint,
    priceUsd,
    volume24hUsd: null,
  })),
});

function setup() {
  const alerts = new MemoryAlerts();
  const history = new Map<string, string[]>();
  const calls: { address: string; until?: string }[] = [];
  let now = T - 60_000;
  const readings: LiveReading[] = [
    reading(T, { a: 1, b: 1, c: 1, d: 1, [WSOL_MINT]: 100 }),
    reading(T + 3_600_000, { a: 0.9, b: 0.9, c: 1, d: 1, [WSOL_MINT]: 100 }),
  ];
  const watcher = new Watcher({
    rpc: {
      signatures: async (address, until) => {
        calls.push({ address, until });
        const list = history.get(address) ?? [];
        const stop = until ? list.indexOf(until) : -1;
        return (stop >= 0 ? list.slice(0, stop) : list).map((signature) => ({
          signature,
          failed: false,
        }));
      },
      transaction: async (sig) => (sig === "sale" ? sale : null),
    },
    alerts,
    latestSnapshot: async () => snapshotRow(),
    readings: () => readings,
    alpha: 0.3,
    logger: pino({ level: "silent" }),
    now: () => now,
  });
  return {
    alerts,
    watcher,
    calls,
    push: (address: string, sig: string) =>
      history.set(address, [sig, ...(history.get(address) ?? [])]),
    at: (t: number) => {
      now = t;
    },
  };
}

describe("early warning watcher", () => {
  it("starts from each wallet's newest transaction, then alerts on a new sale", async () => {
    const s = setup();
    s.push("shared", "old");
    await s.watcher.tick();
    expect(s.alerts.rows).toHaveLength(0);
    s.push("shared", "sale");
    const r = await s.watcher.tick();
    expect(r.alerts).toBe(1);
    expect(s.calls.filter((c) => c.address === "shared").at(-1)?.until).toBe("old");
    const body = s.alerts.rows[0]?.body;
    expect(body?.move).toMatchObject({ kind: "sold", mint: "a", valueUsd: 10_000 });
    expect(body?.estimate.stillHolds.map((h) => h.mint)).toEqual(["b"]);
    expect(body?.pricesAtMove).not.toBeNull();
    // Re-reading the same transaction never raises a second alert.
    await s.watcher.tick();
    expect(s.alerts.rows).toHaveLength(1);
  });

  it("scores an alert once its hour of prices has passed", async () => {
    const s = setup();
    await s.watcher.tick();
    s.push("shared", "sale");
    await s.watcher.tick();
    s.at(T + 30 * 60_000);
    expect(await s.watcher.scoreDue()).toBe(0);
    s.at(T + 61 * 60_000);
    expect(await s.watcher.scoreDue()).toBe(1);
    const score = s.alerts.rows[0]?.score;
    expect(score?.status).toBe("scored");
    expect(score?.linked[0]).toMatchObject({ mint: "b" });
    expect(score?.gap).toBeCloseTo(-0.1);
  });

  it("serves alerts, the watch list and the running score", async () => {
    const s = setup();
    await s.watcher.tick();
    s.push("shared", "sale");
    await s.watcher.tick();
    const store = {
      latestSnapshot: async () => snapshotRow(),
    } as unknown as Parameters<typeof buildApp>[0]["store"];
    const app = await buildApp({
      logger: pino({ level: "silent" }),
      corsOrigins: [],
      store,
      universe,
      sources: [],
      network: "test",
      snapshotHours: 6,
      alerts: s.alerts,
      watcher: s.watcher,
    });
    const res = await app.inject({ url: "/v1/alerts" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.watching.wallets[0].owner).toBe("shared");
    expect(body.alerts[0].move.symbol).toBe("A");
    expect(body.scoreboard.alerts).toBe(1);
    const one = await app.inject({ url: `/v1/alerts/${body.alerts[0].id}` });
    expect(one.json().id).toBe(body.alerts[0].id);
    expect((await app.inject({ url: "/v1/alerts/nope" })).statusCode).toBe(404);
  });
});
