import { Fragment } from "react";
import {
  ErrorState,
  Note,
  Observed,
  PageSkeleton,
  Panel,
  Scenario,
  Stat,
} from "../components/s/kit.tsx";
import { api, useLoad } from "../lib/api.ts";
import { pct, signedPct, time, usdCompact, utc } from "../lib/format.ts";
import { linkTo, paths } from "../lib/route.ts";
import type { CaseStudy } from "../lib/schemas.ts";
import { queryOf, SimulationView } from "./Lab.tsx";

export function CaseList() {
  const cases = useLoad("cases", api.cases);
  if (cases.error) return <ErrorState message={cases.error} retry={cases.retry} />;
  if (!cases.data) return <PageSkeleton />;
  return (
    <div className="k-grid">
      <div className="k-page-head">
        <div>
          <h1>What actually happened</h1>
          <p>
            Cases are chosen by a rule fixed in advance, not picked after the fact: a token in the
            universe falls at least 15% from open to low inside one 15-minute candle. Each case
            reports what moved, what argues against contagion, and what the data cannot show.
          </p>
        </div>
      </div>
      {cases.data.length === 0 ? (
        <Note>No event in the collected history met the rule yet. None is shown in its place.</Note>
      ) : (
        cases.data.map((c) => (
          <a
            key={c.id}
            href={paths.case(c.id)}
            onClick={linkTo(paths.case(c.id))}
            className="k-panel"
            style={{ textDecoration: "none", display: "block" }}
          >
            <div className="k-panel-head">
              <div>
                <h3>{c.title}</h3>
                <p>
                  {utc(c.at)} · published {time(c.createdAt)} · hash {c.hash.slice(0, 12)}
                </p>
              </div>
              <Observed />
            </div>
          </a>
        ))
      )}
    </div>
  );
}

const W = 760;
const H = 220;

/** Candles for the origin token around the event; the qualifying candle is outlined. */
function Chart({ c }: { c: CaseStudy }) {
  const rows = c.chronology;
  if (rows.length === 0) return <p className="muted">No candles stored for this window.</p>;
  const lo = Math.min(...rows.map((r) => r.low));
  const hi = Math.max(...rows.map((r) => r.high));
  const y = (v: number) => 12 + ((hi - v) / (hi - lo || 1)) * (H - 36);
  const step = W / rows.length;
  return (
    <svg
      className="k-graph"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={`${c.event.symbol} 15-minute candles around the event`}
    >
      {rows.map((r, i) => {
        const x = i * step + step / 2;
        const up = r.close >= r.open;
        const color = up ? "var(--gain)" : "var(--loss)";
        const event = r.at === c.event.at;
        return (
          <g key={r.at}>
            <title>{`${r.at.slice(11, 16)} UTC · open ${r.open.toPrecision(4)} · low ${r.low.toPrecision(4)} · close ${r.close.toPrecision(4)} · ${usdCompact(r.volumeUsd)}`}</title>
            {event && (
              <rect x={x - step / 2} y={4} width={step} height={H - 24} fill="var(--accent-soft)" />
            )}
            <line x1={x} x2={x} y1={y(r.high)} y2={y(r.low)} stroke={color} strokeWidth={1} />
            <rect
              x={x - step * 0.3}
              y={y(Math.max(r.open, r.close))}
              width={step * 0.6}
              height={Math.max(1, Math.abs(y(r.open) - y(r.close)))}
              fill={color}
            />
          </g>
        );
      })}
      {rows.map((r, i) =>
        i % 4 === 0 ? (
          <text
            key={`t${r.at}`}
            x={i * step + step / 2}
            y={H - 4}
            fontSize={10}
            textAnchor="middle"
            fill="var(--dim)"
          >
            {r.at.slice(11, 16)}
          </text>
        ) : null,
      )}
    </svg>
  );
}

export default function CasePage({ id }: { id: string }) {
  const detail = useLoad(`case:${id}`, () => api.case(id));
  if (detail.error) return <ErrorState message={detail.error} retry={detail.retry} />;
  if (!detail.data) return <PageSkeleton />;
  const { case: c, scenario } = detail.data;
  const fell = c.followOn.filter((f) => f.fellPastThreshold).length;
  const measured = c.followOn.filter((f) => f.fellPastThreshold !== null).length;

  return (
    <div className="k-grid">
      <div className="k-page-head">
        <div>
          <div className="k-eyebrow">Case study · observed</div>
          <h1>{c.title}</h1>
          <p>
            {c.event.symbol} in the {c.event.poolName} pool, {utc(c.event.at)}. Found by rule:{" "}
            {c.selection.eventsFound} qualifying event{c.selection.eventsFound === 1 ? "" : "s"} in{" "}
            {c.selection.universe.length} tokens from {c.selection.historyFrom.slice(0, 10)} to{" "}
            {c.selection.historyTo.slice(0, 10)}.
          </p>
        </div>
      </div>

      <div className="k-stats">
        <Stat
          label="Worst fall in one candle"
          value={`−${pct(c.event.drop, 1)}`}
          tone="loss"
          sub={`${c.event.candles} candle${c.event.candles > 1 ? "s" : ""} met the rule`}
        />
        <Stat
          label="Volume in that candle"
          value={usdCompact(c.event.volumeUsd)}
          sub={c.event.poolName}
        />
        <Stat label="Other tokens down 5%+ within 1h" value={`${fell} of ${measured}`} />
        <Stat
          label={`${c.market.symbol} in the same hour`}
          value={c.market.worst === null ? "—" : signedPct(c.market.worst)}
          tone={c.market.worst !== null && c.market.worst <= -0.03 ? "loss" : undefined}
          sub="Worst point: the market factor"
        />
      </div>

      <Panel
        title={`${c.event.symbol}, 15-minute candles`}
        hint="Two hours before to three hours after. The shaded candle is the one that met the rule."
        action={<Observed />}
      >
        <Chart c={c} />
      </Panel>

      <div className="k-grid k-cols-2">
        <Panel title="What was observed" action={<Observed />}>
          <ul className="k-grid" style={{ gap: 8, paddingLeft: 18, fontSize: 13, lineHeight: 1.5 }}>
            {c.observed.map((o) => (
              <li key={o}>{o}</li>
            ))}
          </ul>
        </Panel>
        <Panel title="What argues against contagion">
          {c.counterevidence.length === 0 ? (
            <p className="muted" style={{ fontSize: 13 }}>
              Nothing in the candles argues against it.
            </p>
          ) : (
            <ul
              className="k-grid"
              style={{ gap: 8, paddingLeft: 18, fontSize: 13, lineHeight: 1.5 }}
            >
              {c.counterevidence.map((o) => (
                <li key={o}>{o}</li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel
        title="The hour after, token by token"
        hint={`From the open of the event candle to the end of the next ${c.rules.followMinutes ?? 60} minutes.`}
        action={<Observed />}
        flush
      >
        <div className="k-table-wrap">
          <table className="k-table">
            <thead>
              <tr>
                <th>Token</th>
                <th className="right">Change over the hour</th>
                <th className="right">Worst point</th>
                <th className="right">Fell 5% or more</th>
              </tr>
            </thead>
            <tbody>
              {[
                ...c.followOn,
                {
                  mint: "market",
                  symbol: `${c.market.symbol} (market)`,
                  change: c.market.change,
                  worst: c.market.worst,
                  fellPastThreshold: null,
                },
              ].map((f) => (
                <tr key={f.mint} className={f.mint === "market" ? "baseline" : undefined}>
                  <td>{f.symbol}</td>
                  <td className="right">{f.change === null ? "—" : signedPct(f.change)}</td>
                  <td className={`right ${f.worst !== null && f.worst <= -0.05 ? "loss" : ""}`}>
                    {f.worst === null ? "—" : signedPct(f.worst)}
                  </td>
                  <td className="right">
                    {f.fellPastThreshold === null ? "" : f.fellPastThreshold ? "Yes" : "No"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="What this case cannot tell you">
        <ul className="k-grid" style={{ gap: 8, paddingLeft: 18, fontSize: 13, lineHeight: 1.5 }}>
          {c.cannotConclude.map((o) => (
            <li key={o}>{o}</li>
          ))}
        </ul>
      </Panel>

      {scenario && (
        <div className="k-grid">
          <Note tone="model">
            <div>
              <b>A separate question: the same fall today.</b> Below, the model applies a{" "}
              {pct(scenario.simulation.params.shock)} shock to {c.event.symbol} using holders and
              pools observed {time(scenario.snapshotObservedAt)}, not those of{" "}
              {c.event.at.slice(0, 10)}. It is not a replay of the event. <Scenario />{" "}
              <a
                href={paths.lab(queryOf(scenario.simulation.params))}
                onClick={linkTo(paths.lab(queryOf(scenario.simulation.params)))}
              >
                Open in the lab
              </a>
            </div>
          </Note>
          <SimulationView sim={scenario.simulation} />
        </div>
      )}

      <Panel title="Sources and record">
        <dl className="k-kv" style={{ fontSize: 12 }}>
          {c.sources.map((s) => (
            <Fragment key={s.name}>
              <dt className="muted">{s.name}</dt>
              <dd>{s.detail}</dd>
            </Fragment>
          ))}
          <dt className="muted">Published</dt>
          <dd>{time(detail.data.publishedAt)}</dd>
          <dt className="muted">Hash</dt>
          <dd className="k-hash">{detail.data.hash}</dd>
        </dl>
      </Panel>
    </div>
  );
}
