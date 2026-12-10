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
import { api, useLoad, useMeta } from "../lib/api.ts";
import { pct, signedPct, usd } from "../lib/format.ts";
import type { Defaults } from "../lib/scenario.ts";
import type { Comovement, Validation } from "../lib/schemas.ts";

function Sensitivity({ v, d }: { v: Validation; d: Defaults }) {
  const s = v.sensitivity;
  const incl = new Map(s.withCustodians.map((r) => [r.origin, r]));
  return (
    <div className="k-table-wrap">
      <table className="k-table k-heat">
        <thead>
          <tr>
            <th rowSpan={2}>Shocked token</th>
            {s.withdrawals.map((w) => (
              <th key={w} colSpan={s.alphas.length} className="right">
                {pct(w)} liquidity withdrawn
              </th>
            ))}
            <th className="right">Custodians and treasuries sell</th>
          </tr>
          <tr>
            {s.withdrawals.map((w) => (
              <Fragment key={w}>
                {s.alphas.map((a) => (
                  <th key={`${w}-${a}`} className="right">
                    α {a}
                  </th>
                ))}
              </Fragment>
            ))}
            <th className="right">
              α {d.alpha}, {pct(d.liquidityWithdrawal)}
            </th>
          </tr>
        </thead>
        <tbody>
          {s.rows.map((r) => {
            const other = incl.get(r.origin)?.basketChange[
              s.withdrawals.indexOf(d.liquidityWithdrawal)
            ]?.[s.alphas.indexOf(d.alpha)];
            return (
              <tr key={r.origin}>
                <td>{r.symbol}</td>
                {r.basketChange.map((row, wi) =>
                  row.map((x, ai) => (
                    <td
                      key={`${s.withdrawals[wi]}-${s.alphas[ai]}`}
                      className="cell"
                      style={{
                        background: `color-mix(in srgb, var(--loss) ${Math.round(Math.max(0, Math.min(0.6, -x * 1.2)) * 100)}%, transparent)`,
                      }}
                    >
                      {signedPct(x)}
                    </td>
                  )),
                )}
                <td className="cell dim">{other === undefined ? "—" : signedPct(other)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const corr = (x: number | null) => (x === null ? "—" : x.toFixed(2));
const days = (c: Comovement) =>
  c.window.from && c.window.to
    ? Math.round((Date.parse(c.window.to) - Date.parse(c.window.from)) / 86_400_000)
    : null;

/** Plain verdict for the stat row: what the pre-registered test concluded. */
export function comovementVerdict(c: Comovement | null | undefined) {
  if (!c) return { value: "Pending", tone: undefined };
  if (c.status !== "tested" || c.test.pValue === null)
    return { value: "Untestable", tone: undefined };
  const found = (c.test.observed ?? 0) > 0 && c.test.pValue < c.rules.significance;
  return found
    ? { value: "Effect found", tone: "gain" }
    : { value: "No effect found", tone: "warn" };
}

function ComovementPanel({ c }: { c: Comovement | null | undefined }) {
  if (c === undefined)
    return (
      <Panel title="Do tokens that share holders move together?">
        <Note>This test runs after validation; it reads about 80 days of hourly prices.</Note>
      </Panel>
    );
  if (c === null)
    return (
      <Panel title="Do tokens that share holders move together?">
        <Note tone="error">The price history could not be read for this snapshot.</Note>
      </Panel>
    );
  const shown = [...c.pairs].sort(
    (x, y) =>
      y.sharedWallets - x.sharedWallets ||
      (y.residualCorrelation ?? -1) - (x.residualCorrelation ?? -1),
  );
  const d = days(c);
  return (
    <Panel
      title="Do tokens that share holders move together?"
      hint={`Stratum's model assumes a fall spreads through wallets that hold several tokens. If that happens, such pairs should move together more than the market explains. Hourly prices${d ? ` over ${d} days` : ""}, with each token's reaction to ${c.market.symbol} removed. The rules were fixed before the data was read.`}
      action={<Observed />}
    >
      <div className="k-grid" style={{ gap: 16 }}>
        <p style={{ fontSize: 14, lineHeight: 1.6 }}>{c.finding}</p>
        <div className="k-stats">
          <Stat
            label="Pairs that share holders"
            value={corr(c.linked.residual)}
            sub={`${c.linked.pairs} pairs · correlation after removing ${c.market.symbol}`}
          />
          <Stat
            label="Pairs that do not"
            value={corr(c.unlinked.residual)}
            sub={`${c.unlinked.pairs} pairs`}
          />
          <Stat
            label="Chance of a gap this large"
            value={c.test.pValue === null ? "—" : pct(c.test.pValue, 1)}
            sub={`${c.test.exact ? "All" : "Sampled"} ${c.test.permutations.toLocaleString("en-US")} reshufflings of the tokens`}
          />
          <Stat
            label="Before removing the market"
            value={`${corr(c.linked.raw)} vs ${corr(c.unlinked.raw)}`}
            sub={`Raw correlation; most of it is ${c.market.symbol}`}
          />
        </div>
        <div className="k-table-wrap">
          <table className="k-table">
            <thead>
              <tr>
                <th>Pair</th>
                <th className="right">Shared wallets</th>
                <th className="right">Raw correlation</th>
                <th className="right">After removing {c.market.symbol}</th>
                <th className="right">Fell sharply together</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => (
                <tr key={`${p.a}-${p.b}`}>
                  <td>
                    {p.aSymbol} · {p.bSymbol}
                  </td>
                  <td className={`right${p.sharedWallets ? "" : " dim"}`}>{p.sharedWallets}</td>
                  <td className="right dim">{corr(p.rawCorrelation)}</td>
                  <td className="right">{corr(p.residualCorrelation)}</td>
                  <td
                    className="right dim"
                    title={`Share of one token's worst ${pct(c.rules.tailQuantile)} of hours in which the other was also in its worst ${pct(c.rules.tailQuantile)}`}
                  >
                    {p.tailCoFall === null ? "—" : pct(p.tailCoFall)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul
          className="k-grid muted"
          style={{ gap: 6, paddingLeft: 18, fontSize: 13, lineHeight: 1.5 }}
        >
          {c.caveats.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}

export default function Research() {
  const res = useLoad("validation", api.validation);
  const meta = useMeta().data;
  if (res.error) return <ErrorState message={res.error} retry={res.retry} />;
  if (!res.data) return <PageSkeleton />;
  const v = res.data.validation;
  if (!v)
    return (
      <Note>
        Validation for snapshot {res.data.snapshotHash.slice(0, 8)} is still running. It takes about
        a minute after a snapshot is sealed.
      </Note>
    );
  const passed = v.checks.filter((c) => c.passed).length;
  const q = v.quotes;
  const sizes = [...new Set(q.rows.map((r) => r.sizeUsd))].sort((a, b) => a - b);
  const symbols = [...new Set(q.rows.map((r) => r.symbol))];

  return (
    <div className="k-grid">
      <div className="k-page-head">
        <div>
          <h1>How far to trust the model</h1>
          <p>
            Four kinds of evidence, on snapshot {res.data.snapshotHash.slice(0, 8)}: checks that the
            engine behaves as designed, how close its sale prices are to live Jupiter quotes,
            whether tokens that share holders have moved together in past prices, and how much the
            answer depends on its assumptions. Whether it predicts real crashes is not tested, and
            this page says so rather than implying it.
          </p>
        </div>
      </div>

      <div className="k-stats">
        <Stat
          label="Engine checks passed"
          value={`${passed} of ${v.checks.length}`}
          tone={passed === v.checks.length ? "gain" : "loss"}
        />
        <Stat
          label="Median gap to Jupiter"
          value={q.medianAbsError === null ? "—" : pct(q.medianAbsError, 1)}
          sub={`${q.compared} quotes compared, ${q.missing} missing`}
        />
        <Stat
          label="Largest gap"
          value={q.maxAbsError === null ? "—" : pct(q.maxAbsError, 1)}
          sub="Usually the largest sale in the thinnest pool"
        />
        <Stat
          label="Shared holders in past prices"
          value={comovementVerdict(v.comovement).value}
          tone={comovementVerdict(v.comovement).tone}
          sub={
            v.comovement?.test.pValue === null || v.comovement?.test.pValue === undefined
              ? "See below"
              : `Chance of the gap: ${pct(v.comovement.test.pValue, 1)}`
          }
        />
      </div>

      <Panel title="Engine checks" hint="Run on every snapshot when it is sealed." flush>
        <table className="k-table">
          <tbody>
            {v.checks.map((c) => (
              <tr key={c.name}>
                <td style={{ width: 28 }}>
                  <span className={c.passed ? "gain" : "loss"}>{c.passed ? "✓" : "✗"}</span>
                </td>
                <td>{c.name}</td>
                <td className="muted">{c.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>

      <Panel
        title="Model sale proceeds vs live Jupiter quotes"
        hint="Selling a fixed USD amount of each token for USDC. Negative: the model expects less than Jupiter offers, so it is the more pessimistic of the two. The model uses DEX pools only; Jupiter can also route through other venues."
        action={<Observed />}
        flush
      >
        <div className="k-table-wrap">
          <table className="k-table">
            <thead>
              <tr>
                <th>Token</th>
                {sizes.map((s) => (
                  <th key={s} className="right">
                    Sell {usd(s)}
                  </th>
                ))}
                <th>Jupiter route</th>
              </tr>
            </thead>
            <tbody>
              {symbols.map((sym) => {
                const rows = q.rows.filter((r) => r.symbol === sym);
                return (
                  <tr key={sym}>
                    <td>{sym}</td>
                    {sizes.map((s) => {
                      const r = rows.find((x) => x.sizeUsd === s);
                      const e = r?.relativeError ?? null;
                      return (
                        <td
                          key={s}
                          className="right"
                          title={
                            r ? `Model ${usd(r.modelUsd)} · Jupiter ${usd(r.quoteUsd)}` : undefined
                          }
                        >
                          <span className={e !== null && Math.abs(e) > 0.05 ? "warn" : undefined}>
                            {e === null ? "no quote" : signedPct(e)}
                          </span>
                        </td>
                      );
                    })}
                    <td className="dim" style={{ fontSize: 12 }}>
                      {rows.at(-1)?.route ?? "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      <ComovementPanel c={v.comovement} />

      <Panel
        title="How much the assumptions matter"
        hint={`Equal-weight basket change after a ${pct(v.sensitivity.shock)} shock to each token, across holder response α and liquidity withdrawal. The last column lets likely custodians and treasuries sell too.`}
        action={<Scenario />}
        flush
      >
        {meta && <Sensitivity v={v} d={meta.defaults} />}
      </Panel>

      <div className="k-grid k-cols-2">
        <Panel title="Predictive accuracy: not evaluated">
          <p className="muted" style={{ fontSize: 13, lineHeight: 1.6 }}>
            {v.predictive.reason}
          </p>
        </Panel>
        <Panel title="Assumptions">
          <ul className="k-grid" style={{ gap: 6, paddingLeft: 18, fontSize: 13, lineHeight: 1.5 }}>
            {(meta?.assumptions ?? []).map((a) => (
              <li key={a} className="muted">
                {a}
              </li>
            ))}
            {meta && (
              <li className="muted">
                Wallets in the top holders of {meta.custodianMinTokens} or more of the{" "}
                {meta.universe.length} tokens are treated as likely custodians, and a wallet with{" "}
                {meta.treasuryMinSharePct}% or more of a token's supply as a likely treasury.
                Neither sells unless included.
              </li>
            )}
          </ul>
        </Panel>
      </div>

      {meta && (
        <Panel title="Data sources" flush>
          <table className="k-table">
            <tbody>
              {meta.sources.map((s) => (
                <tr key={s.name}>
                  <td style={{ whiteSpace: "nowrap" }}>{s.name}</td>
                  <td className="muted">{s.use}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}
    </div>
  );
}
