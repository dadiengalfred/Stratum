import { z } from "zod";

/** Base58, 32-byte public key: 32–44 chars, excluding 0, O, I, l. */
export const SolanaAddress = z
  .string()
  .regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, "Invalid Solana address")
  .brand<"SolanaAddress">();
export type SolanaAddress = z.infer<typeof SolanaAddress>;

/** `nexus` marks values Nexus derived itself (stored history, models), not fetched. */
export const DataSource = z.enum(["coingecko", "helius", "nexus", "fixture"]);
export type DataSource = z.infer<typeof DataSource>;

/**
 * Every piece of market data carries where it came from and when. `observedAt`
 * is the provider's own timestamp when it reports one; `fetchedAt` is ours.
 * Fixture data is always flagged so the UI can never present it as live.
 */
export const Provenance = z.object({
  source: DataSource,
  endpoint: z.string(),
  fetchedAt: z.iso.datetime(),
  observedAt: z.iso.datetime().nullable(),
  isFixture: z.boolean(),
});
export type Provenance = z.infer<typeof Provenance>;

export const ApiError = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
});
export type ApiError = z.infer<typeof ApiError>;
