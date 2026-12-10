import type { Candle } from "@repo/providers";
import { describe, expect, it } from "vitest";
import { comovement, hourlyReturns, type PairLink } from "../src/comovement.ts";
import type { Series } from "../src/incident.ts";

const T0 = 1_764_000_000 - (1_764_000_000 % 3600);
const HOURS = 600;

/** Seeded normal draws, so every run sees the same prices. */
function normals(seed: number) {
  let a = seed >>> 0;
  const u = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) + 1) / 4294967297;
  };
  return () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
}

function toSeries(id: string, returns: number[], skip: Set<number> = new Set()): Series {
  let price = 1;
  const candles: Candle[] = [];
  returns.forEach((r, i) => {
    price *= Math.exp(r);
    if (skip.has(i)) return;
    candles.push({
      t: T0 + i * 3600,
      open: price,
      high: price,
      low: price,
      close: price,
      volumeUsd: 1,
    });
  });
  return {
    mint: id,
    symbol: id.toUpperCase(),
    pool: `pool-${id}`,
    poolName: `${id} / SOL`,
    candles,
  };
}

const IDS = ["a", "b", "c", "d", "e", "f", "g", "h"];
const LINKS: PairLink[] = [
  { a: "a", b: "b", sharedWallets: 3 },
  { a: "c", b: "d", sharedWallets: 1 },
];

/** Every token follows SOL; linked pairs also share a factor of their own when `shared` > 0. */
function world(shared: number, seed = 7) {
  const z = normals(seed);
  const market = Array.from({ length: HOURS }, () => 0.01 * z());
  const pairFactor = [0, 1].map(() => Array.from({ length: HOURS }, () => 0.01 * z()));
  const tokens = IDS.map((id, k) =>
    toSeries(
      id,
      market.map((m, t) => {
        const own = k < 2 ? pairFactor[0]?.[t] : k < 4 ? pairFactor[1]?.[t] : 0;
        return 1.2 * m + shared * (own ?? 0) + 0.01 * z();
      }),
    ),
  );
  return { tokens, sol: toSeries("sol", market) };
}

describe("co-movement of tokens that share holders", () => {
  it("finds the effect when linked pairs share a move of their own", () => {
    const { tokens, sol } = world(1);
    const c = comovement(tokens, sol, LINKS, "2025-12-10T00:00:00Z");
    expect(c.status).toBe("tested");
    expect(c.test.exact).toBe(true);
    expect(c.test.permutations).toBe(40_320);
    expect(c.linked.pairs).toBe(2);
    expect(c.unlinked.pairs).toBe(26);
    expect(c.linked.residual ?? 0).toBeGreaterThan(0.3);
    expect(Math.abs(c.unlinked.residual ?? 1)).toBeLessThan(0.1);
    expect(c.test.pValue ?? 1).toBeLessThan(0.05);
    expect(c.finding).toContain("unlikely explanation");
  });

  it("credits the market, not shared holders, when only SOL moves the tokens together", () => {
    const { tokens, sol } = world(0);
    const c = comovement(tokens, sol, LINKS, "2025-12-10T00:00:00Z");
    // Raw prices move together strongly for every pair; removing SOL's move removes that.
    expect(c.unlinked.raw ?? 0).toBeGreaterThan(0.5);
    expect(Math.abs(c.linked.residual ?? 1)).toBeLessThan(0.15);
    expect(c.test.pValue ?? 0).toBeGreaterThan(0.05);
    expect(c.finding).not.toContain("unlikely explanation");
    for (const t of c.tokens) expect(t.beta ?? 0).toBeCloseTo(1.2, 0);
  });

  it("says it cannot test when no pair shares a holder", () => {
    const { tokens, sol } = world(1);
    const c = comovement(tokens, sol, [], "2025-12-10T00:00:00Z");
    expect(c.status).toBe("untestable");
    expect(c.test.pValue).toBeNull();
    expect(c.reason).toContain("No pair");
  });

  it("only measures returns between consecutive hourly candles", () => {
    const s = toSeries("x", [0, 0.1, 0.1, 0.1, 0.1], new Set([2]));
    const r = hourlyReturns(s);
    // Hour 2 is missing, so there is no return at 2 (no candle) or 3 (its previous hour is gone).
    expect([...r.keys()].map((t) => (t - T0) / 3600)).toEqual([1, 4]);
    expect(r.get(T0 + 3600)).toBeCloseTo(0.1);
  });
});
