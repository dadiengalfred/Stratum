import type { Provenance } from "@repo/contracts";
import type { Observed, OnchainToken, OwnedTokenAccount } from "@repo/providers";
import { TOKEN_PROGRAMS } from "@repo/providers";
import { formatUnits, isSolanaAddress, usdValue } from "./units.ts";

/** Wrapped SOL; native SOL is priced through it. */
export const WSOL_MINT = "So11111111111111111111111111111111111111112";
export const NATIVE_SOL = "native-sol";
const SOL_DECIMALS = 9;
const NETWORK = "solana";
const PRICE_BATCH = 30;

/** The slice of HeliusClient that reconstruction needs; injected so tests run offline. */
export interface WalletReader {
  getBalance(owner: string): Promise<{ lamports: bigint; slot: number }>;
  getTokenAccountsByOwner(
    owner: string,
    programId: string,
  ): Promise<{ accounts: OwnedTokenAccount[]; slot: number }>;
}

export interface PriceReader {
  onchainTokensMulti(network: string, addresses: string[]): Promise<Observed<OnchainToken[]>>;
}

export interface Position {
  /** Mint address, or NATIVE_SOL for the wallet's lamport balance. */
  mint: string;
  symbol: string | null;
  name: string | null;
  /** Raw integer amount, summed across every token account holding this mint. */
  amountRaw: string;
  decimals: number;
  /** Exact decimal amount, derived from amountRaw. */
  amount: string;
  tokenAccounts: number;
  program: "native" | "spl" | "token2022";
  priceUsd: string | null;
  /** Marked value; null when the asset has no price, never zero. */
  valueUsd: number | null;
}

export interface Portfolio {
  owner: string;
  /** Highest slot among the balance reads; reads are a few hundred ms apart. */
  slot: number;
  observedAt: string;
  positions: Position[];
  knownValueUsd: number;
  pricedCount: number;
  unpricedCount: number;
  provenance: Provenance[];
}

export class InvalidAddressError extends Error {
  constructor() {
    super("Not a valid Solana address");
  }
}

function programOf(programId: string): Position["program"] {
  return programId === TOKEN_PROGRAMS.token2022 ? "token2022" : "spl";
}

/** Merges every token account per mint and drops empty ones. Amounts stay bigint throughout. */
export function aggregateAccounts(
  accounts: OwnedTokenAccount[],
): Map<string, { raw: bigint; decimals: number; count: number; program: Position["program"] }> {
  const byMint = new Map<
    string,
    { raw: bigint; decimals: number; count: number; program: Position["program"] }
  >();
  for (const account of accounts) {
    const raw = BigInt(account.amount);
    if (raw === 0n) continue;
    const entry = byMint.get(account.mint);
    if (entry) {
      entry.raw += raw;
      entry.count += 1;
    } else {
      byMint.set(account.mint, {
        raw,
        decimals: account.decimals,
        count: 1,
        program: programOf(account.program),
      });
    }
  }
  return byMint;
}

async function fetchPrices(
  prices: PriceReader,
  mints: string[],
): Promise<{ tokens: Map<string, OnchainToken>; provenance: Provenance[] }> {
  const tokens = new Map<string, OnchainToken>();
  const provenance: Provenance[] = [];
  for (let i = 0; i < mints.length; i += PRICE_BATCH) {
    const batch = await prices.onchainTokensMulti(NETWORK, mints.slice(i, i + PRICE_BATCH));
    provenance.push(batch.provenance);
    for (const token of batch.data) tokens.set(token.attributes.address, token);
  }
  return { tokens, provenance };
}

function byValue(a: Position, b: Position): number {
  if (a.valueUsd === null && b.valueUsd === null) return a.mint.localeCompare(b.mint);
  if (a.valueUsd === null) return 1;
  if (b.valueUsd === null) return -1;
  return b.valueUsd - a.valueUsd;
}

/** K1: rebuilds a wallet's holdings from chain, priced where CoinGecko covers the mint. */
export async function reconstructWallet(
  owner: string,
  deps: { wallet: WalletReader; prices: PriceReader; now?: () => Date },
): Promise<Portfolio> {
  if (!isSolanaAddress(owner)) throw new InvalidAddressError();
  const now = deps.now ?? (() => new Date());

  const [sol, spl, t22] = await Promise.all([
    deps.wallet.getBalance(owner),
    deps.wallet.getTokenAccountsByOwner(owner, TOKEN_PROGRAMS.spl),
    deps.wallet.getTokenAccountsByOwner(owner, TOKEN_PROGRAMS.token2022),
  ]);
  const observedAt = now().toISOString();
  const holdings = aggregateAccounts([...spl.accounts, ...t22.accounts]);

  const mintsToPrice = [...holdings.keys()];
  if (sol.lamports > 0n && !holdings.has(WSOL_MINT)) mintsToPrice.push(WSOL_MINT);
  const { tokens, provenance } = await fetchPrices(deps.prices, mintsToPrice);

  const position = (
    mint: string,
    raw: bigint,
    decimals: number,
    count: number,
    program: Position["program"],
    priceFrom: string,
  ): Position => {
    const token = tokens.get(priceFrom);
    const priceUsd = token?.attributes.price_usd ?? null;
    const native = mint === NATIVE_SOL;
    return {
      mint,
      symbol: native ? "SOL" : (token?.attributes.symbol ?? null),
      name: native ? "Solana (native)" : (token?.attributes.name ?? null),
      amountRaw: raw.toString(),
      decimals,
      amount: formatUnits(raw, decimals),
      tokenAccounts: count,
      program,
      priceUsd,
      valueUsd: priceUsd === null ? null : usdValue(raw, decimals, priceUsd),
    };
  };

  const positions: Position[] = [];
  // Wrapped SOL is the same market as native SOL: one position, or the model would count SOL's
  // pools and holders twice.
  const wrapped = holdings.get(WSOL_MINT);
  if (sol.lamports > 0n || wrapped) {
    const merged = position(
      NATIVE_SOL,
      sol.lamports + (wrapped?.raw ?? 0n),
      SOL_DECIMALS,
      wrapped?.count ?? 0,
      "native",
      WSOL_MINT,
    );
    positions.push(wrapped ? { ...merged, name: "Solana (native + wrapped)" } : merged);
  }
  for (const [mint, h] of holdings) {
    if (mint === WSOL_MINT) continue;
    positions.push(position(mint, h.raw, h.decimals, h.count, h.program, mint));
  }
  positions.sort(byValue);

  const priced = positions.filter((p) => p.valueUsd !== null);
  return {
    owner,
    slot: Math.max(sol.slot, spl.slot, t22.slot),
    observedAt,
    positions,
    knownValueUsd: priced.reduce((sum, p) => sum + (p.valueUsd ?? 0), 0),
    pricedCount: priced.length,
    unpricedCount: positions.length - priced.length,
    provenance: [
      {
        source: "helius",
        endpoint: "getBalance+getTokenAccountsByOwner",
        fetchedAt: observedAt,
        observedAt,
        isFixture: false,
      },
      ...provenance,
    ],
  };
}
