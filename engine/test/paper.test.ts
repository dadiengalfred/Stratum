import { describe, expect, it } from "vitest";
import type { EngineAsset } from "../src/engine.ts";
import { canonicalJson, sha256 } from "../src/hash.ts";
import {
  type Balance,
  type LedgerEntry,
  PAPER_USDC,
  PaperError,
  reconcile,
  simulateFill,
} from "../src/paper.ts";
import { comparePlans } from "../src/plans.ts";

const assets: EngineAsset[] = [
  {
    mint: "A",
    symbol: "AAA",
    priceUsd: 1,
    liquidityUsd: 10_000_000,
    exchangeDepthUsd: 0,
    userTokens: 1_000,
    holders: [],
  },
  {
    mint: "B",
    symbol: "BBB",
    priceUsd: 2,
    liquidityUsd: 5_000_000,
    exchangeDepthUsd: 0,
    userTokens: 500,
    holders: [],
  },
];
const balances: Balance[] = [
  { mint: "A", symbol: "AAA", decimals: 6, raw: 1_000_000_000n },
  { mint: "B", symbol: "BBB", decimals: 9, raw: 500_000_000_000n },
];
const report = comparePlans(assets, { origin: "A", shock: 0.3, liquidityWithdrawal: 0 });
const byId = (id: string) => {
  const c = report.candidates.find((x) => x.id === id);
  if (!c) throw new Error(`missing ${id}`);
  return c;
};

describe("simulateFill", () => {
  it("debits exact raw fractions and credits floored USDC", () => {
    const fill = simulateFill(assets, balances, byId("exit-A-0.25"));
    const [leg] = fill.legs;
    expect(leg?.soldRaw).toBe("250000000");
    expect(leg?.soldAmount).toBe("250");
    expect(fill.entries[0]).toMatchObject({ mint: "A", kind: "debit", deltaRaw: -250_000_000n });
    const credit = fill.entries[1];
    expect(credit).toMatchObject({ mint: PAPER_USDC.mint, kind: "credit" });
    expect(credit?.deltaRaw).toBe(BigInt(Math.floor((leg?.proceedsUsd ?? 0) * 1e6)));
    // Fee sits inside the proceeds: cost covers it, nothing else is charged.
    expect(fill.costUsd).toBeCloseTo((leg?.markUsd ?? 0) - (leg?.proceedsUsd ?? 0), 9);
    expect(leg?.feeUsd).toBeCloseTo(250 * 0.003, 6);
    expect(fill.entries).toHaveLength(2);
  });

  it("reconciles a two-leg plan: every balance equals opening plus its entries", () => {
    // B is untouched by an A shock, so the planner never proposes it; build the plan directly.
    const leg = (mint: string, symbol: string) => ({
      mint,
      symbol,
      fraction: 0.25,
      tokens: 0,
      markUsd: 0,
      proceedsUsd: 0,
      slippageBps: 0,
    });
    const pair = { ...byId("exit-A-0.25"), id: "pair", legs: [leg("A", "AAA"), leg("B", "BBB")] };
    const fill = simulateFill(assets, balances, pair);
    const opening: LedgerEntry[] = balances.map((b) => ({
      ...b,
      kind: "opening",
      deltaRaw: b.raw,
    }));
    const final = reconcile([...opening, ...fill.entries]);
    expect(final.find((b) => b.mint === "A")?.raw).toBe(750_000_000n);
    expect(final.find((b) => b.mint === "B")?.raw).toBe(375_000_000_000n);
    const usdc = final.find((b) => b.mint === PAPER_USDC.mint)?.raw ?? 0n;
    const credited = fill.legs.reduce((s, l) => s + BigInt(l.proceedsRaw), 0n);
    expect(usdc).toBe(credited);
  });

  it("refuses hold, rejected plans and sales beyond the balance", () => {
    expect(() => simulateFill(assets, balances, byId("hold"))).toThrow(PaperError);
    const rejected = { ...byId("exit-A-0.1"), rejected: ["too big"] };
    expect(() => simulateFill(assets, balances, rejected)).toThrow(/rejected/);
    const empty: Balance[] = [{ mint: "A", symbol: "AAA", decimals: 6, raw: 0n }];
    expect(() => simulateFill(assets, empty, byId("exit-A-0.5"))).toThrow(PaperError);
  });

  it("reconcile rejects a negative balance", () => {
    expect(() =>
      reconcile([{ mint: "A", symbol: "AAA", decimals: 6, kind: "debit", deltaRaw: -1n }]),
    ).toThrow(/negative/);
  });
});

describe("hash", () => {
  it("is independent of key order and handles bigint", () => {
    expect(canonicalJson({ b: 1, a: { d: 2n, c: [3] } })).toBe('{"a":{"c":[3],"d":"2"},"b":1}');
    expect(sha256({ x: 1, y: 2 })).toBe(sha256({ y: 2, x: 1 }));
    expect(sha256({ x: 1 })).not.toBe(sha256({ x: 2 }));
  });
});
