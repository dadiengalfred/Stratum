import { describe, expect, it } from "vitest";
import { type LiveReading, LiveTracker, liveView } from "../src/live.ts";

const universe = [
  { mint: "a", symbol: "A", decimals: 6 },
  { mint: "b", symbol: "B", decimals: 6 },
];
const reading = (t: string, a: number | null, b: number | null): LiveReading => ({
  fetchedAt: t,
  endpoint: "onchain/networks/solana/tokens/multi",
  prices: [
    { mint: "a", priceUsd: a, volume24hUsd: 10 },
    { mint: "b", priceUsd: b, volume24hUsd: null },
  ],
});
const snapshot = {
  id: "s",
  hash: "h",
  createdAt: "2026-12-10T00:00:00.000Z",
  assets: [
    { mint: "a", symbol: "A", priceUsd: 2 },
    { mint: "b", symbol: "B", priceUsd: 10 },
  ],
};

describe("live tracker", () => {
  it("keeps at most `capacity` readings and skips failed ones", async () => {
    let n = 0;
    const tracker = new LiveTracker(
      async () => {
        n++;
        if (n === 2) throw new Error("down");
        return reading(`t${n}`, 1, 1);
      },
      universe,
      2,
    );
    await tracker.tick();
    await expect(tracker.tick()).rejects.toThrow("down");
    await tracker.tick();
    await tracker.tick();
    expect(tracker.readings().map((r) => r.fetchedAt)).toEqual(["t3", "t4"]);
  });

  it("values the reference basket at live prices against the snapshot", () => {
    const view = liveView([reading("t1", 2, 10), reading("t2", 3, 5)], snapshot, 1000);
    expect(view.basket).toEqual({ startUsd: 2000, nowUsd: 1500 + 500 });
    expect(view.points.map((p) => p.basketUsd)).toEqual([2000, 2000]);
    expect(view.tokens.find((t) => t.mint === "a")?.change).toBeCloseTo(0.5);
    expect(view.tokens.find((t) => t.mint === "b")?.change).toBeCloseTo(-0.5);
    expect(view.provenance?.isFixture).toBe(false);
  });

  it("keeps a token at its snapshot price when a reading misses it", () => {
    const view = liveView([reading("t1", null, 20)], snapshot, 1000);
    expect(view.basket.nowUsd).toBe(1000 + 2000);
    expect(view.tokens.find((t) => t.mint === "a")?.change).toBeNull();
  });

  it("has no current value before the first reading", () => {
    const view = liveView([], snapshot, 1000);
    expect(view.basket.nowUsd).toBeNull();
    expect(view.observedAt).toBeNull();
    expect(view.points).toEqual([]);
  });
});
