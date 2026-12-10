import type { Candle, OnchainToken } from "@repo/providers";
import { describe, expect, it } from "vitest";
import { buildCase, chooseEvent, findEvents, type Series } from "../src/incident.ts";
import { referencePortfolio, snapshotBody, snapshotHash } from "../src/snapshot.ts";
import { fixtureExposure } from "./fixture.ts";

const T0 = 1_764_888_300; // 2025-12-04T22:45:00Z, a candle boundary
const flat = (start: number, n: number, price = 1): Candle[] =>
  Array.from({ length: n }, (_, i) => ({
    t: start + i * 900,
    open: price,
    high: price,
    low: price,
    close: price,
    volumeUsd: 1_000,
  }));

function series(mint: string, candles: Candle[]): Series {
  return {
    mint,
    symbol: mint.toUpperCase(),
    pool: `pool-${mint}`,
    poolName: `${mint} / SOL`,
    candles,
  };
}

/** Origin falls 18% then 12% in the next candle; other tokens move as given. */
function world(otherLow: number, solLow: number) {
  const origin = flat(T0 - 8 * 900, 20);
  const i = origin.findIndex((c) => c.t === T0);
  origin[i] = { t: T0, open: 1, high: 1, low: 0.82, close: 0.9, volumeUsd: 500_000 };
  origin[i + 1] = { t: T0 + 900, open: 0.9, high: 0.9, low: 0.75, close: 0.8, volumeUsd: 200_000 };
  const other = flat(T0 - 8 * 900, 20);
  other[i + 1] = { ...(other[i + 1] as Candle), low: otherLow };
  const sol = flat(T0 - 8 * 900, 20, 200);
  sol[i + 1] = { ...(sol[i + 1] as Candle), low: 200 * solLow };
  return { all: [series("fart", origin), series("other", other)], sol: series("sol", sol) };
}

describe("findEvents", () => {
  it("merges qualifying candles within the hour into one event", () => {
    const { all } = world(1, 1);
    const events = findEvents(all);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ mint: "fart", t: T0, candles: 2 });
    expect(events[0]?.drop).toBeCloseTo(0.18);
  });

  it("finds nothing below the threshold", () => {
    expect(findEvents([series("x", flat(T0, 10))])).toEqual([]);
  });

  it("chooses the largest fall", () => {
    const a = { mint: "a", symbol: "A", pool: "p", poolName: "p", t: 1, drop: 0.2, candles: 1 };
    expect(chooseEvent([a, { ...a, mint: "b", drop: 0.3 }])?.mint).toBe("b");
    expect(chooseEvent([])).toBeNull();
  });
});

describe("buildCase", () => {
  it("names a market-wide move as counterevidence when everything fell together", () => {
    const { all, sol } = world(0.9, 0.87);
    const event = chooseEvent(findEvents(all));
    if (!event) throw new Error("no event");
    const c = buildCase(event, all, sol, 1);
    expect(c.followOn[0]).toMatchObject({ symbol: "OTHER", fellPastThreshold: true });
    expect(c.market.worst).toBeCloseTo(-0.13);
    expect(c.counterevidence.some((x) => x.startsWith("SOL itself fell 13.0%"))).toBe(true);
    expect(c.cannotConclude.length).toBeGreaterThanOrEqual(4);
    expect(c.id).toBe("fart-20251204-2245");
  });

  it("calls the shock contained when nothing else fell", () => {
    const { all, sol } = world(1, 1);
    const event = chooseEvent(findEvents(all));
    if (!event) throw new Error("no event");
    const c = buildCase(event, all, sol, 1);
    expect(c.counterevidence.some((x) => x.includes("stayed contained"))).toBe(true);
  });
});

describe("snapshot", () => {
  it("sizes the reference basket in exact integers and hashes deterministically", () => {
    const universe = [{ mint: "m", symbol: "M", decimals: 6 }];
    const price: OnchainToken = {
      id: "solana_m",
      type: "token",
      attributes: { address: "m", name: "M", symbol: "M", decimals: 6, price_usd: "0.5" },
    };
    const p = referencePortfolio(universe, [price], [], "2026-12-10T00:00:00.000Z");
    expect(p.positions[0]?.amountRaw).toBe("2000000000");
    expect(p.knownValueUsd).toBe(1_000);
    const body = snapshotBody(universe, p, fixtureExposure());
    expect(snapshotHash(body)).toBe(snapshotHash(snapshotBody(universe, p, fixtureExposure())));
  });
});
