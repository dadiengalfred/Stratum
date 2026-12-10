import {
  Address,
  ErrorState,
  Note,
  Observed,
  PageSkeleton,
  Panel,
  Scenario,
  Sources,
  Stat,
  Sym,
} from "../components/s/kit.tsx";
import { fmtPrice } from "../components/ui/Shared.tsx";
import { api, useLoad, useMeta, useSnapshot } from "../lib/api.ts";
import { pct, signedPct, time, usdCompact } from "../lib/format.ts";
import { linkTo, paths } from "../lib/route.ts";
import { type Defaults, ranked, useDefaultMatrix } from "../lib/scenario.ts";
import type { Matrix, Validation } from "../lib/schemas.ts";

/** The largest modeled fall of one token caused by a shock to another. */
function strongestLink(m: Matrix) {
  let best: { from: string; to: string; fall: number } | null = null;
  m.modeledDrawdown.forEach((row, i) => {
    row.forEach((v, j) => {
      if (i === j || v === null) return;
      if (!best || v > best.fall) {
        best = { from: m.assets[i]?.symbol ?? "", to: m.assets[j]?.symbol ?? "", fall: v };
      }
    });
  });
  return best as { from: string; to: string; fall: number } | null;
}

function Headline({
  v,
  m,
  d,
  tokens,
}: {
  v: Validation;
  m: Matrix | null;
  d: Defaults;
  tokens: number;
}) {
  const held = ranked(v.sensitivity.rows, v, d);
  const free = ranked(v.sensitivity.withCustodians, v, d);
  const worst = held[0];
  const baseline = held[0]
    ? v.sensitivity.rows.find((r) => r.origin === held[0]?.origin)?.basketChange[
        v.sensitivity.withdrawals.indexOf(d.liquidityWithdrawal)
      ]?.[v.sensitivity.alphas.indexOf(0)]
    : undefined;
  const freeWorst = free[0];
  const link = m ? strongestLink(m) : null;
  if (!worst || baseline === undefined || !freeWorst) return null;
  return (
    <div className="k-headline">
      <div className="k-eyebrow">What the latest snapshot shows</div>
      <p style={{ fontSize: 16, lineHeight: 1.5 }}>
        {link && link.fall >= 0.01 ? (
          <>
            The strongest path runs from <b>{link.from}</b> to <b>{link.to}</b>: a{" "}
            {pct(v.sensitivity.shock)} fall in {link.from} pulls {link.to} down{" "}
            <span className="loss">{signedPct(-link.fall)}</span> through wallets that hold both.{" "}
          </>
        ) : null}
        The most contagious origin is <b>{worst.symbol}</b>: an equal-weight basket of all {tokens}{" "}
        tokens ends <span className="loss">{signedPct(worst.change)}</span>, against{" "}
        {signedPct(baseline)} if no holder reacted.
      </p>
      <p className="muted" style={{ fontSize: 13 }}>
        Likely custodians and treasuries are held back by default: they do not sell because a price
        fell. If they sold like any other wallet, the worst case would reach{" "}
        {signedPct(freeWorst.change)}.{" "}
        <Scenario>
          α = {d.alpha}, {pct(d.liquidityWithdrawal)} liquidity withdrawn
        </Scenario>
      </p>
    </div>
  );
}

export default function Observatory() {
  const snapshot = useSnapshot();
  const validation = useLoad("validation", api.validation);
  const meta = useMeta().data;
  const matrix = useDefaultMatrix();
  if (snapshot.error) return <ErrorState message={snapshot.error} retry={snapshot.retry} />;
  const s = snapshot.data;
  if (!s) return <PageSkeleton />;
  const v = validation.data?.validation ?? null;
  const c = s.coverage;

  return (
    <div className="k-grid">
      <div className="k-page-head">
        <div>
          <div className="k-eyebrow">Market dependency research · Solana</div>
          <h1>Who holds Solana's major tokens, and what ties them together</h1>
          <p>
            Stratum reads the largest holders and the trading pools of eight Solana tokens, seals
            them into a snapshot, and models how a fall in one token can spread to the others
            through wallets that hold several of them. Every number below comes from that snapshot.
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <a className="k-btn" href={paths.graph()} onClick={linkTo(paths.graph())}>
            See the graph
          </a>
          <a className="k-btn primary" href={paths.lab()} onClick={linkTo(paths.lab())}>
            Run a scenario
          </a>
        </div>
      </div>

      {v ? (
        meta && <Headline v={v} m={matrix.data} d={meta.defaults} tokens={s.modeledCount} />
      ) : (
        <Note>Validation for this snapshot is still running.</Note>
      )}

      <div className="k-stats">
        <Stat
          label="Tokens modeled"
          value={`${c.modeled} of ${c.tokens}`}
          sub={
            c.holdersMissing.length
              ? `Holders missing: ${c.holdersMissing.join(", ")}`
              : "Holders read for every token"
          }
        />
        <Stat
          label="Wallets in top holders"
          value={c.wallets}
          sub="20 largest accounts per token"
        />
        <Stat
          label="Wallets holding 2+ tokens"
          value={c.sharedWallets}
          sub={`${s.custodians.length} look like custodians`}
        />
        <Stat
          label="Programs excluded"
          value={c.programsExcluded}
          sub="Pools and vaults never sell"
        />
        <Stat label="Trusted pools" value={c.pools} sub={`${c.links} token pairs compared`} />
      </div>

      <Panel
        title="The universe"
        hint="Observed in this snapshot. Select a token to shock it in the lab."
        action={<Observed />}
        flush
      >
        <div className="k-table-wrap">
          <table className="k-table">
            <thead>
              <tr>
                <th>Token</th>
                <th className="right">Price</th>
                <th className="right">DEX liquidity</th>
                <th className="right">Exchange depth ±2%</th>
                <th className="right">Top holders</th>
                <th className="right">Supply in wallets</th>
                <th className="right">Tokens sharing wallets</th>
              </tr>
            </thead>
            <tbody>
              {s.assets.map((a) => (
                <tr
                  key={a.mint}
                  className="clickable"
                  tabIndex={0}
                  onClick={linkTo(paths.lab(`origin=${a.mint}`))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter")
                      linkTo(paths.lab(`origin=${a.mint}`))({ ...e, button: 0 });
                  }}
                >
                  <td>
                    <Sym
                      mint={a.mint}
                      symbol={a.symbol}
                      sub={a.status === "modeled" ? undefined : (a.reason ?? a.status)}
                    />
                  </td>
                  <td className="right">{fmtPrice(a.priceUsd)}</td>
                  <td className="right">{usdCompact(a.liquidityUsd)}</td>
                  <td className="right">
                    <span title={a.exchangeVenues.join(", ")}>
                      {usdCompact(a.exchangeDepthUsd)}
                    </span>
                  </td>
                  <td className="right">
                    {a.walletHolders} wallets
                    <span className="dim"> · {a.programHolders} programs</span>
                  </td>
                  <td className="right">{a.walletSharePct.toFixed(1)}%</td>
                  <td className="right">{a.linkedTokens} of 7</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <div className="k-grid k-cols-2">
        <Panel
          title="Held back from selling"
          hint="Two disclosed rules. Switch them off in the lab or the matrix to see how much they matter."
        >
          <div className="k-grid" style={{ gap: 10, fontSize: 13 }}>
            <p className="muted">{s.custodianRule}.</p>
            {s.custodians.map((o) => (
              <div key={o} style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <Address value={o} n={6} />
                <span className="dim">custodian</span>
              </div>
            ))}
            <p className="muted" style={{ marginTop: 6 }}>
              {s.treasuryRule}.
            </p>
            {s.treasuries.map((t) => (
              <div
                key={`${t.owner}-${t.mint}`}
                style={{ display: "flex", justifyContent: "space-between", gap: 8 }}
              >
                <Address value={t.owner} n={6} />
                <span className="dim">
                  {t.sharePct.toFixed(1)}% of {t.symbol}
                </span>
              </div>
            ))}
            <p className="dim" style={{ fontSize: 12 }}>
              Rules, not labels: Stratum does not name who controls any address.
            </p>
          </div>
        </Panel>
        <Panel
          title="This snapshot"
          hint={`Rebuilt when older than ${meta?.snapshotHours ?? "—"} hours; sealed with a hash so results can be reproduced.`}
        >
          <dl className="k-kv">
            <dt className="muted">Observed</dt>
            <dd>{time(s.createdAt)}</dd>
            <dt className="muted">Snapshot</dt>
            <dd className="k-hash">{s.id}</dd>
            <dt className="muted">Hash</dt>
            <dd className="k-hash">{s.hash}</dd>
            <dt className="muted">Model</dt>
            <dd>{s.model}</dd>
            <dt className="muted">Sources</dt>
            <dd>
              <Sources items={s.sources} />
            </dd>
          </dl>
        </Panel>
      </div>
    </div>
  );
}
