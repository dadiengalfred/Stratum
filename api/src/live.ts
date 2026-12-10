import type { UniverseToken } from "@stratum/core";

/** One price reading for one token; null when the source did not price it. */
export interface LivePrice {
  mint: string;
  priceUsd: number | null;
  volume24hUsd: number | null;
}

export interface LiveReading {
  fetchedAt: string;
  endpoint: string;
  prices: LivePrice[];
}

export type LiveReader = (mints: string[]) => Promise<LiveReading>;

/**
 * Keeps the last `capacity` price readings in memory. The history is rebuilt from nothing on
 * restart, which is acceptable: it only says how prices moved since the snapshot was sealed,
 * and the snapshot itself is the durable record.
 */
export class LiveTracker {
  readonly #read: LiveReader;
  readonly #mints: string[];
  readonly #capacity: number;
  readonly #readings: LiveReading[] = [];
  #running = false;

  constructor(read: LiveReader, universe: readonly UniverseToken[], capacity = 360) {
    this.#read = read;
    this.#mints = universe.map((u) => u.mint);
    this.#capacity = capacity;
  }

  /** Takes one reading; a failed reading is skipped, never stored as zeros. */
  async tick(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      const reading = await this.#read(this.#mints);
      this.#readings.push(reading);
      if (this.#readings.length > this.#capacity) this.#readings.shift();
    } finally {
      this.#running = false;
    }
  }

  readings(): readonly LiveReading[] {
    return this.#readings;
  }
}

interface SnapshotPrice {
  mint: string;
  symbol: string;
  priceUsd: number | null;
}

/**
 * Prices now against the sealed snapshot. The basket holds $referenceUsd of each token at the
 * snapshot's prices, so its value moves only with the market, never with trading.
 */
export function liveView(
  readings: readonly LiveReading[],
  snapshot: { id: string; hash: string; createdAt: string; assets: SnapshotPrice[] },
  referenceUsd: number,
) {
  const priced = snapshot.assets.filter(
    (a): a is SnapshotPrice & { priceUsd: number } => a.priceUsd !== null && a.priceUsd > 0,
  );
  const units = new Map(priced.map((a) => [a.mint, referenceUsd / a.priceUsd]));
  const startUsd = referenceUsd * priced.length;

  const basketAt = (reading: LiveReading): number | null => {
    const byMint = new Map(reading.prices.map((p) => [p.mint, p.priceUsd]));
    let total = 0;
    for (const a of priced) {
      const now = byMint.get(a.mint);
      // A token missing from one reading keeps its snapshot value rather than counting as zero.
      total += (units.get(a.mint) ?? 0) * (now ?? a.priceUsd);
    }
    return priced.length > 0 ? total : null;
  };

  const last = readings.at(-1) ?? null;
  const lastPrices = new Map(last?.prices.map((p) => [p.mint, p]) ?? []);
  return {
    snapshot: { id: snapshot.id, hash: snapshot.hash, createdAt: snapshot.createdAt },
    observedAt: last?.fetchedAt ?? null,
    provenance: last
      ? {
          source: "coingecko",
          endpoint: last.endpoint,
          fetchedAt: last.fetchedAt,
          isFixture: false,
        }
      : null,
    basket: { startUsd, nowUsd: last ? basketAt(last) : null },
    tokens: snapshot.assets.map((a) => {
      const now = lastPrices.get(a.mint);
      const priceUsd = now?.priceUsd ?? null;
      return {
        mint: a.mint,
        symbol: a.symbol,
        snapshotPriceUsd: a.priceUsd,
        priceUsd,
        volume24hUsd: now?.volume24hUsd ?? null,
        change:
          priceUsd !== null && a.priceUsd !== null && a.priceUsd > 0
            ? priceUsd / a.priceUsd - 1
            : null,
      };
    }),
    points: readings.map((r) => {
      const byMint = new Map(r.prices.map((p) => [p.mint, p.priceUsd]));
      return {
        t: r.fetchedAt,
        basketUsd: basketAt(r),
        changes: Object.fromEntries(
          priced.map((a) => {
            const now = byMint.get(a.mint);
            return [a.mint, now ? now / a.priceUsd - 1 : null];
          }),
        ),
      };
    }),
  };
}
