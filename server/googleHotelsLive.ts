import type { HotelParityResult, OtaRate } from '../src/types/parity.ts';
import {
  calculateParityMetrics,
  compute429BackoffMs,
  computeRandomJitterMs,
  extractEntityIdFromInput,
  getHorizonOffset,
  getJakartaDateString,
  getTieredCacheTtlMs,
  isValidIsoDate,
  SYNC_JITTER_MAX_MS,
  SYNC_JITTER_MIN_MS,
} from '../src/utils/parity.ts';
import {
  extractPropertyToken,
  parseAfInitDataCallbackHtml,
  parseBatchExecuteResponse,
} from './googleHotelsParser.ts';

const MAX_CONCURRENT_REQUESTS = 2;
const REQUEST_TIMEOUT_MS = 12000;
const MAX_429_RETRIES_PER_CALL = 2;

export const INDONESIA_ACCEPT_LANGUAGE = 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7';

export const BROWSER_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': INDONESIA_ACCEPT_LANGUAGE,
  'Cache-Control': 'no-cache',
  Pragma: 'no-cache',
  'Upgrade-Insecure-Requests': '1',
};

export const FALLBACK_BROWSER_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': INDONESIA_ACCEPT_LANGUAGE,
};

export class ConcurrencyLimiter {
  private activeCount = 0;
  private readonly queue: Array<() => void> = [];
  private readonly maxConcurrent: number;
  private readonly minDelayMs: number;
  private readonly maxDelayMs: number;
  private lastStartAt = 0;
  private cooldownUntil = 0;

  constructor(maxConcurrent: number, minDelayMs = 140, maxDelayMs = minDelayMs) {
    this.maxConcurrent = Math.max(1, maxConcurrent);
    this.minDelayMs = Math.max(0, minDelayMs);
    this.maxDelayMs = Math.max(this.minDelayMs, maxDelayMs);
  }

  triggerCooldown(durationMs: number): void {
    const until = Date.now() + Math.max(0, durationMs);
    if (until > this.cooldownUntil) {
      this.cooldownUntil = until;
    }
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.activeCount >= this.maxConcurrent) {
      await new Promise<void>((resolve) => {
        this.queue.push(resolve);
      });
    }
    this.activeCount++;
    try {
      const now = Date.now();
      if (this.cooldownUntil > now) {
        await new Promise((r) => setTimeout(r, this.cooldownUntil - now));
      }

      const targetGapMs =
        this.maxDelayMs > this.minDelayMs
          ? computeRandomJitterMs(this.minDelayMs, this.maxDelayMs)
          : this.minDelayMs;
      const elapsed = Date.now() - this.lastStartAt;
      if (this.lastStartAt > 0 && targetGapMs > 0 && elapsed < targetGapMs) {
        await new Promise((r) => setTimeout(r, targetGapMs - elapsed));
      }
      this.lastStartAt = Date.now();
      return await task();
    } finally {
      this.activeCount--;
      const next = this.queue.shift();
      if (next) next();
    }
  }

  getStats(): {
    activeCount: number;
    queuedCount: number;
    maxConcurrent: number;
    cooldownRemainingMs: number;
  } {
    return {
      activeCount: this.activeCount,
      queuedCount: this.queue.length,
      maxConcurrent: this.maxConcurrent,
      cooldownRemainingMs: Math.max(0, this.cooldownUntil - Date.now()),
    };
  }
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  ttlMs: number;
}

export class TtlCache<T> {
  private readonly store = new Map<string, CacheEntry<T>>();
  private readonly defaultTtlMs: number;

  constructor(defaultTtlMs: number) {
    this.defaultTtlMs = defaultTtlMs;
  }

  get(key: string): T | null {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  getEntry(key: string): { value: T; ttlMs: number; expiresAt: number } | null {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry;
  }

  set(key: string, value: T, customTtlMs?: number): void {
    const ttlMs = customTtlMs && customTtlMs > 0 ? customTtlMs : this.defaultTtlMs;
    this.store.set(key, {
      value,
      ttlMs,
      expiresAt: Date.now() + ttlMs,
    });
  }

  size(): number {
    const now = Date.now();
    for (const [k, entry] of this.store.entries()) {
      if (now > entry.expiresAt) {
        this.store.delete(k);
      }
    }
    return this.store.size;
  }
}

export const googleRequestLimiter = new ConcurrencyLimiter(
  MAX_CONCURRENT_REQUESTS,
  SYNC_JITTER_MIN_MS,
  SYNC_JITTER_MAX_MS
);
const tokenCache = new TtlCache<string>(24 * 60 * 60 * 1000); // 24h entityId resolution cache
const rateCache = new TtlCache<Omit<HotelParityResult, 'hotelId' | 'cached'>>(2 * 60 * 60 * 1000);

function toDateTuple(isoDate: string): [number, number, number] {
  const [y, m, d] = isoDate.split('-').map(Number);
  return [y, m, d];
}

function encodeProtobufVarint(n: number): Buffer {
  const out: number[] = [];
  let v = Math.max(0, Math.floor(n));
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>= 7;
  }
  out.push(v);
  return Buffer.from(out);
}

function encodeTravelDateTuple(isoDate: string): Buffer {
  const [y, m, d] = toDateTuple(isoDate);
  return Buffer.concat([
    Buffer.from([0x08]),
    encodeProtobufVarint(y),
    Buffer.from([0x10]),
    encodeProtobufVarint(m),
    Buffer.from([0x18]),
    encodeProtobufVarint(d),
  ]);
}

export function buildGoogleTravelTsParam(checkIn: string, checkOut: string): string {
  const d1 = encodeTravelDateTuple(checkIn);
  const d2 = encodeTravelDateTuple(checkOut);
  const [y1, m1, day1] = toDateTuple(checkIn);
  const [y2, m2, day2] = toDateTuple(checkOut);
  const nights = Math.max(
    1,
    Math.round((Date.UTC(y2, m2 - 1, day2) - Date.UTC(y1, m1 - 1, day1)) / 86400000)
  );

  const datesInner = Buffer.concat([
    Buffer.from([0x0a, d1.length]),
    d1,
    Buffer.from([0x12, d2.length]),
    d2,
  ]);
  const f12Inner = Buffer.concat([
    Buffer.from([0x12, datesInner.length]),
    datesInner,
    Buffer.from([0x18]),
    encodeProtobufVarint(nights),
  ]);
  const f1aInner = Buffer.concat([
    Buffer.from([0x0a, 0x02, 0x1a, 0x00, 0x12, f12Inner.length]),
    f12Inner,
    Buffer.from([0x32, 0x02, 0x10, 0x00]),
  ]);
  const tsBytes = Buffer.concat([
    Buffer.from([0x08, 0x01, 0x1a, f1aInner.length]),
    f1aInner,
    Buffer.from([0x2a, 0x09, 0x0a, 0x05, 0x3a, 0x03]),
    Buffer.from('IDR', 'ascii'),
    Buffer.from([0x1a, 0x00]),
  ]);
  return tsBytes.toString('base64url');
}

export function buildIndonesiaResolveQuery(hotelName: string, city: string): string {
  const baseQuery = `${hotelName.trim()} ${city.trim()}`.replace(/\s+/g, ' ').trim();
  if (!baseQuery) return 'Indonesia';
  return /\bindonesia\b/i.test(baseQuery) ? baseQuery : `${baseQuery} Indonesia`;
}

export function buildIndonesiaResolveSearchUrl(hotelName: string, city: string): string {
  const searchParams = new URLSearchParams({
    q: buildIndonesiaResolveQuery(hotelName, city),
    hl: 'id',
    gl: 'id',
    curr: 'IDR',
  });
  return `https://www.google.com/travel/search?${searchParams.toString()}`;
}

export function buildGoogleHotelsEvidenceUrl(
  hotelName: string,
  city: string,
  checkIn: string,
  checkOut: string,
  entityId?: string
): string {
  const cleanEntityId = extractEntityIdFromInput(entityId);
  if (cleanEntityId) {
    const params = new URLSearchParams({
      hl: 'id',
      gl: 'id',
      curr: 'IDR',
      checkin: checkIn,
      checkout: checkOut,
      adults: '2',
      ts: buildGoogleTravelTsParam(checkIn, checkOut),
    });
    return `https://www.google.com/travel/hotels/entity/${encodeURIComponent(cleanEntityId)}/prices?${params.toString()}`;
  }

  return buildIndonesiaResolveSearchUrl(hotelName, city);
}

function mergeOtaRates(primary: OtaRate[], fallback: OtaRate[]): OtaRate[] {
  const merged = new Map<string, OtaRate>();
  for (const rate of [...primary, ...fallback]) {
    const existing = merged.get(rate.otaName);
    if (!existing || rate.price < existing.price) {
      merged.set(rate.otaName, {
        ...existing,
        ...rate,
        bookingUrl: rate.bookingUrl ?? existing?.bookingUrl,
        freeCancellation: Boolean(rate.freeCancellation || existing?.freeCancellation),
        breakfastIncluded: Boolean(rate.breakfastIncluded || existing?.breakfastIncluded),
      });
    }
  }
  return Array.from(merged.values()).sort((a, b) => a.price - b.price);
}

async function fetchWith429Backoff(
  url: string,
  buildInit: (attempt: number) => RequestInit
): Promise<Response> {
  let lastResponse: Response | null = null;
  for (let attempt = 0; attempt <= MAX_429_RETRIES_PER_CALL; attempt++) {
    const response = await googleRequestLimiter.run(() =>
      fetch(url, {
        ...buildInit(attempt),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    );

    if (response.status !== 429) {
      return response;
    }

    lastResponse = response;
    if (attempt < MAX_429_RETRIES_PER_CALL) {
      const backoffMs = compute429BackoffMs(attempt, 3500, 20000);
      googleRequestLimiter.triggerCooldown(backoffMs);
      await new Promise((r) => setTimeout(r, backoffMs));
    }
  }

  return lastResponse!;
}

const inFlightTokenResolves = new Map<string, Promise<string | null>>();

/**
 * Stage 1: Resolve Google Travel entityId (Ch...) once for a hotel name + city when missing.
 */
export async function resolvePropertyToken(hotelName: string, city: string): Promise<string | null> {
  const cacheKey = `${hotelName.trim().toLowerCase()}::${city.trim().toLowerCase()}`;
  const cachedToken = tokenCache.get(cacheKey);
  if (cachedToken) return cachedToken;

  const existingFlight = inFlightTokenResolves.get(cacheKey);
  if (existingFlight) {
    return existingFlight;
  }

  const resolvePromise = (async () => {
    const url = buildIndonesiaResolveSearchUrl(hotelName, city);

    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await fetchWith429Backoff(url, (retryIdx) => ({
        method: 'GET',
        headers: retryIdx % 2 === 0 && attempt === 0 ? BROWSER_HEADERS : FALLBACK_BROWSER_HEADERS,
        redirect: 'follow',
      }));

      if (response.status === 429) {
        throw new Error('HTTP_429_RATE_LIMIT');
      }
      if (!response.ok) {
        if (attempt === 0 && response.status >= 500) {
          await new Promise((r) => setTimeout(r, 500));
          continue;
        }
        throw new Error(`HTTP_${response.status}_TOKEN_RESOLVE`);
      }

      const fromFinalUrl = extractPropertyToken(response.url);
      if (fromFinalUrl) {
        tokenCache.set(cacheKey, fromFinalUrl);
        return fromFinalUrl;
      }

      const html = await response.text();
      const fromHtml = extractPropertyToken(html);
      if (fromHtml) {
        tokenCache.set(cacheKey, fromHtml);
        return fromHtml;
      }

      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 400));
      }
    }

    return null;
  })();

  inFlightTokenResolves.set(cacheKey, resolvePromise);
  try {
    return await resolvePromise;
  } finally {
    inFlightTokenResolves.delete(cacheKey);
  }
}

export const resolveEntityId = resolvePropertyToken;

/**
 * Stage 2: Fetch live OTA prices via Google Travel batchexecute (rpcids=lvkpBc) locked to /travel/hotels/entity/{entityId}/prices.
 */
async function fetchBatchExecuteRates(
  entityId: string,
  checkIn: string,
  checkOut: string
): Promise<OtaRate[]> {
  const checkInTuple = toDateTuple(checkIn);
  const checkOutTuple = toDateTuple(checkOut);

  const rpcPayload = [
    null,
    [null, null, null, 'IDR', [checkInTuple, checkOutTuple, 1, null, 0]],
    null,
    entityId,
  ];

  const fReq = JSON.stringify([[['lvkpBc', JSON.stringify(rpcPayload), null, 'generic']]]);
  const sourcePath = `/travel/hotels/entity/${entityId}/prices`;
  const endpoint = `https://www.google.com/_/TravelFrontendUi/data/batchexecute?rpcids=lvkpBc&source-path=${encodeURIComponent(
    sourcePath
  )}&hl=id&gl=id&curr=IDR`;

  const response = await fetchWith429Backoff(endpoint, (retryIdx) => ({
    method: 'POST',
    headers: {
      ...(retryIdx % 2 === 0 ? BROWSER_HEADERS : FALLBACK_BROWSER_HEADERS),
      Accept: '*/*',
      'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
      Origin: 'https://www.google.com',
      Referer: `https://www.google.com/travel/hotels/entity/${encodeURIComponent(
        entityId
      )}/prices?hl=id&gl=id&curr=IDR`,
      'X-Same-Domain': '1',
    },
    body: `f.req=${encodeURIComponent(fReq)}`,
  }));

  if (response.status === 429) {
    throw new Error('HTTP_429_RATE_LIMIT');
  }
  if (!response.ok) {
    return [];
  }

  const rawBody = await response.text();
  return parseBatchExecuteResponse(rawBody);
}

/**
 * Stage 3: HTML fallback locked directly to https://www.google.com/travel/hotels/entity/{entityId}/prices?hl=id&gl=id&curr=IDR
 */
async function fetchHtmlFallbackRates(
  entityId: string,
  checkIn: string,
  checkOut: string
): Promise<OtaRate[]> {
  const params = new URLSearchParams({
    hl: 'id',
    gl: 'id',
    curr: 'IDR',
    checkin: checkIn,
    checkout: checkOut,
    adults: '2',
    ts: buildGoogleTravelTsParam(checkIn, checkOut),
  });

  const url = `https://www.google.com/travel/hotels/entity/${encodeURIComponent(
    entityId
  )}/prices?${params.toString()}`;

  const response = await fetchWith429Backoff(url, (retryIdx) => ({
    method: 'GET',
    headers: {
      ...(retryIdx % 2 === 0 ? BROWSER_HEADERS : FALLBACK_BROWSER_HEADERS),
      Referer: `https://www.google.com/travel/hotels/entity/${encodeURIComponent(
        entityId
      )}/prices?hl=id&gl=id&curr=IDR`,
    },
    redirect: 'follow',
  }));

  if (response.status === 429) {
    throw new Error('HTTP_429_RATE_LIMIT');
  }
  if (!response.ok) {
    return [];
  }

  const html = await response.text();
  return parseAfInitDataCallbackHtml(html);
}

export interface SyncHotelInput {
  hotelId: string;
  hotelName: string;
  city: string;
  checkIn: string;
  checkOut: string;
  entityId?: string;
  /** @deprecated legacy alias */
  propertyToken?: string;
  forceRefresh?: boolean;
}

export async function syncHotelParityLive(input: SyncHotelInput): Promise<HotelParityResult> {
  const hotelName = input.hotelName.trim();
  const city = input.city.trim();
  const checkIn = input.checkIn;
  const checkOut = input.checkOut;

  if (!hotelName || !isValidIsoDate(checkIn) || !isValidIsoDate(checkOut)) {
    throw new Error('Invalid hotel sync parameters');
  }

  let entityId =
    extractEntityIdFromInput(input.entityId) ?? extractEntityIdFromInput(input.propertyToken);
  const offset = getHorizonOffset(checkIn, getJakartaDateString());
  const cacheTtlMs = getTieredCacheTtlMs(offset);
  const normalizedKey = `${(entityId || `${hotelName}::${city}`).toLowerCase()}::${checkIn}::${checkOut}`;

  if (!input.forceRefresh) {
    const cachedEntry = rateCache.getEntry(normalizedKey);
    if (cachedEntry) {
      return {
        ...cachedEntry.value,
        hotelId: input.hotelId,
        cached: true,
        cacheTtlMs: cachedEntry.ttlMs,
      };
    }
  }

  let source: HotelParityResult['source'] = 'rpc';
  let errorMsg: string | undefined;
  let rateLimited = false;
  let rates: OtaRate[] = [];

  try {
    // Auto-resolve entityId once if empty
    if (!entityId) {
      const resolved = await resolvePropertyToken(hotelName, city);
      if (resolved) {
        entityId = resolved;
      }
    }

    if (entityId) {
      // Check entityId-keyed cache if resolved from empty input
      const entityCacheKey = `${entityId.toLowerCase()}::${checkIn}::${checkOut}`;
      if (!input.forceRefresh && entityCacheKey !== normalizedKey) {
        const cachedByEntity = rateCache.getEntry(entityCacheKey);
        if (cachedByEntity) {
          return {
            ...cachedByEntity.value,
            hotelId: input.hotelId,
            entityId,
            propertyToken: entityId,
            cached: true,
            cacheTtlMs: cachedByEntity.ttlMs,
          };
        }
      }

      const rpcRates = await fetchBatchExecuteRates(entityId, checkIn, checkOut);
      rates = rpcRates;

      const hasTiketInRpc = rpcRates.some((r) => r.otaName === 'Tiket.com');
      if (rpcRates.length === 0 || !hasTiketInRpc) {
        try {
          const htmlRates = await fetchHtmlFallbackRates(entityId, checkIn, checkOut);
          if (htmlRates.length > 0) {
            rates = mergeOtaRates(rpcRates, htmlRates);
            source = 'html_fallback';
          }
        } catch (stage3Err) {
          if (rpcRates.length === 0) {
            throw stage3Err;
          }
        }
      }
    } else {
      errorMsg = 'Entity ID Google Hotels tidak ditemukan untuk hotel ini.';
    }
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Unknown error';
    if (rawMsg === 'HTTP_429_RATE_LIMIT') {
      rateLimited = true;
      errorMsg =
        'Google Hotels membatasi sementara permintaan dari server (HTTP 429). Antrean melakukan jeda sebelum mencoba ulang.';
    } else {
      errorMsg = `Gagal mengambil data live Google Hotels (${rawMsg}).`;
    }
    source = 'error';
  }

  const metrics = calculateParityMetrics(rates);
  const googleHotelsUrl = buildGoogleHotelsEvidenceUrl(
    hotelName,
    city,
    checkIn,
    checkOut,
    entityId
  );

  const resultWithoutId: Omit<HotelParityResult, 'hotelId' | 'cached'> = {
    hotelName,
    city,
    checkIn,
    checkOut,
    ...(entityId ? { entityId, propertyToken: entityId } : {}),
    googleHotelsUrl,
    rates,
    tiketPrice: metrics.tiketPrice,
    cheapestCompetitor: metrics.cheapestCompetitor,
    gapAmount: metrics.gapAmount,
    gapPercent: metrics.gapPercent,
    status: metrics.status,
    source: errorMsg && rates.length === 0 ? 'error' : source,
    cacheTtlMs,
    ...(rateLimited ? { rateLimited: true } : {}),
    fetchedAt: new Date().toISOString(),
    error: errorMsg,
  };

  if (rates.length > 0) {
    rateCache.set(normalizedKey, resultWithoutId, cacheTtlMs);
    if (entityId) {
      rateCache.set(`${entityId.toLowerCase()}::${checkIn}::${checkOut}`, resultWithoutId, cacheTtlMs);
    }
  }

  return {
    ...resultWithoutId,
    hotelId: input.hotelId,
    cached: false,
  };
}

export function getBackendCacheStats() {
  return {
    cachedRatesCount: rateCache.size(),
    cachedTokensCount: tokenCache.size(),
    limiter: googleRequestLimiter.getStats(),
  };
}
