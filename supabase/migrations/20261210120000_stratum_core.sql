-- Stratum: public market-dependency research. Shares this database with Nexus and Keel; every table
-- is prefixed stratum_ and only the server (via DATABASE_URL) touches them. Nothing here is private:
-- it is all derived from public chain and market data.

-- A sealed observation of the research universe. Never updated after insert.
create table public.stratum_snapshots (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  model text not null,
  -- sha256 over the canonical JSON of body; detects later edits.
  hash text not null unique,
  -- universe, reference portfolio and exposure: everything a scenario needs.
  body jsonb not null,
  coverage jsonb not null,
  -- Invariant checks, sensitivity and model-vs-quote comparison, computed when the snapshot is sealed.
  validation jsonb
);
create index stratum_snapshots_created_idx on public.stratum_snapshots (created_at desc);

-- A shared scenario: the settings, the snapshot it ran on and the result hash. Reproducible by
-- re-running the same settings on the same snapshot.
create table public.stratum_reports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  snapshot_id uuid not null references public.stratum_snapshots (id) on delete restrict,
  params jsonb not null,
  result_hash text not null,
  summary jsonb not null
);
create index stratum_reports_snapshot_idx on public.stratum_reports (snapshot_id);

-- Incident case studies from observed candles, written once and kept as published.
create table public.stratum_cases (
  id text primary key,
  created_at timestamptz not null default now(),
  body jsonb not null,
  hash text not null
);

-- Server-only tables: RLS on with no policies, so browser keys can read nothing directly.
alter table public.stratum_snapshots enable row level security;
alter table public.stratum_reports enable row level security;
alter table public.stratum_cases enable row level security;
