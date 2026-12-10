import type { CSSProperties, ReactNode } from "react";

export const FONT = "'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif";
/** Only for addresses, hashes and ids, where character alignment matters. */
export const MONO = "'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, monospace";

/**
 * Neutral surfaces; colour carries meaning only: green/amber/red for risk and direction,
 * the accent for actions and the current page.
 */
export const C = {
  bg: "var(--bg)",
  side: "var(--side)",
  card: "var(--panel)",
  card2: "var(--panel-2)",
  border: "var(--line-2)",
  border2: "var(--line)",
  accent: "var(--accent)",
  accentSoft: "var(--accent-soft)",
  green: "var(--gain)",
  amber: "var(--warn)",
  red: "var(--loss)",
  blue: "var(--model)",
  text: "var(--text)",
  muted: "var(--text-2)",
  subtle: "var(--muted)",
  faint: "var(--dim)",
  dim: "var(--faint)",
  dimmer: "var(--line-2)",
};

export const trunc = (s: string | null | undefined, n = 10) =>
  s ? (s.length <= n + 4 ? s : `${s.slice(0, n)}…${s.slice(-4)}`) : "—";

export const timeAgo = (ms: number) => {
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

/** Signed percent colour: up green, down red, anything that rounds to 0.0% neutral. */
export const changeColor = (n: number | null | undefined) =>
  n === null || n === undefined || Math.abs(n) < 0.05 ? C.subtle : n > 0 ? C.green : C.red;

/** Two-decimal percent that never shows -0.00%. */
export const fmtPct2 = (n: number) => `${(Math.abs(n) < 0.005 ? 0 : n).toFixed(2)}%`;

/** One-decimal signed change; values that round to zero show as 0.0% rather than -0.0%. */
export const fmtChange = (n: number | null | undefined) =>
  n === null || n === undefined
    ? "—"
    : Math.abs(n) < 0.05
      ? "0.0%"
      : `${n > 0 ? "+" : ""}${n.toFixed(1)}%`;

const SUBSCRIPT = "₀₁₂₃₄₅₆₇₈₉";

/** Token prices: $0.0₅1919 for tiny values instead of a wall of zeros. */
export function fmtPrice(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  if (n >= 1000) return `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  if (n >= 1) return `$${n.toFixed(n >= 100 ? 2 : 3)}`;
  if (n === 0) return "$0";
  // Zeros between the decimal point and the first significant digit.
  const zeros = Math.ceil(-Math.log10(n)) - 1;
  if (zeros < 4) return `$${n.toFixed(zeros + 4)}`;
  const digits = (n * 10 ** (zeros + 4)).toFixed(0);
  const sub = String(zeros)
    .split("")
    .map((d) => SUBSCRIPT[Number(d)])
    .join("");
  return `$0.0${sub}${digits}`;
}

const DEX_NAMES: Record<string, string> = {
  "raydium-clmm": "Raydium CLMM",
  raydium: "Raydium",
  "raydium-cp": "Raydium CPMM",
  orca: "Orca",
  meteora: "Meteora",
  "meteora-dlmm": "Meteora DLMM",
  "meteora-damm-v2": "Meteora DAMM v2",
  zerofi: "ZeroFi",
  phoenix: "Phoenix",
  lifinity: "Lifinity",
  "lifinity-v2": "Lifinity v2",
  pumpswap: "PumpSwap",
  "pump-fun": "Pump.fun",
  invariant: "Invariant",
  saber: "Saber",
  fluxbeam: "FluxBeam",
  openbook: "OpenBook",
  "openbook-v2": "OpenBook v2",
  solfi: "SolFi",
  "byreal-clmm": "Byreal CLMM",
  "goosefx-gamma": "GooseFX Gamma",
};

/** CoinGecko dex ids → readable names; unknown ids are title-cased rather than shown raw. */
export function dexName(id: string): string {
  return (
    DEX_NAMES[id] ??
    id
      .split(/[-_]/)
      .map((w) => (w.length <= 4 && /\d|clmm|amm|dlmm/i.test(w) ? w.toUpperCase() : w))
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ")
  );
}

export const Pill = ({ col, children }: { col: string; children: ReactNode }) => (
  <span
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: 5,
      padding: "2px 8px",
      borderRadius: 6,
      fontSize: 12,
      fontWeight: 500,
      background: `${col}1f`,
      color: col,
      whiteSpace: "nowrap",
      lineHeight: 1.5,
    }}
  >
    {children}
  </span>
);

export const Row = ({
  label,
  val,
  valCol = C.text,
  mono = false,
}: {
  label: string;
  val: ReactNode;
  valCol?: string;
  mono?: boolean;
}) => (
  <div
    style={{
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      gap: 12,
      padding: "9px 0",
      borderBottom: `1px solid ${C.border2}`,
      fontSize: 13,
    }}
  >
    {/* Both sides may wrap so a long label or value never pushes the row past a phone screen. */}
    <span style={{ color: C.subtle, flex: "1 1 0", minWidth: 0 }}>{label}</span>
    <span
      style={{
        color: valCol,
        textAlign: "right",
        // Short values keep their width; only long ones (addresses, endpoints) wrap at the cap.
        flex: "0 0 auto",
        maxWidth: "65%",
        overflowWrap: "anywhere",
        ...(mono && { fontSize: 12 }),
      }}
    >
      {val}
    </span>
  </div>
);

export const SecTitle = ({ children }: { children: ReactNode }) => (
  <div style={{ fontSize: 14, fontWeight: 600, color: C.text, marginBottom: 12 }}>{children}</div>
);

export const Card = ({
  title,
  sub,
  action,
  children,
  pad = true,
  style,
}: {
  title?: ReactNode;
  sub?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  pad?: boolean;
  style?: CSSProperties;
}) => (
  <section
    style={{
      background: C.card,
      border: `1px solid ${C.border}`,
      borderRadius: 10,
      minWidth: 0,
      ...style,
    }}
  >
    {(title || action) && (
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          padding: "14px 16px",
          borderBottom: `1px solid ${C.border2}`,
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: C.text }}>{title}</div>
          {sub && <div style={{ fontSize: 12, color: C.subtle, marginTop: 2 }}>{sub}</div>}
        </div>
        {action}
      </header>
    )}
    <div style={pad ? { padding: "12px 16px" } : undefined}>{children}</div>
  </section>
);

export const LinkButton = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button
    type="button"
    onClick={onClick}
    style={{ ...bareButton, fontSize: 13, color: C.subtle, whiteSpace: "nowrap" }}
  >
    {children}
  </button>
);

export const Button = ({
  onClick,
  children,
  primary = false,
  disabled = false,
}: {
  onClick: () => void;
  children: ReactNode;
  primary?: boolean;
  disabled?: boolean;
}) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: 6,
      padding: "7px 12px",
      borderRadius: 7,
      border: `1px solid ${primary ? C.accent : C.border}`,
      background: disabled ? C.card2 : primary ? C.accent : C.card2,
      color: disabled ? C.faint : primary ? "var(--accent-ink)" : C.muted,
      fontFamily: "inherit",
      fontSize: 13,
      fontWeight: 500,
      cursor: disabled ? "not-allowed" : "pointer",
      whiteSpace: "nowrap",
    }}
  >
    {children}
  </button>
);

/** Table header/cell styles shared by every list on the dashboard. */
export const th: CSSProperties = {
  fontSize: 12,
  fontWeight: 500,
  color: C.faint,
  textAlign: "left",
  padding: "9px 12px",
  borderBottom: `1px solid ${C.border2}`,
  whiteSpace: "nowrap",
};
export const td: CSSProperties = {
  fontSize: 13,
  color: C.muted,
  padding: "11px 12px",
  borderBottom: `1px solid ${C.border2}`,
  whiteSpace: "nowrap",
};

/** Resets native button styling so clickable rows keep the reference look while staying accessible. */
export const bareButton = {
  background: "none",
  border: "none",
  padding: 0,
  margin: 0,
  font: "inherit",
  color: "inherit",
  textAlign: "inherit",
  cursor: "pointer",
} as const;
