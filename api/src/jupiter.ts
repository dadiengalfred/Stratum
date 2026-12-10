/**
 * Live quotes from Jupiter, used to check the model. Read-only: it never builds, signs or sends a transaction.
 * When Jupiter is unreachable the caller gets an explicit "unavailable", never a made-up quote.
 */
import { HttpClient, type HttpClientOptions, RateLimiter } from "@repo/http";
import { z } from "zod";

const Quote = z.looseObject({
  inputMint: z.string(),
  inAmount: z.string().regex(/^\d+$/),
  outputMint: z.string(),
  outAmount: z.string().regex(/^\d+$/),
  otherAmountThreshold: z.string().regex(/^\d+$/),
  slippageBps: z.number().int(),
  priceImpactPct: z.string(),
  contextSlot: z.number().int().optional(),
  routePlan: z.array(
    z.looseObject({
      percent: z.number(),
      swapInfo: z.looseObject({ label: z.string().optional(), ammKey: z.string() }),
    }),
  ),
});

export type QuoteView =
  | {
      available: true;
      inputMint: string;
      outputMint: string;
      inAmountRaw: string;
      outAmountRaw: string;
      /** Minimum output after slippage: what a real swap would guarantee. */
      minOutRaw: string;
      slippageBps: number;
      priceImpactPct: number;
      route: { label: string; percent: number }[];
      contextSlot: number | null;
      fetchedAt: string;
      source: "jupiter";
    }
  | { available: false; reason: string; fetchedAt: string };

export interface QuoteRequest {
  inputMint: string;
  outputMint: string;
  amountRaw: string;
  slippageBps: number;
}

export function createJupiterQuotes(
  overrides: Partial<HttpClientOptions> = {},
  now: () => Date = () => new Date(),
  onError: (error: unknown) => void = () => {},
) {
  const http = new HttpClient({
    service: "jupiter",
    baseUrl: "https://lite-api.jup.ag/swap/v1/",
    timeoutMs: 8_000,
    maxAttempts: 2,
    // The free tier is rate limited; stay well under it.
    rateLimiter: new RateLimiter(50),
    ...overrides,
  });

  return async function quote(req: QuoteRequest): Promise<QuoteView> {
    const fetchedAt = now().toISOString();
    try {
      const q = await http.request({
        path: "quote",
        query: {
          inputMint: req.inputMint,
          outputMint: req.outputMint,
          amount: req.amountRaw,
          slippageBps: req.slippageBps,
          swapMode: "ExactIn",
        },
        schema: Quote,
      });
      return {
        available: true,
        inputMint: q.inputMint,
        outputMint: q.outputMint,
        inAmountRaw: q.inAmount,
        outAmountRaw: q.outAmount,
        minOutRaw: q.otherAmountThreshold,
        slippageBps: q.slippageBps,
        priceImpactPct: Number(q.priceImpactPct) * 100,
        route: q.routePlan.map((r) => ({
          label: r.swapInfo.label ?? "Unknown",
          percent: r.percent,
        })),
        contextSlot: q.contextSlot ?? null,
        fetchedAt,
        source: "jupiter",
      };
    } catch (error) {
      // Provider detail goes to logs; the user only needs to know there is no live quote.
      onError(error);
      return {
        available: false,
        reason: "Jupiter returned no route for this trade right now",
        fetchedAt,
      };
    }
  };
}
