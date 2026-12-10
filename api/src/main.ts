import { resolve } from "node:path";
import { type ExposureReader, WSOL_MINT } from "@keel/core";
import { createDb } from "@repo/db";
import { CoinGeckoClient, type CoinRef, HeliusClient } from "@repo/providers";
import {
  coingeckoEnvSchema,
  createLogger,
  databaseEnvSchema,
  heliusEnvSchema,
  loadRootEnvFile,
  onShutdown,
  parseEnv,
  runtimeEnvSchema,
} from "@repo/runtime";
import { DEFAULT_UNIVERSE, type Validation } from "@stratum/core";
import { z } from "zod";
import { buildApp, DEFAULTS } from "./app.ts";
import {
  type CollectDeps,
  collectCase,
  collectComovement,
  collectSnapshot,
  validateSnapshot,
} from "./collect.ts";
import { createJupiterQuotes } from "./jupiter.ts";
import { LiveTracker } from "./live.ts";
import { type SnapshotRow, StratumStore } from "./store.ts";
import { Watcher } from "./watch.ts";

// Stratum runs on the shared backend and reads its .env, which sits above Stratum's own workspace.
loadRootEnvFile(resolve(import.meta.dirname, "../../.."));

const stratumEnvSchema = z.object({
  STRATUM_API_HOST: z.string().default("127.0.0.1"),
  STRATUM_API_PORT: z.coerce.number().int().min(1).max(65_535).default(4200),
  STRATUM_CORS_ORIGINS: z
    .string()
    .default("http://localhost:3200,http://127.0.0.1:3200")
    .transform((v) =>
      v
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  STRATUM_SNAPSHOT_HOURS: z.coerce.number().min(1).max(168).default(6),
  /** "false" serves stored data only, with no provider calls (local UI work). */
  STRATUM_COLLECT: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  /** Polls current prices once a minute for the live overview; independent of collection. */
  STRATUM_LIVE: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  /** Early warning: polls watched wallets' transactions. Needs live prices for scoring. */
  STRATUM_WATCH: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  /** Seconds between passes over the watched wallets; each wallet costs one RPC call a pass. */
  STRATUM_WATCH_SECONDS: z.coerce.number().int().min(30).max(3600).default(180),
});

const env = parseEnv(
  runtimeEnvSchema
    .extend(stratumEnvSchema.shape)
    .extend(databaseEnvSchema.shape)
    .extend(coingeckoEnvSchema.shape)
    .extend(heliusEnvSchema.shape),
);
const logger = createLogger("stratum-api", env);
const sql = createDb(env.DATABASE_URL, { max: 3 });
const store = new StratumStore(sql);
const coingecko = new CoinGeckoClient(env);
const helius = new HeliusClient(env);
const coins = new Map<string, CoinRef | null>();

const exposureReader: ExposureReader = {
  onchainTokenPools: (network, address) => coingecko.onchainTokenPools(network, address),
  getTokenLargestAccounts: (mint) => helius.getTokenLargestAccounts(mint),
  getTokenSupply: (mint) => helius.getTokenSupply(mint),
  getTokenAccountOwners: (addresses) => helius.getTokenAccountOwners(addresses),
  getAccountPrograms: (addresses) => helius.getAccountPrograms(addresses),
  coinByContract: async (network, address) => {
    const key = `${network}:${address}`;
    if (!coins.has(key)) coins.set(key, await coingecko.coinByContract(network, address));
    return coins.get(key) ?? null;
  },
  coinTickers: (id) => coingecko.coinTickers(id),
  exchanges: () => coingecko.exchanges(),
};

const collectDeps: CollectDeps = {
  universe: DEFAULT_UNIVERSE,
  market: coingecko,
  exposure: exposureReader,
  quote: createJupiterQuotes({}, undefined, (err) => logger.warn({ err }, "jupiter quote failed")),
};

/**
 * The co-movement test reads about 80 days of hourly prices. A failure is stored as null, so the
 * page says it is missing rather than retrying on every pass.
 */
async function addComovement(
  id: string,
  body: SnapshotRow["body"],
  createdAt: string,
  validation: Validation,
): Promise<void> {
  try {
    const comovement = await collectComovement(collectDeps, { body, createdAt });
    await store.setValidation(id, { ...validation, comovement });
    logger.info(
      { id, status: comovement.status, p: comovement.test.pValue, gap: comovement.test.observed },
      "co-movement tested",
    );
  } catch (err) {
    logger.error({ err }, "co-movement test failed");
    await store.setValidation(id, { ...validation, comovement: null });
  }
}

let collecting = false;
/** Seals a new snapshot when the latest is older than the interval, then validates it. */
async function collect(): Promise<void> {
  if (collecting) return;
  collecting = true;
  try {
    const latest = await store.latestSnapshot();
    const age = latest ? Date.now() - Date.parse(latest.created_at) : Number.POSITIVE_INFINITY;
    if (age >= env.STRATUM_SNAPSHOT_HOURS * 3_600_000) {
      const started = Date.now();
      const sealed = await collectSnapshot(collectDeps);
      const row = await store.insertSnapshot({ model: sealed.body.model, ...sealed });
      logger.info({ id: row.id, hash: row.hash, ms: Date.now() - started }, "snapshot sealed");
      const validation = await validateSnapshot(
        { id: row.id, hash: row.hash, body: row.body },
        collectDeps,
      );
      await store.setValidation(row.id, validation);
      logger.info({ id: row.id, compared: validation.quotes.compared }, "snapshot validated");
      await addComovement(row.id, row.body, row.created_at, validation);
    } else if (latest && !latest.validation) {
      const validation = await validateSnapshot(
        { id: latest.id, hash: latest.hash, body: latest.body },
        collectDeps,
      );
      await store.setValidation(latest.id, validation);
      await addComovement(latest.id, latest.body, latest.created_at, validation);
    } else if (latest?.validation && latest.validation.comovement === undefined) {
      // Snapshots validated before the co-movement test existed get it once.
      await addComovement(latest.id, latest.body, latest.created_at, latest.validation);
    }
    if ((await store.listCases()).length === 0) {
      const found = await collectCase(collectDeps);
      if (found) {
        await store.saveCase(found);
        logger.info({ id: found.body.id }, "case published");
      } else {
        logger.info("no event met the case rules");
      }
    }
  } catch (err) {
    logger.error({ err }, "collection failed");
  } finally {
    collecting = false;
  }
}

const decimal = (v: string | null | undefined) => {
  const n = v === null || v === undefined ? Number.NaN : Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
const live = env.STRATUM_LIVE
  ? new LiveTracker(
      async (mints) => {
        const { data, provenance } = await coingecko.onchainTokensMulti("solana", mints);
        const byMint = new Map(data.map((t) => [t.attributes.address, t.attributes]));
        return {
          fetchedAt: provenance.fetchedAt,
          endpoint: provenance.endpoint,
          prices: mints.map((mint) => {
            const a = byMint.get(mint);
            return {
              mint,
              priceUsd: decimal(a?.price_usd),
              volume24hUsd: decimal(a?.volume_usd?.h24),
            };
          }),
        };
        // SOL is read alongside the universe so early-warning scores can remove the market's move.
      },
      [...DEFAULT_UNIVERSE, { mint: WSOL_MINT, symbol: "SOL", decimals: 9 }],
    )
  : undefined;

const watcher =
  env.STRATUM_WATCH && live
    ? new Watcher({
        rpc: {
          signatures: (address, until) =>
            helius.getSignaturesForAddress(address, until ? { until, limit: 25 } : { limit: 25 }),
          transaction: (signature) => helius.getTransactionBalances(signature),
        },
        alerts: store,
        latestSnapshot: () => store.latestSnapshot(),
        readings: () => live.readings(),
        alpha: DEFAULTS.alpha,
        logger,
      })
    : undefined;

const app = await buildApp({
  live,
  alerts: store,
  watcher,
  logger,
  corsOrigins: env.STRATUM_CORS_ORIGINS,
  store,
  universe: DEFAULT_UNIVERSE,
  network: `Solana ${env.SOLANA_CLUSTER}`,
  snapshotHours: env.STRATUM_SNAPSHOT_HOURS,
  sources: [
    {
      name: `CoinGecko ${env.COINGECKO_PLAN === "pro" ? "Pro" : "Demo"} (onchain)`,
      use: "Token prices, DEX pools and reserves, and 15-minute price history for case studies",
    },
    {
      name: `CoinGecko ${env.COINGECKO_PLAN === "pro" ? "Pro" : "Demo"}`,
      use: "Exchange order-book depth and exchange trust scores",
    },
    {
      name: "Helius",
      use: "Token supply, largest token accounts, their owners, and whether an owner is a program",
    },
    { name: "Jupiter", use: "Live quotes the model's sale proceeds are checked against" },
    {
      name: "Helius (transactions)",
      use: "Recent transactions of watched wallets, decoded into sales for the early warning",
    },
    {
      name: "Supabase Postgres",
      use: "Sealed snapshots, published cases, shared reports and early-warning alerts",
    },
  ],
});

const tickLive = () =>
  live?.tick().catch((err: unknown) => logger.warn({ err }, "live price reading failed"));
let liveTimer: NodeJS.Timeout | null = null;
if (live) {
  void tickLive();
  liveTimer = setInterval(() => void tickLive(), 60_000);
}

const tickWatch = async () => {
  if (!watcher) return;
  try {
    const r = await watcher.tick();
    const scored = await watcher.scoreDue();
    if (r.alerts > 0 || scored > 0) logger.info({ ...r, scored }, "watch pass");
  } catch (err) {
    logger.warn({ err }, "watch pass failed");
  }
};
let watchTimer: NodeJS.Timeout | null = null;
if (watcher) {
  void tickWatch();
  watchTimer = setInterval(() => void tickWatch(), env.STRATUM_WATCH_SECONDS * 1000);
}

let timer: NodeJS.Timeout | null = null;
if (env.STRATUM_COLLECT) {
  void collect();
  timer = setInterval(() => void collect(), 15 * 60_000);
}

onShutdown(logger, async () => {
  if (timer) clearInterval(timer);
  if (liveTimer) clearInterval(liveTimer);
  if (watchTimer) clearInterval(watchTimer);
  await app.close();
  await sql.end({ timeout: 5 });
});

await app.listen({ port: env.STRATUM_API_PORT, host: env.STRATUM_API_HOST });
