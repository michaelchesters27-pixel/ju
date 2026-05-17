const DEFAULT_TZ = 'Europe/London';
const DEFAULT_SYMBOL = 'XAU/USD';
const APP_NAME = 'Hourly Engine';

const TP1_OPTIONS = [1.1, 1.2, 1.3, 1.4, 1.5];
const TP2_OPTIONS = [1.5, 1.6, 1.7, 1.8, 2.0, 2.5, 3.0];
const RR_ADVISOR_LEVELS = [1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.8, 2.0, 2.5, 3.0];

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Hourly-Engine-Pin',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Content-Type': 'application/json'
  };
}

function response(statusCode, body) {
  return {
    statusCode,
    headers: corsHeaders(),
    body: JSON.stringify(body, null, 2)
  };
}

function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function snapToOption(value, options, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return options.reduce((best, opt) => Math.abs(opt - n) < Math.abs(best - n) ? opt : best, fallback);
}

function normaliseRrSettings(input = {}) {
  let tp1 = snapToOption(input.tp1_rr, TP1_OPTIONS, 1.3);
  let tp2 = snapToOption(input.tp2_rr, TP2_OPTIONS, 2.0);
  if (tp2 <= tp1) {
    tp2 = TP2_OPTIONS.find((v) => v > tp1) || 2.0;
  }
  return { tp1_rr: tp1, tp2_rr: tp2 };
}

function round(value, decimals = 5) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const factor = 10 ** decimals;
  return Math.round(n * factor) / factor;
}

function getDecimals(symbol = '') {
  if (symbol.includes('JPY')) return 3;
  if (symbol.toUpperCase().includes('XAU')) return 2;
  if (symbol.toUpperCase().includes('NAS') || symbol.toUpperCase().includes('US100')) return 2;
  if (symbol.toUpperCase().includes('US30')) return 1;
  return 5;
}

function getLocalParts(date = new Date(), timeZone = DEFAULT_TZ) {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });

  const parts = Object.fromEntries(formatter.formatToParts(date).map((p) => [p.type, p.value]));
  const year = parts.year;
  const month = parts.month;
  const day = parts.day;
  const hour = parts.hour === '24' ? '00' : parts.hour;
  const minute = parts.minute;
  const second = parts.second;

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    localDate: `${year}-${month}-${day}`,
    localTime: `${hour}:${minute}:${second}`,
    hourKey: `${year}-${month}-${day}T${hour}:00:00`,
    hourPrefix: `${year}-${month}-${day} ${hour}`,
    hourNumber: Number(hour),
    minuteNumber: Number(minute),
    secondNumber: Number(second),
    timeBucket: `${hour}:${minute}`,
    hourBucket: `${hour}:00-${String((Number(hour) + 1) % 24).padStart(2, '0')}:00`,
    decisionBucket: Number(minute) < 30 ? 'XX:24' : 'XX:30'
  };
}

function getPhase(minute) {
  if (minute < 24) {
    return {
      phase: 'OBSERVATION',
      label: 'Observation Phase',
      description: 'Watching the current hour form from XX:00 to XX:24.'
    };
  }
  if (minute < 30) {
    return {
      phase: 'DECISION',
      label: 'Decision Forming',
      description: 'Watching for early reversal or continuation between XX:24 and XX:30.'
    };
  }
  return {
    phase: 'CONFIRMATION',
    label: 'Confirmation Phase',
    description: 'After XX:30, valid setups may produce an official trade idea.'
  };
}

function secondsToNextPhase(minute, second) {
  if (minute < 24) return ((23 - minute) * 60) + (60 - second);
  if (minute < 30) return ((29 - minute) * 60) + (60 - second);
  return ((59 - minute) * 60) + (60 - second);
}

function normaliseCandle(row) {
  return {
    datetime: row.datetime,
    open: Number(row.open),
    high: Number(row.high),
    low: Number(row.low),
    close: Number(row.close)
  };
}

function candleRange(c) {
  return Math.max(0, Number(c.high) - Number(c.low));
}

function candleBody(c) {
  return Math.abs(Number(c.close) - Number(c.open));
}

function directionOfCandle(c) {
  if (Number(c.close) > Number(c.open)) return 'BUY';
  if (Number(c.close) < Number(c.open)) return 'SELL';
  return 'NEUTRAL';
}

function average(values) {
  const clean = values.map(Number).filter(Number.isFinite);
  if (!clean.length) return 0;
  return clean.reduce((a, b) => a + b, 0) / clean.length;
}

function parseLocalDateTimeText(text) {
  if (!text) return null;
  const match = String(text).match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return null;
  const [, y, mo, d, h, mi, s = '00'] = match;
  return Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
}

function minutesBetweenLocalTexts(startText, endText) {
  const start = parseLocalDateTimeText(startText);
  const end = parseLocalDateTimeText(endText);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.max(0, Math.round((end - start) / 60000));
}

function findLatestFvg(candles) {
  let latest = null;
  for (let i = 2; i < candles.length; i += 1) {
    const a = candles[i - 2];
    const c = candles[i];
    if (a.high < c.low) {
      latest = {
        direction: 'BUY',
        low: a.high,
        high: c.low,
        midpoint: (a.high + c.low) / 2,
        start: a.datetime,
        end: c.datetime
      };
    }
    if (a.low > c.high) {
      latest = {
        direction: 'SELL',
        low: c.high,
        high: a.low,
        midpoint: (c.high + a.low) / 2,
        start: a.datetime,
        end: c.datetime
      };
    }
  }
  return latest;
}

function getShortStructure(candles, lookback = 5) {
  const slice = candles.slice(-lookback);
  if (!slice.length) return { high: null, low: null };
  return {
    high: Math.max(...slice.map((c) => c.high)),
    low: Math.min(...slice.map((c) => c.low))
  };
}

function parseTwelveDataResponse(json) {
  if (json && json.status === 'error') {
    throw new Error(json.message || 'Twelve Data returned an error');
  }
  if (!json || !Array.isArray(json.values)) {
    throw new Error('Twelve Data response did not include candle values');
  }
  return json.values.map(normaliseCandle).sort((a, b) => a.datetime.localeCompare(b.datetime));
}

async function fetchTwelveDataCandles({ symbol, interval, outputsize, apiKey, timeZone }) {
  const url = new URL('https://api.twelvedata.com/time_series');
  url.searchParams.set('symbol', symbol);
  url.searchParams.set('interval', interval);
  url.searchParams.set('outputsize', String(outputsize));
  url.searchParams.set('apikey', apiKey);
  url.searchParams.set('timezone', timeZone || DEFAULT_TZ);
  url.searchParams.set('format', 'JSON');

  const res = await fetch(url);
  const json = await res.json();
  return parseTwelveDataResponse(json);
}


function floorToThreeMinuteBucket(datetimeText) {
  const match = String(datetimeText || '').match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return String(datetimeText || '');
  const [, date, hour, minute] = match;
  const bucketMinute = Math.floor(Number(minute) / 3) * 3;
  return `${date} ${hour}:${String(bucketMinute).padStart(2, '0')}:00`;
}

function buildSyntheticM3Candles(m1Candles) {
  const groups = new Map();
  for (const candle of m1Candles || []) {
    if (!candle || !Number.isFinite(candle.open) || !Number.isFinite(candle.high) || !Number.isFinite(candle.low) || !Number.isFinite(candle.close)) continue;
    const key = floorToThreeMinuteBucket(candle.datetime);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(candle);
  }

  return Array.from(groups.entries())
    .map(([datetime, candles]) => {
      const sorted = candles.slice().sort((a, b) => String(a.datetime).localeCompare(String(b.datetime)));
      return {
        datetime,
        open: sorted[0].open,
        high: Math.max(...sorted.map((c) => c.high)),
        low: Math.min(...sorted.map((c) => c.low)),
        close: sorted.at(-1).close,
        source_count: sorted.length
      };
    })
    .sort((a, b) => String(a.datetime).localeCompare(String(b.datetime)));
}

function filterCurrentHourCandles(candles, hourPrefix) {
  const filtered = candles.filter((c) => typeof c.datetime === 'string' && c.datetime.startsWith(hourPrefix));
  if (filtered.length) return filtered;
  return candles.slice(-12);
}

function findPreviousHourCandle(h1Candles, hourKey) {
  const currentHourText = hourKey.replace('T', ' ').slice(0, 13);
  const beforeCurrent = h1Candles.filter((c) => c.datetime.slice(0, 13) < currentHourText);
  return beforeCurrent.at(-1) || h1Candles.at(-2) || h1Candles.at(-1) || null;
}

function analyzeCandles({ m3Candles, h1Candles, localParts, settings }) {
  const phaseInfo = getPhase(localParts.minuteNumber);
  const currentHourCandles = filterCurrentHourCandles(m3Candles, localParts.hourPrefix);
  const working = currentHourCandles.length >= 4 ? currentHourCandles : m3Candles.slice(-12);
  const previousHour = findPreviousHourCandle(h1Candles, localParts.hourKey);
  const latest = working.at(-1);
  const first = working[0];
  const latestFvg = findLatestFvg(working);
  const priorForRange = m3Candles.slice(-40, -12);
  const avgRange = average(priorForRange.map(candleRange).filter((n) => n > 0)) || average(m3Candles.slice(-30).map(candleRange).filter((n) => n > 0)) || candleRange(latest) || 0;
  const currentHigh = Math.max(...working.map((c) => c.high));
  const currentLow = Math.min(...working.map((c) => c.low));
  const currentOpen = first.open;
  const currentClose = latest.close;
  const currentRange = currentHigh - currentLow;
  const last3 = working.slice(-3);
  const lastCandle = latest;
  const lastRange = candleRange(lastCandle);
  const lastBodyRatio = lastRange > 0 ? candleBody(lastCandle) / lastRange : 0;
  const lastDirection = directionOfCandle(lastCandle);
  const shortStructure = getShortStructure(working.slice(0, -1), 5);

  const prevHigh = previousHour?.high ?? null;
  const prevLow = previousHour?.low ?? null;
  const sweptHigh = prevHigh !== null && currentHigh > prevHigh;
  const sweptLow = prevLow !== null && currentLow < prevLow;

  const upperWick = lastCandle.high - Math.max(lastCandle.open, lastCandle.close);
  const lowerWick = Math.min(lastCandle.open, lastCandle.close) - lastCandle.low;
  const upperWickRatio = lastRange > 0 ? upperWick / lastRange : 0;
  const lowerWickRatio = lastRange > 0 ? lowerWick / lastRange : 0;

  const bearishDisplacement = lastDirection === 'SELL' && lastBodyRatio >= 0.55 && lastRange >= avgRange * 1.1;
  const bullishDisplacement = lastDirection === 'BUY' && lastBodyRatio >= 0.55 && lastRange >= avgRange * 1.1;
  const netDirection = currentClose > currentOpen ? 'BUY' : currentClose < currentOpen ? 'SELL' : 'NEUTRAL';
  const alignedBuys = last3.filter((c) => directionOfCandle(c) === 'BUY').length;
  const alignedSells = last3.filter((c) => directionOfCandle(c) === 'SELL').length;

  const bosBearish = shortStructure.low !== null && lastCandle.close < shortStructure.low;
  const bosBullish = shortStructure.high !== null && lastCandle.close > shortStructure.high;

  let reversalScore = 0;
  let reversalDirection = null;
  const reversalReasons = [];

  if (sweptHigh) {
    reversalScore += 25;
    reversalDirection = 'SELL';
    reversalReasons.push('Previous hour high swept');
    if (upperWickRatio >= 0.35) {
      reversalScore += 20;
      reversalReasons.push('Bearish rejection wick after high sweep');
    }
    if (bearishDisplacement) {
      reversalScore += 25;
      reversalReasons.push('Bearish displacement away from sweep');
    }
    if (bosBearish) {
      reversalScore += 15;
      reversalReasons.push('Bearish short-structure break');
    }
    if (latestFvg?.direction === 'SELL') {
      reversalScore += 15;
      reversalReasons.push('Bearish FVG/imbalance created');
    }
  }

  if (sweptLow) {
    let lowSweepScore = 25;
    const lowReasons = ['Previous hour low swept'];
    if (lowerWickRatio >= 0.35) {
      lowSweepScore += 20;
      lowReasons.push('Bullish rejection wick after low sweep');
    }
    if (bullishDisplacement) {
      lowSweepScore += 25;
      lowReasons.push('Bullish displacement away from sweep');
    }
    if (bosBullish) {
      lowSweepScore += 15;
      lowReasons.push('Bullish short-structure break');
    }
    if (latestFvg?.direction === 'BUY') {
      lowSweepScore += 15;
      lowReasons.push('Bullish FVG/imbalance created');
    }
    if (lowSweepScore > reversalScore) {
      reversalScore = lowSweepScore;
      reversalDirection = 'BUY';
      reversalReasons.length = 0;
      reversalReasons.push(...lowReasons);
    }
  }

  let continuationScore = 0;
  let continuationDirection = null;
  const continuationReasons = [];
  if (netDirection !== 'NEUTRAL' && currentRange >= avgRange * 1.4) {
    continuationScore += 30;
    continuationDirection = netDirection;
    continuationReasons.push(`Strong ${netDirection.toLowerCase()} hourly impulse forming`);
  }
  if (latestFvg && (!continuationDirection || latestFvg.direction === continuationDirection)) {
    continuationScore += 25;
    continuationDirection = latestFvg.direction;
    continuationReasons.push(`${latestFvg.direction.toLowerCase()} FVG/imbalance created`);
  }
  if (continuationDirection === 'BUY') {
    const pullbackDepth = currentHigh - currentClose;
    const impulse = Math.max(currentHigh - currentLow, avgRange);
    if (pullbackDepth <= impulse * 0.6) {
      continuationScore += 20;
      continuationReasons.push('Pullback is holding above deep retracement');
    }
    if (alignedBuys >= 2) {
      continuationScore += 15;
      continuationReasons.push('Recent candles remain buy-aligned');
    }
  }
  if (continuationDirection === 'SELL') {
    const pullbackDepth = currentClose - currentLow;
    const impulse = Math.max(currentHigh - currentLow, avgRange);
    if (pullbackDepth <= impulse * 0.6) {
      continuationScore += 20;
      continuationReasons.push('Pullback is holding below deep retracement');
    }
    if (alignedSells >= 2) {
      continuationScore += 15;
      continuationReasons.push('Recent candles remain sell-aligned');
    }
  }
  if (currentRange >= avgRange * 1.2 && continuationDirection) {
    continuationScore += 10;
    continuationReasons.push('Current hour range is above normal M3 range');
  }

  reversalScore = clampNumber(Math.round(reversalScore), 0, 100, 0);
  continuationScore = clampNumber(Math.round(continuationScore), 0, 100, 0);

  const bestType = reversalScore >= continuationScore ? 'REVERSAL' : 'CONTINUATION';
  const bestScore = bestType === 'REVERSAL' ? reversalScore : continuationScore;
  const bestDirection = bestType === 'REVERSAL' ? reversalDirection : continuationDirection;
  const bestReasons = bestType === 'REVERSAL' ? reversalReasons : continuationReasons;
  const minScore = settings.min_confirmation_score ?? 70;

  let state = 'NO_TRADE';
  if (phaseInfo.phase === 'OBSERVATION') {
    if (bestScore >= 55 && bestDirection) state = `${bestType}_BUILDING`;
    else state = 'OBSERVING';
  }
  if (phaseInfo.phase === 'DECISION') {
    if (bestScore >= 60 && bestDirection) state = `EARLY_${bestType}_FORMING`;
    else state = 'NEUTRAL_DECISION';
  }
  if (phaseInfo.phase === 'CONFIRMATION') {
    if (bestScore >= minScore && bestDirection) state = `CONFIRMED_${bestType}`;
    else state = 'NO_TRADE';
  }

  const reason = bestReasons.length ? bestReasons.join(' | ') : 'No clean reversal or continuation behaviour.';

  const idea = buildIdea({
    setupType: bestType,
    direction: bestDirection,
    score: bestScore,
    latest,
    latestFvg,
    currentHigh,
    currentLow,
    previousHour,
    reason,
    localParts,
    phaseInfo,
    symbol: settings.symbol || DEFAULT_SYMBOL,
    settings
  });

  return {
    phaseInfo,
    state,
    reversalScore,
    continuationScore,
    selectedType: bestDirection ? bestType : null,
    selectedDirection: bestDirection,
    bestScore,
    canCreateIdea: phaseInfo.phase === 'CONFIRMATION' && bestScore >= minScore && !!bestDirection && !!idea,
    reason,
    currentPrice: round(currentClose, getDecimals(settings.symbol || DEFAULT_SYMBOL)),
    previousHourHigh: round(prevHigh, getDecimals(settings.symbol || DEFAULT_SYMBOL)),
    previousHourLow: round(prevLow, getDecimals(settings.symbol || DEFAULT_SYMBOL)),
    currentHourHigh: round(currentHigh, getDecimals(settings.symbol || DEFAULT_SYMBOL)),
    currentHourLow: round(currentLow, getDecimals(settings.symbol || DEFAULT_SYMBOL)),
    currentHourCandleCount: working.length,
    idea,
    metrics: {
      avgRange: round(avgRange, getDecimals(settings.symbol || DEFAULT_SYMBOL)),
      currentRange: round(currentRange, getDecimals(settings.symbol || DEFAULT_SYMBOL)),
      lastBodyRatio: round(lastBodyRatio, 3),
      sweptHigh,
      sweptLow,
      latestFvg,
      bullishDisplacement,
      bearishDisplacement,
      bosBullish,
      bosBearish
    }
  };
}

function buildIdea({ setupType, direction, score, latest, latestFvg, currentHigh, currentLow, previousHour, reason, localParts, symbol, settings }) {
  if (!direction || !latest) return null;
  const decimals = getDecimals(symbol);
  const rr = normaliseRrSettings(settings || {});
  const entry = latestFvg?.direction === direction ? latestFvg.midpoint : latest.close;
  let stopLoss;
  if (setupType === 'REVERSAL') {
    if (direction === 'SELL') stopLoss = Math.max(currentHigh, previousHour?.high ?? currentHigh);
    if (direction === 'BUY') stopLoss = Math.min(currentLow, previousHour?.low ?? currentLow);
  }
  if (setupType === 'CONTINUATION') {
    if (direction === 'SELL') stopLoss = currentHigh;
    if (direction === 'BUY') stopLoss = currentLow;
  }

  if (!Number.isFinite(entry) || !Number.isFinite(stopLoss) || entry === stopLoss) return null;
  const risk = Math.abs(entry - stopLoss);
  if (risk <= 0) return null;

  const multiplier = direction === 'BUY' ? 1 : -1;
  return {
    app_timezone: process.env.APP_TIMEZONE || DEFAULT_TZ,
    local_date: localParts.localDate,
    local_time: localParts.localTime,
    local_hour: localParts.hourNumber,
    local_minute: localParts.minuteNumber,
    hour_key: localParts.hourKey,
    time_bucket: localParts.hourBucket,
    decision_minute: localParts.minuteNumber,
    decision_bucket: localParts.decisionBucket,
    symbol,
    setup_type: setupType,
    direction,
    score,
    status: 'PENDING',
    entry: round(entry, decimals),
    stop_loss: round(stopLoss, decimals),
    risk: round(risk, decimals),
    tp1: round(entry + multiplier * risk * rr.tp1_rr, decimals),
    tp2: round(entry + multiplier * risk * rr.tp2_rr, decimals),
    rr_tp1: rr.tp1_rr,
    rr_tp2: rr.tp2_rr,
    max_rr_reached: 0,
    entry_hit: false,
    tp1_hit: false,
    tp2_hit: false,
    sl_hit: false,
    reason,
    raw: {
      latestFvg,
      createdBy: 'Hourly Engine V2',
      rule: 'Idea generated only after XX:30 confirmation phase.',
      rrSettings: rr
    }
  };
}

async function supabaseRequest(path, { method = 'GET', body, query, prefer } = {}) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    return { ok: false, disabled: true, data: null, error: 'Supabase environment variables are missing.' };
  }

  const cleanUrl = String(url).replace(/\/?rest\/v1\/?$/, '').replace(/\/$/, '');
  const endpoint = new URL(`/rest/v1/${path}`, cleanUrl);
  if (query) {
    Object.entries(query).forEach(([k, v]) => endpoint.searchParams.set(k, v));
  }

  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    Prefer: prefer || 'return=representation'
  };

  const res = await fetch(endpoint, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (err) {
    data = text;
  }

  if (!res.ok) {
    return { ok: false, status: res.status, data, error: `Supabase ${res.status}: ${text}` };
  }
  return { ok: true, data };
}

async function getSettings() {
  const fallback = {
    symbol: process.env.DEFAULT_SYMBOL || DEFAULT_SYMBOL,
    max_trade_ideas: 10,
    cooling_off_minutes: 30,
    min_confirmation_score: 70,
    tp1_rr: 1.3,
    tp2_rr: 2.0,
    pending_expiry_minutes: 240,
    performance_min_sample: 30
  };

  const result = await supabaseRequest('hourly_engine_settings', {
    query: {
      select: '*',
      singleton_key: 'eq.default',
      limit: '1'
    }
  });

  if (!result.ok || !Array.isArray(result.data) || result.data.length === 0) {
    return { ...fallback, storage_warning: result.error || null };
  }

  const merged = { ...fallback, ...result.data[0] };
  const rr = normaliseRrSettings(merged);
  return { ...merged, ...rr };
}

async function updateSettings(input) {
  const rr = normaliseRrSettings(input);
  const payload = {
    symbol: String(input.symbol || process.env.DEFAULT_SYMBOL || DEFAULT_SYMBOL).trim(),
    max_trade_ideas: clampNumber(input.max_trade_ideas, 0, 50, 10),
    cooling_off_minutes: clampNumber(input.cooling_off_minutes, 0, 240, 30),
    min_confirmation_score: clampNumber(input.min_confirmation_score, 1, 100, 70),
    tp1_rr: rr.tp1_rr,
    tp2_rr: rr.tp2_rr,
    pending_expiry_minutes: clampNumber(input.pending_expiry_minutes, 30, 1440, 240),
    performance_min_sample: clampNumber(input.performance_min_sample, 10, 200, 30),
    updated_at: new Date().toISOString()
  };

  let result = await supabaseRequest('hourly_engine_settings', {
    method: 'PATCH',
    body: payload,
    query: { singleton_key: 'eq.default' }
  });

  if (!result.ok || (Array.isArray(result.data) && result.data.length === 0)) {
    result = await supabaseRequest('hourly_engine_settings', {
      method: 'POST',
      body: { singleton_key: 'default', ...payload },
      prefer: 'return=representation,resolution=merge-duplicates'
    });
  }

  return result;
}

async function getRecentIdeas(limit = 20) {
  const safeLimit = clampNumber(limit, 1, 200, 20);
  const result = await supabaseRequest('hourly_engine_ideas', {
    query: {
      select: '*',
      order: 'created_at.desc',
      limit: String(safeLimit)
    }
  });
  return result.ok ? result.data : [];
}

async function getRecentScans(limit = 20) {
  const safeLimit = clampNumber(limit, 1, 200, 20);
  const result = await supabaseRequest('hourly_engine_scans', {
    query: {
      select: '*',
      order: 'created_at.desc',
      limit: String(safeLimit)
    }
  });
  return result.ok ? result.data : [];
}

async function countIdeasToday(localDate) {
  const result = await supabaseRequest('hourly_engine_ideas', {
    query: {
      select: 'id',
      local_date: `eq.${localDate}`
    }
  });
  if (!result.ok || !Array.isArray(result.data)) return 0;
  return result.data.length;
}

async function isCoolingOff(coolingOffMinutes) {
  if (!coolingOffMinutes || coolingOffMinutes <= 0) return { active: false, remaining_seconds: 0 };
  const result = await supabaseRequest('hourly_engine_ideas', {
    query: {
      select: 'created_at',
      order: 'created_at.desc',
      limit: '1'
    }
  });

  if (!result.ok || !Array.isArray(result.data) || result.data.length === 0) {
    return { active: false, remaining_seconds: 0 };
  }

  const last = new Date(result.data[0].created_at).getTime();
  const now = Date.now();
  const elapsed = Math.max(0, now - last);
  const cooldownMs = coolingOffMinutes * 60 * 1000;
  const remaining = Math.max(0, cooldownMs - elapsed);
  return { active: remaining > 0, remaining_seconds: Math.ceil(remaining / 1000) };
}

async function saveScan({ localParts, settings, analysis, raw }) {
  const payload = {
    app_timezone: process.env.APP_TIMEZONE || DEFAULT_TZ,
    local_date: localParts.localDate,
    local_time: localParts.localTime,
    local_hour: localParts.hourNumber,
    local_minute: localParts.minuteNumber,
    hour_key: localParts.hourKey,
    decision_bucket: localParts.decisionBucket,
    symbol: settings.symbol || DEFAULT_SYMBOL,
    phase: analysis.phaseInfo.phase,
    state: analysis.state,
    reversal_score: analysis.reversalScore,
    continuation_score: analysis.continuationScore,
    selected_type: analysis.selectedType,
    selected_direction: analysis.selectedDirection,
    reason: analysis.reason,
    current_price: analysis.currentPrice,
    previous_hour_high: analysis.previousHourHigh,
    previous_hour_low: analysis.previousHourLow,
    current_hour_high: analysis.currentHourHigh,
    current_hour_low: analysis.currentHourLow,
    raw
  };
  return supabaseRequest('hourly_engine_scans', { method: 'POST', body: payload });
}

async function saveIdeaIfAllowed({ localParts, settings, analysis }) {
  if (!analysis.canCreateIdea || !analysis.idea) {
    return { created: false, skipped_reason: 'No confirmed idea.' };
  }

  const ideasToday = await countIdeasToday(localParts.localDate);
  if (ideasToday >= settings.max_trade_ideas) {
    return { created: false, skipped_reason: `Max trade ideas reached today (${settings.max_trade_ideas}).` };
  }

  const cooling = await isCoolingOff(settings.cooling_off_minutes);
  if (cooling.active) {
    return { created: false, skipped_reason: 'Cooling-off period active.', cooling };
  }

  const insert = await supabaseRequest('hourly_engine_ideas', {
    method: 'POST',
    body: analysis.idea
  });

  if (!insert.ok) {
    const duplicate = String(insert.error || '').includes('duplicate') || String(insert.error || '').includes('409');
    return {
      created: false,
      skipped_reason: duplicate ? 'Idea already exists for this hour.' : 'Supabase insert failed.',
      error: insert.error
    };
  }

  return { created: true, idea: Array.isArray(insert.data) ? insert.data[0] : insert.data };
}

async function getOpenIdeas(symbol, limit = 50) {
  const result = await supabaseRequest('hourly_engine_ideas', {
    query: {
      select: '*',
      symbol: `eq.${symbol}`,
      status: 'in.(PENDING,ACTIVE)',
      order: 'created_at.asc',
      limit: String(clampNumber(limit, 1, 100, 50))
    }
  });
  return result.ok ? result.data : [];
}

function candleContainsPrice(candle, price) {
  const p = Number(price);
  return Number.isFinite(p) && candle.low <= p && candle.high >= p;
}

function favourableRrForCandle(idea, candle) {
  const entry = Number(idea.entry);
  const risk = Number(idea.risk || Math.abs(Number(idea.entry) - Number(idea.stop_loss)));
  if (!Number.isFinite(entry) || !Number.isFinite(risk) || risk <= 0) return 0;
  if (idea.direction === 'BUY') return Math.max(0, (Number(candle.high) - entry) / risk);
  if (idea.direction === 'SELL') return Math.max(0, (entry - Number(candle.low)) / risk);
  return 0;
}

function candleHits(idea, candle) {
  const direction = idea.direction;
  if (direction === 'BUY') {
    return {
      entry: candleContainsPrice(candle, idea.entry),
      sl: candle.low <= Number(idea.stop_loss),
      tp1: candle.high >= Number(idea.tp1),
      tp2: candle.high >= Number(idea.tp2)
    };
  }
  if (direction === 'SELL') {
    return {
      entry: candleContainsPrice(candle, idea.entry),
      sl: candle.high >= Number(idea.stop_loss),
      tp1: candle.low <= Number(idea.tp1),
      tp2: candle.low <= Number(idea.tp2)
    };
  }
  return { entry: false, sl: false, tp1: false, tp2: false };
}

function evaluateIdeaAgainstCandles(idea, candles, settings) {
  const createdText = `${idea.local_date} ${idea.local_time || '00:00:00'}`;
  const startText = idea.trigger_local_time || createdText;
  const expiryMinutes = Number(settings.pending_expiry_minutes || 240);
  const relevant = candles.filter((c) => c.datetime >= createdText);
  if (!relevant.length) return null;

  let triggered = idea.entry_hit === true || idea.status === 'ACTIVE';
  let triggerText = idea.trigger_local_time || null;
  let maxRR = Number(idea.max_rr_reached || 0);
  let candlesEvaluated = 0;

  for (const candle of relevant) {
    candlesEvaluated += 1;
    const hits = candleHits(idea, candle);

    if (!triggered) {
      const age = minutesBetweenLocalTexts(createdText, candle.datetime);
      if (Number.isFinite(age) && age > expiryMinutes) {
        return {
          status: 'EXPIRED',
          outcome: 'EXPIRED',
          outcome_at: new Date().toISOString(),
          outcome_local_time: candle.datetime,
          duration_minutes: age,
          candles_evaluated: candlesEvaluated,
          evaluation_note: `Pending idea expired after ${expiryMinutes} minutes without entry.`
        };
      }
      if (!hits.entry) continue;
      triggered = true;
      triggerText = candle.datetime;
    }

    maxRR = Math.max(maxRR, favourableRrForCandle(idea, candle));

    const duration = minutesBetweenLocalTexts(triggerText || startText, candle.datetime);
    if (hits.sl && hits.tp1) {
      return {
        status: 'REVIEW',
        outcome: 'AMBIGUOUS',
        outcome_at: new Date().toISOString(),
        outcome_local_time: candle.datetime,
        triggered_at: idea.triggered_at || new Date().toISOString(),
        trigger_local_time: triggerText,
        entry_hit: true,
        sl_hit: true,
        tp1_hit: true,
        tp2_hit: !!hits.tp2,
        max_rr_reached: round(maxRR, 2),
        duration_minutes: duration,
        candles_evaluated: candlesEvaluated,
        evaluation_note: 'SL and TP1 were touched inside the same M3 candle. Excluded from advisor results.'
      };
    }
    if (hits.tp1) {
      return {
        status: 'WIN',
        outcome: 'WIN',
        outcome_at: new Date().toISOString(),
        outcome_local_time: candle.datetime,
        triggered_at: idea.triggered_at || new Date().toISOString(),
        trigger_local_time: triggerText,
        entry_hit: true,
        sl_hit: false,
        tp1_hit: true,
        tp2_hit: !!hits.tp2,
        max_rr_reached: round(maxRR, 2),
        duration_minutes: duration,
        candles_evaluated: candlesEvaluated,
        evaluation_note: `TP1 ${idea.rr_tp1}R hit before SL.`
      };
    }
    if (hits.sl) {
      return {
        status: 'LOSS',
        outcome: 'LOSS',
        outcome_at: new Date().toISOString(),
        outcome_local_time: candle.datetime,
        triggered_at: idea.triggered_at || new Date().toISOString(),
        trigger_local_time: triggerText,
        entry_hit: true,
        sl_hit: true,
        tp1_hit: false,
        tp2_hit: false,
        max_rr_reached: round(maxRR, 2),
        duration_minutes: duration,
        candles_evaluated: candlesEvaluated,
        evaluation_note: 'Stop loss hit before TP1.'
      };
    }
  }

  if (triggered && idea.status !== 'ACTIVE') {
    return {
      status: 'ACTIVE',
      triggered_at: idea.triggered_at || new Date().toISOString(),
      trigger_local_time: triggerText,
      entry_hit: true,
      max_rr_reached: round(maxRR, 2),
      candles_evaluated: candlesEvaluated,
      evaluation_note: 'Entry triggered. Trade is being monitored.'
    };
  }

  if (triggered && maxRR > Number(idea.max_rr_reached || 0)) {
    return {
      max_rr_reached: round(maxRR, 2),
      candles_evaluated: candlesEvaluated,
      evaluation_note: 'Open idea max RR updated.'
    };
  }

  return null;
}

async function updateIdea(ideaId, patch) {
  return supabaseRequest('hourly_engine_ideas', {
    method: 'PATCH',
    body: { ...patch, updated_at: new Date().toISOString() },
    query: { id: `eq.${ideaId}` }
  });
}

async function evaluateOpenIdeas({ symbol, m3Candles, settings }) {
  const ideas = await getOpenIdeas(symbol, 50);
  const updates = [];

  for (const idea of ideas) {
    const patch = evaluateIdeaAgainstCandles(idea, m3Candles, settings);
    if (!patch) continue;
    const result = await updateIdea(idea.id, patch);
    updates.push({ id: idea.id, ok: result.ok, patch, error: result.ok ? null : result.error });
  }

  return { checked: ideas.length, updated: updates.filter((u) => u.ok).length, updates };
}

async function getCompletedIdeas(limit = 500) {
  const ideas = await getRecentIdeas(limit);
  return ideas.filter((i) => ['WIN', 'LOSS'].includes(i.outcome));
}

function groupBy(items, keyFn) {
  return items.reduce((acc, item) => {
    const key = keyFn(item);
    if (key === null || key === undefined || key === '') return acc;
    if (!acc[key]) acc[key] = [];
    acc[key].push(item);
    return acc;
  }, {});
}

function pct(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 1000) / 10;
}

function hourLabel(hour) {
  const h = Number(hour);
  if (!Number.isFinite(h)) return 'Unknown';
  return `${String(h).padStart(2, '0')}:00-${String((h + 1) % 24).padStart(2, '0')}:00`;
}

function summarizeGroup(label, ideas) {
  const completed = ideas.filter((i) => ['WIN', 'LOSS'].includes(i.outcome));
  const wins = completed.filter((i) => i.outcome === 'WIN').length;
  const losses = completed.filter((i) => i.outcome === 'LOSS').length;
  const avgMaxRR = average(completed.map((i) => Number(i.max_rr_reached || 0)));
  const avgDuration = average(completed.map((i) => Number(i.duration_minutes || 0)).filter((n) => n > 0));
  return {
    label,
    sample: completed.length,
    wins,
    losses,
    win_rate: completed.length ? pct(wins / completed.length) : 0,
    avg_max_rr: round(avgMaxRR, 2),
    avg_duration_minutes: Math.round(avgDuration || 0)
  };
}

function calculateRrTable(completed) {
  return RR_ADVISOR_LEVELS.map((level) => {
    const hits = completed.filter((i) => Number(i.max_rr_reached || 0) >= level).length;
    const sample = completed.length;
    const hitRate = sample ? hits / sample : 0;
    return {
      rr: level,
      sample,
      hits,
      hit_rate: pct(hitRate),
      expectancy_r: round((hitRate * level) - ((1 - hitRate) * 1), 2)
    };
  });
}

function chooseRecommendedRr(rows, allowed, minSample, minHitRate = 0) {
  const eligible = rows
    .filter((r) => allowed.includes(r.rr) && r.sample >= minSample && r.hit_rate >= minHitRate)
    .sort((a, b) => (b.expectancy_r - a.expectancy_r) || (b.hit_rate - a.hit_rate));
  return eligible[0] || null;
}

async function buildPerformanceAdvisor() {
  const settings = await getSettings();
  const recentIdeas = await getRecentIdeas(500);
  const completed = recentIdeas.filter((i) => ['WIN', 'LOSS'].includes(i.outcome));
  const excluded = recentIdeas.filter((i) => ['AMBIGUOUS', 'EXPIRED'].includes(i.outcome));
  const minSample = Number(settings.performance_min_sample || 30);
  const rrTable = calculateRrTable(completed);
  const tp1Recommendation = chooseRecommendedRr(rrTable, TP1_OPTIONS, minSample, 40);
  const tp2Allowed = TP2_OPTIONS.filter((v) => !tp1Recommendation || v > tp1Recommendation.rr);
  const tp2Recommendation = chooseRecommendedRr(rrTable, tp2Allowed, minSample, 15);

  const byHour = Object.entries(groupBy(completed, (i) => i.local_hour))
    .map(([hour, items]) => summarizeGroup(hourLabel(hour), items))
    .filter((row) => row.sample > 0)
    .sort((a, b) => (b.win_rate - a.win_rate) || (b.avg_max_rr - a.avg_max_rr) || (b.sample - a.sample));

  const bySetup = Object.entries(groupBy(completed, (i) => i.setup_type))
    .map(([label, items]) => summarizeGroup(label, items))
    .filter((row) => row.sample > 0)
    .sort((a, b) => (b.win_rate - a.win_rate) || (b.avg_max_rr - a.avg_max_rr));

  const byDecision = Object.entries(groupBy(completed, (i) => i.decision_bucket || 'XX:30'))
    .map(([label, items]) => summarizeGroup(label, items))
    .filter((row) => row.sample > 0)
    .sort((a, b) => (b.win_rate - a.win_rate) || (b.sample - a.sample));

  const overall = summarizeGroup('Overall', completed);
  const enoughData = completed.length >= minSample;

  return {
    generated_at: new Date().toISOString(),
    app_timezone: process.env.APP_TIMEZONE || DEFAULT_TZ,
    enough_data: enoughData,
    min_sample_required: minSample,
    completed_sample: completed.length,
    excluded_sample: excluded.length,
    confidence: completed.length >= 100 ? 'Strong' : completed.length >= 50 ? 'Building' : completed.length >= minSample ? 'Early' : 'Collecting data',
    overall,
    rr_table: rrTable,
    recommended_tp1_rr: tp1Recommendation?.rr || null,
    recommended_tp2_rr: tp2Recommendation?.rr || null,
    recommendation_note: enoughData
      ? 'Recommendations are based on completed WIN/LOSS ideas and max RR reached before outcome.'
      : `Not enough completed trade data yet. Needs ${Math.max(0, minSample - completed.length)} more completed ideas.`,
    best_hours: byHour.slice(0, 6),
    worst_hours: [...byHour].reverse().slice(0, 5),
    setup_performance: bySetup,
    decision_performance: byDecision,
    current_settings: {
      tp1_rr: settings.tp1_rr,
      tp2_rr: settings.tp2_rr,
      symbol: settings.symbol
    }
  };
}

async function runHourlyScan() {
  const timeZone = process.env.APP_TIMEZONE || DEFAULT_TZ;
  const apiKey = process.env.TWELVEDATA_API_KEY;
  const localParts = getLocalParts(new Date(), timeZone);
  const settings = await getSettings();
  const phaseInfo = getPhase(localParts.minuteNumber);

  if (!apiKey) {
    return {
      ok: false,
      app_name: APP_NAME,
      error: 'TWELVEDATA_API_KEY is missing.',
      app_timezone: timeZone,
      localParts,
      phaseInfo,
      settings
    };
  }

  const symbol = settings.symbol || process.env.DEFAULT_SYMBOL || DEFAULT_SYMBOL;
  settings.symbol = symbol;

  // Twelve Data does not support a native 3-minute interval.
  // Hourly Engine keeps Eoin's M3 strategy by pulling 1-minute candles
  // and building synthetic 3-minute candles server-side.
  const [m1Candles, h1Candles] = await Promise.all([
    fetchTwelveDataCandles({ symbol, interval: '1min', outputsize: 360, apiKey, timeZone }),
    fetchTwelveDataCandles({ symbol, interval: '1h', outputsize: 8, apiKey, timeZone })
  ]);

  const m3Candles = buildSyntheticM3Candles(m1Candles);
  if (!m3Candles.length) {
    return {
      ok: false,
      app_name: APP_NAME,
      error: 'Twelve Data returned 1-minute candles, but Hourly Engine could not build synthetic M3 candles.',
      app_timezone: timeZone,
      symbol,
      localParts,
      phaseInfo,
      settings
    };
  }

  const tracking = await evaluateOpenIdeas({ symbol, m3Candles, settings });
  const analysis = analyzeCandles({ m3Candles, h1Candles, localParts, settings });
  const scanSave = await saveScan({
    localParts,
    settings,
    analysis,
    raw: {
      m1_candles_pulled: m1Candles.length,
      synthetic_m3_candles_built: m3Candles.length,
      m3_candles_used: analysis.currentHourCandleCount,
      metrics: analysis.metrics,
      phase_description: phaseInfo.description,
      idea_tracking: tracking
    }
  });

  const ideaResult = await saveIdeaIfAllowed({ localParts, settings, analysis });
  const advisor = await buildPerformanceAdvisor();

  return {
    ok: true,
    app_name: APP_NAME,
    app_timezone: timeZone,
    local_date: localParts.localDate,
    local_time: localParts.localTime,
    hour_key: localParts.hourKey,
    symbol,
    phase: analysis.phaseInfo.phase,
    phase_label: analysis.phaseInfo.label,
    phase_description: analysis.phaseInfo.description,
    seconds_to_next_phase: secondsToNextPhase(localParts.minuteNumber, localParts.secondNumber),
    state: analysis.state,
    reversal_score: analysis.reversalScore,
    continuation_score: analysis.continuationScore,
    selected_type: analysis.selectedType,
    selected_direction: analysis.selectedDirection,
    current_price: analysis.currentPrice,
    reason: analysis.reason,
    trade_idea: ideaResult,
    tracking,
    advisor,
    settings: {
      symbol: settings.symbol,
      max_trade_ideas: settings.max_trade_ideas,
      cooling_off_minutes: settings.cooling_off_minutes,
      min_confirmation_score: settings.min_confirmation_score,
      tp1_rr: settings.tp1_rr,
      tp2_rr: settings.tp2_rr,
      pending_expiry_minutes: settings.pending_expiry_minutes,
      performance_min_sample: settings.performance_min_sample
    },
    storage: {
      scan_saved: !!scanSave.ok,
      scan_error: scanSave.ok ? null : scanSave.error || null
    },
    metrics: analysis.metrics
  };
}

module.exports = {
  APP_NAME,
  DEFAULT_TZ,
  DEFAULT_SYMBOL,
  TP1_OPTIONS,
  TP2_OPTIONS,
  response,
  corsHeaders,
  getLocalParts,
  getPhase,
  secondsToNextPhase,
  getSettings,
  updateSettings,
  getRecentIdeas,
  getRecentScans,
  runHourlyScan,
  isCoolingOff,
  clampNumber,
  buildPerformanceAdvisor,
  evaluateOpenIdeas
};
