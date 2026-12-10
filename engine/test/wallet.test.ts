import type { OnchainToken, OwnedTokenAccount } from "@repo/providers";
import { TOKEN_PROGRAMS } from "@repo/providers";
import { describe, expect, it, vi } from "vitest";
import { formatUnits, isSolanaAddress } from "../src/units.ts";
import {
  InvalidAddressError,
  NATIVE_SOL,
  type PriceReader,
  reconstructWallet,
  type WalletReader,
  WSOL_MINT,
} from "../src/wallet.ts";

const OWNER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const MYSTERY = "MysteryMint1111111111111111111111111111111";

const account = (
  mint: string,
  amount: string,
  decimals = 6,
  program: string = TOKEN_PROGRAMS.spl,
): OwnedTokenAccount => ({
  address: `acc-${mint}-${amount}`,
  mint,
  owner: OWNER,
  amount,
  decimals,
  program,
});

const token = (address: string, symbol: string, price: string | null): OnchainToken => ({
  id: `solana_${address}`,
  type: "token",
  attributes: { address, name: symbol, symbol, decimals: 6, price_usd: price },
});

function deps(opts: {
  lamports?: bigint;
  spl?: OwnedTokenAccount[];
  t22?: OwnedTokenAccount[];
  priced?: OnchainToken[];
}) {
  const wallet: WalletReader = {
    getBalance: async () => ({ lamports: opts.lamports ?? 0n, slot: 100 }),
    getTokenAccountsByOwner: async (_owner, program) => ({
      accounts: program === TOKEN_PROGRAMS.spl ? (opts.spl ?? []) : (opts.t22 ?? []),
      slot: program === TOKEN_PROGRAMS.spl ? 101 : 99,
    }),
  };
  const onchainTokensMulti = vi.fn<PriceReader["onchainTokensMulti"]>(async (_n, addresses) => ({
    data: (opts.priced ?? []).filter((t) => addresses.includes(t.attributes.address)),
    provenance: {
      source: "coingecko",
      endpoint: "onchain/networks/solana/tokens/multi",
      fetchedAt: "2026-12-09T00:00:00.000Z",
      observedAt: null,
      isFixture: false,
    },
  }));
  return {
    wallet,
    prices: { onchainTokensMulti },
    onchainTokensMulti,
    now: () => new Date("2026-12-09T12:00:00.000Z"),
  };
}

describe("isSolanaAddress", () => {
  it("accepts 32-byte base58 keys and rejects everything else", () => {
    expect(isSolanaAddress(OWNER)).toBe(true);
    expect(isSolanaAddress("11111111111111111111111111111111")).toBe(true);
    expect(isSolanaAddress("0xabc")).toBe(false);
    expect(isSolanaAddress("O0Il".repeat(10))).toBe(false);
    expect(isSolanaAddress(`${OWNER}x`)).toBe(false);
  });
});

describe("formatUnits", () => {
  it("is exact for amounts beyond float precision", () => {
    expect(formatUnits(18446744073709551615n, 6)).toBe("18446744073709.551615");
    expect(formatUnits(1500000000n, 9)).toBe("1.5");
    expect(formatUnits(5n, 0)).toBe("5");
  });
});

describe("reconstructWallet", () => {
  it("rejects invalid addresses before any network call", async () => {
    const d = deps({});
    await expect(reconstructWallet("not-an-address", d)).rejects.toBeInstanceOf(
      InvalidAddressError,
    );
    expect(d.onchainTokensMulti).not.toHaveBeenCalled();
  });

  it("merges accounts per mint, drops empty ones and tags Token-2022", async () => {
    const d = deps({
      spl: [account(JUP, "1000000"), account(JUP, "2500000"), account(MYSTERY, "0")],
      t22: [account(MYSTERY, "7", 0, TOKEN_PROGRAMS.token2022)],
      priced: [token(JUP, "JUP", "0.5")],
    });
    const p = await reconstructWallet(OWNER, d);
    const jup = p.positions.find((x) => x.mint === JUP);
    expect(jup).toMatchObject({ amountRaw: "3500000", amount: "3.5", tokenAccounts: 2 });
    expect(jup?.valueUsd).toBeCloseTo(1.75);
    expect(p.positions.find((x) => x.mint === MYSTERY)).toMatchObject({
      amountRaw: "7",
      program: "token2022",
      tokenAccounts: 1,
    });
  });

  it("leaves unpriced holdings at null, never zero, and lists them last", async () => {
    const d = deps({
      spl: [account(MYSTERY, "9"), account(JUP, "4000000")],
      priced: [token(JUP, "JUP", "0.5")],
    });
    const p = await reconstructWallet(OWNER, d);
    expect(p.positions.map((x) => x.mint)).toEqual([JUP, MYSTERY]);
    expect(p.positions[1]).toMatchObject({ priceUsd: null, valueUsd: null, symbol: null });
    expect(p).toMatchObject({ pricedCount: 1, unpricedCount: 1 });
    expect(p.knownValueUsd).toBeCloseTo(2);
  });

  it("prices native SOL through wrapped SOL and records provenance", async () => {
    const d = deps({ lamports: 2_000_000_000n, priced: [token(WSOL_MINT, "SOL", "150")] });
    const p = await reconstructWallet(OWNER, d);
    expect(p.positions[0]).toMatchObject({
      mint: NATIVE_SOL,
      symbol: "SOL",
      amount: "2",
      valueUsd: 300,
      program: "native",
    });
    expect(p.slot).toBe(101);
    expect(p.observedAt).toBe("2026-12-09T12:00:00.000Z");
    expect(p.provenance.map((x) => x.source)).toEqual(["helius", "coingecko"]);
    expect(p.provenance.every((x) => !x.isFixture)).toBe(true);
  });

  it("folds wrapped SOL into the native SOL position: one market, one holding", async () => {
    const d = deps({
      lamports: 2_000_000_000n,
      spl: [account(WSOL_MINT, "500000000", 9)],
      priced: [token(WSOL_MINT, "SOL", "150")],
    });
    const p = await reconstructWallet(OWNER, d);
    expect(p.positions).toHaveLength(1);
    expect(p.positions[0]).toMatchObject({
      mint: NATIVE_SOL,
      amount: "2.5",
      valueUsd: 375,
      tokenAccounts: 1,
      name: "Solana (native + wrapped)",
    });
    // Wrapped SOL with no lamports is still SOL.
    const onlyWrapped = await reconstructWallet(
      OWNER,
      deps({
        spl: [account(WSOL_MINT, "1000000000", 9)],
        priced: [token(WSOL_MINT, "SOL", "150")],
      }),
    );
    expect(onlyWrapped.positions.map((x) => x.mint)).toEqual([NATIVE_SOL]);
  });

  it("prices in batches of 30", async () => {
    const mints = Array.from({ length: 45 }, (_, i) => `Mint${i}x`.padEnd(43, "z"));
    const d = deps({ spl: mints.map((m) => account(m, "1")) });
    const p = await reconstructWallet(OWNER, d);
    expect(d.onchainTokensMulti).toHaveBeenCalledTimes(2);
    expect(d.onchainTokensMulti.mock.calls[0]?.[1]).toHaveLength(30);
    expect(p.unpricedCount).toBe(45);
    expect(p.knownValueUsd).toBe(0);
  });
});
