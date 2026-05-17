# Hourly Engine V2

Bias-free XX:00 to XX:30 reversal / continuation scanner using Twelve Data, Netlify Functions and Supabase. Twelve Data does not support native 3-minute candles, so this build pulls 1-minute candles and creates synthetic M3 candles inside the Netlify function.

## V2 upgrades included

- Adjustable TP1 R target: 1.1R, 1.2R, 1.3R, 1.4R, 1.5R
- Adjustable TP2 R target: 1.5R, 1.6R, 1.7R, 1.8R, 2.0R, 2.5R, 3.0R
- TP2 must always be higher than TP1
- Every generated idea is tracked after creation
- Tracks entry hit, TP1 hit, TP2 hit, SL hit, outcome, max RR reached and duration
- RR Performance Advisor recommends the best TP1/TP2 after enough completed data
- Time Performance Advisor tracks which Europe/London hours perform best
- Tracks reversal vs continuation performance separately
- World-class dashboard UI
- No bias filter, no EMA filter, no news filter in V2

## Required Netlify environment variables

Add these exactly in Netlify:

```env
TWELVEDATA_API_KEY=your_twelve_data_api_key_here
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key_here
APP_TIMEZONE=Europe/London
DEFAULT_SYMBOL=XAU/USD
```

Important: `SUPABASE_URL` should not include `/rest/v1/`.

Correct:

```env
SUPABASE_URL=https://your-project-ref.supabase.co
```

Wrong:

```env
SUPABASE_URL=https://your-project-ref.supabase.co/rest/v1/
```

## Supabase setup

Open Supabase SQL Editor and run:

```text
supabase/schema.sql
```

If you already installed V1, this same file safely upgrades the existing tables.

## Main API routes

The dashboard uses these internally:

```text
/api/status
/api/scan
/api/settings
/api/history
/api/advisor
```

## How the tracking works

This fixed build keeps the strategy on M3 by using Twelve Data `1min` data and aggregating it to synthetic M3 candles.

When a trade idea is created it starts as `PENDING`.

The scanner then keeps checking future M3 candles:

- if price reaches entry, the idea becomes `ACTIVE`
- if TP1 hits before SL, outcome becomes `WIN`
- if SL hits before TP1, outcome becomes `LOSS`
- if TP1 and SL are touched inside the same M3 candle, outcome becomes `AMBIGUOUS` and is excluded from advisor logic
- if the idea does not trigger before the expiry timer, it becomes `EXPIRED`

TP1 is treated as the main win target. TP2 and max RR are still tracked for intelligence.

## Advisor logic

The scanner will not pretend to know the best RR too early.

Default requirement:

```text
30 completed WIN/LOSS ideas
```

Before that, it displays collecting-data status.

After enough completed data, it compares RR levels by hit rate and expectancy, then recommends TP1 and TP2.

## Timezone

Locked to:

```env
APP_TIMEZONE=Europe/London
```

All time buckets and performance stats are based on Europe/London time.

## V2.1 display fix
- Fixed TP2 dropdown display when the saved value is 2R / 2.0R.

## V2.2 Twelve Data interval fix
- Fixed scan failure caused by Twelve Data rejecting `3min`.
- Scanner now requests `1min` from Twelve Data and builds synthetic M3 candles server-side.
- No Supabase changes required for this fix.

## V2.3 scheduled scan fix

The previous build used an old/incorrect `[[scheduled.functions]]` block in `netlify.toml`.

This build uses the current Netlify format:

```toml
[functions."scan"]
  schedule = "*/3 * * * *"
```

After deployment, open Netlify → Functions → `scan`. It should show a **Scheduled** badge and a next execution time. If it does not show Scheduled, the cron is not registered and the scanner will only update when you press Run Scan Now.
