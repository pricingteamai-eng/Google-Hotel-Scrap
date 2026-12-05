import type { HotelParityResult, HotelPortfolioItem } from '../types/parity.ts';
import {
  DEFAULT_HOTELS,
  getHorizonOffset,
  makeResultKey,
  normalizeHotelItem,
  prunePastResults,
  reconcileParityResult,
} from './parity.ts';

export const STORAGE_HOTELS_KEY = 'tiket_parity_hotels_v1';
export const STORAGE_RESULTS_KEY = 'tiket_parity_results_v2';
export const LEGACY_RESULTS_KEY = 'tiket_parity_results_v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function getDefaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function compactResultForStorage(
  result: HotelParityResult,
  stripAllRates = false
): HotelParityResult {
  const compactRates = stripAllRates
    ? []
    : (result.rates ?? []).slice(0, 18).map((rate) => ({
        otaName: rate.otaName,
        price: rate.price,
        currency: rate.currency,
        ...(rate.isOfficialSite ? { isOfficialSite: true } : {}),
        ...(rate.freeCancellation ? { freeCancellation: true } : {}),
        ...(rate.breakfastIncluded ? { breakfastIncluded: true } : {}),
        ...(rate.bookingUrl && rate.bookingUrl.length <= 220 ? { bookingUrl: rate.bookingUrl } : {}),
      }));

  const compactCheapest = result.cheapestCompetitor
    ? {
        otaName: result.cheapestCompetitor.otaName,
        price: result.cheapestCompetitor.price,
        ...(result.cheapestCompetitor.bookingUrl && result.cheapestCompetitor.bookingUrl.length <= 220
          ? { bookingUrl: result.cheapestCompetitor.bookingUrl }
          : {}),
      }
    : null;

  const entityId = result.entityId ?? result.propertyToken;

  return {
    hotelId: result.hotelId,
    hotelName: result.hotelName,
    city: result.city,
    checkIn: result.checkIn,
    checkOut: result.checkOut,
    ...(entityId ? { entityId } : {}),
    googleHotelsUrl: result.googleHotelsUrl,
    rates: compactRates,
    tiketPrice: result.tiketPrice,
    cheapestCompetitor: compactCheapest,
    gapAmount: result.gapAmount,
    gapPercent: result.gapPercent,
    status: result.status,
    source: result.source,
    cached: result.cached,
    ...(result.cacheTtlMs ? { cacheTtlMs: result.cacheTtlMs } : {}),
    fetchedAt: result.fetchedAt,
    ...(result.error ? { error: result.error } : {}),
  };
}

export function loadStoredHotels(storage: StorageLike | null = getDefaultStorage()): HotelPortfolioItem[] {
  if (!storage) return DEFAULT_HOTELS;
  try {
    const raw = storage.getItem(STORAGE_HOTELS_KEY);
    if (!raw) return DEFAULT_HOTELS;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed
        .filter((h): h is Partial<HotelPortfolioItem> & { name: string } =>
          Boolean(h && typeof h === 'object' && typeof h.name === 'string' && h.name.trim())
        )
        .map((h) => normalizeHotelItem(h));
    }
  } catch {
    // Ignore storage parse errors
  }
  return DEFAULT_HOTELS;
}

export function saveHotelsToStorage(
  hotels: HotelPortfolioItem[],
  storage: StorageLike | null = getDefaultStorage()
): boolean {
  if (!storage) return false;
  try {
    const normalized = hotels.map((h) => normalizeHotelItem(h));
    storage.setItem(STORAGE_HOTELS_KEY, JSON.stringify(normalized));
    return true;
  } catch {
    return false;
  }
}

export function loadStoredResultsByKey(
  minCheckInIso: string,
  storage: StorageLike | null = getDefaultStorage()
): Record<string, HotelParityResult> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(STORAGE_RESULTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, HotelParityResult>;
      if (parsed && typeof parsed === 'object') {
        const reconciled: Record<string, HotelParityResult> = {};
        for (const [k, res] of Object.entries(parsed)) {
          if (res && typeof res === 'object') {
            reconciled[k] = reconcileParityResult(res);
          }
        }
        return prunePastResults(reconciled, minCheckInIso);
      }
    }
    const legacyRaw = storage.getItem(LEGACY_RESULTS_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as Record<string, HotelParityResult>;
      if (legacy && typeof legacy === 'object') {
        const migrated: Record<string, HotelParityResult> = {};
        for (const res of Object.values(legacy)) {
          if (res?.hotelId && res?.checkIn && res?.checkOut) {
            migrated[makeResultKey(res.hotelId, res.checkIn, res.checkOut)] = reconcileParityResult(res);
          }
        }
        return prunePastResults(migrated, minCheckInIso);
      }
    }
  } catch {
    // Ignore storage errors
  }
  return {};
}

export function saveResultsToStorage(
  resultsByKey: Record<string, HotelParityResult>,
  minCheckInIso: string,
  storage: StorageLike | null = getDefaultStorage()
): { saved: boolean; storedCount: number; compacted: boolean } {
  if (!storage) return { saved: false, storedCount: 0, compacted: false };

  const activeOnly = prunePastResults(resultsByKey, minCheckInIso);
  const compactPass1: Record<string, HotelParityResult> = {};
  for (const [key, res] of Object.entries(activeOnly)) {
    compactPass1[key] = compactResultForStorage(res, false);
  }

  try {
    storage.setItem(STORAGE_RESULTS_KEY, JSON.stringify(compactPass1));
    return { saved: true, storedCount: Object.keys(compactPass1).length, compacted: false };
  } catch {
    // QuotaExceededError fallback pass 1: strip verbose rates array on far horizons (H+15..H+30)
    const compactPass2: Record<string, HotelParityResult> = {};
    for (const [key, res] of Object.entries(compactPass1)) {
      const offset = getHorizonOffset(res.checkIn, minCheckInIso);
      compactPass2[key] = compactResultForStorage(res, offset > 14);
    }

    try {
      storage.setItem(STORAGE_RESULTS_KEY, JSON.stringify(compactPass2));
      return { saved: true, storedCount: Object.keys(compactPass2).length, compacted: true };
    } catch {
      // Pass 2: progressively keep nearest horizons / newest entries until storage accepts
      const sortedEntries = Object.entries(compactPass2)
        .map(([key, res]) => [key, compactResultForStorage(res, true)] as const)
        .sort((a, b) => {
          const offsetDiff =
            getHorizonOffset(a[1].checkIn, minCheckInIso) -
            getHorizonOffset(b[1].checkIn, minCheckInIso);
          if (offsetDiff !== 0) return offsetDiff;
          return Date.parse(b[1].fetchedAt || '0') - Date.parse(a[1].fetchedAt || '0');
        });

      for (const keepRatio of [0.8, 0.6, 0.4, 0.2]) {
        const keepCount = Math.max(1, Math.floor(sortedEntries.length * keepRatio));
        const subset = Object.fromEntries(sortedEntries.slice(0, keepCount));
        try {
          storage.setItem(STORAGE_RESULTS_KEY, JSON.stringify(subset));
          return { saved: true, storedCount: keepCount, compacted: true };
        } catch {
          // Try smaller slice
        }
      }
    }
  }

  return { saved: false, storedCount: 0, compacted: true };
}
