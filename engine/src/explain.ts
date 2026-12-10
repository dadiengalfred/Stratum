/**
 * Grounded explanations. The engine's output is rendered as numbered facts; a language model may
 * only restate them, citing fact ids, and every sentence is checked against the facts it cites
 * before anything is shown. The model never computes a number and never ranks a plan.
 */
import { z } from "zod";
import type { EngineAsset, ScenarioResult } from "./engine.ts";
import type { Exposure } from "./exposure.ts";
import type { Candidate, PlanReport, Policy } from "./plans.ts";

export interface Fact {
  id: string;
  text: string;
}

export type ExplainView = "stress" | "response";

export interface ExplainInput {
  view: ExplainView;
  exposure: Pick<Exposure, "links"> & {
    coverage: Pick<Exposure["coverage"], "unmodeledValueUsd">;
  };
  assets: EngineAsset[];
  grid: { origin: string; shock: number; liquidityWithdrawal: number };
  results: ScenarioResult[];
  plans?: { report: PlanReport; policy: Policy };
}

const compact = (n: number) => {
  const a = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${sign}$${(a / 1e3).toFixed(1)}K`;
  return `${sign}$${a.toFixed(0)}`;
};
const pct = (f: number) => `${(f * 100).toFixed(1)}%`;
const signed = (f: number) => `${f >= 0 ? "+" : "-"}${pct(Math.abs(f))}`;
const MAX_ASSET_FACTS = 4;
const MAX_LINK_FACTS = 4;
const MAX_PLAN_FACTS = 4;

/** The engine's output as short numbered sentences; the only material a model may use. */
export function buildFacts(input: ExplainInput): Fact[] {
  const { exposure, assets, grid, results } = input;
  const out: string[] = [];
  const sym = (mint: string) => assets.find((a) => a.mint === mint)?.symbol ?? "an unknown token";
  const start = results[0]?.startValueUsd ?? 0;
  if (results.length === 0 || start <= 0) return [];
  const origin = sym(grid.origin);
  const originAsset = assets.find((a) => a.mint === grid.origin);
  const originValue = originAsset ? originAsset.userTokens * originAsset.priceUsd : 0;

  out.push(
    `The ${assets.length} modeled holdings are worth ${compact(start)}. Another ${compact(exposure.coverage.unmodeledValueUsd)} is held but not modeled and is excluded from every scenario.`,
  );
  out.push(
    `The scenario starts with ${origin} falling ${pct(grid.shock)}, with ${pct(grid.liquidityWithdrawal)} of liquidity withdrawn from every pool.`,
  );
  if (originValue > 0) {
    out.push(
      `${origin} is ${pct(originValue / start)} of the modeled value (${compact(originValue)}).`,
    );
  }

  const calm = results.find(
    (r) => r.params.alpha === 0 && r.params.liquidityWithdrawal === grid.liquidityWithdrawal,
  );
  if (calm) {
    out.push(
      `If no holder reacts, the modeled value ends at ${compact(calm.endValueUsd)} (${signed(calm.endValueUsd / start - 1)}).`,
    );
  }
  const worst = results.reduce((w, r) => (r.endValueUsd < w.endValueUsd ? r : w));
  const best = results.reduce((b, r) => (r.endValueUsd > b.endValueUsd ? r : b));
  out.push(
    `In the worst scenario, where holders sell ${pct(worst.params.alpha)} of their loss and ${pct(worst.params.liquidityWithdrawal)} of liquidity is withdrawn, the modeled value ends at ${compact(worst.endValueUsd)} (${signed(worst.endValueUsd / start - 1)}) after ${worst.rounds.length - 1} selling rounds.`,
  );
  out.push(
    `In the mildest scenario the modeled value ends at ${compact(best.endValueUsd)} (${signed(best.endValueUsd / start - 1)}).`,
  );

  const totalLoss = start - worst.endValueUsd;
  const losers = worst.byAsset
    .map((b) => ({ ...b, loss: b.startValueUsd - b.endValueUsd }))
    .filter((b) => b.loss > 0)
    .sort((x, y) => y.loss - x.loss)
    .slice(0, MAX_ASSET_FACTS);
  for (const b of losers) {
    const asset = assets.find((a) => a.mint === b.mint);
    out.push(
      `In the worst scenario ${sym(b.mint)} loses ${compact(b.loss)}, ${pct(b.loss / (totalLoss || 1))} of the total loss; its price falls ${pct(b.drawdown)}.`,
    );
    if (asset && asset.liquidityUsd > 0) {
      out.push(
        `${sym(b.mint)} has ${compact(asset.liquidityUsd)} of trusted DEX liquidity${asset.exchangeDepthUsd > 0 ? ` and ${compact(asset.exchangeDepthUsd)} of exchange bids within 2% of the price` : " and no exchange order books counted"}, while this wallet holds ${compact(b.startValueUsd)} of it.`,
      );
    }
  }

  const relevant = new Set([grid.origin, ...losers.map((l) => l.mint)]);
  const links = exposure.links
    .filter((l) => relevant.has(l.a) || relevant.has(l.b))
    .sort((x, y) => y.sharedWallets.length - x.sharedWallets.length)
    .slice(0, MAX_LINK_FACTS);
  for (const l of links) {
    const parts: string[] = [];
    if (l.sharedWallets.length > 0)
      parts.push(`${l.sharedWallets.length} of their largest holder wallets`);
    if (l.sharedPools.length > 0)
      parts.push(`${l.sharedPools.length} pools trading one against the other`);
    if (l.commonPair) {
      parts.push(
        `a common pair asset carrying ${pct(l.commonPair.shareOfAPct / 100)} and ${pct(l.commonPair.shareOfBPct / 100)} of their liquidity`,
      );
    }
    if (parts.length > 0) out.push(`${sym(l.a)} and ${sym(l.b)} share ${parts.join(", ")}.`);
  }

  if (input.view === "response" && input.plans) {
    const { report, policy } = input.plans;
    const hold = report.candidates.find((c) => c.kind === "hold");
    out.push(
      `The limits are ${compact(policy.maxNotionalUsd)} per token sold, ${compact(policy.maxTurnoverUsd)} in total and ${policy.maxSlippageBps} bps of execution cost per sale.`,
    );
    if (hold) out.push(`Holding ends at ${compact(hold.worstValueUsd)} in the worst scenario.`);
    const top = report.candidates.find((c) => c.rank === 1);
    if (top) {
      out.push(
        `Within the limits, the top-ranked plan is "${top.label}"${top.kind === "exit" ? `, which${planNumbers(top)}` : ""}.`,
      );
    }
    const accepted = report.candidates.filter((c) => c.rank !== null && c.kind === "exit").length;
    out.push(`${accepted} of ${report.candidates.length - 1} exit plans fit within the limits.`);
    const rejected = report.candidates
      .filter((c) => c.rank === null && c.vsHoldWorstUsd > 0)
      .sort((x, y) => y.vsHoldWorstUsd - x.vsHoldWorstUsd)
      .slice(0, MAX_PLAN_FACTS);
    for (const c of rejected) {
      out.push(`"${c.label}"${planNumbers(c)}, but breaks the limits: ${c.rejected[0] ?? ""}.`);
    }
  }

  return out.map((text, i) => ({ id: `F${i + 1}`, text }));
}

function planNumbers(c: Candidate): string {
  if (c.kind === "hold") return "";
  const bps = c.turnoverUsd > 0 ? Math.round((c.costUsd / c.turnoverUsd) * 10_000) : 0;
  const delta = c.vsHoldWorstUsd;
  return ` changes the worst case by ${delta >= 0 ? "+" : "-"}${compact(Math.abs(delta))} versus holding and costs ${compact(c.costUsd)} (${bps} bps) in fees and price impact`;
}

/** Wording a scenario explanation must never use: predictions, certainty or advice. */
export const UNSUPPORTED_WORDING =
  /\b(should|recommend(?:s|ed)?|advis(?:e|able|ed)|guarantee[sd]?|certain(?:ly)? to|will (?:crash|pump|moon|dump|collapse|fall|rise|drop|lose|gain)|buy now|sell now|safe bet|risk[- ]free)\b/i;

/** A spelled-out number cannot be checked against the facts, so it is never trusted. */
const NUMBER_WORDS =
  /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|dozen|half|quarter|double|triple|twice|thrice)\b/i;

/**
 * Scenario conditions a sentence may attach to a number. A number is only as true as the
 * condition it was computed under, so naming a condition requires citing a fact that states it.
 */
const CONDITIONS: { said: RegExp; fact: RegExp; name: string }[] = [
  {
    said: /\b(no (?:holder )?(?:reacts?|reaction|selling)|(?:do|does|don't|do not) (?:not )?react|without (?:any )?(?:holder )?(?:reaction|selling)|calm)\b/i,
    fact: /no holder reacts/i,
    name: "the no-reaction scenario",
  },
  { said: /\bworst\b/i, fact: /\bworst\b/i, name: "the worst scenario" },
  { said: /\b(mildest|best|least severe)\b/i, fact: /\bmildest\b/i, name: "the mildest scenario" },
  {
    said: /\btop-ranked|ranks? first|ranked first\b/i,
    fact: /top-ranked/i,
    name: "the plan ranking",
  },
];

const numbersIn = (s: string) =>
  (
    s
      .replace(/\bF\d+\b/g, "")
      .replace(/,/g, "")
      .match(/\d+(?:\.\d+)?/g) ?? []
  ).map(Number);

const MAX_STATEMENT_CHARS = 320;

/** Why a statement is not supported by the facts it cites, or null when it is. */
export function checkStatement(
  text: string,
  cited: string[],
  facts: Fact[],
  symbols: string[],
): string | null {
  if (text.length === 0 || text.length > MAX_STATEMENT_CHARS) return "empty or too long";
  const sources = cited.map((id) => facts.find((f) => f.id === id));
  if (sources.length === 0) return "cites no facts";
  if (sources.some((f) => !f)) return "cites a fact that does not exist";
  const citedText = sources.map((f) => f?.text ?? "").join(" ");
  if (UNSUPPORTED_WORDING.test(text)) return "uses predictive or advisory wording";
  if (NUMBER_WORDS.test(text)) return "spells out a number";
  const allowed = numbersIn(citedText);
  const stray = numbersIn(text).find((n) => !allowed.some((a) => Math.abs(a - n) < 1e-9));
  if (stray !== undefined) return `uses ${stray}, which is not in the cited facts`;
  const condition = CONDITIONS.find((c) => c.said.test(text) && !c.fact.test(citedText));
  if (condition) return `refers to ${condition.name} without citing a fact that states it`;
  const named = symbols.filter((s) => mentions(text, s));
  const unbacked = named.find((s) => !mentions(citedText, s));
  if (unbacked) return `names ${unbacked} without citing a fact about it`;
  return null;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mentions = (text: string, symbol: string) =>
  new RegExp(`(^|[^A-Za-z0-9])${escapeRegex(symbol)}($|[^A-Za-z0-9])`).test(text);

const Statement = z.object({
  text: z.string().trim().min(1),
  facts: z.array(z.string()).min(1).max(10),
});
const ExplanationSchema = z.object({
  summary: Statement,
  points: z.array(Statement).min(1).max(5),
});
export type Statement = z.infer<typeof Statement>;

export interface Explanation {
  summary: Statement;
  points: Statement[];
  /** Sentences the checker removed. */
  dropped: number;
}

export type ParsedExplanation = { ok: true; value: Explanation } | { ok: false; error: string };

/** Parses and checks a model reply. Untrusted input: anything unsupported is dropped or refused. */
export function parseExplanation(
  content: string | null,
  facts: Fact[],
  symbols: string[],
): ParsedExplanation {
  if (!content) return { ok: false, error: "The reply was empty." };
  // Reasoning models may inline their thinking; it is never stored or shown.
  const text = content.replace(/<think>[\s\S]*?<\/think>/gi, "");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return { ok: false, error: "The reply contained no JSON object." };
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    return { ok: false, error: "The JSON in the reply did not parse." };
  }
  const parsed = ExplanationSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      error: `The JSON did not match the format: ${z.prettifyError(parsed.error)}`,
    };
  }
  const all = [parsed.data.summary, ...parsed.data.points];
  const verdicts = all.map((st) => checkStatement(st.text, st.facts, facts, symbols));
  const kept = all.filter((_, i) => verdicts[i] === null);
  // A failed summary is replaced by the next checked sentence, never shown.
  const [summary, ...points] = kept;
  if (!summary || points.length === 0) {
    const reasons = all
      .map((st, i) => (verdicts[i] ? `"${st.text.slice(0, 60)}" ${verdicts[i]}` : null))
      .filter((r) => r !== null);
    return { ok: false, error: `Too few sentences passed the check: ${reasons.join("; ")}.` };
  }
  return { ok: true, value: { summary, points, dropped: all.length - kept.length } };
}

/** Instructions and the fact sheet for the model. */
export function explainPrompt(view: ExplainView, facts: Fact[]) {
  const focus =
    view === "stress"
      ? "Explain why this wallet's modeled value falls as far as it does: which holdings carry the loss, and which shared holders, pools or pair assets spread it."
      : "Explain how the exit plans compare with holding under these scenarios and limits, and why the top-ranked plan ranks first.";
  return [
    {
      role: "system" as const,
      content: [
        "You explain the output of a deterministic portfolio stress model to a trader.",
        focus,
        "Use only the numbered facts you are given. Every sentence must cite the ids of the facts it relies on.",
        "Copy every number exactly as it is written in the facts you cite, as digits; never compute, round or spell out a number.",
        "Name a token only if a cited fact names it.",
        "Keep each number with the scenario, token or plan its fact gives it; never move a number from one scenario or token to another.",
        "These are conditional scenarios, not forecasts: no predictions, no advice, no recommendations, no hype.",
        'Reply with one JSON object and nothing else: {"summary":{"text":"...","facts":["F1"]},"points":[{"text":"...","facts":["F2","F5"]}]}',
        "The summary is one sentence. Give 2 to 4 points of one sentence each, under 40 words.",
      ].join(" "),
    },
    { role: "user" as const, content: facts.map((f) => `${f.id}: ${f.text}`).join("\n") },
  ];
}
