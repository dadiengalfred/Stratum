import { describe, expect, it } from "vitest";
import type { EngineAsset } from "../src/engine.ts";
import { comparePlans, DEFAULT_POLICY } from "../src/plans.ts";

const assets: EngineAsset[] = [
  {
    mint: "A",
    symbol: "AAA",
    priceUsd: 1,
    liquidityUsd: 2_000_000,
    exchangeDepthUsd: 0,
    userTokens: 20_000,
    holders: [{ owner: "w", tokens: 300_000 }],
  },
  {
    mint: "B",
    symbol: "BBB",
    priceUsd: 2,
    liquidityUsd: 40_000,
    exchangeDepthUsd: 0,
    userTokens: 10_000,
    holders: [{ owner: "w", tokens: 6_000 }],
  },
];
const grid = { origin: "A", shock: 0.4, liquidityWithdrawal: 0.25 };

describe("comparePlans", () => {
  const report = comparePlans(assets, grid);

  it("always includes hold and evaluates every candidate on the same grid", () => {
    expect(report.candidates[0]).toMatchObject({ id: "hold", kind: "hold", rejected: [] });
    expect(report.scenarios).toBe(8);
    expect(report.startMarkUsd).toBeCloseTo(40_000, 6);
    // 2 exposed assets × 3 fractions + 1 pair.
    expect(report.candidates).toHaveLength(1 + 6 + 1);
  });

  it("counts cost once: mark given up minus proceeds", () => {
    for (const c of report.candidates) {
      expect(c.costUsd).toBeCloseTo(c.turnoverUsd - c.proceedsUsd, 6);
      expect(c.costUsd).toBeGreaterThanOrEqual(0);
      expect(c.worstValueUsd).toBeLessThanOrEqual(c.bestValueUsd);
    }
  });

  it("rejects sales that break the policy, with the reason", () => {
    const thin = report.candidates.find((c) => c.id === "exit-B-0.5");
    // Half of B is $10k into a $40k pool: far beyond 100 bps.
    expect(thin?.rejected.some((r) => r.includes("bps"))).toBe(true);
    expect(thin?.rank).toBeNull();
    const strict = comparePlans(assets, grid, { ...DEFAULT_POLICY, maxTurnoverUsd: 1 });
    const exits = strict.candidates.filter((c) => c.kind === "exit");
    expect(exits.every((c) => c.rejected.some((r) => r.startsWith("Turnover")))).toBe(true);
    expect(strict.candidates.find((c) => c.id === "hold")?.rank).toBe(1);
  });

  it("costs the user's own sale on DEX pools only, whatever the exchange depth", () => {
    const deepReport = comparePlans(
      assets.map((x) => ({ ...x, exchangeDepthUsd: 5_000_000 })),
      grid,
    );
    // Candidates depend on modeled stress, so compare a plan both runs contain.
    const shared = report.candidates.find(
      (c) => c.kind === "exit" && deepReport.candidates.some((d) => d.label === c.label),
    );
    const twin = deepReport.candidates.find((d) => d.label === shared?.label);
    expect(shared).toBeDefined();
    expect(twin?.legs.map((l) => l.proceedsUsd)).toEqual(shared?.legs.map((l) => l.proceedsUsd));
  });

  it("respects an allow-list", () => {
    const r = comparePlans(assets, grid, { ...DEFAULT_POLICY, allowedMints: ["A"] });
    const b = r.candidates.filter((c) => c.legs.some((l) => l.mint === "B"));
    expect(b.every((c) => c.rejected.some((x) => x.includes("allowed list")))).toBe(true);
  });

  it("ranks accepted plans by worst-case value", () => {
    const ranked = report.candidates
      .filter((c) => c.rank !== null)
      .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
    for (let i = 1; i < ranked.length; i++) {
      expect(ranked[i - 1]?.worstValueUsd).toBeGreaterThanOrEqual(ranked[i]?.worstValueUsd ?? 0);
    }
    const hold = report.candidates[0];
    for (const c of report.candidates) {
      expect(c.vsHoldWorstUsd).toBeCloseTo(c.worstValueUsd - (hold?.worstValueUsd ?? 0), 6);
    }
  });
});
