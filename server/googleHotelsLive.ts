import type { HotelParityResult, OtaRate } from '../src/types/parity.ts';
import { calculateParityMetrics, isValidIsoDate } from '../src/utils/parity.ts';
import {
  extractPropertyToken,
  parseAfInitDataCallbackHtml,
  parseBatchExecuteResponse,
} from './googleHotelsParser.ts';

const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MAX_CONCURRENT_REQUESTS = 3;
const REQUEST_TIMEOUT_MS = 12000;

const BROWSER_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
  'Cache-Control': 'no-cache',
  Pragma: 'no-cache',
  'Upgrade-Insecure-Requests': '1',
};

const FALLBACK_BROWSER_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7_1) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
};

export class ConcurrencyLimiter {
  private activeCount = 0;
  private readonly queue: Array<() => void> = [];
  private readonly maxConcurrent: number;
  private readonly minDelayMs: number;
  private lastStartAt = 0;

  constructor(maxConcurrent: number, minDelayMs = 140) {
    this.maxConcurrent = Math.max(1, maxConcurrent);
    this.minDelayMs = minDelayMs;
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.activeCount >= this.maxConcurrent) {
      await new Promise<void>((resolve) => {
        this.queue.push(resolve);
      });
    }
    this.activeCount++;
    try {
      const elapsed = Date.now() - this.lastStartAt;
      if (this.minDelayMs > 0 && elapsed < this.minDelayMs) {
        await new Promise((r) => setTimeout(r, this.minDelayMs - elapsed));
      }
      this.lastStartAt = Date.now();
      return await task();
    } finally {
      this.activeCount--;
      const next = this.queue.shift();
      if (next) next();
    }
  }

  getStats(): { activeCount: number; queuedCount: number; maxConcurrent: number } {
    return {
      activeCount: this.activeCount,
      queuedCount: this.queue.length,
      maxConcurrent: this.maxConcurrent,
    };
  }
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export class TtlCache<T> {
  private readonly store = new Map<string, CacheEntry<T>>();
  private readonly ttlMs: number;

  constructor(ttlMs: number) {
    this.ttlMs = ttlMs;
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

  set(key: string, value: T): void {
    this.store.set(key, {
      value,
      expiresAt: Date.now() + this.ttlMs,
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

export const googleRequestLimiter = new ConcurrencyLimiter(MAX_CONCURRENT_REQUESTS);
const tokenCache = new TtlCache<string>(24 * 60 * 60 * 1000); // 24h token cache
const rateCache = new TtlCache<Omit<HotelParityResult, 'hotelId' | 'cached'>>(CACHE_TTL_MS);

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

export function buildGoogleHotelsEvidenceUrl(
  hotelName: string,
  city: string,
  checkIn: string,
  checkOut: string,
  propertyToken?: string
): string {
  if (propertyToken) {
    const params = new URLSearchParams({
      hl: 'id',
      gl: 'id',
      curr: 'IDR',
      checkin: checkIn,
      checkout: checkOut,
      adults: '2',
      ts: buildGoogleTravelTsParam(checkIn, checkOut),
    });
    return `https://www.google.com/travel/hotels/entity/${encodeURIComponent(propertyToken)}/prices?${params.toString()}`;
  }

  const searchParams = new URLSearchParams({
    q: `${hotelName} ${city}`.trim(),
    gl: 'id',
    hl: 'id',
    curr: 'IDR',
  });
  return `https://www.google.com/travel/search?${searchParams.toString()}`;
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

const inFlightTokenResolves = new Map<string, Promise<string | null>>();

/**
 * Stage 1: Resolve Google Travel propertyToken (Ch...) for a hotel name + city.
 * Deduplicates concurrent lookups for the same hotel+city so parallel horizon syncs
 * do not trigger duplicate Stage 1 Google Search requests or transient misses.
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
    const query = `${hotelName} ${city}`.trim();
    const url = `https://www.google.com/travel/search?q=${encodeURIComponent(query)}&gl=id&hl=id&curr=IDR`;

    for (let attempt = 0; attempt < 2; attempt++) {
      const headers = attempt === 0 ? BROWSER_HEADERS : FALLBACK_BROWSER_HEADERS;
      const response = await googleRequestLimiter.run(() =>
        fetch(url, {
          method: 'GET',
          headers,
          redirect: 'follow',
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        })
      );

      if (response.status === 429) {
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 350));
          continue;
        }
        throw new Error('HTTP_429_RATE_LIMIT');
      }
      if (!response.ok) {
        if (attempt === 0 && response.status >= 500) {
          await new Promise((r) => setTimeout(r, 350));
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
        await new Promise((r) => setTimeout(r, 350));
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

/**
 * Stage 2: Fetch live OTA prices via Google Travel internal batchexecute (rpcids=lvkpBc).
 */
async function fetchBatchExecuteRates(
  propertyToken: string,
  checkIn: string,
  checkOut: string
): Promise<OtaRate[]> {
  const checkInTuple = toDateTuple(checkIn);
  const checkOutTuple = toDateTuple(checkOut);

  // Verified Google Travel lvkpBc RPC payload structure forcing IDR & exact dates
  const rpcPayload = [
    null,
    [null, null, null, 'IDR', [checkInTuple, checkOutTuple, 1, null, 0]],
    null,
    propertyToken,
  ];

  const fReq = JSON.stringify([[['lvkpBc', JSON.stringify(rpcPayload), null, 'generic']]]);
  const endpoint = `https://www.google.com/_/TravelFrontendUi/data/batchexecute?rpcids=lvkpBc&source-path=${encodeURIComponent(
    `/travel/hotels/entity/${propertyToken}/prices`
  )}&hl=id&gl=id&curr=IDR`;

  const response = await googleRequestLimiter.run(() =>
    fetch(endpoint, {
      method: 'POST',
      headers: {
        ...BROWSER_HEADERS,
        Accept: '*/*',
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        Origin: 'https://www.google.com',
        Referer: `https://www.google.com/travel/hotels/entity/${encodeURIComponent(
          propertyToken
        )}/prices?hl=id&gl=id&curr=IDR`,
        'X-Same-Domain': '1',
      },
      body: `f.req=${encodeURIComponent(fReq)}`,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  );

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
 * Stage 3: HTML fallback using /travel/hotels/entity/{token}/prices and AF_initDataCallback (ds:1).
 */
async function fetchHtmlFallbackRates(
  propertyToken: string,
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
  });

  const url = `https://www.google.com/travel/hotels/entity/${encodeURIComponent(
    propertyToken
  )}/prices?${params.toString()}`;

  const response = await googleRequestLimiter.run(() =>
    fetch(url, {
      method: 'GET',
      headers: {
        ...BROWSER_HEADERS,
        Referer: 'https://www.google.com/travel/search?gl=id&hl=id&curr=IDR',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  );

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

  const normalizedKey = `${(input.propertyToken || `${hotelName}::${city}`).toLowerCase()}::${checkIn}::${checkOut}`;

  if (!input.forceRefresh) {
    const cached = rateCache.get(normalizedKey);
    if (cached) {
      return {
        ...cached,
        hotelId: input.hotelId,
        cached: true,
      };
    }
  }

  let propertyToken = input.propertyToken?.trim() || undefined;
  let source: HotelParityResult['source'] = 'rpc';
  let errorMsg: string | undefined;
  let rates: OtaRate[] = [];

  try {
    // Stage 1: Resolve token if missing
    if (!propertyToken) {
      const resolved = await resolvePropertyToken(hotelName, city);
      if (resolved) {
        propertyToken = resolved;
      }
    }

    if (propertyToken) {
      // Stage 2: Hit batchexecute rpcids=lvkpBc
      const rpcRates = await fetchBatchExecuteRates(propertyToken, checkIn, checkOut);
      rates = rpcRates;

      const hasTiketInRpc = rpcRates.some((r) => r.otaName === 'Tiket.com');

      // Stage 3: Fallback HTML if RPC empty OR Tiket.com not listed
      if (rpcRates.length === 0 || !hasTiketInRpc) {
        try {
          const htmlRates = await fetchHtmlFallbackRates(propertyToken, checkIn, checkOut);
          if (htmlRates.length > 0) {
            rates = mergeOtaRates(rpcRates, htmlRates);
            source = 'html_fallback';
          }
        } catch (stage3Err) {
          // Preserve valid RPC rates if Stage 3 HTML fallback encounters 429 or timeout
          if (rpcRates.length === 0) {
            throw stage3Err;
          }
        }
      }
    } else {
      errorMsg = 'Token properti Google Hotels tidak ditemukan untuk kueri ini.';
    }
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Unknown error';
    if (rawMsg === 'HTTP_429_RATE_LIMIT') {
      errorMsg =
        'Google Hotels membatasi sementara permintaan dari server (HTTP 429). Coba lagi beberapa saat.';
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
    propertyToken
  );

  const resultWithoutId: Omit<HotelParityResult, 'hotelId' | 'cached'> = {
    hotelName,
    city,
    checkIn,
    checkOut,
    propertyToken,
    googleHotelsUrl,
    rates,
    tiketPrice: metrics.tiketPrice,
    cheapestCompetitor: metrics.cheapestCompetitor,
    gapAmount: metrics.gapAmount,
    gapPercent: metrics.gapPercent,
    status: metrics.status,
    source: errorMsg && rates.length === 0 ? 'error' : source,
    fetchedAt: new Date().toISOString(),
    error: errorMsg,
  };

  if (rates.length > 0) {
    rateCache.set(normalizedKey, resultWithoutId);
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
