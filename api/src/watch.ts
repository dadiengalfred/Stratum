import {
  type AlertBody,
  decodeMoves,
  estimateMove,
  likelyCustodians,
  scoreAlert,
  type TrackedToken,
  type TxBalances,
  WARNING_RULES,
  type WatchedWallet,
  watchList,
} from "@stratum/core";
import type { LiveReading } from "./live.ts";
import type { AlertStoreLike, SnapshotRow } from "./store.ts";

export interface WatchRpc {
  /** Newest first, stopping before `until`. */
  signatures(address: string, until?: string): Promise<{ signature: string; failed: boolean }[]>;
  transaction(signature: string): Promise<TxBalances | null>;
}

export interface WatchLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

export interface WatchDeps {
  rpc: WatchRpc;
  alerts: AlertStoreLike;
  latestSnapshot: () => Promise<SnapshotRow | null>;
  readings: () => readonly LiveReading[];
  /** Holder response used for the knock-on estimate: the API's default. */
  alpha: number;
  logger: WatchLogger;
  now?: () => number;
}

/** The reading closest to `t` (ms), if one is within the tolerance. */
export function priceAt(readings: readonly LiveReading[], t: number, toleranceMs: number) {
  let best: LiveReading | null = null;
  let gap = Number.POSITIVE_INFINITY;
  for (const r of readings) {
    const d = Math.abs(Date.parse(r.fetchedAt) - t);
    if (d < gap) {
      gap = d;
      best = r;
    }
  }
  if (!best || gap > toleranceMs) return null;
  return new Map(
    best.prices.flatMap((p) => (p.priceUsd === null ? [] : [[p.mint, p.priceUsd] as const])),
  );
}

/**
 * Polls each watched wallet's newest transactions, raises an alert for every sale or exchange
 * deposit of a tracked token, and scores alerts once an hour of prices has passed. Cursors live in
 * memory: after a restart each wallet starts from its newest transaction rather than replaying
 * history, so an alert is always raised close to the move.
 */
export class Watcher {
  readonly #deps: WatchDeps;
  readonly #cursor = new Map<string, string | null>();
  #snapshotId: string | null = null;
  #wallets: WatchedWallet[] = [];
  #running = false;
  #lastTick: string | null = null;

  constructor(deps: WatchDeps) {
    this.#deps = deps;
  }

  status() {
    return { snapshotId: this.#snapshotId, wallets: this.#wallets, lastTick: this.#lastTick };
  }

  async tick(): Promise<{ checked: number; transactions: number; alerts: number }> {
    const out = { checked: 0, transactions: 0, alerts: 0 };
    if (this.#running) return out;
    this.#running = true;
    try {
      const snap = await this.#deps.latestSnapshot();
      if (!snap) return out;
      const exposure = snap.body.exposure;
      if (snap.id !== this.#snapshotId) {
        this.#wallets = watchList(exposure);
        this.#snapshotId = snap.id;
      }
      const now = this.#deps.now?.() ?? Date.now();
      const latest = priceAt(this.#deps.readings(), now, 10 * 60_000);
      const tracked = new Map<string, TrackedToken>(
        exposure.holdings.flatMap((h) =>
          h.status === "modeled" && h.priceUsd !== null
            ? [
                [
                  h.mint,
                  {
                    symbol: h.symbol,
                    decimals: h.decimals,
                    priceUsd: latest?.get(h.mint) ?? h.priceUsd,
                  },
                ] as const,
              ]
            : [],
        ),
      );
      const custodians = new Set(likelyCustodians(exposure));

      for (const w of this.#wallets) {
        out.checked += 1;
        try {
          const first = !this.#cursor.has(w.owner);
          const sigs = await this.#deps.rpc.signatures(
            w.owner,
            this.#cursor.get(w.owner) ?? undefined,
          );
          if (sigs[0]) this.#cursor.set(w.owner, sigs[0].signature);
          else if (first) this.#cursor.set(w.owner, null);
          if (first) continue;
          for (const s of [...sigs].reverse()) {
            if (s.failed) continue;
            let tx: TxBalances | null;
            try {
              tx = await this.#deps.rpc.transaction(s.signature);
            } catch (err) {
              // One unreadable transaction must not hide the rest of the wallet's pass.
              this.#deps.logger.warn({ err, signature: s.signature }, "watch: transaction skipped");
              continue;
            }
            if (!tx) continue;
            out.transactions += 1;
            for (const move of decodeMoves(tx, w.owner, tracked, custodians)) {
              const estimate = estimateMove(exposure, move, this.#deps.alpha);
              const at = priceAt(
                this.#deps.readings(),
                Date.parse(move.at),
                WARNING_RULES.priceToleranceMinutes * 60_000,
              );
              const body: AlertBody = {
                move,
                wallet: { reason: w.reason, holds: w.holds },
                estimate,
                pricesAtMove: at ? [...at].map(([mint, priceUsd]) => ({ mint, priceUsd })) : null,
                snapshot: { id: snap.id, hash: snap.hash },
                rules: { ...WARNING_RULES },
              };
              const row = await this.#deps.alerts.insertAlert({
                at: move.at,
                signature: move.signature,
                mint: move.mint,
                wallet: w.owner,
                body,
              });
              if (row) {
                out.alerts += 1;
                this.#deps.logger.info(
                  {
                    id: row.id,
                    symbol: move.symbol,
                    usd: Math.round(move.valueUsd),
                    kind: move.kind,
                  },
                  "early warning raised",
                );
              }
            }
          }
        } catch (err) {
          this.#deps.logger.warn({ err, wallet: w.owner }, "watch: wallet skipped this pass");
        }
      }
      this.#lastTick = new Date(now).toISOString();
      return out;
    } finally {
      this.#running = false;
    }
  }

  /** Scores every alert whose hour has passed, from the price readings held in memory. */
  async scoreDue(): Promise<number> {
    const now = this.#deps.now?.() ?? Date.now();
    const hour = WARNING_RULES.scoreAfterMinutes * 60_000;
    const tolerance = WARNING_RULES.priceToleranceMinutes * 60_000;
    const due = await this.#deps.alerts.dueForScoring(new Date(now - hour).toISOString(), 50);
    if (due.length === 0) return 0;
    const snap = await this.#deps.latestSnapshot();
    const betas = new Map(
      (snap?.validation?.comovement?.tokens ?? []).flatMap((t) =>
        t.beta === null ? [] : [[t.mint, t.beta] as const],
      ),
    );
    const readings = this.#deps.readings();
    let scored = 0;
    for (const a of due) {
      const t = Date.parse(a.at);
      const before =
        priceAt(readings, t, tolerance) ??
        (a.body.pricesAtMove
          ? new Map(a.body.pricesAtMove.map((p) => [p.mint, p.priceUsd]))
          : null);
      const after = priceAt(readings, t + hour, tolerance);
      // Still within reach of the next reading: wait for it rather than calling it unscorable.
      if (!after && now - (t + hour) < tolerance) continue;
      const symbols = new Map(
        (snap?.body.exposure.holdings ?? [])
          .filter((h) => h.status === "modeled")
          .map((h) => [h.mint, h.symbol]),
      );
      const score = scoreAlert(
        { at: a.at, mint: a.mint, linked: a.body.estimate.stillHolds.map((h) => h.mint) },
        symbols,
        before ?? new Map(),
        after ?? new Map(),
        betas,
      );
      await this.#deps.alerts.setAlertScore(a.id, score);
      scored += 1;
    }
    return scored;
  }
}
