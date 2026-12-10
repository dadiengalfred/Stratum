import type { Series } from "./incident.ts";

/**
 * Do tokens that share holders move together more than the market explains?
 *
 * The rules are fixed before the data is read: hourly returns, SOL's move removed by regression,
 * "linked" means at least one shared wallet that is not an exchange or treasury, and the statistic
 * is the gap in mean residual correlation between linked and unlinked pairs. Its p-value comes
 * from reshuffling which token is which, so the pairs' dependence on each other is respected.
 */
export const COMOVEMENT_RULES = {
  candleMinutes: 60,
  /** Fewer common hours than this and a pair's correlation is not reported. */
  minCommonHours: 168,
  /** A token's worst 5% of hours count as its sharp falls for the tail measure. */
  tailQuantile: 0.05,
  significance: 0.05,
  /** Above this many orderings the test samples them instead of enumerating all. */
  maxExactPermutations: 400_000,
  sampledPermutations: 100_000,
} as const;

export interface PairLink {
  a: string;
  b: string;
  /** Wallets among both tokens' largest holders, exchanges and treasuries left out. */
  sharedWallets: number;
}

export interface ComovementPair {
  a: string;
  b: string;
  aSymbol: string;
  bSymbol: string;
  sharedWallets: number;
  hours: number;
  rawCorrelation: number | null;
  residualCorrelation: number | null;
  /** How often one token's sharp fall came with a sharp fall in the other, averaged both ways. */
  tailCoFall: number | null;
}

interface GroupStats {
  pairs: number;
  residual: number | null;
  raw: number | null;
  tail: number | null;
}

export interface Comovement {
  status: "tested" | "untestable";
  reason: string | null;
  rules: typeof COMOVEMENT_RULES;
  window: { from: string | null; to: string | null; hours: number };
  market: { symbol: string; pool: string; poolName: string };
  tokens: {
    mint: string;
    symbol: string;
    poolName: string;
    hours: number;
    /** Sensitivity to SOL's hourly return. */
    beta: number | null;
  }[];
  pairs: ComovementPair[];
  linked: GroupStats;
  unlinked: GroupStats;
  test: {
    statistic: string;
    observed: number | null;
    pValue: number | null;
    permutations: number;
    exact: boolean;
  };
  finding: string;
  caveats: string[];
}

const HOUR = 3600;

/** Log returns keyed by hour, only between consecutive hourly candles. */
export function hourlyReturns(series: Series): Map<number, number> {
  const out = new Map<number, number>();
  const candles = [...series.candles].sort((x, y) => x.t - y.t);
  for (let i = 1; i < candles.length; i++) {
    const prev = candles[i - 1];
    const cur = candles[i];
    if (!prev || !cur || cur.t - prev.t !== HOUR) continue;
    if (prev.close > 0 && cur.close > 0) out.set(cur.t, Math.log(cur.close / prev.close));
  }
  return out;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

export function correlation(xs: number[], ys: number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return null;
  const mx = mean(xs.slice(0, n)) ?? 0;
  const my = mean(ys.slice(0, n)) ?? 0;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = (xs[i] ?? 0) - mx;
    const dy = (ys[i] ?? 0) - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
}

/** The token's return with the part SOL explains removed: r − (a + b·m), fitted by least squares. */
function residuals(token: Map<number, number>, market: Map<number, number>) {
  const hours = [...token.keys()].filter((t) => market.has(t)).sort((a, b) => a - b);
  const r = hours.map((t) => token.get(t) ?? 0);
  const m = hours.map((t) => market.get(t) ?? 0);
  const mr = mean(r) ?? 0;
  const mm = mean(m) ?? 0;
  let cov = 0;
  let varM = 0;
  for (let i = 0; i < hours.length; i++) {
    cov += ((r[i] ?? 0) - mr) * ((m[i] ?? 0) - mm);
    varM += ((m[i] ?? 0) - mm) ** 2;
  }
  const beta = varM > 0 ? cov / varM : null;
  const out = new Map<number, number>();
  if (beta === null) return { beta, out };
  const alpha = mr - beta * mm;
  hours.forEach((t, i) => {
    out.set(t, (r[i] ?? 0) - alpha - beta * (m[i] ?? 0));
  });
  return { beta, out };
}

function common(a: Map<number, number>, b: Map<number, number>) {
  const hours = [...a.keys()].filter((t) => b.has(t)).sort((x, y) => x - y);
  return {
    hours,
    xs: hours.map((t) => a.get(t) ?? 0),
    ys: hours.map((t) => b.get(t) ?? 0),
  };
}

function quantile(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.max(0, Math.min(s.length - 1, Math.floor(q * (s.length - 1))))] ?? 0;
}

/** Share of A's sharp-fall hours in which B also fell sharply, averaged over both directions. */
function tailCoFall(xs: number[], ys: number[], q: number): number | null {
  if (xs.length < 20) return null;
  const tx = quantile(xs, q);
  const ty = quantile(ys, q);
  const given = (p: number[], o: number[], tp: number, to: number) => {
    const idx = p.flatMap((v, i) => (v <= tp ? [i] : []));
    return idx.length ? idx.filter((i) => (o[i] ?? 0) <= to).length / idx.length : null;
  };
  const ab = given(xs, ys, tx, ty);
  const ba = given(ys, xs, ty, tx);
  return ab === null || ba === null ? null : (ab + ba) / 2;
}

/** Every ordering of 0..n−1 (Heap's algorithm), visited without storing them. */
function eachPermutation(n: number, visit: (p: number[]) => void) {
  const p = Array.from({ length: n }, (_, i) => i);
  const c = new Array(n).fill(0);
  visit(p);
  let i = 1;
  while (i < n) {
    if ((c[i] ?? 0) < i) {
      const j = i % 2 === 0 ? 0 : (c[i] ?? 0);
      const t = p[j] ?? 0;
      p[j] = p[i] ?? 0;
      p[i] = t;
      visit(p);
      c[i] = (c[i] ?? 0) + 1;
      i = 1;
    } else {
      c[i] = 0;
      i += 1;
    }
  }
}

/** Deterministic generator, so a sampled test gives the same p-value on every run. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const factorial = (n: number): number => (n <= 1 ? 1 : n * factorial(n - 1));

/**
 * Gap in mean residual correlation between linked and unlinked pairs, and how often relabelling
 * the tokens produces a gap at least as large.
 */
export function permutationTest(
  corr: (number | null)[][],
  linked: boolean[][],
): { observed: number | null; pValue: number | null; permutations: number; exact: boolean } {
  const n = corr.length;
  const gap = (perm: number[]) => {
    let ls = 0;
    let ln = 0;
    let us = 0;
    let un = 0;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const c = corr[i]?.[j];
        if (c === null || c === undefined) continue;
        if (linked[perm[i] ?? 0]?.[perm[j] ?? 0]) {
          ls += c;
          ln += 1;
        } else {
          us += c;
          un += 1;
        }
      }
    }
    return ln && un ? ls / ln - us / un : null;
  };
  const identity = Array.from({ length: n }, (_, i) => i);
  const observed = gap(identity);
  if (observed === null) return { observed, pValue: null, permutations: 0, exact: false };
  let total = 0;
  let atLeast = 0;
  const count = (p: number[]) => {
    const g = gap(p);
    if (g === null) return;
    total += 1;
    if (g >= observed - 1e-12) atLeast += 1;
  };
  const exact = factorial(n) <= COMOVEMENT_RULES.maxExactPermutations;
  if (exact) {
    eachPermutation(n, count);
  } else {
    const rand = mulberry32(n * 7919);
    count(identity);
    for (let k = 1; k < COMOVEMENT_RULES.sampledPermutations; k++) {
      const p = [...identity];
      for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        const t = p[i] ?? 0;
        p[i] = p[j] ?? 0;
        p[j] = t;
      }
      count(p);
    }
  }
  return { observed, pValue: total ? atLeast / total : null, permutations: total, exact };
}

const r2 = (x: number) => x.toFixed(2);

function describe(c: Pick<Comovement, "linked" | "unlinked" | "test" | "status">): string {
  const { linked: l, unlinked: u, test } = c;
  if (
    c.status === "untestable" ||
    l.residual === null ||
    u.residual === null ||
    test.pValue === null
  )
    return "Not enough data to compare pairs that share holders with pairs that do not.";
  const share = `${(test.pValue * 100).toFixed(test.pValue < 0.01 ? 2 : 1)}%`;
  const gap = `${r2(l.residual)} for pairs that share holders against ${r2(u.residual)} for pairs that do not`;
  if (test.observed !== null && test.observed > 0 && test.pValue < COMOVEMENT_RULES.significance)
    return `Tokens that share holders moved together more than the market explains: an average correlation, after removing SOL's move, of ${gap}. Reshuffling which token is which produces a gap this large ${share} of the time, so chance is an unlikely explanation.`;
  if (test.observed !== null && test.observed > 0)
    return `Tokens that share holders moved together slightly more after removing SOL's move (${gap}), but reshuffling the tokens produces a gap this large ${share} of the time, so this data cannot tell it from chance.`;
  return `Tokens that share holders did not move together more than the others once SOL's move is removed (${gap}). Over this window, shared holders do not show up in prices beyond the market.`;
}

export function comovement(
  series: Series[],
  market: Series,
  links: PairLink[],
  snapshotAt: string,
): Comovement {
  const rules = COMOVEMENT_RULES;
  const m = hourlyReturns(market);
  const fitted = series.map((s) => ({
    s,
    ...residuals(hourlyReturns(s), m),
    raw: hourlyReturns(s),
  }));
  const shared = (a: string, b: string) =>
    links.find((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a))?.sharedWallets ?? 0;

  const n = fitted.length;
  const resid: (number | null)[][] = Array.from({ length: n }, () => new Array(n).fill(null));
  const isLinked: boolean[][] = Array.from({ length: n }, () => new Array(n).fill(false));
  const pairs: ComovementPair[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = fitted[i];
      const b = fitted[j];
      if (!a || !b) continue;
      const res = common(a.out, b.out);
      const raw = common(a.raw, b.raw);
      const enough = res.hours.length >= rules.minCommonHours;
      const rc = enough ? correlation(res.xs, res.ys) : null;
      const wallets = shared(a.s.mint, b.s.mint);
      const row = resid[i];
      if (row) row[j] = rc;
      const li = isLinked[i];
      const lj = isLinked[j];
      if (li) li[j] = wallets > 0;
      if (lj) lj[i] = wallets > 0;
      pairs.push({
        a: a.s.mint,
        b: b.s.mint,
        aSymbol: a.s.symbol,
        bSymbol: b.s.symbol,
        sharedWallets: wallets,
        hours: res.hours.length,
        rawCorrelation:
          raw.hours.length >= rules.minCommonHours ? correlation(raw.xs, raw.ys) : null,
        residualCorrelation: rc,
        tailCoFall: enough ? tailCoFall(res.xs, res.ys, rules.tailQuantile) : null,
      });
    }
  }

  const group = (want: boolean): GroupStats => {
    const ps = pairs.filter((p) => p.sharedWallets > 0 === want && p.residualCorrelation !== null);
    const avg = (f: (p: ComovementPair) => number | null) =>
      mean(
        ps.flatMap((p) => {
          const v = f(p);
          return v === null ? [] : [v];
        }),
      );
    return {
      pairs: ps.length,
      residual: avg((p) => p.residualCorrelation),
      raw: avg((p) => p.rawCorrelation),
      tail: avg((p) => p.tailCoFall),
    };
  };
  const linked = group(true);
  const unlinked = group(false);
  const tested = linked.pairs > 0 && unlinked.pairs > 0;
  const t = tested
    ? permutationTest(resid, isLinked)
    : { observed: null, pValue: null, permutations: 0, exact: false };

  const allHours = [...m.keys()].sort((a, b) => a - b);
  const first = allHours[0];
  const last = allHours.at(-1);
  const status = tested && t.pValue !== null ? "tested" : "untestable";
  const result: Omit<Comovement, "finding"> = {
    status,
    reason:
      status === "tested"
        ? null
        : linked.pairs === 0
          ? "No pair of tokens shares a holder outside exchanges and treasuries, so there is nothing to compare."
          : "Too few pairs have enough common price history.",
    rules,
    window: {
      from: first === undefined ? null : new Date(first * 1000).toISOString(),
      to: last === undefined ? null : new Date(last * 1000).toISOString(),
      hours: allHours.length,
    },
    market: { symbol: market.symbol, pool: market.pool, poolName: market.poolName },
    tokens: fitted.map((f) => ({
      mint: f.s.mint,
      symbol: f.s.symbol,
      poolName: f.s.poolName,
      hours: f.out.size,
      beta: f.beta,
    })),
    pairs,
    linked,
    unlinked,
    test: {
      statistic:
        "Mean residual correlation of pairs that share holders minus that of pairs that do not",
      ...t,
    },
    caveats: [
      `Holders come from the snapshot sealed ${snapshotAt.slice(0, 16).replace("T", " ")} UTC; the prices cover the weeks before it. Holdings can change in that time.`,
      "Moving together is not proof of contagion. Tokens that share holders can also share a story, a launch venue or a type of buyer, which moves them together for other reasons.",
      `There are ${pairs.length} pairs and ${linked.pairs} of them share holders, so the test has little power: a small real effect can go undetected, and one pair can sway the result.`,
      "Prices are hourly closes in USD from each token's most traded pool. SOL's move is removed by fitting each token's hourly return on SOL's.",
    ],
  };
  return { ...result, finding: describe(result) };
}
