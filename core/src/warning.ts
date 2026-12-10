import {
  type Exposure,
  engineAssets,
  marketLiquidityUsd,
  runScenario,
  seedPool,
  sell,
  WSOL_MINT,
} from "@keel/core";
import { applyCustodianRule, likelyCustodians } from "./custodians.ts";

/**
 * Contagion early warning. Stratum watches the wallets that can carry a fall from one token to
 * another, decodes what they sell, estimates the knock-on, and an hour later scores the estimate
 * against what prices did. The scoring is the forward test the price-history check cannot be.
 */
export const WARNING_RULES = {
  /** Sales and exchange deposits worth less than this are ignored. */
  minMoveUsd: 5_000,
  /** Besides every wallet that holds several tokens, the largest holders of each token. */
  topHoldersPerToken: 5,
  maxWallets: 60,
  scoreAfterMinutes: 60,
  /** A price reading this close to the start or end of the hour stands in for it. */
  priceToleranceMinutes: 3,
  /** Gaps smaller than this, after removing SOL's move, count as moving in line. */
  noiseBand: 0.005,
} as const;

export interface WatchedWallet {
  owner: string;
  reason: "holds several" | "top holder";
  holds: { mint: string; symbol: string; sharePct: number; tokens: number }[];
}

const tokensOf = (raw: string | bigint, decimals: number) => Number(raw) / 10 ** decimals;

/**
 * Wallets that can start or carry a fall: every wallet among the top holders of two or more
 * tokens, plus each token's largest wallet holders. Likely exchanges are left out: their flows are
 * customers', not a holder reacting to a price.
 */
export function watchList(exposure: Exposure, rules = WARNING_RULES): WatchedWallet[] {
  const custodians = new Set(likelyCustodians(exposure));
  const holds = new Map<string, WatchedWallet["holds"]>();
  const top = new Set<string>();
  for (const h of exposure.holdings) {
    if (h.status !== "modeled") continue;
    const wallets = h.holders
      .filter((x) => x.kind === "wallet" && !custodians.has(x.owner))
      .sort((a, b) => b.sharePct - a.sharePct);
    wallets.forEach((x, i) => {
      if (i < rules.topHoldersPerToken) top.add(x.owner);
      const list = holds.get(x.owner) ?? [];
      list.push({
        mint: h.mint,
        symbol: h.symbol,
        sharePct: x.sharePct,
        tokens: tokensOf(x.amountRaw, h.decimals),
      });
      holds.set(x.owner, list);
    });
  }
  return [...holds]
    .filter(([owner, list]) => list.length >= 2 || top.has(owner))
    .map(([owner, list]) => ({
      owner,
      reason: list.length >= 2 ? ("holds several" as const) : ("top holder" as const),
      holds: list.sort((a, b) => b.sharePct - a.sharePct),
    }))
    .sort(
      (a, b) =>
        b.holds.length - a.holds.length ||
        (b.holds[0]?.sharePct ?? 0) - (a.holds[0]?.sharePct ?? 0) ||
        (a.owner < b.owner ? -1 : 1),
    )
    .slice(0, rules.maxWallets);
}

/** The balance changes of one confirmed transaction, as any Solana RPC reports them. */
export interface TxBalances {
  signature: string;
  blockTime: number | null;
  failed: boolean;
  feePayer: string | null;
  fee: number;
  accountKeys: string[];
  preBalances: number[];
  postBalances: number[];
  preTokenBalances: TokenBalance[];
  postTokenBalances: TokenBalance[];
}

export interface TokenBalance {
  accountIndex: number;
  mint: string;
  owner: string | null;
  amountRaw: string;
  decimals: number;
}

export interface TrackedToken {
  symbol: string;
  decimals: number;
  priceUsd: number;
}

export interface WalletMove {
  signature: string;
  at: string;
  wallet: string;
  /**
   * Sold for another asset; sent to a wallet that looks like an exchange; or sent to some other
   * wallet, which may be a per-user exchange deposit address or the same owner's other wallet.
   */
  kind: "sold" | "to exchange" | "sent";
  mint: string;
  symbol: string;
  amountRaw: string;
  tokens: number;
  valueUsd: number;
  /** What the wallet received in the same transaction, when it sold. */
  received: { mint: string; tokens: number }[];
  /** Who received the tokens, when it did not sell. */
  to: string[];
}

// Above the ~0.002 SOL rent refunded when a token account closes, so a plain transfer is not a sale.
const SOL_NOISE_LAMPORTS = 10_000_000n;

/**
 * What a watched wallet sold or deposited in one transaction, read from balance changes alone, so
 * it works for any DEX or aggregator. Amounts stay bigint until the deliberate USD conversion.
 */
export function decodeMoves(
  tx: TxBalances,
  wallet: string,
  tracked: ReadonlyMap<string, TrackedToken>,
  custodians: ReadonlySet<string>,
  rules = WARNING_RULES,
): WalletMove[] {
  if (tx.failed) return [];
  const delta = new Map<string, bigint>();
  const decimals = new Map<string, number>();
  const add = (b: TokenBalance, sign: bigint) => {
    if (!b.owner) return;
    const key = `${b.owner}|${b.mint}`;
    delta.set(key, (delta.get(key) ?? 0n) + sign * BigInt(b.amountRaw));
    decimals.set(b.mint, b.decimals);
  };
  for (const b of tx.preTokenBalances) add(b, -1n);
  for (const b of tx.postTokenBalances) add(b, 1n);

  const idx = tx.accountKeys.indexOf(wallet);
  const lamports =
    idx < 0
      ? 0n
      : BigInt(Math.round(tx.postBalances[idx] ?? 0)) -
        BigInt(Math.round(tx.preBalances[idx] ?? 0)) +
        (tx.feePayer === wallet ? BigInt(tx.fee) : 0n);

  const gains: WalletMove["received"] = [];
  if (lamports > SOL_NOISE_LAMPORTS)
    gains.push({ mint: WSOL_MINT, tokens: Number(lamports) / 1e9 });
  for (const [key, d] of delta) {
    const [owner, mint] = key.split("|");
    if (owner === wallet && mint && d > 0n)
      gains.push({ mint, tokens: tokensOf(d, decimals.get(mint) ?? 0) });
  }

  const at = new Date((tx.blockTime ?? 0) * 1000).toISOString();
  const moves: WalletMove[] = [];
  for (const [mint, t] of tracked) {
    const d = delta.get(`${wallet}|${mint}`) ?? 0n;
    if (d >= 0n) continue;
    const tokens = tokensOf(-d, t.decimals);
    const valueUsd = tokens * t.priceUsd;
    if (valueUsd < rules.minMoveUsd) continue;
    const received = gains.filter((g) => g.mint !== mint);
    const to = [...delta].flatMap(([key, x]) => {
      const [owner, m] = key.split("|");
      return m === mint && owner && owner !== wallet && x > 0n ? [owner] : [];
    });
    // Tokens that left with no receiver in the balances (a burn, or an unparsed account) are not a move.
    if (received.length === 0 && to.length === 0) continue;
    moves.push({
      signature: tx.signature,
      at,
      wallet,
      kind:
        received.length > 0 ? "sold" : to.some((o) => custodians.has(o)) ? "to exchange" : "sent",
      mint,
      symbol: t.symbol,
      amountRaw: (-d).toString(),
      tokens,
      valueUsd,
      received,
      to,
    });
  }
  return moves;
}

export interface Estimate {
  alpha: number;
  /** Modelled fall of the token from this sale alone, into its pools at snapshot depth. */
  saleImpact: number;
  /** Modelled fall of every other token once holders react, at the given α. */
  knockOn: { mint: string; symbol: string; drawdown: number }[];
  /** What the same wallet still holds of the other tokens, and what selling it all would do. */
  stillHolds: {
    mint: string;
    symbol: string;
    tokens: number;
    valueUsd: number;
    sharePct: number;
    exitImpact: number;
  }[];
}

const impactOf = (liquidityUsd: number, priceUsd: number, tokens: number) => {
  const pool = seedPool(liquidityUsd, priceUsd);
  sell(pool, tokens);
  return Math.max(0, 1 - pool.y / pool.x / priceUsd);
};

/** The engine run on the observed sale size instead of an assumed shock. */
export function estimateMove(
  exposure: Exposure,
  move: Pick<WalletMove, "mint" | "tokens" | "wallet">,
  alpha: number,
): Estimate {
  const engine = engineAssets(applyCustodianRule(exposure, "exclude"));
  const origin = engine.find((a) => a.mint === move.mint);
  const saleImpact = origin
    ? impactOf(marketLiquidityUsd(origin), origin.priceUsd, move.tokens)
    : 0;
  const knockOn =
    origin && saleImpact > 1e-6
      ? (
          runScenario(engine, {
            origin: origin.mint,
            shock: Math.min(0.95, saleImpact),
            alpha,
            liquidityWithdrawal: 0,
          }).rounds.at(-1)?.assets ?? []
        )
          .filter((a) => a.mint !== origin.mint)
          .map((a) => ({
            mint: a.mint,
            symbol: engine.find((e) => e.mint === a.mint)?.symbol ?? "",
            drawdown: a.drawdown,
          }))
          .sort((a, b) => b.drawdown - a.drawdown)
      : [];
  const stillHolds = exposure.holdings.flatMap((h) => {
    if (h.status !== "modeled" || h.mint === move.mint || h.priceUsd === null) return [];
    const holder = h.holders.find((x) => x.owner === move.wallet && x.kind === "wallet");
    const asset = engine.find((a) => a.mint === h.mint);
    if (!holder || !asset) return [];
    const tokens = tokensOf(holder.amountRaw, h.decimals);
    return [
      {
        mint: h.mint,
        symbol: h.symbol,
        tokens,
        valueUsd: tokens * h.priceUsd,
        sharePct: holder.sharePct,
        exitImpact: impactOf(marketLiquidityUsd(asset), asset.priceUsd, tokens),
      },
    ];
  });
  return { alpha, saleImpact, knockOn, stillHolds };
}

/** What is stored for an alert when it is raised; the score is added an hour later. */
export interface AlertBody {
  move: WalletMove;
  wallet: Pick<WatchedWallet, "reason" | "holds">;
  estimate: Estimate;
  /** Prices read closest to the move, if a reading was close enough; null otherwise. */
  pricesAtMove: { mint: string; priceUsd: number }[] | null;
  snapshot: { id: string; hash: string };
  rules: Record<string, number>;
}

export interface ScoredToken {
  mint: string;
  symbol: string;
  change: number;
  /** Change with the part SOL explains removed. */
  excess: number;
}

export interface AlertScore {
  status: "scored" | "unscorable";
  reason: string | null;
  window: { from: string; to: string };
  market: { change: number | null };
  sold: ScoredToken | null;
  /** Tokens the selling wallet also holds: where the model says pressure goes next. */
  linked: ScoredToken[];
  /** Tokens it does not hold: the comparison group. */
  others: ScoredToken[];
  linkedMeanExcess: number | null;
  othersMeanExcess: number | null;
  /** Linked minus others; negative means the linked tokens fell more. */
  gap: number | null;
  verdict: string;
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
const pctText = (x: number) => `${(Math.abs(x) * 100).toFixed(1)}%`;

/**
 * Scores one alert an hour on: did the tokens the wallet also holds fall more than the tokens it
 * does not, once each token's usual reaction to SOL is removed?
 */
export function scoreAlert(
  alert: { at: string; mint: string; linked: string[] },
  symbols: ReadonlyMap<string, string>,
  before: ReadonlyMap<string, number>,
  after: ReadonlyMap<string, number>,
  betas: ReadonlyMap<string, number>,
  rules = WARNING_RULES,
): AlertScore {
  const from = alert.at;
  const to = new Date(Date.parse(alert.at) + rules.scoreAfterMinutes * 60_000).toISOString();
  const change = (mint: string) => {
    const a = before.get(mint);
    const b = after.get(mint);
    return a && b && a > 0 ? b / a - 1 : null;
  };
  const sol = change(WSOL_MINT);
  const scored = (mint: string): ScoredToken | null => {
    const c = change(mint);
    if (c === null || sol === null) return null;
    return {
      mint,
      symbol: symbols.get(mint) ?? "",
      change: c,
      excess: c - (betas.get(mint) ?? 1) * sol,
    };
  };
  const empty = {
    window: { from, to },
    market: { change: sol },
    sold: null,
    linked: [],
    others: [],
    linkedMeanExcess: null,
    othersMeanExcess: null,
    gap: null,
  };
  if (sol === null)
    return {
      status: "unscorable",
      reason: "No SOL price was read at both ends of the hour.",
      ...empty,
      verdict: "Could not be scored: prices for that hour were not read.",
    };
  const linkedSet = new Set(alert.linked);
  const rest = [...symbols.keys()].filter((m) => m !== alert.mint);
  const linked = rest.filter((m) => linkedSet.has(m)).flatMap((m) => scored(m) ?? []);
  const others = rest.filter((m) => !linkedSet.has(m)).flatMap((m) => scored(m) ?? []);
  const lm = avg(linked.map((t) => t.excess));
  const om = avg(others.map((t) => t.excess));
  const gap = lm !== null && om !== null ? lm - om : null;
  const verdict =
    linked.length === 0
      ? "The wallet holds none of the other tokens, so nothing linked could be scored."
      : gap === null
        ? "Too few prices were read to compare."
        : gap < -rules.noiseBand
          ? `Tokens this wallet also holds fell ${pctText(gap)} more than the others over the next hour, after removing SOL's move.`
          : gap > rules.noiseBand
            ? `Tokens this wallet also holds did ${pctText(gap)} better than the others over the next hour, after removing SOL's move.`
            : "Tokens this wallet also holds moved in line with the others over the next hour.";
  return {
    status: "scored",
    reason: null,
    window: { from, to },
    market: { change: sol },
    sold: scored(alert.mint),
    linked,
    others,
    linkedMeanExcess: lm,
    othersMeanExcess: om,
    gap,
    verdict,
  };
}

export interface Scoreboard {
  alerts: number;
  scored: number;
  /** Scored alerts where the wallet also held other tokens, so a gap exists. */
  comparable: number;
  linkedFellMore: number;
  meanGap: number | null;
  finding: string;
}

/** The running forward test: across every scored alert, did linked tokens fall more? */
export function scoreboard(scores: (AlertScore | null)[], rules = WARNING_RULES): Scoreboard {
  const done = scores.filter((s): s is AlertScore => s !== null && s.status === "scored");
  const gaps = done.flatMap((s) => (s.gap === null ? [] : [s.gap]));
  const meanGap = avg(gaps);
  const fellMore = gaps.filter((g) => g < -rules.noiseBand).length;
  const finding =
    gaps.length === 0
      ? "No alert has been scored against a linked token yet."
      : `In ${fellMore} of ${gaps.length} scored alerts, tokens the selling wallet also held fell more than the rest over the next hour (average gap ${meanGap === null ? "—" : `${meanGap < 0 ? "−" : "+"}${pctText(meanGap)}`}). ${gaps.length < 10 ? "Too few alerts to draw a conclusion yet." : ""}`.trim();
  return {
    alerts: scores.length,
    scored: done.length,
    comparable: gaps.length,
    linkedFellMore: fellMore,
    meanGap,
    finding,
  };
}
