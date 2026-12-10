-- Stratum early warning: a watched wallet sold or sent a token to an exchange. Written once when
-- raised; the score is added an hour later and never changed after. Public chain data only.
create table public.stratum_alerts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  -- When the transaction was confirmed on chain.
  at timestamptz not null,
  signature text not null,
  mint text not null,
  wallet text not null,
  -- The move, the wallet's other holdings, the engine's estimate and the snapshot it used.
  body jsonb not null,
  -- Prices an hour later against the estimate; null until scored.
  score jsonb,
  scored_at timestamptz,
  -- One alert per token per transaction, so a re-read transaction never raises a second one.
  unique (signature, mint)
);
create index stratum_alerts_at_idx on public.stratum_alerts (at desc);
create index stratum_alerts_unscored_idx on public.stratum_alerts (at) where score is null;

-- Server-only, like the other stratum_ tables: RLS on with no policies.
alter table public.stratum_alerts enable row level security;
