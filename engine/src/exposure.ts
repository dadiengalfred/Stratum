import type { Provenance } from "@repo/contracts";
import type {
  AccountProgram,
  CoinRef,
  CoinTicker,
  Exchange,
  Observed,
  OnchainPool,
  TokenAccountOwner,
  TokenLargestAccounts,
  TokenSupply,
} from "@repo/providers";
import { SYSTEM_PROGRAM } from "@repo/providers";
import { formatUnits } from "./units.ts";
import { NATIVE_SOL, type Portfolio, type Position, WSOL_MINT } from "./wallet.ts";

/** Bounded work per analysis: provider calls scale with this, and a portfolio worth analysing has 5–10 assets. */
export const MAX_MODELED = 8;
/** Holdings worth less than this are listed but not modeled: their pools are rarely meaningful. */
export const MIN_MODELED_USD = 1;
const NETWORK = "solana";

/**
 * Assets whose prices are deep and hard to fake. A pool's USD reserve is valued with both tokens'
 * prices, so a pool against an arbitrary token inherits that token's (possibly manipulated) price.
 * Liquidity only counts pools paired with one of these.
 */
export const REFERENCE_MINTS: Readonly<Record<string, string>> = {
  So11111111111111111111111111111111111111112: "SOL",
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "USDC",
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: "USDT",
  J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn: "JitoSOL",
  mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So: "mSOL",
  bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1: "bSOL",
  jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v: "JupSOL",
};

/**
 * Exchanges count toward order-book depth only at CoinGecko trust score 9 or 10. Lower-rated
 * venues often report depth that their volume cannot support.
 */
export const MIN_EXCHANGE_TRUST = 9;
/** CoinGecko's category name for coins pegged to a currency. */
export const STABLECOIN_CATEGORY = "Stablecoins";

export interface ExposureReader {
  onchainTokenPools(network: string, address: string): Promise<Observed<OnchainPool[]>>;
  coinByContract(network: string, address: string): Promise<CoinRef | null>;
  coinTickers(coinId: string): Promise<Observed<CoinTicker[]>>;
  exchanges(): Promise<Observed<Exchange[]>>;
  getTokenLargestAccounts(mint: string): Promise<TokenLargestAccounts>;
  getTokenSupply(mint: string): Promise<TokenSupply>;
  getTokenAccountOwners(addresses: string[]): Promise<TokenAccountOwner[]>;
  getAccountPrograms(addresses: string[]): Promise<AccountProgram[]>;
}

export type OwnerKind = "wallet" | "program" | "unknown" | "self";

export interface Holder {
  owner: string;
  kind: OwnerKind;
  /** Raw amount across this owner's accounts among the largest accounts. */
  amountRaw: string;
  /** Share of total supply, in percent. Display only. */
  sharePct: number;
}

export interface PoolRef {
  address: string;
  name: string;
  dex: string | null;
  reserveUsd: number;
  /** The other side of the pair: a mint address, or null when CoinGecko omits it. */
  pairedMint: string | null;
  /** This pool's own price for the holding; compared with the reference price. */
  tokenPriceUsd: number | null;
}

/** A pool whose price for the token is further than this from CoinGecko's is not trusted. */
export const MAX_POOL_PRICE_DEVIATION = 0.1;

export interface Evidence {
  id: string;
  /** Short factual statement; never a conclusion. */
  text: string;
  provenance: Provenance;
}

export interface HoldingExposure {
  mint: string;
  /** Mint used for pools and holders; wrapped SOL for native SOL. */
  marketMint: string;
  symbol: string;
  valueUsd: number | null;
  status: "modeled" | "unmodeled";
  reason: string | null;
  priceUsd: number | null;
  decimals: number;
  /** User's balance, raw. */
  amountRaw: string;
  /** Liquidity counted for modeling: pools paired with a reference asset only. */
  liquidityUsd: number;
  /** Counted pools. */
  pools: PoolRef[];
  /** Pools against non-reference tokens: real dependencies, but their reserves are not trusted. */
  otherPools: PoolRef[];
  supplyRaw: string | null;
  holders: Holder[];
  /**
   * USD of bids within 2% of the price on CoinGecko-trusted centralised exchanges. Not part of
   * liquidityUsd (DEX pools only); the engine adds it as an equivalent pool.
   */
  exchangeDepthUsd: number;
  /** The exchanges counted in exchangeDepthUsd, deepest first. */
  exchangeVenues: string[];
  /** CoinGecko lists the coin under "Stablecoins": a crash scenario on it is a depeg. */
  isStablecoin: boolean;
  /** Holder data could not be read (very widely held mints are refused by the RPC). */
  holdersUnavailable: boolean;
  /** Why holder data is missing, in words a reader can act on; null when it is present. */
  holdersNote: string | null;
  /** Paired-asset mix of liquidity, largest first: share in percent. */
  pairedWith: { mint: string; sharePct: number }[];
  evidenceIds: string[];
}

export interface ExposureLink {
  a: string;
  b: string;
  /** Wallets in the top holders of both assets. Program-owned accounts never count. */
  sharedWallets: { owner: string; shareOfAPct: number; shareOfBPct: number }[];
  /** Pools that trade one of these assets directly against the other. */
  sharedPools: PoolRef[];
  /** A paired asset carrying at least a quarter of both assets' liquidity. */
  commonPair: { mint: string; shareOfAPct: number; shareOfBPct: number } | null;
  evidenceIds: string[];
}

export interface Exposure {
  owner: string;
  observedAt: string;
  holdings: HoldingExposure[];
  links: ExposureLink[];
  coverage: {
    modeledValueUsd: number;
    unmodeledValueUsd: number;
    /** Count of holdings with no price at all: their value is unknown, not zero. */
    unpricedCount: number;
    modeledCount: number;
    unmodeledCount: number;
  };
  evidence: Evidence[];
}

/** Raw provider observations for one holding; gathered once, analysed purely. */
export interface HoldingObservation {
  pools: Observed<OnchainPool[]> | null;
  supply: TokenSupply | null;
  largest: TokenLargestAccounts | null;
  owners: TokenAccountOwner[];
  programs: AccountProgram[];
  /** CoinGecko markets for the coin, and which exchanges CoinGecko trusts; null when unlisted. */
  exchange: { tickers: Observed<CoinTicker[]>; trusted: string[] } | null;
  /** CoinGecko's categories for the coin; empty when it is not listed. */
  categories: string[];
  fetchedAt: string;
  errors: string[];
}

const mintOfId = (id: string | undefined): string | null =>
  id?.startsWith(`${NETWORK}_`) ? id.slice(NETWORK.length + 1) : null;

function poolRefs(pools: OnchainPool[], marketMint: string): PoolRef[] {
  return pools.map((pool) => {
    const base = mintOfId(pool.relationships?.base_token?.data.id);
    const quote = mintOfId(pool.relationships?.quote_token?.data.id);
    const isBase = base === marketMint;
    const price = isBase
      ? pool.attributes.base_token_price_usd
      : pool.attributes.quote_token_price_usd;
    return {
      address: pool.attributes.address,
      name: pool.attributes.name,
      dex: pool.relationships?.dex?.data.id ?? null,
      reserveUsd: Number(pool.attributes.reserve_in_usd ?? 0),
      pairedMint: isBase ? quote : base,
      tokenPriceUsd: price ? Number(price) : null,
    };
  });
}

function ownerKind(owner: string | null, programs: Map<string, string | null>, self: string) {
  if (owner === null) return "unknown" as const;
  if (owner === self) return "self" as const;
  const program = programs.get(owner);
  if (program === SYSTEM_PROGRAM) return "wallet" as const;
  return program ? ("program" as const) : ("unknown" as const);
}

function holdersOf(
  obs: HoldingObservation,
  self: string,
): { holders: Holder[]; supply: bigint | null } {
  if (!obs.largest || !obs.supply) return { holders: [], supply: null };
  const supply = BigInt(obs.supply.value.amount);
  const ownerOf = new Map(obs.owners.map((o) => [o.address, o.owner]));
  const programs = new Map(obs.programs.map((p) => [p.address, p.program]));
  const byOwner = new Map<string, bigint>();
  for (const account of obs.largest.value) {
    const owner = ownerOf.get(account.address) ?? null;
    // An unresolved account is its own "owner": we can't merge it, and we won't guess.
    const key = owner ?? `account:${account.address}`;
    byOwner.set(key, (byOwner.get(key) ?? 0n) + BigInt(account.amount));
  }
  const holders = [...byOwner.entries()]
    .map(([key, raw]) => {
      const owner = key.startsWith("account:") ? null : key;
      return {
        owner: owner ?? key.slice("account:".length),
        kind: ownerKind(owner, programs, self),
        amountRaw: raw.toString(),
        sharePct: supply > 0n ? Number((raw * 1_000_000n) / supply) / 10_000 : 0,
      };
    })
    .sort((x, y) => (BigInt(y.amountRaw) > BigInt(x.amountRaw) ? 1 : -1));
  return { holders, supply };
}

function pairedMix(pools: PoolRef[]): { mint: string; sharePct: number }[] {
  const total = pools.reduce((s, p) => s + p.reserveUsd, 0);
  if (total <= 0) return [];
  const byMint = new Map<string, number>();
  for (const p of pools) {
    if (!p.pairedMint) continue;
    byMint.set(p.pairedMint, (byMint.get(p.pairedMint) ?? 0) + p.reserveUsd);
  }
  return [...byMint.entries()]
    .map(([mint, usd]) => ({ mint, sharePct: (usd / total) * 100 }))
    .sort((a, b) => b.sharePct - a.sharePct);
}

/** Which holdings get modeled: priced, not dust, largest first, at most MAX_MODELED. */
export function selectModeled(positions: Position[]): Set<string> {
  return new Set(
    positions
      .filter((p) => p.valueUsd !== null && p.valueUsd >= MIN_MODELED_USD)
      .slice(0, MAX_MODELED)
      .map((p) => p.mint),
  );
}

const marketMintOf = (mint: string) => (mint === NATIVE_SOL ? WSOL_MINT : mint);

/** K2 analysis over gathered observations. Pure: same inputs, same exposure. */
export function buildExposure(
  portfolio: Portfolio,
  observations: Map<string, HoldingObservation>,
): Exposure {
  const evidence: Evidence[] = [];
  const cite = (text: string, provenance: Provenance): string => {
    const id = `ev-${evidence.length + 1}`;
    evidence.push({ id, text, provenance });
    return id;
  };
  const helius = (endpoint: string, at: string): Provenance => ({
    source: "helius",
    endpoint,
    fetchedAt: at,
    observedAt: at,
    isFixture: false,
  });

  const modeled = selectModeled(portfolio.positions);
  const holdings: HoldingExposure[] = portfolio.positions.map((position) => {
    const marketMint = marketMintOf(position.mint);
    const symbol = position.symbol ?? `${position.mint.slice(0, 4)}…`;
    const base = {
      mint: position.mint,
      marketMint,
      symbol,
      valueUsd: position.valueUsd,
      priceUsd: position.priceUsd === null ? null : Number(position.priceUsd),
      decimals: position.decimals,
      amountRaw: position.amountRaw,
      liquidityUsd: 0,
      exchangeDepthUsd: 0,
      exchangeVenues: [] as string[],
      isStablecoin: false,
      pools: [] as PoolRef[],
      otherPools: [] as PoolRef[],
      supplyRaw: null as string | null,
      holders: [] as Holder[],
      holdersUnavailable: false,
      holdersNote: null as string | null,
      pairedWith: [] as { mint: string; sharePct: number }[],
      evidenceIds: [] as string[],
    };
    const unmodeled = (reason: string): HoldingExposure => ({
      ...base,
      status: "unmodeled",
      reason,
    });

    if (position.valueUsd === null) return unmodeled("No price from CoinGecko");
    if (position.valueUsd < MIN_MODELED_USD) return unmodeled("Below $1, not modeled");
    if (!modeled.has(position.mint)) {
      return unmodeled(`Outside the ${MAX_MODELED} largest holdings`);
    }
    const obs = observations.get(position.mint);
    if (!obs?.pools) return unmodeled("Pool data unavailable");

    const all = poolRefs(obs.pools.data, marketMint).filter((p) => p.reserveUsd > 0);
    const reference = base.priceUsd ?? 0;
    // Counted only when paired with a reference asset AND the pool agrees with the market price:
    // an abandoned or manipulated pool can show a huge reserve at an absurd price.
    const counts = (p: PoolRef) =>
      p.pairedMint !== null &&
      p.pairedMint !== marketMint &&
      p.pairedMint in REFERENCE_MINTS &&
      p.tokenPriceUsd !== null &&
      reference > 0 &&
      Math.abs(p.tokenPriceUsd / reference - 1) <= MAX_POOL_PRICE_DEVIATION;
    const pools = all.filter(counts);
    const otherPools = all.filter((p) => !counts(p));
    const liquidityUsd = pools.reduce((s, p) => s + p.reserveUsd, 0);
    if (liquidityUsd <= 0) {
      return {
        ...unmodeled(
          "No trusted DEX liquidity (pools against SOL, USDC, USDT or staked SOL, priced within 10% of market)",
        ),
        otherPools,
      };
    }

    const ids: string[] = [];
    const top = pools[0];
    const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
    const skipped = otherPools.length
      ? `. ${otherPools.length} other pools not counted (paired with other tokens, or priced more than 10% away from market)`
      : "";
    ids.push(
      cite(
        `${symbol}: ${usd(liquidityUsd)} across ${pools.length} DEX pools paired with reference assets${top ? `; largest ${top.name} (${usd(top.reserveUsd)})` : ""}${skipped}`,
        obs.pools.provenance,
      ),
    );

    const depth = exchangeDepthOf(obs.exchange);
    if (obs.exchange && depth.usd > 0) {
      ids.push(
        cite(
          `${symbol}: ${usd(depth.usd)} of bids within 2% of the price on ${depth.venues.length} exchanges CoinGecko rates ${MIN_EXCHANGE_TRUST}/10 or higher (${depth.venues.slice(0, 4).join(", ")}${depth.venues.length > 4 ? ", …" : ""})`,
          obs.exchange.tickers.provenance,
        ),
      );
    }

    const { holders, supply } = holdersOf(obs, portfolio.owner);
    const wallets = holders.filter((h) => h.kind === "wallet");
    if (holders.length > 0 && supply !== null) {
      const walletShare = wallets.reduce((s, h) => s + h.sharePct, 0);
      const programShare = holders
        .filter((h) => h.kind === "program")
        .reduce((s, h) => s + h.sharePct, 0);
      ids.push(
        cite(
          `${symbol}: largest ${obs.largest?.value.length ?? 0} token accounts resolve to ${wallets.length} wallets holding ${walletShare.toFixed(1)}% of supply and program-owned accounts (pools, vaults) holding ${programShare.toFixed(1)}%`,
          helius("getTokenLargestAccounts+getMultipleAccounts", obs.fetchedAt),
        ),
      );
    }

    return {
      ...base,
      status: "modeled",
      reason: null,
      liquidityUsd,
      exchangeDepthUsd: depth.usd,
      exchangeVenues: depth.venues,
      isStablecoin: obs.categories.includes(STABLECOIN_CATEGORY),
      pools,
      otherPools,
      supplyRaw: supply === null ? null : supply.toString(),
      holders,
      holdersUnavailable: holders.length === 0,
      holdersNote: holders.length === 0 ? holdersNoteOf(obs.errors) : null,
      pairedWith: pairedMix(pools),
      evidenceIds: ids,
    };
  });

  const modeledHoldings = holdings.filter((h) => h.status === "modeled");
  const links: ExposureLink[] = [];
  for (let i = 0; i < modeledHoldings.length; i++) {
    for (let j = i + 1; j < modeledHoldings.length; j++) {
      const a = modeledHoldings[i];
      const b = modeledHoldings[j];
      if (!a || !b) continue;
      const bWallets = new Map(
        b.holders.filter((h) => h.kind === "wallet").map((h) => [h.owner, h]),
      );
      const sharedWallets = a.holders
        .filter((h) => h.kind === "wallet" && bWallets.has(h.owner))
        .map((h) => ({
          owner: h.owner,
          shareOfAPct: h.sharePct,
          shareOfBPct: bWallets.get(h.owner)?.sharePct ?? 0,
        }));
      const sharedPools = [...a.pools, ...a.otherPools].filter(
        (p) => p.pairedMint === b.marketMint,
      );
      const bPairs = new Map(b.pairedWith.map((p) => [p.mint, p.sharePct]));
      const common = a.pairedWith
        .filter((p) => p.sharePct >= 25 && (bPairs.get(p.mint) ?? 0) >= 25)
        .map((p) => ({
          mint: p.mint,
          shareOfAPct: p.sharePct,
          shareOfBPct: bPairs.get(p.mint) ?? 0,
        }))[0];
      if (sharedWallets.length === 0 && sharedPools.length === 0 && !common) continue;

      const ids: string[] = [];
      if (sharedWallets.length > 0) {
        ids.push(
          cite(
            `${sharedWallets.length} wallet${sharedWallets.length > 1 ? "s" : ""} appear among the top holders of both ${a.symbol} and ${b.symbol}`,
            helius("getTokenLargestAccounts+getMultipleAccounts", portfolio.observedAt),
          ),
        );
      }
      if (sharedPools.length > 0) {
        const usd = sharedPools.reduce((s, p) => s + p.reserveUsd, 0);
        ids.push(
          cite(
            `${a.symbol} and ${b.symbol} trade directly against each other in ${sharedPools.length} pool${sharedPools.length > 1 ? "s" : ""} ($${Math.round(usd).toLocaleString("en-US")})`,
            {
              source: "coingecko",
              endpoint: `onchain/networks/${NETWORK}/tokens/{address}/pools`,
              fetchedAt: portfolio.observedAt,
              observedAt: null,
              isFixture: false,
            },
          ),
        );
      }
      links.push({
        a: a.mint,
        b: b.mint,
        sharedWallets,
        sharedPools,
        commonPair: common ?? null,
        evidenceIds: ids,
      });
    }
  }

  const sum = (list: HoldingExposure[]) => list.reduce((s, h) => s + (h.valueUsd ?? 0), 0);
  const unmodeled = holdings.filter((h) => h.status === "unmodeled");
  return {
    owner: portfolio.owner,
    observedAt: portfolio.observedAt,
    holdings,
    links,
    coverage: {
      modeledValueUsd: sum(modeledHoldings),
      unmodeledValueUsd: sum(unmodeled),
      unpricedCount: holdings.filter((h) => h.valueUsd === null).length,
      modeledCount: modeledHoldings.length,
      unmodeledCount: unmodeled.length,
    },
    evidence,
  };
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The RPC refuses to rank holders of mints with millions of accounts (wrapped SOL, for one). */
const TOO_WIDELY_HELD = /too many accounts/i;
/** Ranking holders is a heavy RPC call (seconds each); a burst of them gets throttled. */
const HOLDER_LOOKUPS_AT_ONCE = 3;

/** Bid depth within 2% across trusted exchanges, summed per exchange, deepest exchange first. */
export function exchangeDepthOf(exchange: HoldingObservation["exchange"]): {
  usd: number;
  venues: string[];
} {
  if (!exchange) return { usd: 0, venues: [] };
  const trusted = new Set(exchange.trusted);
  const byVenue = new Map<string, number>();
  for (const t of exchange.tickers.data) {
    const down = t.cost_to_move_down_usd ?? 0;
    // CoinGecko flags anomalous or stale tickers itself; their depth is not trusted either.
    if (!trusted.has(t.market.identifier) || t.is_anomaly || t.is_stale || !(down > 0)) continue;
    byVenue.set(t.market.name, (byVenue.get(t.market.name) ?? 0) + down);
  }
  const venues = [...byVenue].sort((a, b) => b[1] - a[1]);
  return { usd: venues.reduce((s, [, v]) => s + v, 0), venues: venues.map(([name]) => name) };
}

function holdersNoteOf(errors: string[]): string {
  if (errors.some((e) => TOO_WIDELY_HELD.test(e))) return "Too widely held to list";
  return "Holder lookup failed; analyse again";
}

function limit(concurrency: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active >= concurrency) await new Promise<void>((r) => waiting.push(r));
    active += 1;
    try {
      return await task();
    } finally {
      active -= 1;
      waiting.shift()?.();
    }
  };
}

/** Gathers provider observations for the holdings that will be modeled. One failure is local. */
export async function gatherObservations(
  portfolio: Portfolio,
  reader: ExposureReader,
  now: () => Date = () => new Date(),
): Promise<Map<string, HoldingObservation>> {
  const modeled = selectModeled(portfolio.positions);
  const out = new Map<string, HoldingObservation>();
  const holderSlot = limit(HOLDER_LOOKUPS_AT_ONCE);
  let exchangeError: string | null = null;
  // One trust list per analysis; without it no exchange depth is counted, and the rest goes on.
  const trusted = reader.exchanges().then(
    (e) => e.data.filter((x) => (x.trust_score ?? 0) >= MIN_EXCHANGE_TRUST).map((x) => x.id),
    (e: unknown) => {
      exchangeError = `exchanges: ${errorText(e)}`;
      return null;
    },
  );
  await Promise.all(
    [...modeled].map(async (mint) => {
      const marketMint = marketMintOf(mint);
      const obs: HoldingObservation = {
        pools: null,
        supply: null,
        largest: null,
        owners: [],
        programs: [],
        exchange: null,
        categories: [],
        fetchedAt: now().toISOString(),
        errors: [],
      };
      const exchange = (async () => {
        const coin = await reader.coinByContract(NETWORK, marketMint);
        if (!coin) return null;
        obs.categories = coin.categories;
        const [tickers, venues] = await Promise.all([reader.coinTickers(coin.id), trusted]);
        return venues ? { tickers, trusted: venues } : null;
      })();
      const largestOnce = () => holderSlot(() => reader.getTokenLargestAccounts(marketMint));
      const [pools, supply, largest] = await Promise.allSettled([
        reader.onchainTokenPools(NETWORK, marketMint),
        reader.getTokenSupply(marketMint),
        // One more try for a throttled or timed-out call; a refusal by size is final.
        largestOnce().catch((e: unknown) =>
          TOO_WIDELY_HELD.test(errorText(e)) ? Promise.reject(e) : largestOnce(),
        ),
      ]);
      if (pools.status === "fulfilled") obs.pools = pools.value;
      else obs.errors.push(`pools: ${errorText(pools.reason)}`);
      if (supply.status === "fulfilled") obs.supply = supply.value;
      else obs.errors.push(`supply: ${errorText(supply.reason)}`);
      try {
        obs.exchange = await exchange;
        if (exchangeError) obs.errors.push(exchangeError);
      } catch (e) {
        obs.errors.push(`exchange depth: ${errorText(e)}`);
      }
      if (largest.status === "fulfilled") {
        obs.largest = largest.value;
        try {
          obs.owners = await reader.getTokenAccountOwners(
            largest.value.value.map((a) => a.address),
          );
          const owners = [...new Set(obs.owners.flatMap((o) => (o.owner ? [o.owner] : [])))];
          obs.programs = await reader.getAccountPrograms(owners);
        } catch (e) {
          obs.errors.push(`owners: ${errorText(e)}`);
          obs.largest = null;
        }
      } else {
        obs.errors.push(`holders: ${errorText(largest.reason)}`);
      }
      out.set(mint, obs);
    }),
  );
  return out;
}

/** Exact user balance of a modeled holding in display units; for labels only. */
export const holdingAmount = (h: HoldingExposure) => formatUnits(BigInt(h.amountRaw), h.decimals);
