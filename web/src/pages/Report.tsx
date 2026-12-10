import { Copy, ErrorState, Note, PageSkeleton, Panel, Scenario } from "../components/s/kit.tsx";
import { api, useLoad } from "../lib/api.ts";
import { pct, time } from "../lib/format.ts";
import { linkTo, paths } from "../lib/route.ts";
import { queryOf, SimulationView } from "./Lab.tsx";

export default function ReportPage({ id }: { id: string }) {
  const report = useLoad(`report:${id}`, () => api.report(id));
  if (report.error) return <ErrorState message={report.error} retry={report.retry} />;
  const r = report.data;
  if (!r) return <PageSkeleton />;
  const p = r.params;
  const symbol = r.simulation.impacts.find((i) => i.mint === p.origin)?.symbol ?? p.origin;
  const labUrl = paths.lab(queryOf(p));

  return (
    <div className="k-grid">
      <div className="k-page-head">
        <div>
          <div className="k-eyebrow">Shared report · {time(r.createdAt)}</div>
          <h1>
            {symbol} −{pct(p.shock)}, holders respond at α {p.alpha}
          </h1>
          <p>
            {pct(p.liquidityWithdrawal)} of pool liquidity withdrawn, up to {p.rounds} rounds,
            likely custodians and treasuries{" "}
            {p.custodians === "exclude" ? "holding" : "selling like any wallet"}. Run on the
            snapshot observed {time(r.snapshot.observedAt)}.{" "}
            <Scenario>Conditional scenario, not a forecast</Scenario>
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Copy text={window.location.href} label="Copy link" />
          <a className="k-btn" href={api.reportMarkdownUrl(r.id)}>
            Download Markdown
          </a>
          <a className="k-btn primary" href={labUrl} onClick={linkTo(labUrl)}>
            Open in the lab
          </a>
        </div>
      </div>

      {r.reproduced ? (
        <Note tone="model">
          Reproduced just now: re-running these settings on the same snapshot gives the same result
          hash as when the report was created.
        </Note>
      ) : (
        <Note tone="warn">
          Re-running these settings today gives a different result hash than when the report was
          created. The engine has changed since; the figures below are today's.
        </Note>
      )}

      <SimulationView sim={r.simulation} />

      <div className="k-grid k-cols-2">
        <Panel title="Record">
          <dl className="k-kv" style={{ fontSize: 12 }}>
            <dt className="muted">Report</dt>
            <dd className="k-hash">{r.id}</dd>
            <dt className="muted">Snapshot</dt>
            <dd className="k-hash">{r.snapshot.id}</dd>
            <dt className="muted">Snapshot hash</dt>
            <dd className="k-hash">{r.snapshot.hash}</dd>
            <dt className="muted">Result hash</dt>
            <dd className="k-hash">{r.resultHash}</dd>
            <dt className="muted">Manifest hash</dt>
            <dd className="k-hash">{r.manifestHash}</dd>
            <dt className="muted">Model</dt>
            <dd>{r.simulation.model}</dd>
          </dl>
        </Panel>
        <Panel title="Assumptions and sources">
          <ul className="k-grid" style={{ gap: 6, paddingLeft: 18, fontSize: 13, lineHeight: 1.5 }}>
            {r.assumptions.map((a) => (
              <li key={a} className="muted">
                {a}
              </li>
            ))}
          </ul>
          <p className="dim" style={{ fontSize: 12, marginTop: 10 }}>
            {r.sources.map((s) => s.name).join(" · ")}
          </p>
        </Panel>
      </div>
    </div>
  );
}
