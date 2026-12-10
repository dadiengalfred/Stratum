import { Fragment } from "react";
import {
  Address,
  ErrorState,
  Note,
  Observed,
  PageSkeleton,
  Panel,
  Scenario,
  Stat,
  Sym,
} from "../components/s/kit.tsx";
import { useAlerts } from "../lib/api.ts";
import { ago, pct, signedPct, tokens, usd, utc } from "../lib/format.ts";
import { go, paths, useQuery } from "../lib/route.ts";
import type { Alert, Alerts } from "../lib/schemas.ts";

const KIND: Record<Alert["move"]["kind"], string> = {
  sold: "Sold",
  "to exchange": "Sent to an exchange",
  sent: "Sent to another wallet",
};

const gapText = (gap: number | null | undefined) =>
  gap === null || gap === undefined ? "—" : signedPct(gap);

function ScoreCell({ a, band }: { a: Alert; band: number }) {
  if (!a.score) return <span className="dim">Pending</span>;
  if (a.score.status === "unscorable") return <span className="dim">Not scorable</span>;
  const g = a.score.gap;
  if (g === null) return <span className="dim">Nothing linked</span>;
  return (
    <span className={g < -band ? "loss" : g > band ? "gain" : "dim"}>
      {g < -band ? "Linked fell more" : g > band ? "Linked did better" : "In line"} ({gapText(g)})
    </span>
  );
}

function AlertDetail({ a, rules }: { a: Alert; rules: Alerts["rules"] }) {
  const m = a.move;
  const e = a.estimate;
  const s = a.score;
  return (
    <div className="k-grid" style={{ gap: 16, padding: "4px 0 12px" }}>
      <div className="k-stats">
        <Stat
          label={
            <>
              {KIND[m.kind]} <Observed />
            </>
          }
          value={`${tokens(m.tokens)} ${m.symbol}`}
          sub={`${usd(m.valueUsd)} at the snapshot price · ${utc(a.at)}`}
        />
        <Stat
          label={
            <>
              Price impact of this sale <Scenario>Model</Scenario>
            </>
          }
          value={pct(e.saleImpact, 1)}
          sub={`Selling ${tokens(m.tokens)} ${m.symbol} into its pools at snapshot depth`}
        />
        <Stat
          label="Still holds"
          value={
            e.stillHolds.length
              ? e.stillHolds.map((h) => h.symbol).join(", ")
              : "None of the others"
          }
          sub={
            e.stillHolds.length
              ? `${usd(e.stillHolds.reduce((t, h) => t + h.valueUsd, 0))} that could follow`
              : "No path to another token through this wallet"
          }
        />
      </div>
      {m.kind === "sent" && (
        <Note>
          The tokens went to {m.to.length === 1 ? "a wallet" : "wallets"} Stratum does not know as
          an exchange ({m.to.map((t) => t.slice(0, 4)).join(", ")}…). That can be a deposit address
          at an exchange, or the same owner's other wallet. The estimate assumes it is sold.
        </Note>
      )}
      <div className="k-table-wrap">
        <table className="k-table">
          <thead>
            <tr>
              <th>Token</th>
              <th className="right">This wallet holds</th>
              <th className="right">If it sold all of it</th>
              <th className="right">Knock-on at α {e.alpha}</th>
              <th className="right">Next hour, net of SOL</th>
            </tr>
          </thead>
          <tbody>
            {uniqueMints(a).length === 0 && (
              <tr>
                <td colSpan={5} className="dim">
                  The sale was too small to move other tokens in the model.
                </td>
              </tr>
            )}
            {uniqueMints(a).map((mint) => {
              const held = e.stillHolds.find((h) => h.mint === mint);
              const knock = e.knockOn.find((k) => k.mint === mint);
              const scored =
                s?.linked.find((t) => t.mint === mint) ?? s?.others.find((t) => t.mint === mint);
              const symbol = held?.symbol ?? knock?.symbol ?? scored?.symbol ?? "";
              return (
                <tr key={mint}>
                  <td>
                    <Sym mint={mint} symbol={symbol} />
                  </td>
                  <td className={`right${held ? "" : " dim"}`}>
                    {held ? `${usd(held.valueUsd)} · ${held.sharePct.toFixed(2)}%` : "—"}
                  </td>
                  <td className={`right${held ? "" : " dim"}`}>
                    {held ? `−${pct(held.exitImpact, 1)}` : "—"}
                  </td>
                  <td className="right">{knock ? `−${pct(knock.drawdown, 2)}` : "—"}</td>
                  <td
                    className={`right${scored ? (scored.excess < -rules.noiseBand ? " loss" : scored.excess > rules.noiseBand ? " gain" : " dim") : " dim"}`}
                  >
                    {scored ? signedPct(scored.excess) : s ? "—" : "Pending"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {s ? (
        <Note tone={s.status === "scored" ? undefined : "warn"}>
          {s.verdict}
          {s.status === "scored" && s.market.change !== null
            ? ` SOL moved ${signedPct(s.market.change)} over the same hour.`
            : ""}
        </Note>
      ) : (
        <Note tone="model">
          Scored at{" "}
          {utc(new Date(Date.parse(a.at) + rules.scoreAfterMinutes * 60_000).toISOString())}: prices
          then against prices at the move, with each token's usual reaction to SOL removed.
        </Note>
      )}
      <div className="dim" style={{ fontSize: 12 }}>
        Wallet <Address value={a.wallet} /> · transaction <Address value={a.signature} n={6} /> ·
        snapshot {a.snapshot.hash.slice(0, 8)}
      </div>
    </div>
  );
}

/** Tokens the wallet holds first, then the rest by modelled knock-on. */
function uniqueMints(a: Alert): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (m: string) => {
    if (m !== a.move.mint && !seen.has(m)) {
      seen.add(m);
      out.push(m);
    }
  };
  for (const h of a.estimate.stillHolds) add(h.mint);
  // Knock-ons that round to zero say nothing; held and scored tokens are shown regardless.
  for (const k of a.estimate.knockOn) if (k.drawdown >= 0.00005) add(k.mint);
  for (const t of [...(a.score?.linked ?? []), ...(a.score?.others ?? [])]) add(t.mint);
  return out;
}

export default function Warning() {
  const res = useAlerts();
  const query = useQuery();
  if (res.error && !res.data) return <ErrorState message={res.error} />;
  if (!res.data) return <PageSkeleton />;
  const { watching, scoreboard: board, rules, alerts } = res.data;
  const open = query.get("alert");
  const several = watching.wallets.filter((w) => w.reason === "holds several").length;

  return (
    <div className="k-grid">
      <div className="k-page-head">
        <div>
          <h1>Early warning</h1>
          <p>
            Stratum watches {watching.wallets.length} wallets: {several} that hold several of the
            tracked tokens, and the largest holders of each. When one sells or sends away more than{" "}
            {usd(rules.minMoveUsd)} of a token, it runs the model on that real size and lists what
            the same wallet still holds. {rules.scoreAfterMinutes} minutes later it checks what
            prices did, net of SOL. Every alert is scored, so this page is a running test of the
            model, not a claim.
          </p>
        </div>
      </div>

      {!watching.running && (
        <Note tone="warn">The watcher is not running on this server, so no new alerts arrive.</Note>
      )}

      <div className="k-stats">
        <Stat
          label="Wallets watched"
          value={watching.wallets.length}
          sub={watching.lastPass ? `Last checked ${ago(watching.lastPass)}` : "First pass running"}
        />
        <Stat label="Alerts raised" value={board.alerts} sub={`${board.scored} scored so far`} />
        <Stat
          label="Linked tokens fell more"
          value={board.comparable ? `${board.linkedFellMore} of ${board.comparable}` : "—"}
          tone={
            board.comparable === 0
              ? undefined
              : board.linkedFellMore * 2 > board.comparable
                ? "loss"
                : undefined
          }
          sub="Alerts where the wallet held other tokens"
        />
        <Stat
          label="Average gap"
          value={gapText(board.meanGap)}
          sub="Linked tokens minus the rest, next hour"
        />
      </div>

      <Note tone="model">{board.finding}</Note>

      <Panel
        title="Alerts"
        hint="Newest first. Open one to see the estimate next to what happened."
        action={<Observed />}
        flush
      >
        {alerts.length === 0 ? (
          <div className="k-panel-body">
            <Note>
              No watched wallet has sold or sent {usd(rules.minMoveUsd)} or more of a tracked token
              since the watcher started. Large holders move rarely; this is expected.
            </Note>
          </div>
        ) : (
          <div className="k-table-wrap">
            <table className="k-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>What</th>
                  <th className="right">Value</th>
                  <th className="right">Sale impact</th>
                  <th>Still holds</th>
                  <th>An hour later</th>
                </tr>
              </thead>
              <tbody>
                {alerts.map((a) => {
                  const isOpen = open === a.id;
                  return (
                    <Fragment key={a.id}>
                      <tr
                        onClick={() =>
                          go(isOpen ? paths.warning() : paths.warning(a.id), {
                            replace: true,
                            keepScroll: true,
                          })
                        }
                        style={{ cursor: "pointer" }}
                        aria-expanded={isOpen}
                      >
                        <td className="dim" title={utc(a.at)}>
                          {ago(a.at)}
                        </td>
                        <td>
                          {KIND[a.move.kind]} <strong>{a.move.symbol}</strong>
                        </td>
                        <td className="right">{usd(a.move.valueUsd)}</td>
                        <td className="right">−{pct(a.estimate.saleImpact, 1)}</td>
                        <td className={a.estimate.stillHolds.length ? "" : "dim"}>
                          {a.estimate.stillHolds.map((h) => h.symbol).join(", ") || "—"}
                        </td>
                        <td>
                          <ScoreCell a={a} band={rules.noiseBand} />
                        </td>
                      </tr>
                      {isOpen && (
                        <tr>
                          <td colSpan={6}>
                            <AlertDetail a={a} rules={rules} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel
        title="Who is watched"
        hint="Exchanges and programs are left out: their flows are customers', not a holder reacting to a price."
        action={<Observed />}
        flush
      >
        <div className="k-table-wrap">
          <table className="k-table">
            <thead>
              <tr>
                <th>Wallet</th>
                <th>Why</th>
                <th>Holds (share of supply)</th>
              </tr>
            </thead>
            <tbody>
              {watching.wallets.map((w) => (
                <tr key={w.owner}>
                  <td>
                    <Address value={w.owner} />
                  </td>
                  <td className={w.reason === "holds several" ? "" : "dim"}>
                    {w.reason === "holds several" ? "Holds several" : "Top holder"}
                  </td>
                  <td>{w.holds.map((h) => `${h.symbol} ${h.sharePct.toFixed(2)}%`).join(" · ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
