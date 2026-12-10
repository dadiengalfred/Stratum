import { describe, expect, it } from "vitest";
import { type EngineAsset, gridParams, runScenario } from "../src/engine.ts";
import { buildFacts, checkStatement, type Fact, parseExplanation } from "../src/explain.ts";
import { comparePlans } from "../src/plans.ts";

const W = "wallet-shared";
const assets: EngineAsset[] = [
  {
    mint: "A",
    symbol: "AAA",
    priceUsd: 1,
    liquidityUsd: 200_000,
    exchangeDepthUsd: 0,
    userTokens: 10_000,
    holders: [{ owner: W, tokens: 50_000 }],
  },
  {
    mint: "B",
    symbol: "BBB",
    priceUsd: 4,
    liquidityUsd: 80_000,
    exchangeDepthUsd: 0,
    userTokens: 1_000,
    holders: [{ owner: W, tokens: 8_000 }],
  },
];
const grid = { origin: "A", shock: 0.3, liquidityWithdrawal: 0.25 };
const exposure = {
  coverage: { unmodeledValueUsd: 1_234 },
  links: [
    {
      a: "A",
      b: "B",
      sharedWallets: [{ owner: W, shareOfAPct: 40, shareOfBPct: 50 }],
      sharedPools: [],
      commonPair: null,
      evidenceIds: [],
    },
  ],
};
const results = gridParams(grid).map((p) => runScenario(assets, p));

const facts: Fact[] = [
  { id: "F1", text: "The 2 modeled holdings are worth $14.0K." },
  {
    id: "F2",
    text: "In the worst scenario AAA loses $3.2K, 61.5% of the total loss; its price falls 32.0%.",
  },
];
const symbols = ["AAA", "BBB"];

describe("buildFacts", () => {
  it("states the engine's numbers, with sequential ids", () => {
    const f = buildFacts({ view: "stress", exposure, assets, grid, results });
    expect(f.map((x) => x.id)).toEqual(f.map((_, i) => `F${i + 1}`));
    expect(f[0]?.text).toContain("$14.0K");
    expect(
      f.some((x) => x.text.includes("AAA and BBB share 1 of their largest holder wallets")),
    ).toBe(true);
  });

  it("adds plan facts on the response view", () => {
    const policy = { maxNotionalUsd: 1_000, maxTurnoverUsd: 2_000, maxSlippageBps: 100 };
    const report = comparePlans(assets, grid, policy);
    const f = buildFacts({
      view: "response",
      exposure,
      assets,
      grid,
      results,
      plans: { report, policy },
    });
    expect(f.some((x) => x.text.startsWith("The limits are $1.0K per token sold"))).toBe(true);
    expect(f.some((x) => x.text.includes("top-ranked plan"))).toBe(true);
  });
});

describe("checkStatement", () => {
  it("accepts a sentence whose numbers and tokens all come from the cited facts", () => {
    expect(
      checkStatement(
        "AAA carries 61.5% of the loss as its price falls 32%.",
        ["F2"],
        facts,
        symbols,
      ),
    ).toBeNull();
  });

  it("rejects numbers, tokens and wording the facts do not support", () => {
    expect(checkStatement("AAA loses 70% of the loss.", ["F2"], facts, symbols)).toMatch(/70/);
    expect(checkStatement("BBB carries most of the loss.", ["F2"], facts, symbols)).toMatch(/BBB/);
    expect(checkStatement("You should sell AAA.", ["F2"], facts, symbols)).toMatch(/advisory/);
    expect(checkStatement("AAA will crash.", ["F2"], facts, symbols)).toMatch(/advisory/);
    expect(checkStatement("Two holdings matter.", ["F1"], facts, symbols)).toMatch(/spells/);
    expect(checkStatement("AAA loses $3.2K.", ["F9"], facts, symbols)).toMatch(/does not exist/);
    expect(checkStatement("AAA loses $3.2K.", [], facts, symbols)).toMatch(/no facts/);
    // The real failure this guards: a worst-case number attributed to the no-reaction scenario.
    expect(
      checkStatement("With no holder reaction AAA loses $3.2K.", ["F2"], facts, symbols),
    ).toMatch(/no-reaction/);
  });
});

describe("parseExplanation", () => {
  const reply = (body: unknown) => `<think>scratch 99%</think>\n${JSON.stringify(body)}`;

  it("keeps supported points, drops unsupported ones and ignores inlined reasoning", () => {
    const parsed = parseExplanation(
      reply({
        summary: { text: "AAA carries 61.5% of the modeled loss.", facts: ["F2"] },
        points: [
          { text: "The 2 holdings are worth $14.0K.", facts: ["F1"] },
          { text: "AAA will fall 50% more.", facts: ["F2"] },
        ],
      }),
      facts,
      symbols,
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.points).toHaveLength(1);
      expect(parsed.value.dropped).toBe(1);
    }
  });

  it("replaces an unsupported summary with a checked sentence, never shows it", () => {
    const parsed = parseExplanation(
      reply({
        summary: { text: "AAA loses 90%.", facts: ["F2"] },
        points: [
          { text: "AAA carries 61.5% of the loss.", facts: ["F2"] },
          { text: "The 2 holdings are worth $14.0K.", facts: ["F1"] },
        ],
      }),
      facts,
      symbols,
    );
    expect(parsed.ok && parsed.value.summary.text).toBe("AAA carries 61.5% of the loss.");
    expect(parsed.ok && parsed.value.dropped).toBe(1);
  });

  it("refuses the reply when too little survives or the JSON is broken", () => {
    const bad = parseExplanation(
      reply({
        summary: { text: "AAA loses 90%.", facts: ["F2"] },
        points: [{ text: "x", facts: ["F1"] }],
      }),
      facts,
      symbols,
    );
    expect(bad.ok).toBe(false);
    expect(parseExplanation("no json here", facts, symbols).ok).toBe(false);
    expect(parseExplanation(null, facts, symbols).ok).toBe(false);
  });
});
