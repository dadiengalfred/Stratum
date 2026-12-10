import { WSOL_MINT } from "@keel/core";
import { describe, expect, it } from "vitest";
import {
  decodeMoves,
  estimateMove,
  scoreAlert,
  scoreboard,
  type TokenBalance,
  type TxBalances,
  watchList,
} from "../src/warning.ts";
import { fixtureExposure } from "./fixture.ts";

const tracked = new Map(
  ["a", "b", "c", "d"].map((m) => [m, { symbol: m.toUpperCase(), decimals: 0, priceUsd: 1 }]),
);
const custodians = new Set(["cust"]);

const bal = (accountIndex: number, mint: string, owner: string, amount: number): TokenBalance => ({
  accountIndex,
  mint,
  owner,
  amountRaw: String(amount),
  decimals: 0,
});

function tx(over: Partial<TxBalances>): TxBalances {
  return {
    signature: "sig-1",
    blockTime: 1_765_000_000,
    failed: false,
    feePayer: "shared",
    fee: 5_000,
    accountKeys: ["shared", "pool"],
    preBalances: [1e9, 0],
    postBalances: [1e9 - 5_000, 0],
    preTokenBalances: [],
    postTokenBalances: [],
    ...over,
  };
}

describe("watch list", () => {
  it("watches wallets that hold several tokens first, plus top holders, never exchanges", () => {
    const list = watchList(fixtureExposure());
    const owners = list.map((w) => w.owner);
    expect(owners[0]).toBe("shared");
    expect(list[0]?.reason).toBe("holds several");
    expect(list[0]?.holds.map((h) => h.mint).sort()).toEqual(["a", "b"]);
    expect(owners).toContain("solo-c");
    expect(owners).not.toContain("cust");
    expect(owners).not.toContain("prog");
  });
});

describe("decoding a wallet's moves", () => {
  it("reads a sale for SOL from balance changes alone", () => {
    const moves = decodeMoves(
      tx({
        postBalances: [1e9 - 5_000 + 60e9, 0],
        preTokenBalances: [bal(2, "a", "shared", 30_000), bal(3, "a", "pool", 100_000)],
        postTokenBalances: [bal(2, "a", "shared", 20_000), bal(3, "a", "pool", 110_000)],
      }),
      "shared",
      tracked,
      custodians,
    );
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({
      kind: "sold",
      mint: "a",
      amountRaw: "10000",
      valueUsd: 10_000,
    });
    expect(moves[0]?.received[0]).toMatchObject({ mint: WSOL_MINT, tokens: 60 });
  });

  it("labels a deposit to an exchange wallet apart from a send to another wallet, and ignores small moves", () => {
    const deposit = decodeMoves(
      tx({
        preTokenBalances: [bal(2, "b", "shared", 40_000), bal(3, "b", "cust", 0)],
        postTokenBalances: [bal(2, "b", "shared", 20_000), bal(3, "b", "cust", 20_000)],
      }),
      "shared",
      tracked,
      custodians,
    );
    expect(deposit[0]).toMatchObject({ kind: "to exchange", to: ["cust"] });

    const toFriend = decodeMoves(
      tx({
        preTokenBalances: [bal(2, "b", "shared", 40_000), bal(3, "b", "friend", 0)],
        postTokenBalances: [bal(2, "b", "shared", 20_000), bal(3, "b", "friend", 20_000)],
      }),
      "shared",
      tracked,
      custodians,
    );
    expect(toFriend[0]).toMatchObject({ kind: "sent", to: ["friend"], valueUsd: 20_000 });

    const small = decodeMoves(
      tx({
        postBalances: [2e9, 0],
        preTokenBalances: [bal(2, "a", "shared", 30_000)],
        postTokenBalances: [bal(2, "a", "shared", 29_000)],
      }),
      "shared",
      tracked,
      custodians,
    );
    expect(small).toEqual([]);
    expect(decodeMoves(tx({ failed: true }), "shared", tracked, custodians)).toEqual([]);
  });
});

describe("estimating the knock-on", () => {
  it("runs the engine on the real sale size and lists what the wallet still holds", () => {
    const e = estimateMove(fixtureExposure(), { mint: "a", tokens: 30_000, wallet: "shared" }, 0.3);
    expect(e.saleImpact).toBeGreaterThan(0.1);
    expect(e.knockOn.find((k) => k.mint === "b")?.drawdown ?? 0).toBeGreaterThan(0);
    expect(e.stillHolds).toHaveLength(1);
    expect(e.stillHolds[0]).toMatchObject({ mint: "b", tokens: 40_000, valueUsd: 40_000 });
    expect(e.stillHolds[0]?.exitImpact ?? 0).toBeGreaterThan(0.3);
  });

  it("estimates no knock-on from a sale too small to move the price", () => {
    const e = estimateMove(fixtureExposure(), { mint: "c", tokens: 0, wallet: "solo-c" }, 0.3);
    expect(e.saleImpact).toBe(0);
    expect(e.knockOn).toEqual([]);
  });
});

describe("scoring an alert an hour later", () => {
  const symbols = new Map(["a", "b", "c", "d"].map((m) => [m, m.toUpperCase()]));
  const before = new Map([
    ["a", 1],
    ["b", 1],
    ["c", 1],
    ["d", 1],
    [WSOL_MINT, 100],
  ]);

  it("finds the linked token fell more than the rest after removing SOL's move", () => {
    const after = new Map([
      ["a", 0.9],
      ["b", 0.92],
      ["c", 0.98],
      ["d", 0.98],
      [WSOL_MINT, 98],
    ]);
    const s = scoreAlert(
      { at: "2025-12-10T10:00:00.000Z", mint: "a", linked: ["b"] },
      symbols,
      before,
      after,
      new Map(),
    );
    expect(s.status).toBe("scored");
    expect(s.window.to).toBe("2025-12-10T11:00:00.000Z");
    expect(s.linked[0]?.excess).toBeCloseTo(-0.06);
    expect(s.othersMeanExcess).toBeCloseTo(0);
    expect(s.gap).toBeCloseTo(-0.06);
    expect(s.verdict).toContain("fell 6.0% more");
  });

  it("cannot score without SOL prices at both ends", () => {
    const s = scoreAlert(
      { at: "2025-12-10T10:00:00.000Z", mint: "a", linked: ["b"] },
      symbols,
      before,
      new Map([["b", 0.9]]),
      new Map(),
    );
    expect(s.status).toBe("unscorable");
  });

  it("keeps a running tally across alerts", () => {
    const after = new Map([
      ["a", 0.9],
      ["b", 0.92],
      ["c", 0.98],
      ["d", 0.98],
      [WSOL_MINT, 98],
    ]);
    const s = scoreAlert(
      { at: "2025-12-10T10:00:00.000Z", mint: "a", linked: ["b"] },
      symbols,
      before,
      after,
      new Map(),
    );
    const board = scoreboard([s, null]);
    expect(board).toMatchObject({ alerts: 2, scored: 1, comparable: 1, linkedFellMore: 1 });
    expect(board.finding).toContain("Too few alerts");
  });
});
