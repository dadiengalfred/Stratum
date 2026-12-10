/** Display formatting. Raw token amounts stay strings/bigint; only USD values are numbers. */

export function usd(n: number | null | undefined, opts: { cents?: boolean } = {}): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  const digits = opts.cents || Math.abs(n) < 10 ? 2 : 0;
  return `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function usdCompact(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  const sign = n < 0 ? "−" : "";
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `${sign}$${(a / 1e3).toFixed(1)}K`;
  return usd(n);
}

export function signedUsd(n: number): string {
  if (Math.abs(n) < 0.5) return "$0";
  return `${n > 0 ? "+" : "−"}${usdCompact(Math.abs(n))}`;
}

export function price(p: number | string | null): string {
  if (p === null) return "—";
  const n = typeof p === "string" ? Number(p) : p;
  if (!Number.isFinite(n)) return "—";
  if (n >= 1)
    return `$${n.toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`;
  return `$${n.toPrecision(3)}`;
}

/** Fraction (0.25) to percent text. */
export function pct(f: number, digits = 0): string {
  return `${(f * 100).toFixed(digits)}%`;
}

export function short(address: string, n = 4): string {
  return address.length <= n * 2 + 1 ? address : `${address.slice(0, n)}…${address.slice(-n)}`;
}

/** Exact decimal text for a raw integer amount; never goes through a float. */
export function units(raw: string | bigint, decimals: number, maxFraction = 4): string {
  const v = typeof raw === "bigint" ? raw : BigInt(raw);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const base = 10n ** BigInt(decimals);
  const whole = (abs / base).toLocaleString("en-US");
  let frac = decimals > 0 ? (abs % base).toString().padStart(decimals, "0") : "";
  frac = frac.slice(0, maxFraction).replace(/0+$/, "");
  return `${neg ? "−" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

/** Display amount for a number of whole tokens (model output, not ledger amounts). */
export function tokens(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

export function ago(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86_400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86_400)}d ago`;
}

export function time(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

/** One-decimal signed percent with a real minus sign: +0.9%, −48.8%. */
export function signedPct(f: number): string {
  const v = Math.abs(f * 100).toFixed(1);
  return v === "0.0" ? "0.0%" : `${f > 0 ? "+" : "−"}${v}%`;
}

/** How hard holders react in a scenario, in words, for any α the engine uses. */
export function alphaLabel(alpha: number): string {
  return alpha === 0 ? "Holders don't react" : `Holders sell ${pct(alpha)} of their loss`;
}

/** Event times are in UTC everywhere they are compared with candles. */
export function utc(iso: string): string {
  return `${new Date(iso).toLocaleString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })} UTC`;
}
