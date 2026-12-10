import type { Candle } from "@repo/providers";

/** Pre-registered rules, fixed before any case was inspected. */
export const INCIDENT_RULES = {
  /** Origin event: open-to-low fall of at least this much inside one 15-minute candle. */
  originDrop: 0.15,
  candleMinutes: 15,
  /** Follow-on: another token falls at least this much within this window after the event. */
  followDrop: 0.05,
  followMinutes: 60,
  /** Candles of one token within this gap belong to one event. */
  mergeMinutes: 60,
} as const;

export interface Series {
  mint: string;
  symbol: string;
  /** The pool the candles come from: the token's most traded pool at collection time. */
  pool: string;
  poolName: string;
  candles: Candle[];
}

export interface IncidentEvent {
  mint: string;
  symbol: string;
  pool: string;
  poolName: string;
  /** Start of the first qualifying candle, unix seconds. */
  t: number;
  /** Largest open-to-low fall among the event's candles, 0–1. */
  drop: number;
  candles: number;
}

/** Every origin event in the series, oldest first. */
export function findEvents(series: Series[], rules = INCIDENT_RULES): IncidentEvent[] {
  const events: IncidentEvent[] = [];
  for (const s of series) {
    let current: IncidentEvent | null = null;
    for (const c of s.candles) {
      const drop = c.open > 0 ? (c.open - c.low) / c.open : 0;
      if (drop < rules.originDrop) continue;
      if (current && c.t - current.t <= rules.mergeMinutes * 60) {
        current.drop = Math.max(current.drop, drop);
        current.candles += 1;
      } else {
        current = {
          mint: s.mint,
          symbol: s.symbol,
          pool: s.pool,
          poolName: s.poolName,
          t: c.t,
          drop,
          candles: 1,
        };
        events.push(current);
      }
    }
  }
  return events.sort((a, b) => a.t - b.t || (a.mint < b.mint ? -1 : 1));
}

export interface FollowOn {
  mint: string;
  symbol: string;
  /** Close at the end of the window against the open at the event, as a change. null: no data. */
  change: number | null;
  /** Lowest low inside the window against the open at the event. */
  worst: number | null;
  fellPastThreshold: boolean | null;
}

export interface CaseStudy {
  id: string;
  title: string;
  status: "observed";
  rules: typeof INCIDENT_RULES;
  selection: {
    universe: string[];
    historyFrom: string;
    historyTo: string;
    eventsFound: number;
    chosen: string;
  };
  event: IncidentEvent & { at: string; volumeUsd: number };
  chronology: {
    at: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volumeUsd: number;
  }[];
  followOn: FollowOn[];
  market: { symbol: string; change: number | null; worst: number | null };
  observed: string[];
  counterevidence: string[];
  cannotConclude: string[];
  sources: { name: string; detail: string }[];
}

const iso = (t: number) => new Date(t * 1000).toISOString();
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const signed = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(1)}%`;

function windowMove(candles: Candle[], start: number, minutes: number) {
  const inside = candles.filter((c) => c.t >= start && c.t < start + minutes * 60);
  const first = inside[0];
  const last = inside.at(-1);
  if (!first || !last || !(first.open > 0)) return { change: null, worst: null };
  return {
    change: last.close / first.open - 1,
    worst: Math.min(...inside.map((c) => c.low)) / first.open - 1,
  };
}

/**
 * A case study from observed candles only. It reports what moved and when, what argues against
 * contagion, and what it cannot tell; any scenario is attached separately with its own date.
 */
export function buildCase(
  event: IncidentEvent,
  series: Series[],
  market: Series | null,
  eventsFound: number,
  rules = INCIDENT_RULES,
): CaseStudy {
  const origin = series.find((s) => s.mint === event.mint);
  const originCandles = origin?.candles ?? [];
  const eventCandle = originCandles.find((c) => c.t === event.t);
  const chronology = originCandles
    .filter((c) => c.t >= event.t - 2 * 3600 && c.t < event.t + 3 * 3600)
    .map((c) => ({
      at: iso(c.t),
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volumeUsd: c.volumeUsd,
    }));

  const followOn: FollowOn[] = series
    .filter((s) => s.mint !== event.mint)
    .map((s) => {
      const m = windowMove(s.candles, event.t, rules.followMinutes);
      return {
        mint: s.mint,
        symbol: s.symbol,
        ...m,
        fellPastThreshold: m.worst === null ? null : m.worst <= -rules.followDrop,
      };
    });
  const mkt = market
    ? windowMove(market.candles, event.t, rules.followMinutes)
    : { change: null, worst: null };
  const measured = followOn.filter((f) => f.fellPastThreshold !== null);
  const fell = measured.filter((f) => f.fellPastThreshold);

  const observed = [
    `${event.symbol} fell ${pct(event.drop)} from open to low within a ${rules.candleMinutes}-minute candle starting ${iso(event.t).slice(0, 16).replace("T", " ")} UTC${event.candles > 1 ? `, and ${event.candles} candles in that hour met the rule` : ""} (pool ${event.poolName}).`,
    eventCandle
      ? `That candle traded $${Math.round(eventCandle.volumeUsd).toLocaleString("en-US")} in the pool and closed ${signed(eventCandle.close / eventCandle.open - 1)} from its open.`
      : "The event candle's volume was not available.",
    `In the following ${rules.followMinutes} minutes, ${fell.length} of ${measured.length} other universe tokens with data fell ${pct(rules.followDrop)} or more at some point${fell.length ? `: ${fell.map((f) => f.symbol).join(", ")}` : ""}.`,
  ];
  if (mkt.change !== null && market) {
    observed.push(
      `${market.symbol} moved ${signed(mkt.change)} over the same ${rules.followMinutes} minutes (worst point ${signed(mkt.worst ?? 0)}).`,
    );
  }

  const counterevidence: string[] = [];
  if (mkt.worst !== null && mkt.worst <= -0.03) {
    counterevidence.push(
      `${market?.symbol ?? "The market"} itself fell ${pct(-mkt.worst)} at its worst in the window: a broad market move explains falls in other tokens as well as contagion does.`,
    );
  }
  if (measured.length >= 3 && fell.length === measured.length) {
    counterevidence.push(
      `Every other universe token fell ${pct(rules.followDrop)} or more in the same hour. When everything falls together, a common cause (the wider market) fits at least as well as contagion from ${event.symbol}.`,
    );
  }
  if (fell.length === 0) {
    counterevidence.push(
      `No other universe token fell ${pct(rules.followDrop)} within ${rules.followMinutes} minutes: on this evidence the shock stayed contained.`,
    );
  }
  if (eventCandle && eventCandle.close / eventCandle.open - 1 > -rules.originDrop / 2) {
    counterevidence.push(
      `${event.symbol} recovered much of the fall inside the same candle, which fits a brief liquidity gap or a single large sale better than sustained selling.`,
    );
  }

  return {
    id: `${event.symbol.toLowerCase()}-${iso(event.t).slice(0, 16).replace(/[-:]/g, "").replace("T", "-")}`,
    title: `${event.symbol} −${Math.round(event.drop * 100)}% in ${rules.candleMinutes} minutes, ${iso(event.t).slice(0, 10)}`,
    status: "observed",
    rules,
    selection: {
      universe: series.map((s) => s.symbol),
      historyFrom: iso(Math.min(...series.map((s) => s.candles[0]?.t ?? Number.POSITIVE_INFINITY))),
      historyTo: iso(Math.max(...series.map((s) => s.candles.at(-1)?.t ?? 0))),
      eventsFound,
      chosen: "The largest qualifying fall in the collected history",
    },
    event: { ...event, at: iso(event.t), volumeUsd: eventCandle?.volumeUsd ?? 0 },
    chronology,
    followOn,
    market: { symbol: market?.symbol ?? "SOL", ...mkt },
    observed,
    counterevidence,
    cannotConclude: [
      "Who sold. Candles show that the price fell, not which wallets traded; no actor is identified or blamed.",
      "Causation. Falls in other tokens after the event can come from the same market move, not from this token.",
      "How holders were positioned at the time. Stratum has no verified holder snapshot from before the event, so this is not a historical replay of the scenario engine.",
      "How much of each move is the token's own. Prices are in USD through each pool's quote token, and most of these pools trade against SOL, so a move in SOL shows up in every token's price.",
      "Anything outside the selected pool. Each token's candles come from its single most traded pool; other pools and exchanges may have moved differently.",
    ],
    sources: [
      {
        name: "CoinGecko on-chain OHLCV",
        detail: `${rules.candleMinutes}-minute candles in USD from each token's most traded pool: ${series.map((s) => `${s.symbol} (${s.poolName})`).join(", ")}`,
      },
    ],
  };
}

/** Picks the event to write up: the largest fall, ties to the earliest. */
export function chooseEvent(events: IncidentEvent[]): IncidentEvent | null {
  return [...events].sort((a, b) => b.drop - a.drop || a.t - b.t)[0] ?? null;
}
