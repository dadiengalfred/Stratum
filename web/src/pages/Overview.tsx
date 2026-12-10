import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CategoryChart, Spark, TimeChart } from "../components/overview/charts.tsx";
import { ErrorState, PageSkeleton, tokenColor } from "../components/s/kit.tsx";
import { fmtPrice } from "../components/ui/Shared.tsx";
import {
  api,
  type LiveState,
  useAlerts,
  useLive,
  useLoad,
  useMeta,
  useSnapshot,
} from "../lib/api.ts";
import { ago, pct, signedPct, usd, usdCompact, utc } from "../lib/format.ts";
import { linkTo, paths } from "../lib/route.ts";
import { panicName, ranked, useDefaultMatrix } from "../lib/scenario.ts";
import type {
  CaseDetail,
  CaseSummary,
  Matrix,
  Meta,
  Snapshot,
  Validation,
} from "../lib/schemas.ts";
import { queryOf } from "./Lab.tsx";
import { comovementVerdict } from "./Research.tsx";
import "../components/overview/overview.css";

interface Data {
  meta: Meta;
  snapshot: Snapshot;
  validation: Validation | null;
  matrix: Matrix | null;
  cases: CaseSummary[];
  caseDetail: CaseDetail | null;
  live: LiveState;
}

/** Below what a percentage with one decimal can show, a move reads as zero. */
const tone = (v: number | null | undefined) =>
  v === null || v === undefined || Math.abs(v) < 0.0005 ? "" : v < 0 ? "loss" : "gain";

const fall = (v: number | null | undefined) =>
  v === null || v === undefined ? "—" : v < 0.0005 ? "0%" : signedPct(-v);

function Link({ to, children }: { to: string; children: ReactNode }) {
  return (
    <a className="ov-link" href={to} onClick={linkTo(to)}>
      {children}
    </a>
  );
}

function Pending({ children }: { children: ReactNode }) {
  return <p className="ov-pending">{children}</p>;
}

function Intro({ d }: { d: Data }) {
  const s = d.snapshot;
  return (
    <header className="ov-intro">
      <h2>If one Solana token falls, what falls with it?</h2>
      <p>
        Stratum traces the largest holders of each token and models how selling spreads from one
        token to the next through the wallets they share. Everything below comes from snapshot{" "}
        <code>{s.hash.slice(0, 8)}</code>, sealed {ago(s.createdAt)}, and live prices read since.
      </p>
    </header>
  );
}

function strongestOrigin(m: Matrix): string | null {
  let best = { i: -1, v: 0 };
  m.modeledDrawdown.forEach((row, i) => {
    row.forEach((v, j) => {
      if (i !== j && v !== null && v > best.v) best = { i, v };
    });
  });
  return m.assets[best.i]?.mint ?? null;
}

/* The lead section: pick a token, see the basket's fall and who falls with it. */

function Contagion({ d }: { d: Data }) {
  const v = d.validation;
  const m = d.matrix;
  const def = d.meta.defaults;
  const order = v ? ranked(v.sensitivity.rows, v, def) : [];
  const [picked, setPicked] = useState<string | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  // Open on the token whose fall drags another down furthest: the clearest case of contagion.
  const origin = picked ?? (m ? strongestOrigin(m) : null) ?? order[0]?.origin ?? null;

  if (!v || origin === null)
    return (
      <section className="ov-panel">
        <Pending>
          The latest snapshot is being validated. Results appear about a minute after it is sealed.
        </Pending>
      </section>
    );

  const S = v.sensitivity;
  const wi = S.withdrawals.indexOf(def.liquidityWithdrawal);
  const ai = Math.max(0, S.alphas.indexOf(def.alpha));
  const calm = S.alphas.indexOf(0);
  const held = S.rows.find((r) => r.origin === origin)?.basketChange[wi] ?? [];
  const free = S.withCustodians.find((r) => r.origin === origin)?.basketChange[wi] ?? [];
  const symbol = S.rows.find((r) => r.origin === origin)?.symbol ?? "";
  const at = hover ?? ai;
  const level = panicName(d.meta.panicLevels, S.alphas[at] ?? def.alpha);

  return (
    <section className="ov-panel ov-contagion" aria-labelledby="ov-contagion-title">
      <div className="ov-panel-head">
        <h3 id="ov-contagion-title">Contagion from one token</h3>
        <span className="ov-note">Ordered from most to least contagious</span>
      </div>
      <div className="ov-tabs" role="tablist" aria-label="Token that falls first">
        {order.map((o) => (
          <button
            key={o.origin}
            type="button"
            role="tab"
            aria-selected={o.origin === origin}
            onClick={() => {
              setPicked(o.origin);
              setHover(null);
            }}
          >
            <i style={{ background: tokenColor(o.origin) }} />
            {o.symbol}
          </button>
        ))}
      </div>
      <div className="ov-contagion-body">
        <div className="ov-contagion-main">
          <p className="ov-kicker">
            If {symbol} falls {pct(S.shock)} and holders are {level.toLowerCase()}, a basket holding
            all {S.rows.length} tokens equally ends
          </p>
          <div className={`ov-figure ${tone(held[at])}`}>{signedPct(held[at] ?? 0)}</div>
          <dl className="ov-compare">
            <div>
              <dt>If nobody panicked</dt>
              <dd>{calm < 0 ? "—" : signedPct(held[calm] ?? 0)}</dd>
            </div>
            <div>
              <dt>If exchanges and treasuries sold too</dt>
              <dd className={tone(free[at])}>{signedPct(free[at] ?? 0)}</dd>
            </div>
          </dl>
          <CategoryChart
            label={`Basket change after ${symbol} falls ${pct(S.shock)}, by how much holders panic`}
            labels={S.alphas.map((a) => panicName(d.meta.panicLevels, a))}
            active={at}
            onActive={setHover}
            format={(x) => (Math.abs(x) < 0.0005 ? "0%" : signedPct(x))}
            series={[
              { label: "Exchanges and treasuries hold", values: held, color: "var(--loss)" },
              { label: "They sell too", values: free, color: "var(--muted)", dashed: true },
            ]}
          />
          <div className="ov-key">
            <span>
              <i className="solid" /> Exchanges and treasuries hold (default)
            </span>
            <span>
              <i className="dashed" /> They sell too
            </span>
          </div>
        </div>
        <FollowOn d={d} m={m} origin={origin} symbol={symbol} />
      </div>
    </section>
  );
}

function FollowOn({
  d,
  m,
  origin,
  symbol,
}: {
  d: Data;
  m: Matrix | null;
  origin: string;
  symbol: string;
}) {
  const i = m ? m.assets.findIndex((a) => a.mint === origin) : -1;
  if (!m || i < 0)
    return (
      <div className="ov-contagion-side">
        <Pending>Building the exposure matrix for this snapshot.</Pending>
      </div>
    );
  const liquidity = new Map(d.snapshot.assets.map((a) => [a.mint, a.liquidityUsd]));
  const rows = m.assets
    .map((a, j) => ({
      mint: a.mint,
      symbol: a.symbol,
      fall: m.modeledDrawdown[i]?.[j] ?? null,
      shared: m.sharedOwners[i]?.[j] ?? null,
      liquidity: liquidity.get(a.mint) ?? null,
      self: j === i,
    }))
    .filter((r) => !r.self)
    .sort((a, b) => (b.fall ?? -1) - (a.fall ?? -1));
  const top = Math.max(0.01, ...m.modeledDrawdown.flat().map((x) => x ?? 0));
  const p = m.params;
  return (
    <div className="ov-contagion-side">
      <h4>Who falls with {symbol}</h4>
      <p className="ov-small">
        Modelled fall of each token at the default scenario (
        {panicName(d.meta.panicLevels, p.alpha).toLowerCase()} holders, {pct(p.liquidityWithdrawal)}{" "}
        of pool money withdrawn). Shared wallets and liquidity are observed.
      </p>
      {rows.every((r) => (r.fall ?? 0) < 0.0005) && (
        <p className="ov-callout">
          No other token falls at this setting: the {rows.reduce((n, r) => n + (r.shared ?? 0), 0)}{" "}
          wallets {symbol} shares with the others don't sell enough to move them. The basket loss on
          the left is {symbol}'s own fall, deepened as its holders sell more of it.
        </p>
      )}
      <table className="ov-table">
        <thead>
          <tr>
            <th>Token</th>
            <th className="r">Falls</th>
            <th>
              <span className="ov-sr">Size of the fall</span>
            </th>
            <th className="r">Shared wallets</th>
            <th className="r">Pool liquidity</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.mint}>
              <td>
                <span className="ov-sym">
                  <i style={{ background: tokenColor(r.mint) }} />
                  {r.symbol}
                </span>
              </td>
              <td className={`r num ${r.fall !== null && r.fall >= 0.0005 ? "loss" : "dim"}`}>
                {fall(r.fall)}
              </td>
              <td className="ov-bar-cell" aria-hidden="true">
                <span className="ov-bar">
                  <i style={{ width: `${Math.max(0, ((r.fall ?? 0) / top) * 100)}%` }} />
                </span>
              </td>
              <td className="r num">{r.shared ?? "—"}</td>
              <td className="r num dim">{usdCompact(r.liquidity)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Link
        to={paths.lab(
          queryOf({
            origin,
            shock: p.shock,
            alpha: p.alpha,
            liquidityWithdrawal: p.liquidityWithdrawal,
            rounds: d.meta.defaults.rounds,
            custodians: p.custodians,
          }),
        )}
      >
        Play it out wave by wave in the lab
      </Link>
    </div>
  );
}

/* How far to trust it: four facts, each with the page that backs it. */

function Trust({ d }: { d: Data }) {
  const v = d.validation;
  const q = v?.quotes;
  const co = v?.comovement;
  const verdict = comovementVerdict(co);
  const c = d.cases[0];
  const detail = d.caseDetail?.case;
  const s = d.snapshot;
  const held = s.custodians.length + s.treasuries.length;
  return (
    <section className="ov-panel ov-trust" aria-label="How far to trust the model">
      <div>
        <h4>Model against the market</h4>
        <div className="ov-stat">
          {q?.medianAbsError === null || q?.medianAbsError === undefined
            ? "—"
            : pct(q.medianAbsError, 1)}
        </div>
        <p>
          Median gap between the model's sale price and a live Jupiter quote, {q?.compared ?? 0}{" "}
          quotes.
        </p>
        <Link to={paths.research()}>Validation</Link>
      </div>
      <div>
        <h4>Shared holders in past prices</h4>
        <div className="ov-stat">{verdict.value}</div>
        <p>
          {co?.status === "tested" && co.test.pValue !== null
            ? `Pairs that share holders: ${co.linked.residual?.toFixed(2) ?? "—"} correlation after removing SOL, against ${co.unlinked.residual?.toFixed(2) ?? "—"} for the rest. Chance of that gap: ${pct(co.test.pValue, 1)}.`
            : "Tested against about 80 days of hourly prices after each snapshot."}
        </p>
        <Link to={paths.research()}>See the test</Link>
      </div>
      <div>
        <h4>Latest real crash</h4>
        <div className={`ov-stat ${c ? "loss" : ""}`}>
          {c ? `${c.symbol} ${signedPct(-c.drop)}` : "—"}
        </div>
        <p>
          {c ? `${utc(c.at)}. ` : "No crash has met the rules yet."}
          {detail?.counterevidence[0] ?? detail?.observed[0] ?? ""}
        </p>
        {c && <Link to={paths.case(c.id)}>Read the case</Link>}
      </div>
      <div>
        <h4>Held back from selling</h4>
        <div className="ov-stat">{held}</div>
        <p>
          Wallets treated as exchanges ({s.custodians.length}) or team treasuries (
          {s.treasuries.length}). They do not sell because a price fell.
        </p>
        <Link to={paths.observatory()}>Who they are</Link>
      </div>
    </section>
  );
}

/* Live prices against the snapshot. */

const MOVE_KIND = {
  sold: "sold",
  "to exchange": "sent to an exchange",
  sent: "sent away",
} as const;

function EarlyWarning() {
  const { data, error } = useAlerts();
  if (!data)
    return error ? null : (
      <section className="ov-panel ov-trust" aria-busy="true" style={{ minHeight: 120 }} />
    );
  const { watching, scoreboard: b, rules, alerts } = data;
  const last = alerts[0];
  return (
    <section className="ov-panel ov-trust" aria-label="Early warning">
      <div>
        <h4>Wallets watched now</h4>
        <div className="ov-stat">{watching.wallets.length}</div>
        <p>
          {watching.running
            ? `Holders that can carry a fall between tokens. ${watching.lastPass ? `Last checked ${ago(watching.lastPass)}.` : "First pass running."}`
            : "The watcher is not running on this server."}
        </p>
        <Link to={paths.warning()}>Early warning</Link>
      </div>
      <div>
        <h4>Latest alert</h4>
        <div className={`ov-stat ${last ? "loss" : ""}`}>
          {last ? `${last.move.symbol} ${usdCompact(last.move.valueUsd)}` : "None yet"}
        </div>
        <p>
          {last
            ? `A watched wallet ${MOVE_KIND[last.move.kind]} it ${ago(last.at)}. Modelled impact −${pct(last.estimate.saleImpact, 1)}${last.estimate.stillHolds.length ? `; it still holds ${last.estimate.stillHolds.map((h) => h.symbol).join(", ")}.` : "."}`
            : `No watched wallet has moved ${usd(rules.minMoveUsd)} or more of a token since the watcher started.`}
        </p>
        {last && <Link to={paths.warning(last.id)}>Open the alert</Link>}
      </div>
      <div>
        <h4>Forward test</h4>
        <div className="ov-stat">
          {b.comparable ? `${b.linkedFellMore} of ${b.comparable}` : "—"}
        </div>
        <p>
          Alerts where tokens the seller also held fell more than the rest over the next hour, net
          of SOL. {b.comparable < 10 ? "Too few to judge yet." : ""}
        </p>
      </div>
      <div>
        <h4>Alerts raised</h4>
        <div className="ov-stat">{b.alerts}</div>
        <p>{b.scored} scored an hour after the move; none is edited after it is raised.</p>
      </div>
    </section>
  );
}

function Prices({ d }: { d: Data }) {
  const { live, snapshot, matrix } = d;
  const data = live.data;
  const liveBy = new Map(data?.tokens.map((t) => [t.mint, t]) ?? []);
  const series = (mint: string) =>
    data?.points.flatMap((p) => {
      const x = p.changes[mint];
      return x === null || x === undefined ? [] : [x];
    }) ?? [];
  const knockOn = (mint: string) => {
    const j = matrix?.assets.findIndex((a) => a.mint === mint) ?? -1;
    if (!matrix || j < 0) return null;
    let worst = 0;
    let by = "";
    matrix.modeledDrawdown.forEach((row, i) => {
      const x = row[j];
      if (i !== j && x !== null && x !== undefined && x > worst) {
        worst = x;
        by = matrix.assets[i]?.symbol ?? "";
      }
    });
    return { worst, by };
  };
  const rows = snapshot.assets
    .filter((a) => a.status === "modeled")
    .map((a) => ({ a, l: liveBy.get(a.mint), k: knockOn(a.mint) }))
    .sort((x, y) => (x.l?.change ?? 0) - (y.l?.change ?? 0));
  const points =
    data?.points.flatMap((p) =>
      p.basketUsd === null ? [] : [{ t: Date.parse(p.t), v: p.basketUsd }],
    ) ?? [];
  const now = data?.basket.nowUsd ?? null;
  const start = data?.basket.startUsd ?? null;
  const change = now !== null && start ? now / start - 1 : null;

  return (
    <section className="ov-panel" aria-labelledby="ov-prices-title">
      <div className="ov-panel-head">
        <h3 id="ov-prices-title">Prices since the snapshot</h3>
        <span className="ov-note">
          {data?.provenance
            ? `${data.provenance.source}, read ${ago(data.provenance.fetchedAt)}`
            : (live.error ?? "Waiting for the first reading")}
        </span>
      </div>
      <div className="ov-basket">
        <div>
          <p className="ov-small">
            {usd(d.meta.referenceUsd)} of each token at snapshot prices is now worth
          </p>
          <div className="ov-basket-value">
            <b className="num">{now === null ? "—" : usd(now)}</b>
            <span className={`num ${tone(change)}`}>
              {change === null ? "" : signedPct(change)}
            </span>
          </div>
        </div>
        {points.length >= 2 && start !== null ? (
          <TimeChart
            label="Reference basket value since the snapshot"
            points={points}
            reference={start}
            referenceLabel="at snapshot"
            format={(x) => usd(x)}
          />
        ) : (
          <Pending>The line starts once two minutes of prices have been read.</Pending>
        )}
      </div>
      <div className="ov-table-wrap">
        <table className="ov-table">
          <thead>
            <tr>
              <th>Token</th>
              <th className="r">Price</th>
              <th className="r">Since snapshot</th>
              <th className="ov-trend">Trend</th>
              <th className="r hide-sm">Pool liquidity</th>
              <th className="r hide-sm">Worst knock-on</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ a, l, k }) => {
              const ch = l?.change ?? null;
              return (
                <tr key={a.mint}>
                  <td>
                    <span className="ov-sym">
                      <i style={{ background: tokenColor(a.mint) }} />
                      {a.symbol}
                    </span>
                  </td>
                  <td className="r num">{fmtPrice(l?.priceUsd ?? a.priceUsd)}</td>
                  <td className={`r num ${tone(ch)}`}>{ch === null ? "—" : signedPct(ch)}</td>
                  <td className="ov-trend">
                    <Spark
                      values={series(a.mint)}
                      color={
                        tone(ch) === "loss"
                          ? "var(--loss)"
                          : tone(ch) === "gain"
                            ? "var(--gain)"
                            : "var(--muted)"
                      }
                    />
                  </td>
                  <td className="r num dim hide-sm">{usdCompact(a.liquidityUsd)}</td>
                  <td
                    className="r num hide-sm"
                    title={
                      k?.by ? `Worst when ${k.by} falls ${pct(d.meta.defaults.shock)}` : undefined
                    }
                  >
                    <span className={k && k.worst >= 0.0005 ? "loss" : "dim"}>
                      {fall(k?.worst)}
                    </span>
                    {k?.by && k.worst >= 0.0005 ? <span className="dim"> from {k.by}</span> : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/* What the backend did, built only from timestamps the API reported. */

interface FeedEvent {
  at: number;
  text: string;
  note?: { text: string; tone: string };
}

function feedOf(d: Data): FeedEvent[] {
  const s = d.snapshot;
  const events: FeedEvent[] = [];
  const points = d.live.data?.points ?? [];
  points.forEach((p, k) => {
    const prev = k > 0 ? points[k - 1]?.basketUsd : null;
    const move = p.basketUsd !== null && prev ? p.basketUsd / prev - 1 : null;
    events.push({
      at: Date.parse(p.t),
      text: `Read prices for ${s.modeledCount} tokens. Basket ${usd(p.basketUsd)}`,
      note:
        move !== null && Math.abs(move) >= 0.0005
          ? { text: signedPct(move), tone: tone(move) }
          : undefined,
    });
  });
  const sealed = Date.parse(s.createdAt);
  events.push({
    at: sealed,
    text: `Sealed snapshot ${s.hash.slice(0, 8)}: ${s.coverage.wallets} wallets, ${s.coverage.pools} pools`,
  });
  const v = d.validation;
  if (v) {
    const passed = v.checks.filter((c) => c.passed).length;
    events.push({
      at: sealed + 1,
      text: `Validated it: ${passed} of ${v.checks.length} checks pass, ${v.quotes.compared} Jupiter quotes compared`,
    });
  }
  for (const c of d.cases) {
    events.push({
      at: Date.parse(c.createdAt),
      text: `Published a case study: ${c.title}`,
    });
  }
  return events.sort((a, b) => b.at - a.at);
}

const clock = (t: number) =>
  new Date(t).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

function Feed({ events }: { events: FeedEvent[] }) {
  return (
    <ol className="ov-feed">
      {events.map((e) => (
        <li key={`${e.at}-${e.text}`}>
          <time dateTime={new Date(e.at).toISOString()}>{clock(e.at)}</time>
          <span>
            {e.text}
            {e.note && <span className={`num ${e.note.tone}`}> {e.note.text}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

function FeedModal({ events, onClose }: { events: FeedEvent[]; onClose: () => void }) {
  const close = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const back = document.activeElement;
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (back instanceof HTMLElement) back.focus();
    };
  }, [onClose]);
  return createPortal(
    <div className="ov-modal-back" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ov-modal" role="dialog" aria-modal="true" aria-labelledby="ov-feed-title">
        <header>
          <div>
            <h2 id="ov-feed-title">Activity</h2>
            <p>
              {events.length} events. Price readings are kept for the last six hours; snapshots,
              checks and case studies are permanent.
            </p>
          </div>
          <button ref={close} type="button" className="k-btn ghost sm" onClick={onClose}>
            Close
          </button>
        </header>
        <div className="ov-modal-body">
          <Feed events={events} />
        </div>
      </div>
    </div>,
    document.body,
  );
}

function useNow(ms: number) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

function Activity({ d }: { d: Data }) {
  const now = useNow(1000);
  const [open, setOpen] = useState(false);
  const closeModal = useCallback(() => setOpen(false), []);
  const events = feedOf(d);
  const last = d.live.data?.points.at(-1);
  const nextRead = last ? Date.parse(last.t) + 60_000 - now : null;
  const reseal = Date.parse(d.snapshot.createdAt) + d.meta.snapshotHours * 3_600_000 - now;
  return (
    <section className="ov-panel ov-activity" aria-labelledby="ov-activity-title">
      <div className="ov-panel-head">
        <h3 id="ov-activity-title">Activity</h3>
        <span className="ov-note num">
          {nextRead === null
            ? "No price reading yet"
            : nextRead > 0
              ? `Next price read in ${Math.ceil(nextRead / 1000)}s`
              : "Reading prices"}
        </span>
      </div>
      <Feed events={events.slice(0, 6)} />
      <div className="ov-panel-foot">
        <span>
          Next snapshot {reseal > 0 ? `in about ${Math.ceil(reseal / 3_600_000)}h` : "is due now"}
        </span>
        <button type="button" className="ov-link" onClick={() => setOpen(true)}>
          View all {events.length}
        </button>
      </div>
      {open && <FeedModal events={events} onClose={closeModal} />}
    </section>
  );
}

function SnapshotFacts({ d }: { d: Data }) {
  const s = d.snapshot;
  const c = s.coverage;
  const rows: [string, ReactNode][] = [
    ["Tokens modelled", `${c.modeled} of ${c.tokens}`],
    ["Wallets traced", c.wallets],
    ["Wallets holding more than one token", c.sharedWallets],
    ["Programs and vaults set aside", c.programsExcluded],
    ["Trading pools", c.pools],
    ["Holder to token links", c.links],
  ];
  return (
    <section className="ov-panel" aria-labelledby="ov-snap-title">
      <div className="ov-panel-head">
        <h3 id="ov-snap-title">What the snapshot holds</h3>
        <Link to={paths.graph()}>Dependency graph</Link>
      </div>
      <dl className="ov-facts">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd className="num">{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export default function Overview() {
  const meta = useMeta();
  const snapshot = useSnapshot();
  const validation = useLoad("validation", api.validation);
  const matrix = useDefaultMatrix();
  const cases = useLoad("cases", api.cases);
  const live = useLive();
  const firstCase = cases.data?.[0]?.id ?? null;
  const caseDetail = useLoad(firstCase ? `case:${firstCase}` : null, () =>
    firstCase ? api.case(firstCase) : Promise.reject(new Error("No case")),
  );

  if (snapshot.error) return <ErrorState message={snapshot.error} retry={snapshot.retry} />;
  if (meta.error) return <ErrorState message={meta.error} retry={meta.retry} />;
  if (!meta.data || !snapshot.data) return <PageSkeleton />;
  const d: Data = {
    meta: meta.data,
    snapshot: snapshot.data,
    validation: validation.data?.validation ?? null,
    matrix: matrix.data,
    cases: cases.data ?? [],
    caseDetail: caseDetail.data,
    live,
  };

  return (
    <div className="ov">
      <Intro d={d} />
      <Contagion d={d} />
      <Trust d={d} />
      <EarlyWarning />
      <div className="ov-cols">
        <Prices d={d} />
        <div className="ov-stack">
          <Activity d={d} />
          <SnapshotFacts d={d} />
        </div>
      </div>
    </div>
  );
}
