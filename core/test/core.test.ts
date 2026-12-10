import { describe, expect, it } from "vitest";
import {
  applyCustodianRule,
  buildGraph,
  exposureMatrix,
  likelyCustodians,
  likelyTreasuries,
  type SimulationParams,
  simulate,
  validate,
} from "../src/index.ts";
import { fixtureExposure, snapshot } from "./fixture.ts";

const params: SimulationParams = {
  origin: "a",
  shock: 0.3,
  alpha: 0.3,
  liquidityWithdrawal: 0.25,
  rounds: 5,
  custodians: "exclude",
};

describe("custodian and treasury rules", () => {
  it("finds the wallet in four tokens' top holders and the wallet with 10%+ of one supply", () => {
    const e = fixtureExposure();
    expect(likelyCustodians(e)).toEqual(["cust"]);
    expect(likelyTreasuries(e).map((t) => [t.owner, t.mint])).toEqual([["treas", "a"]]);
  });

  it("holds them back on exclude and leaves the observation untouched on include", () => {
    const e = fixtureExposure();
    const held = applyCustodianRule(e, "exclude");
    const kinds = (x: typeof e) =>
      x.holdings.flatMap((h) => h.holders.map((w) => `${h.mint}:${w.owner}:${w.kind}`));
    expect(kinds(held)).toContain("a:cust:unknown");
    expect(kinds(held)).toContain("a:treas:unknown");
    expect(kinds(held)).toContain("a:shared:wallet");
    expect(held.links.flatMap((l) => l.sharedWallets.map((w) => w.owner))).not.toContain("cust");
    expect(applyCustodianRule(e, "include")).toBe(e);
  });
});

describe("simulate", () => {
  it("is deterministic and hashes the snapshot, settings and rounds", () => {
    const one = simulate(snapshot(), params);
    const two = simulate(snapshot(), params);
    expect(one.hash).toBe(two.hash);
    expect(simulate(snapshot(), { ...params, alpha: 0.6 }).hash).not.toBe(one.hash);
    expect(simulate({ ...snapshot(), hash: "other" }, params).hash).not.toBe(one.hash);
  });

  it("baseline sells nothing; the shared wallet carries the fall from a to b", () => {
    const s = simulate(snapshot(), params);
    expect(s.baseline.every((b) => b.soldUsd === 0)).toBe(true);
    expect(s.baseline.find((b) => b.mint === "b")?.drawdown).toBe(0);
    expect(s.impacts.find((i) => i.mint === "b")?.drawdown).toBeGreaterThan(0);
    expect(s.basket.endUsd).toBeLessThan(s.basket.baselineEndUsd);
    expect(s.rounds.length).toBeLessThanOrEqual(params.rounds + 1);
  });

  it("letting custodians and treasuries sell never makes things better", () => {
    const held = simulate(snapshot(), params);
    const free = simulate(snapshot(), { ...params, custodians: "include" });
    expect(free.basket.endUsd).toBeLessThanOrEqual(held.basket.endUsd);
  });
});

describe("exposureMatrix", () => {
  const m = exposureMatrix(fixtureExposure(), {
    shock: 0.3,
    alpha: 0.3,
    liquidityWithdrawal: 0.25,
    custodians: "exclude",
  });
  const at = (grid: (number | null)[][], row: string, col: string) => {
    const i = m.assets.findIndex((a) => a.mint === row);
    const j = m.assets.findIndex((a) => a.mint === col);
    return grid[i]?.[j];
  };

  it("leaves the diagonal empty", () => {
    for (const a of m.assets) expect(at(m.modeledDrawdown, a.mint, a.mint)).toBeNull();
  });

  it("measures overlap as a share of the column token, so it is directional", () => {
    expect(at(m.overlapPct, "a", "b")).toBe(4);
    expect(at(m.overlapPct, "b", "a")).toBe(3);
    expect(at(m.sharedOwners, "a", "b")).toBe(1);
    expect(at(m.sharedOwners, "c", "d")).toBe(0);
  });
});

describe("buildGraph", () => {
  it("draws the same graph for the same snapshot, whatever the holder order", () => {
    const e = fixtureExposure();
    const reversed = {
      ...e,
      holdings: e.holdings.map((h) => ({ ...h, holders: [...h.holders].reverse() })),
    };
    expect(buildGraph(reversed)).toEqual(buildGraph(e));
  });

  it("always keeps shared owners and flags the rules", () => {
    const g = buildGraph(fixtureExposure(), { ownersPerAsset: 0, poolsPerAsset: 0 });
    const owners = g.nodes.filter((n) => n.type === "owner");
    expect(owners.map((n) => n.id).sort()).toEqual(["cust", "shared"]);
    expect(owners.find((n) => n.id === "cust")).toMatchObject({ custodian: true, assets: 4 });
    const treas = buildGraph(fixtureExposure()).nodes.find((n) => n.id === "treas");
    expect(treas).toMatchObject({ type: "owner", treasury: true });
  });

  it("respects the node cap", () => {
    expect(buildGraph(fixtureExposure(), { maxNodes: 6 }).nodes.length).toBeLessThanOrEqual(6);
  });
});

describe("validate", () => {
  it("passes every engine check and compares the model with quotes", async () => {
    const v = await validate(snapshot(), async (asset, sizeUsd) =>
      asset.mint === "d" ? null : { outUsd: sizeUsd, route: "Test" },
    );
    expect(v.checks.every((c) => c.passed)).toBe(true);
    expect(v.quotes.missing).toBe(3);
    expect(v.quotes.compared).toBe(9);
    // Selling into a pool always returns less than the size: the model is below a flat quote.
    expect(
      v.quotes.rows
        .filter((r) => r.relativeError !== null)
        .every((r) => (r.relativeError ?? 0) < 0),
    ).toBe(true);
    expect(v.predictive.status).toBe("not evaluated");
    expect(v.sensitivity.rows).toHaveLength(4);
  });
});
