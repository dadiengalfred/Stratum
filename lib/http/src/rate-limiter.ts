export type Sleep = (ms: number) => Promise<void>;

export const defaultSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Spaces requests evenly to stay under a provider's per-minute quota. Slots are
 * reserved synchronously, so concurrent callers queue in call order.
 */
export class RateLimiter {
  readonly #spacingMs: number;
  readonly #now: () => number;
  readonly #sleep: Sleep;
  #nextSlot = 0;

  constructor(requestsPerMinute: number, now: () => number = Date.now, sleep = defaultSleep) {
    if (!(requestsPerMinute > 0)) throw new RangeError("requestsPerMinute must be positive");
    this.#spacingMs = 60_000 / requestsPerMinute;
    this.#now = now;
    this.#sleep = sleep;
  }

  async acquire(): Promise<void> {
    const now = this.#now();
    const slot = Math.max(now, this.#nextSlot);
    this.#nextSlot = slot + this.#spacingMs;
    const wait = slot - now;
    if (wait > 0) await this.#sleep(wait);
  }
}
