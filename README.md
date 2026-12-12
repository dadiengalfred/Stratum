# Stratum

**If one Solana token crashes, which others go down with it, and why?**

Stratum is a public research tool. It finds the big wallets that hold several Solana tokens at
once, shows how a fall in one token can spread to the others through those wallets, watches those
wallets live, and checks every warning it raises against what prices actually did an hour later.
Every number is tied to a fixed, hashed snapshot of on-chain data, and every model result sits next
to the evidence for and against it.

No sign-in, no wallet connection. Everything it shows is public chain and market data.

|                     |                                                                                                           |
| ------------------- | --------------------------------------------------------------------------------------------------------- |
| **Live app**        | https://stratum-three-xi.vercel.app (no sign-in)                                                          |
| **Public API**      | https://stratum.213-199-32-40.sslip.io (try [`/v1/meta`](https://stratum.213-199-32-40.sslip.io/v1/meta)) |
| **Demo video**      | https://youtu.be/w1mm5TUNlVE                                                                              |
| **Launch thread**   | https://x.com/dadiengalfred/status/2131198907845910656                                                    |
| **Hackathon track** | Long Tail: Analytics, Data & Media                                                                        |

> Research tool. Results are conditional scenarios, not forecasts or financial advice.

---

## Contents

1. [The problem, in plain words](#the-problem-in-plain-words)
2. [Words used on this page](#words-used-on-this-page)
3. [Screenshots](#screenshots)
4. [What you can do with it](#what-you-can-do-with-it)
5. [How it works](#how-it-works)
6. [How CoinGecko API is used](#how-coingecko-api-is-used)
7. [How Solana is used](#how-solana-is-used)
8. [What the evidence says so far](#what-the-evidence-says-so-far)
9. [What was built during the hackathon](#what-was-built-during-the-hackathon)
10. [Run it yourself](#run-it-yourself)
11. [Deploy](#deploy)
12. [API reference](#api-reference)
13. [Project layout](#project-layout)
14. [Known limits](#known-limits)
15. [Data attribution](#data-attribution)

---

## The problem, in plain words

Token prices are usually looked at one at a time. But on Solana, a handful of large wallets often
hold several of the same tokens. When one of those tokens falls hard, those wallets lose money, and
some of them sell their _other_ tokens too. So a crash can travel from one token to another through
the wallets they share, not only through "the market".

Seeing this by hand is hard. You would need to:

- read the largest holders of every token from the chain,
- work out who really owns each token account, and which owners are exchanges or programs,
- find the wallets that appear in several tokens' holder lists,
- know how much liquidity each token has, on-chain and on exchanges,
- model what happens when those wallets sell into that liquidity, wave after wave,
- and then check whether any of this matches what prices really do.

Stratum does all of that for eight well-known Solana tokens (JUP, JTO, PYTH, RAY, RENDER, MET,
Fartcoin and USELESS), keeps it up to date, and is honest about where the model holds up and where
it does not.

**Who it is for:** researchers, analysts, writers and token teams who want to know how exposed a
token is to its neighbours, and anyone who wants a readable, shareable answer to "if X falls, what
falls next?".

---

## Words used on this page

| Word                           | Meaning                                                                                                                                                                                                |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Shock**                      | The starting fall applied to one token, e.g. "JUP falls 30%".                                                                                                                                          |
| **Knock-on**                   | How much the _other_ tokens fall because of that first fall.                                                                                                                                           |
| **Shared wallet**              | A wallet that is among the largest holders of two or more of the tokens. These wallets are the path a fall travels along.                                                                              |
| **α (alpha), holder response** | How strongly holders react. α = 0.3 means a wallet that just lost 10% sells 3% of its other holdings. α = 0 means nobody reacts.                                                                       |
| **Liquidity withdrawal**       | The share of pool liquidity that disappears during a crash (market makers pulling out).                                                                                                                |
| **Round**                      | One wave of selling. The model runs up to 5 rounds, each reacting to the one before.                                                                                                                   |
| **Custodian rule**             | A wallet in the top holders of 4 or more tokens is treated as a likely exchange or custodian: it holds customers' tokens and does not sell because a price fell. On by default, switchable everywhere. |
| **Treasury rule**              | A wallet holding 10% or more of a token's supply is treated as a likely team treasury: it does not dump its own token. On by default, switchable everywhere.                                           |
| **Snapshot**                   | A sealed record of everything Stratum read at one moment: holders, pools, prices, depth. It gets a SHA-256 hash, so any later change can be detected. A new one is taken every 6 hours.                |
| **Observed vs Model**          | Green "Observed" tags mark data read from the chain or market. Blue "Model" or "Scenario" tags mark the engine's output. The two never look alike.                                                     |

---

## Screenshots

|                                                                                                                      |                                                                                 |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| ![Overview: if one token falls, what falls with it](docs/screenshots/overview.png)                                   | ![Blast radius lab: a shock spreading round by round](docs/screenshots/lab.png) |
| ![Early warning: a watched wallet's move, the estimate and the hour-later score](docs/screenshots/early-warning.png) | ![Validation: how far to trust the model](docs/screenshots/validation.png)      |

---

## What you can do with it

| Page                 | What it answers                                                      | How to read it                                                                                                                                                                                                                     |
| -------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Overview**         | If one token falls, what falls with it? How far should I trust that? | Pick a token tab. The chart shows the modelled knock-on on every other token; the table shows how many wallets each pair shares. Below: model accuracy, the latest real crash, the early warning, live prices and recent activity. |
| **Observatory**      | What did the latest snapshot see?                                    | Per token: price, pool liquidity, exchange depth, how much of the supply the top holders own, and how complete the data is.                                                                                                        |
| **Dependency graph** | Who connects these tokens?                                           | Tokens, their largest holders and their pools as a network. Wallets shared between tokens are always shown.                                                                                                                        |
| **Exposure matrix**  | Which pairs are tied together, and how tightly?                      | Left: observed overlap (supply held in common, shared wallets). Right: the modelled fall at 10%, 30% and 50% shocks. Kept side by side, never mixed.                                                                               |
| **Blast radius lab** | What if _this_ token fell _this_ much?                               | Choose a token, the size of the fall, how strongly holders react and how much liquidity leaves. Watch it spread round by round, in plain words. Share the result as a report.                                                      |
| **Case studies**     | Did this happen in real crashes?                                     | Real crashes found by a rule fixed in advance (a 15%+ fall inside one 15-minute candle). Each shows what moved, what argues against contagion, and what candles cannot show.                                                       |
| **Early warning**    | Is a big holder moving right now?                                    | Watched wallets' real sales and transfers, the model's estimate of the knock-on, and the actual outcome an hour later, net of SOL.                                                                                                 |
| **Validation**       | How far can I trust the model?                                       | Engine self-checks, model prices vs live Jupiter quotes, a test of whether shared-holder pairs really move together, and how much results depend on the assumptions.                                                               |
| **Shared report**    | Can I send this to someone?                                          | A scenario pinned to its snapshot. When opened it is re-run and checked against its stored hash, so the reader sees exactly the same numbers. Exportable as Markdown.                                                              |

Light and dark mode: the sun/moon button in the header.

---

## How it works

```
 CoinGecko API ─┐                                   ┌─► Overview, Observatory, Graph, Matrix
 (prices, pools,│   ┌──────────┐   ┌────────────┐   │
  OHLCV, depth) ├──►│ collect  ├──►│  snapshot  ├───┼─► Blast radius lab, Shared reports
 Helius RPC ────┘   │ (API)    │   │ (hashed,   │   │
 (holders,          └──────────┘   │  Postgres) │   └─► Validation: checks, Jupiter quotes,
  owners, supply)                  └─────┬──────┘       co-movement test, case studies
                                         │
 Helius RPC (wallet transactions) ──► watcher ──► alert ──► scored an hour later ──► Early warning
 CoinGecko API (live prices, 1/min) ─────────────────────────┘
```

1. **Collect.** Every 15 minutes the API checks how old the latest snapshot is. When it is older
   than 6 hours, it collects a new one:
   - prices and trusted pools for each token from the CoinGecko onchain API. A pool only counts if
     it is paired with SOL, USDC, USDT or a major staked-SOL token and prices the token within 10%
     of the market. This filters out spam pools that report billions in fake reserves;
   - bids within 2% of the price on exchanges CoinGecko rates 9/10 or higher;
   - the 20 largest token accounts per token, their real owners, and whether each owner is a wallet
     or a program (Helius).
2. **Seal.** The snapshot is stored with a SHA-256 hash over its canonical JSON. Every result names
   the snapshot it came from.
3. **Model.** The engine treats each token as a constant-product pool seeded with its DEX liquidity
   plus exchange depth. After the first shock, every shared wallet sells α × the fall it just saw in
   each token it holds, for up to 5 rounds. Programs never sell; custodians and treasuries follow
   the two rules above.
4. **Validate.** Right after each snapshot: 5 engine self-checks, model sale prices compared with
   live Jupiter quotes, a sensitivity grid, and the co-movement test on about 80 days of hourly
   prices.
5. **Watch.** Every 3 minutes the watcher reads the newest transactions of up to 60 watched wallets
   (every wallet holding 2+ tokens, plus each token's 5 largest wallet holders). A sale or transfer
   worth $5,000 or more raises an alert with the model's estimate. An hour later the alert is
   scored: did the tokens that wallet still holds fall more than the others, after removing SOL's
   move? Alerts and scores are written once and never edited.

---

## How CoinGecko API is used

CoinGecko data drives every page. Every response is stored with its endpoint and fetch time
(provenance) and shown with its source.

| Endpoint                                                      | Used for                                                                                                                                                    |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /onchain/networks/solana/tokens/{address}/pools`         | Each token's DEX pools and reserves: the liquidity the model sells into, and the pool used for price history.                                               |
| `GET /onchain/networks/solana/tokens/multi/{addresses}`       | Current prices and 24h volume for all 8 tokens (plus SOL) in one call, once a minute: the live Overview, and the prices early-warning alerts are scored on. |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/{timeframe}` | 15-minute candles to find real crashes for case studies; hourly candles (about 80 days) for the co-movement test.                                           |
| `GET /coins/solana/contract/{address}`                        | Maps each mint to its CoinGecko coin id.                                                                                                                    |
| `GET /coins/{id}/tickers`                                     | Exchange order-book depth (bids within 2% of the price), added to on-chain liquidity.                                                                       |
| `GET /exchanges`                                              | Exchange trust scores, so only well-rated venues count toward depth.                                                                                        |

All calls go through one HTTP client with timeouts, retries, rate limiting and response validation
(zod). It works with a free Demo key or a Pro/Analyst key (`COINGECKO_PLAN`).

---

## How Solana is used

Stratum is built on Solana mainnet data:

- **Holders:** `getTokenLargestAccounts` and `getTokenSupply` for each of the 8 SPL tokens.
- **Real owners:** `getMultipleAccounts` (jsonParsed) turns token accounts into their owner
  wallets, and each owner's program tells wallets apart from programs (pools, vaults, custody).
- **Live wallet activity:** `getSignaturesForAddress` and `getTransaction` read what watched
  wallets just did. Moves are decoded from balance changes alone, so they work for any DEX or
  aggregator, including version-1 transactions.
- **Execution check:** live Jupiter quotes on Solana, compared with the model's sale prices.
- Raw token amounts stay as integers (`bigint`) end to end.

All chain reads go through Helius. Stratum never asks for a signature or builds a transaction.

---

## What the evidence says so far

Stratum reports its own results, including the ones that do not flatter it. As of December 2026:

- **Model vs market:** the model's sale prices are about 1% from live Jupiter quotes at the median.
- **Do tokens that share holders move together?** Not detectably. Pairs that share wallets have an
  hourly correlation of about 0.27 after removing SOL's move, against 0.26 for pairs that do not.
  An exact test over all 40,320 ways to relabel the tokens puts the chance of a gap that size at
  about 29%. A broad "altcoin" factor dominates, and the page says so plainly.
- **Early warning:** running live since 10 Dec. The scoreboard says "too few to judge" until at
  least 10 comparable alerts have been scored.

The exact figures for the current snapshot are always on the Validation page.

---

## What was built during the hackathon

Everything in this repository was built from 1 Dec 2026 onwards (first commit 10 Dec).

**Reused from our other projects, and not part of this entry's claim:**

- `lib/`: general plumbing copied from our
  [Nexus-Agent](https://github.com/dadiengalfred/Nexus-Agent) repository: the HTTP client
  (timeouts, retries, rate limits), the CoinGecko and Helius clients, env/logging and the database
  connection.
- `engine/`: the stress engine and exposure reader from [Keel](https://github.com/dadiengalfred/Keel)
  (Stratum's copy has model id `stratum-cascade-cp-v2`), used as a library. Keel uses it to stress one person's
  wallet; Stratum runs it on a fixed public set of tokens.

Both are copied in so this repository installs and runs on its own.

**New in Stratum (this entry):**

- the public research universe, reference basket and hashed snapshots;
- the custodian and treasury rules;
- the dependency graph, exposure matrix and blast radius lab;
- case studies chosen by a rule fixed in advance, with counterevidence;
- validation: engine checks, Jupiter comparison, sensitivity, and the co-movement permutation test;
- the live early warning: watched wallets, transaction decoding, estimates and hour-later scoring;
- shared reports re-checked against their hash;
- the whole web app.

---

## Run it yourself

This repository has everything it needs: the API, the web app, the database migrations and the
shared libraries.

### 1. What you need

- Node.js 24 or newer, and pnpm (`npm install -g pnpm`)
- Docker, for the local database (or any Postgres connection string)
- A CoinGecko API key (a free Demo key works) and a Helius API key (the free tier works)

### 2. Get the code and install

```bash
git clone https://github.com/dadiengalfred/Stratum.git
```
```bash
cd Stratum && pnpm install && pnpm --dir web install
```

### 3. Add your keys

```bash
cp .env.example .env
```

Open `.env` and fill in `COINGECKO_API_KEY`, `HELIUS_API_KEY` and `DATABASE_URL`. Every other
setting has a default, explained in the file.

### 4. Start the database

This starts a local Supabase (Postgres) in Docker and creates Stratum's tables from
`supabase/migrations/`:

```bash
pnpm exec supabase start
```
```bash
pnpm exec supabase db reset
```

For this local database, set
`DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres` in `.env`.

### 5. Run

First the checks (lint, typecheck and tests; no network calls):

```bash
pnpm check
```

Then the API, on http://127.0.0.1:4200. The first snapshot takes a minute or two; until then the
pages say the first snapshot is still being collected.

```bash
pnpm --filter @stratum/api dev
```

Then, in a second terminal, the web app on http://127.0.0.1:3200:

```bash
pnpm --dir web dev
```

Useful switches in `.env`: `STRATUM_COLLECT=false` serves stored data only (no provider calls),
and `STRATUM_WATCH=false` turns the early warning off.

---

## Deploy

| Part               | Runs on                                       | Address                                |
| ------------------ | --------------------------------------------- | -------------------------------------- |
| API (the back end) | Our own server, in Docker, behind Caddy (TLS) | https://stratum.213-199-32-40.sslip.io |
| Web app (the UI)   | Vercel, as a static site built from `web/`    | https://stratum-three-xi.vercel.app    |

- **API:** a Docker image built from the root of this repository:
  `docker build -t stratum-api .` It needs the same environment variables as `.env`. Put a TLS
  reverse proxy in front of it (we use Caddy).
- **Web:** a static Vite app in `web/`. Vercel only hosts this: it builds `web/` into static files
  and never runs the API. Pushing to GitHub redeploys the web app only.
  - The production build reads the API address from `web/.env.production`
    (`VITE_STRATUM_API_BASE`, a public URL). A value set in Vercel's settings takes priority.
  - `web/vercel.json` sends every path to `index.html`.

> On Vercel, always set **Root Directory** to `web`. With the repository root instead, Vercel would
> treat the `api/` folder as serverless functions.

---

## API reference

Base URL: `https://stratum.213-199-32-40.sslip.io`. Public, read-only, JSON.

| Method | Path                                      | Returns                                                                                                                        |
| ------ | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `GET`  | `/health`                                 | `{"ok": true}` when the API is up.                                                                                             |
| `GET`  | `/v1/meta`                                | Universe, data sources, scenario defaults, slider ranges, presets and panic levels. The web app reads every setting from here. |
| `GET`  | `/v1/snapshots`                           | Recent snapshots (id, time, hash, coverage).                                                                                   |
| `GET`  | `/v1/snapshots/latest`                    | The latest snapshot with per-token figures.                                                                                    |
| `GET`  | `/v1/snapshots/:id`                       | One snapshot.                                                                                                                  |
| `GET`  | `/v1/live`                                | Prices read once a minute, and the reference basket's value.                                                                   |
| `GET`  | `/v1/graph`                               | Tokens, holders and pools as nodes and edges.                                                                                  |
| `GET`  | `/v1/matrix?shock=&alpha=&w=&custodians=` | Observed overlap and modelled fall for every pair.                                                                             |
| `POST` | `/v1/simulations`                         | `{ params, snapshotId? }`: runs one scenario, round by round.                                                                  |
| `GET`  | `/v1/research/validation`                 | Engine checks, Jupiter comparison, sensitivity, co-movement test.                                                              |
| `GET`  | `/v1/research/cases`                      | Case studies, newest first.                                                                                                    |
| `GET`  | `/v1/research/cases/:id`                  | One case study in full.                                                                                                        |
| `GET`  | `/v1/alerts`                              | Early warning: watched wallets, rules, scoreboard and the 50 newest alerts.                                                    |
| `GET`  | `/v1/alerts/:id`                          | One alert with its estimate and score.                                                                                         |
| `POST` | `/v1/reports`                             | `{ snapshotId, params }`: saves a shareable report.                                                                            |
| `GET`  | `/v1/reports/:id`                         | The report, re-run and checked against its hash.                                                                               |
| `GET`  | `/v1/reports/:id/export.md`               | The report as Markdown.                                                                                                        |

---

## Project layout

```
core/src/            pure TypeScript, fully tested, no network
  universe.ts        the 8 tokens and the $1,000 reference basket
  snapshot.ts        snapshot body, coverage, SHA-256 hash
  custodians.ts      custodian and treasury rules
  simulate.ts        runs the engine, hashes results
  graph.ts           dependency graph
  matrix.ts          observed overlap and modelled fall per pair
  incident.ts        crash detection rule and case studies
  validation.ts      engine checks, sensitivity, Jupiter comparison
  comovement.ts      do shared-holder pairs move together? (permutation test)
  warning.ts         watch list, transaction decoding, estimates, alert scoring
  schemas.ts         zod schemas for everything stored
api/src/             Fastify API
  main.ts            wiring, env, timers (collection, live prices, watcher)
  app.ts             HTTP routes
  collect.ts         the only place that calls data providers
  live.ts            live price readings
  watch.ts           the early-warning watcher
  store.ts           Postgres access; every row validated with zod
  jupiter.ts         Jupiter quotes
web/src/             Vite + React app (standalone install)
  pages/             one file per page
  lib/               API client, zod schemas, routing, theme
engine/              Keel's stress engine and exposure reader, used as a library
lib/                 shared plumbing: http, providers (CoinGecko, Helius), runtime, db, contracts
supabase/            local Supabase config and the migrations that create Stratum's tables
Dockerfile           API image (build from this folder)
.env.example         every setting the API reads
```

The database tables (`stratum_snapshots`, `stratum_reports`, `stratum_cases`, `stratum_alerts`)
are created by `supabase/migrations/`. Row Level Security is on, and only the server reads them.

---

## Known limits

- **Eight tokens.** The universe is fixed so results stay comparable over time.
- **Top 20 holders per token.** That is what the RPC returns; smaller holders are not modelled.
- **The two rules are judgement calls.** They are disclosed and can be switched off on every page.
- **"Sent to another wallet" is ambiguous.** It may be a deposit at an exchange (exchanges give each
  customer their own address) or the same owner's other wallet. Alerts say so.
- **The model shows a channel, not a prediction.** Shared ownership shows where a fall _can_
  travel. The co-movement test has not found that it usually does in hourly prices, and the app
  says so.
- **The early warning restarts fresh.** After the API restarts, each wallet starts again from its
  newest transaction, so moves made while it was down are not replayed.

---

## Data attribution

Data provided by [CoinGecko](https://www.coingecko.com). On-chain data provided by
[GeckoTerminal](https://www.geckoterminal.com). Holder and transaction data via
[Helius](https://www.helius.dev). Swap quotes from [Jupiter](https://jup.ag).

Stratum is an independent project and is not affiliated with or endorsed by any of these providers.
