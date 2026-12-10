# Stratum

Market dependency research for Solana tokens. Stratum reads the largest holders and the trading
pools of eight Solana tokens, seals them into a hashed snapshot, and shows how a fall in one token
could spread to the others through wallets that hold several of them. Every model result sits next
to its evidence: engine checks, sensitivity to its assumptions, a comparison with live Jupiter
quotes, and a case study of a real crash chosen by a rule fixed in advance.

No sign-in. Everything it shows is public chain and market data.

## What's in it

| Page             | What it shows                                                                                  |
| ---------------- | ---------------------------------------------------------------------------------------------- |
| Overview         | If one token falls, what falls with it; how far to trust it; live prices; activity             |
| Observatory      | The latest snapshot: coverage, per-token liquidity, depth and holders, the headline finding    |
| Dependency graph | Tokens, the owners of their largest accounts and their pools; wallets shared between tokens    |
| Exposure matrix  | Observed overlap (supply held in common, shared wallets) beside the modeled fall, kept apart   |
| Blast radius lab | Shock any token and see, in plain words, where the money goes; wave by wave; shareable         |
| Case studies     | Observed crashes found by a pre-registered rule, with counterevidence and limits               |
| Early warning    | Watched wallets' real sales and transfers, the model's estimate, and an hour-later score       |
| Validation       | Engine checks, Jupiter quote comparison, sensitivity grid; predictive accuracy marked untested |
| Shared report    | A scenario pinned to its snapshot, re-run on open and checked against its stored hash          |

## Method in short

- **Universe:** JUP, JTO, PYTH, RAY, RENDER, MET, Fartcoin and USELESS (`core/src/universe.ts`), held
  as an equal-weight $1,000 reference basket that never trades.
- **Snapshot:** prices (CoinGecko onchain), trusted pools, top-20 token accounts resolved to owners
  (Helius), exchange depth (CoinGecko). Sealed with a SHA-256 hash and rebuilt every 6 hours.
- **Engine:** Keel's `keel-aftershock-cp-v2`. Each token is a constant-product pool seeded with DEX
  liquidity plus exchange depth. After the outside shock, wallets sell α × the fall they just saw in
  each token they hold, for up to 5 rounds. Programs never sell.
- **Two disclosed rules, on by default, switchable everywhere:** a wallet in the top holders of 4+
  tokens is a likely custodian; a wallet with 10%+ of a token's supply is a likely treasury. Neither
  sells on price. Without them, a single treasury selling into a few million dollars of liquidity
  dominates every result.
- **Case selection:** a ≥15% open-to-low fall inside one 15-minute candle, on each token's most
  traded pool. The case reports what moved, what argues against contagion (SOL as the market
  factor), and what candles cannot show.

## Run it

Stratum runs on the shared backend in the parent monorepo and reads its `.env`.

```bash
pnpm install && pnpm check          # lint, typecheck (incl. web), core + API tests
pnpm --filter @stratum/api dev      # API on :4200; STRATUM_COLLECT=false serves stored data only
cd web && pnpm install && pnpm dev  # web on :3200
```

The API image builds from the monorepo root: `docker build -f products/stratum/Dockerfile .`

Data: [CoinGecko](https://www.coingecko.com), Helius, Jupiter. Conditional scenarios, not forecasts
or financial advice.
