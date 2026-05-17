-- Hourly Engine V2 Supabase Upgrade - FIXED
-- Use this if you already created Hourly Engine V1 and are upgrading to V2.
-- This version fixes the tp1_rr/tp2_rr ordering issue.

create extension if not exists pgcrypto;

-- 1) Ensure tables exist. If they already exist from V1, these CREATE statements will not change them.
create table if not exists public.hourly_engine_settings (
  id uuid primary key default gen_random_uuid(),
  singleton_key text not null unique default 'default',
  symbol text not null default 'XAU/USD',
  max_trade_ideas integer not null default 10 check (max_trade_ideas >= 0 and max_trade_ideas <= 50),
  cooling_off_minutes integer not null default 30 check (cooling_off_minutes >= 0 and cooling_off_minutes <= 240),
  min_confirmation_score integer not null default 70 check (min_confirmation_score >= 1 and min_confirmation_score <= 100),
  updated_at timestamptz not null default now()
);

create table if not exists public.hourly_engine_scans (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  app_timezone text not null default 'Europe/London',
  local_date text,
  local_time text,
  hour_key text,
  symbol text not null,
  phase text not null,
  state text not null,
  reversal_score integer not null default 0,
  continuation_score integer not null default 0,
  selected_type text,
  selected_direction text,
  reason text,
  current_price numeric,
  previous_hour_high numeric,
  previous_hour_low numeric,
  current_hour_high numeric,
  current_hour_low numeric,
  raw jsonb not null default '{}'::jsonb
);

create table if not exists public.hourly_engine_ideas (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  app_timezone text not null default 'Europe/London',
  local_date text,
  local_time text,
  hour_key text not null,
  symbol text not null,
  setup_type text not null,
  direction text not null,
  score integer not null,
  status text not null default 'ACTIVE',
  entry numeric not null,
  stop_loss numeric not null,
  tp1 numeric not null,
  tp2 numeric not null,
  rr_tp1 numeric not null default 1.5,
  rr_tp2 numeric not null default 2.5,
  reason text,
  outcome text,
  outcome_at timestamptz,
  raw jsonb not null default '{}'::jsonb,
  unique (hour_key, symbol, setup_type, direction)
);

-- 2) Add V2 columns BEFORE inserting/updating settings.
alter table public.hourly_engine_settings add column if not exists tp1_rr numeric default 1.3;
alter table public.hourly_engine_settings add column if not exists tp2_rr numeric default 2.0;
alter table public.hourly_engine_settings add column if not exists pending_expiry_minutes integer default 240;
alter table public.hourly_engine_settings add column if not exists performance_min_sample integer default 30;

alter table public.hourly_engine_scans add column if not exists local_hour integer;
alter table public.hourly_engine_scans add column if not exists local_minute integer;
alter table public.hourly_engine_scans add column if not exists decision_bucket text;

alter table public.hourly_engine_ideas add column if not exists local_hour integer;
alter table public.hourly_engine_ideas add column if not exists local_minute integer;
alter table public.hourly_engine_ideas add column if not exists time_bucket text;
alter table public.hourly_engine_ideas add column if not exists decision_minute integer;
alter table public.hourly_engine_ideas add column if not exists decision_bucket text;
alter table public.hourly_engine_ideas add column if not exists risk numeric;
alter table public.hourly_engine_ideas add column if not exists triggered_at timestamptz;
alter table public.hourly_engine_ideas add column if not exists trigger_local_time text;
alter table public.hourly_engine_ideas add column if not exists entry_hit boolean default false;
alter table public.hourly_engine_ideas add column if not exists tp1_hit boolean default false;
alter table public.hourly_engine_ideas add column if not exists tp2_hit boolean default false;
alter table public.hourly_engine_ideas add column if not exists sl_hit boolean default false;
alter table public.hourly_engine_ideas add column if not exists max_rr_reached numeric default 0;
alter table public.hourly_engine_ideas add column if not exists duration_minutes integer;
alter table public.hourly_engine_ideas add column if not exists candles_evaluated integer default 0;
alter table public.hourly_engine_ideas add column if not exists evaluation_note text;
alter table public.hourly_engine_ideas add column if not exists outcome_local_time text;

-- 3) Backfill defaults so NOT NULL constraints are safe.
update public.hourly_engine_settings
set tp1_rr = coalesce(tp1_rr, 1.3),
    tp2_rr = case when coalesce(tp2_rr, 2.0) <= coalesce(tp1_rr, 1.3) then 2.0 else coalesce(tp2_rr, 2.0) end,
    pending_expiry_minutes = coalesce(pending_expiry_minutes, 240),
    performance_min_sample = coalesce(performance_min_sample, 30),
    updated_at = coalesce(updated_at, now());

update public.hourly_engine_ideas
set entry_hit = coalesce(entry_hit, false),
    tp1_hit = coalesce(tp1_hit, false),
    tp2_hit = coalesce(tp2_hit, false),
    sl_hit = coalesce(sl_hit, false),
    max_rr_reached = coalesce(max_rr_reached, 0),
    candles_evaluated = coalesce(candles_evaluated, 0);

-- 4) Insert default settings only after V2 columns exist.
insert into public.hourly_engine_settings (
  singleton_key,
  symbol,
  max_trade_ideas,
  cooling_off_minutes,
  min_confirmation_score,
  tp1_rr,
  tp2_rr,
  pending_expiry_minutes,
  performance_min_sample
)
values ('default', 'XAU/USD', 10, 30, 70, 1.3, 2.0, 240, 30)
on conflict (singleton_key) do update set
  symbol = coalesce(public.hourly_engine_settings.symbol, excluded.symbol),
  max_trade_ideas = coalesce(public.hourly_engine_settings.max_trade_ideas, excluded.max_trade_ideas),
  cooling_off_minutes = coalesce(public.hourly_engine_settings.cooling_off_minutes, excluded.cooling_off_minutes),
  min_confirmation_score = coalesce(public.hourly_engine_settings.min_confirmation_score, excluded.min_confirmation_score),
  tp1_rr = coalesce(public.hourly_engine_settings.tp1_rr, excluded.tp1_rr),
  tp2_rr = case
    when coalesce(public.hourly_engine_settings.tp2_rr, excluded.tp2_rr) <= coalesce(public.hourly_engine_settings.tp1_rr, excluded.tp1_rr)
    then 2.0
    else coalesce(public.hourly_engine_settings.tp2_rr, excluded.tp2_rr)
  end,
  pending_expiry_minutes = coalesce(public.hourly_engine_settings.pending_expiry_minutes, excluded.pending_expiry_minutes),
  performance_min_sample = coalesce(public.hourly_engine_settings.performance_min_sample, excluded.performance_min_sample),
  updated_at = now();

-- 5) Set defaults and NOT NULL rules for V2 fields.
alter table public.hourly_engine_settings alter column tp1_rr set default 1.3;
alter table public.hourly_engine_settings alter column tp2_rr set default 2.0;
alter table public.hourly_engine_settings alter column pending_expiry_minutes set default 240;
alter table public.hourly_engine_settings alter column performance_min_sample set default 30;
alter table public.hourly_engine_settings alter column tp1_rr set not null;
alter table public.hourly_engine_settings alter column tp2_rr set not null;
alter table public.hourly_engine_settings alter column pending_expiry_minutes set not null;
alter table public.hourly_engine_settings alter column performance_min_sample set not null;

alter table public.hourly_engine_ideas alter column entry_hit set default false;
alter table public.hourly_engine_ideas alter column tp1_hit set default false;
alter table public.hourly_engine_ideas alter column tp2_hit set default false;
alter table public.hourly_engine_ideas alter column sl_hit set default false;
alter table public.hourly_engine_ideas alter column max_rr_reached set default 0;
alter table public.hourly_engine_ideas alter column candles_evaluated set default 0;
alter table public.hourly_engine_ideas alter column entry_hit set not null;
alter table public.hourly_engine_ideas alter column tp1_hit set not null;
alter table public.hourly_engine_ideas alter column tp2_hit set not null;
alter table public.hourly_engine_ideas alter column sl_hit set not null;
alter table public.hourly_engine_ideas alter column max_rr_reached set not null;
alter table public.hourly_engine_ideas alter column candles_evaluated set not null;

-- 6) Add/check constraints safely.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'hourly_engine_rr_order'
  ) then
    alter table public.hourly_engine_settings
    add constraint hourly_engine_rr_order check (tp2_rr > tp1_rr);
  end if;
end $$;

-- 7) Indexes for dashboard, advisor, and history speed.
create index if not exists hourly_engine_scans_created_at_idx on public.hourly_engine_scans (created_at desc);
create index if not exists hourly_engine_scans_hour_key_idx on public.hourly_engine_scans (hour_key);
create index if not exists hourly_engine_scans_local_hour_idx on public.hourly_engine_scans (local_hour);

create index if not exists hourly_engine_ideas_created_at_idx on public.hourly_engine_ideas (created_at desc);
create index if not exists hourly_engine_ideas_status_idx on public.hourly_engine_ideas (status);
create index if not exists hourly_engine_ideas_outcome_idx on public.hourly_engine_ideas (outcome);
create index if not exists hourly_engine_ideas_hour_key_idx on public.hourly_engine_ideas (hour_key);
create index if not exists hourly_engine_ideas_local_hour_idx on public.hourly_engine_ideas (local_hour);
create index if not exists hourly_engine_ideas_setup_type_idx on public.hourly_engine_ideas (setup_type);

-- Done. The dashboard reads through Netlify functions using the service role key.
-- RLS can stay enabled; no public table access is required.
