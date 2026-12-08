import type {
  DatePresetKey,
  HotelParityResult,
  HotelPortfolioItem,
  OtaRate,
  ParityStatus,
  ParitySummary,
} from '../types/parity.ts';

export const DEFAULT_PORTFOLIO_CITY = 'Bogor';

export const DEFAULT_HOTELS: HotelPortfolioItem[] = [
  {
    id: 'hotel-r-rancamaya',
    name: 'R Hotel Rancamaya Golf & Resort',
    city: 'Bogor',
  },
  {
    id: 'hotel-bigland-bogor',
    name: 'Bigland Bogor Hotel',
    city: 'Bogor',
  },
  {
    id: 'hotel-agria-bogor',
    name: 'Agria Hotel Bogor',
    city: 'Bogor',
  },
];

export const HORIZON_OFFSETS = Array.from({ length: 31 }, (_, idx) => idx);

export const TIER_1_TTL_MS = 2 * 60 * 60 * 1000; // H0-H+3: 2 hours
export const TIER_2_TTL_MS = 6 * 60 * 60 * 1000; // H+4-H+14: 6 hours
export const TIER_3_TTL_MS = 18 * 60 * 60 * 1000; // H+15-H+30: 18 hours

export const SYNC_JITTER_MIN_MS = 1500;
export const SYNC_JITTER_MAX_MS = 3000;

export interface HorizonWindow {
  offset: number;
  label: string;
  checkIn: string;
  checkOut: string;
  shortDate: string;
}

export function extractEntityIdFromInput(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const urlMatch = trimmed.match(/\/entity\/([A-Za-z0-9_-]{8,140})/);
  if (urlMatch?.[1]) return urlMatch[1];
  if (/^[A-Za-z0-9_-]{8,140}$/.test(trimmed)) return trimmed;
  return undefined;
}

export function getHotelEntityId(
  item: Pick<HotelPortfolioItem, 'entityId' | 'propertyToken'>
): string | undefined {
  return extractEntityIdFromInput(item.entityId) ?? extractEntityIdFromInput(item.propertyToken);
}

export function normalizeHotelItem(
  raw: Partial<HotelPortfolioItem> & { name: string }
): HotelPortfolioItem {
  const entityId = getHotelEntityId(raw);
  return {
    id:
      raw.id?.trim() ||
      `hotel-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: raw.name.trim(),
    city: raw.city?.trim() || DEFAULT_PORTFOLIO_CITY,
    ...(entityId ? { entityId } : {}),
    ...(raw.whatsappNumber?.trim() ? { whatsappNumber: raw.whatsappNumber.trim() } : {}),
  };
}

export function formatLocalDateISO(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getJakartaDateString(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return isoDate;
  const utc = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days));
  const y = utc.getUTCFullYear();
  const m = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const d = String(utc.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getDefaultDateRange(now = new Date()): { checkIn: string; checkOut: string } {
  const checkIn = getJakartaDateString(now);
  const checkOut = addDaysToIsoDate(checkIn, 1);
  return { checkIn, checkOut };
}

export const KEY_DATE_OFFSETS = [0, 1, 2, 7, 14, 30] as const;

function formatShortDateIndonesian(isoDate: string): string {
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return isoDate;
  const utcDate = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(utcDate);
}

export function getHorizonWindows(nowOrBaseIso: Date | string = new Date()): HorizonWindow[] {
  const baseIso =
    typeof nowOrBaseIso === 'string' && isValidIsoDate(nowOrBaseIso)
      ? nowOrBaseIso
      : getJakartaDateString(nowOrBaseIso instanceof Date ? nowOrBaseIso : new Date());

  return HORIZON_OFFSETS.map((offset) => {
    const checkIn = addDaysToIsoDate(baseIso, offset);
    const checkOut = addDaysToIsoDate(baseIso, offset + 1);
    return {
      offset,
      label: offset === 0 ? 'H0' : `H+${offset}`,
      checkIn,
      checkOut,
      shortDate: formatShortDateIndonesian(checkIn),
    };
  });
}

export function buildHorizonWindowForDate(
  checkInIso: string,
  baseWibIso = getJakartaDateString()
): HorizonWindow {
  const offset = getHorizonOffset(checkInIso, baseWibIso);
  return {
    offset,
    label: offset === 0 ? 'H0' : `H+${offset}`,
    checkIn: checkInIso,
    checkOut: addDaysToIsoDate(checkInIso, 1),
    shortDate: formatShortDateIndonesian(checkInIso),
  };
}

export function getPresetCheckIns(
  preset: Exclude<DatePresetKey, 'custom'>,
  baseWibIso = getJakartaDateString()
): string[] {
  const safeBase = isValidIsoDate(baseWibIso) ? baseWibIso : getJakartaDateString();
  if (preset === 'h0') {
    return [safeBase];
  }
  if (preset === 'key_dates') {
    return KEY_DATE_OFFSETS.map((offset) => addDaysToIsoDate(safeBase, offset));
  }
  return HORIZON_OFFSETS.map((offset) => addDaysToIsoDate(safeBase, offset));
}

export function detectDatePreset(
  selectedCheckIns: string[],
  baseWibIso = getJakartaDateString()
): DatePresetKey {
  const sorted = Array.from(new Set(selectedCheckIns.filter(isValidIsoDate))).sort();
  const matches = (target: string[]) =>
    sorted.length === target.length && sorted.every((val, idx) => val === target[idx]);

  if (matches(getPresetCheckIns('h0', baseWibIso))) return 'h0';
  if (matches(getPresetCheckIns('key_dates', baseWibIso))) return 'key_dates';
  if (matches(getPresetCheckIns('all_31', baseWibIso))) return 'all_31';
  return 'custom';
}

export function addSelectedDate(
  selectedCheckIns: string[],
  candidateDate: string,
  minWibIso = getJakartaDateString()
): string[] {
  const validExisting = selectedCheckIns.filter(
    (d) => isValidIsoDate(d) && d >= minWibIso
  );
  if (!isValidIsoDate(candidateDate) || candidateDate < minWibIso) {
    return Array.from(new Set(validExisting)).sort();
  }
  return Array.from(new Set([...validExisting, candidateDate])).sort();
}

export function removeSelectedDate(selectedCheckIns: string[], targetDate: string): string[] {
  const unique = Array.from(new Set(selectedCheckIns.filter(isValidIsoDate))).sort();
  if (unique.length <= 1) return unique;
  const filtered = unique.filter((d) => d !== targetDate);
  return filtered.length > 0 ? filtered : unique;
}

export function pruneSelectedDatesForRollover(
  selectedCheckIns: string[],
  newWibToday: string
): string[] {
  const kept = Array.from(
    new Set(selectedCheckIns.filter((d) => isValidIsoDate(d) && d >= newWibToday))
  ).sort();
  return kept.length > 0 ? kept : getPresetCheckIns('key_dates', newWibToday);
}

export function buildSelectedDateWindows(
  selectedCheckIns: string[],
  baseWibIso = getJakartaDateString()
): HorizonWindow[] {
  const safeBase = isValidIsoDate(baseWibIso) ? baseWibIso : getJakartaDateString();
  const normalized = Array.from(
    new Set(selectedCheckIns.filter((d) => isValidIsoDate(d) && d >= safeBase))
  ).sort();
  const effective = normalized.length > 0 ? normalized : [safeBase];
  return effective.map((ci) => buildHorizonWindowForDate(ci, safeBase));
}

export function resolveFocusedCheckIn(
  currentFocused: string,
  activeWindows: HorizonWindow[]
): string {
  if (activeWindows.length === 0) return currentFocused;
  if (activeWindows.some((w) => w.checkIn === currentFocused)) {
    return currentFocused;
  }
  return activeWindows[0].checkIn;
}

export function prunePastResults(
  resultsByKey: Record<string, HotelParityResult>,
  minCheckInIso: string
): Record<string, HotelParityResult> {
  const next: Record<string, HotelParityResult> = {};
  for (const [key, res] of Object.entries(resultsByKey)) {
    if (res && isValidIsoDate(res.checkIn) && res.checkIn >= minCheckInIso) {
      next[key] = res;
    }
  }
  return next;
}

export function getHorizonOffset(checkInIso: string, baseWibIso = getJakartaDateString()): number {
  const m1 = checkInIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const m2 = baseWibIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m1 || !m2) return 0;
  const utcTarget = Date.UTC(Number(m1[1]), Number(m1[2]) - 1, Number(m1[3]));
  const utcBase = Date.UTC(Number(m2[1]), Number(m2[2]) - 1, Number(m2[3]));
  return Math.max(0, Math.round((utcTarget - utcBase) / 86400000));
}

export function getTieredCacheTtlMs(offset: number): number {
  if (offset <= 3) return TIER_1_TTL_MS;
  if (offset <= 14) return TIER_2_TTL_MS;
  return TIER_3_TTL_MS;
}

export function getTieredCacheLabel(offset: number): string {
  if (offset <= 3) return 'Cache 2j';
  if (offset <= 14) return 'Cache 6j';
  return 'Cache 18j';
}

export function isResultFresh(
  result: HotelParityResult | undefined,
  offset: number,
  nowMs = Date.now()
): boolean {
  if (!result) return false;
  if (result.source === 'error' || result.rateLimited || result.error) return false;
  const fetchedMs = Date.parse(result.fetchedAt);
  if (!Number.isFinite(fetchedMs)) return false;
  return nowMs - fetchedMs < getTieredCacheTtlMs(offset);
}

export function computeRandomJitterMs(
  minMs = SYNC_JITTER_MIN_MS,
  maxMs = SYNC_JITTER_MAX_MS,
  randomFn = Math.random
): number {
  const low = Math.max(0, Math.min(minMs, maxMs));
  const high = Math.max(low, maxMs);
  return Math.round(low + randomFn() * (high - low));
}

export function compute429BackoffMs(
  attempt: number,
  baseMs = 4000,
  maxMs = 32000,
  randomFn = Math.random
): number {
  const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attempt)));
  const jitter = Math.round(randomFn() * 1500);
  return Math.min(maxMs, exp + jitter);
}

export function makeResultKey(hotelId: string, checkIn: string, checkOut: string): string {
  return `${hotelId}::${checkIn}::${checkOut}`;
}

export interface SyncTask {
  hotel: HotelPortfolioItem;
  checkIn: string;
  checkOut: string;
  label: string;
  offset: number;
  wave: 1 | 2;
}

export interface BuildWaveSyncOptions {
  hotels: HotelPortfolioItem[];
  horizons: HorizonWindow[];
  activeCheckIn?: string;
  activeCheckOut?: string;
  resultsByKey?: Record<string, HotelParityResult>;
  forceRefresh?: boolean;
  nowMs?: number;
}

export function buildWaveSyncTasks({
  hotels,
  horizons,
  activeCheckIn,
  activeCheckOut,
  resultsByKey,
  forceRefresh = false,
  nowMs = Date.now(),
}: BuildWaveSyncOptions): { tasks: SyncTask[]; skippedFreshCount: number } {
  const tasks: SyncTask[] = [];
  let skippedFreshCount = 0;
  const seenPerHotel = new Map<string, Set<string>>();
  for (const hotel of hotels) {
    seenPerHotel.set(hotel.id, new Set<string>());
  }

  const pushTask = (
    hotel: HotelPortfolioItem,
    checkIn: string,
    checkOut: string,
    label: string,
    offset: number,
    wave: 1 | 2
  ) => {
    if (!isValidIsoDate(checkIn) || !isValidIsoDate(checkOut) || checkOut <= checkIn) return;
    const seen = seenPerHotel.get(hotel.id);
    if (!seen) return;
    const dateKey = `${checkIn}::${checkOut}`;
    if (seen.has(dateKey)) return;
    seen.add(dateKey);

    if (!forceRefresh && resultsByKey) {
      const existing = resultsByKey[makeResultKey(hotel.id, checkIn, checkOut)];
      if (isResultFresh(existing, offset, nowMs)) {
        skippedFreshCount++;
        return;
      }
    }

    tasks.push({ hotel, checkIn, checkOut, label, offset, wave });
  };

  // Wave 1 (Priority): Complete H0-H+6 for ALL target hotels first (active date within H0-H+6 or custom date prioritized)
  const wave1Horizons = horizons.filter((h) => h.offset <= 6);
  const wave2Horizons = horizons.filter((h) => h.offset >= 7);

  if (activeCheckIn && activeCheckOut) {
    const matchedActive = horizons.find(
      (h) => h.checkIn === activeCheckIn && h.checkOut === activeCheckOut
    );
    const activeOffset = matchedActive ? matchedActive.offset : 0;
    const activeWave: 1 | 2 = !matchedActive || matchedActive.offset <= 6 ? 1 : 2;
    if (activeWave === 1) {
      for (const hotel of hotels) {
        pushTask(
          hotel,
          activeCheckIn,
          activeCheckOut,
          matchedActive ? matchedActive.label : activeCheckIn,
          activeOffset,
          1
        );
      }
    }
  }

  for (const h of wave1Horizons) {
    for (const hotel of hotels) {
      pushTask(hotel, h.checkIn, h.checkOut, h.label, h.offset, 1);
    }
  }

  // Wave 2: Continue H+7-H+30 after Wave 1 completes
  for (const h of wave2Horizons) {
    for (const hotel of hotels) {
      pushTask(hotel, h.checkIn, h.checkOut, h.label, h.offset, 2);
    }
  }

  return { tasks, skippedFreshCount };
}

export function buildSyncTasks(
  hotels: HotelPortfolioItem[],
  activeCheckIn: string,
  activeCheckOut: string,
  horizons: HorizonWindow[]
): SyncTask[] {
  return buildWaveSyncTasks({
    hotels,
    horizons,
    activeCheckIn,
    activeCheckOut,
    forceRefresh: true,
  }).tasks;
}

export function formatIDR(amount: number | null | undefined): string {
  if (amount == null || !Number.isFinite(amount)) return '—';
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatCompactIDR(amount: number | null | undefined): string {
  if (amount == null || !Number.isFinite(amount)) return '—';
  if (amount >= 1_000_000) {
    return `Rp ${(amount / 1_000_000).toFixed(2).replace('.', ',')} jt`;
  }
  if (amount >= 1_000) {
    return `Rp ${Math.round(amount / 1_000)} rb`;
  }
  return formatIDR(amount);
}

export function formatGapPercent(gapPercent: number | null | undefined): string {
  if (gapPercent == null || !Number.isFinite(gapPercent)) return '—';
  const sign = gapPercent > 0 ? '+' : '';
  return `${sign}${gapPercent.toFixed(1)}%`;
}

export function formatDateIndonesian(isoDate: string): string {
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return isoDate;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function isSafeHttpUrl(raw: string | undefined): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isOfficialWebsiteRate(
  rate: Pick<OtaRate, 'otaName' | 'isOfficialSite'>
): boolean {
  if (rate.isOfficialSite) return true;
  const lower = rate.otaName.trim().toLowerCase();
  return (
    lower.includes('official site') ||
    lower.includes('official website') ||
    lower.includes('situs resmi') ||
    lower.includes('situs web resmi') ||
    lower.includes('hotel website')
  );
}

export function calculateParityMetrics(rates: OtaRate[]): {
  tiketPrice: number | null;
  cheapestCompetitor: { otaName: string; price: number; bookingUrl?: string } | null;
  gapAmount: number | null;
  gapPercent: number | null;
  status: ParityStatus;
} {
  const validRates = rates
    .filter((r) => Number.isFinite(r.price) && r.price > 0)
    .sort((a, b) => a.price - b.price);

  const tiketRate = validRates.find((r) => r.otaName.toLowerCase().includes('tiket'));
  const competitorRates = validRates.filter(
    (r) => !r.otaName.toLowerCase().includes('tiket') && !isOfficialWebsiteRate(r)
  );
  const cheapestComp = competitorRates[0] ?? null;

  if (!tiketRate) {
    return {
      tiketPrice: null,
      cheapestCompetitor: cheapestComp
        ? {
            otaName: cheapestComp.otaName,
            price: cheapestComp.price,
            bookingUrl: cheapestComp.bookingUrl,
          }
        : null,
      gapAmount: null,
      gapPercent: null,
      status: 'SOLD_OUT',
    };
  }

  if (!cheapestComp) {
    return {
      tiketPrice: tiketRate.price,
      cheapestCompetitor: null,
      gapAmount: null,
      gapPercent: null,
      status: 'WIN',
    };
  }

  const gapAmount = tiketRate.price - cheapestComp.price;
  const gapPercent = Number(((gapAmount / cheapestComp.price) * 100).toFixed(2));

  let status: ParityStatus;
  if (Math.abs(gapPercent) <= 1) {
    status = 'PARITY';
  } else if (gapAmount < 0) {
    status = 'WIN';
  } else {
    status = 'DISPARITY';
  }

  return {
    tiketPrice: tiketRate.price,
    cheapestCompetitor: {
      otaName: cheapestComp.otaName,
      price: cheapestComp.price,
      bookingUrl: cheapestComp.bookingUrl,
    },
    gapAmount,
    gapPercent,
    status,
  };
}

export function reconcileParityResult(result: HotelParityResult): HotelParityResult {
  const normalizedEntityId =
    extractEntityIdFromInput(result.entityId) ?? extractEntityIdFromInput(result.propertyToken);
  const withEntityId: HotelParityResult = {
    ...result,
    ...(normalizedEntityId ? { entityId: normalizedEntityId, propertyToken: normalizedEntityId } : {}),
  };

  if (!Array.isArray(withEntityId.rates) || withEntityId.rates.length === 0) {
    if (
      withEntityId.cheapestCompetitor &&
      isOfficialWebsiteRate({ otaName: withEntityId.cheapestCompetitor.otaName })
    ) {
      return {
        ...withEntityId,
        cheapestCompetitor: null,
        gapAmount: null,
        gapPercent: null,
        status: withEntityId.tiketPrice != null ? 'WIN' : 'SOLD_OUT',
      };
    }
    return withEntityId;
  }
  const metrics = calculateParityMetrics(withEntityId.rates);
  return {
    ...withEntityId,
    tiketPrice: metrics.tiketPrice,
    cheapestCompetitor: metrics.cheapestCompetitor,
    gapAmount: metrics.gapAmount,
    gapPercent: metrics.gapPercent,
    status: metrics.status,
  };
}

export function computeParitySummary(
  hotels: HotelPortfolioItem[],
  resultsByHotelId: Record<string, HotelParityResult>
): ParitySummary {
  const totalHotels = hotels.length;
  let syncedHotels = 0;
  let winCount = 0;
  let parityCount = 0;
  let disparityCount = 0;
  let soldOutCount = 0;
  const gapPercentsForDisparity: number[] = [];
  const gapPercentsAllCompared: number[] = [];

  for (const hotel of hotels) {
    const res = resultsByHotelId[hotel.id];
    if (!res) continue;
    syncedHotels++;
    if (res.status === 'WIN') winCount++;
    else if (res.status === 'PARITY') parityCount++;
    else if (res.status === 'DISPARITY') disparityCount++;
    else if (res.status === 'SOLD_OUT') soldOutCount++;

    if (res.gapPercent !== null && Number.isFinite(res.gapPercent)) {
      gapPercentsAllCompared.push(res.gapPercent);
      if (res.status === 'DISPARITY') {
        gapPercentsForDisparity.push(res.gapPercent);
      }
    }
  }

  const denominator = syncedHotels > 0 ? syncedHotels : 0;
  const winParityPercent =
    denominator > 0 ? Number((((winCount + parityCount) / denominator) * 100).toFixed(1)) : 0;

  const avgSource =
    gapPercentsForDisparity.length > 0 ? gapPercentsForDisparity : gapPercentsAllCompared;
  const averageGapPercent =
    avgSource.length > 0
      ? Number((avgSource.reduce((acc, n) => acc + n, 0) / avgSource.length).toFixed(1))
      : 0;

  return {
    totalHotels,
    syncedHotels,
    winCount,
    parityCount,
    disparityCount,
    soldOutCount,
    winParityPercent,
    averageGapPercent,
  };
}

export function generateHotelReportMessage(result: HotelParityResult): string {
  const checkInLabel = formatDateIndonesian(result.checkIn);
  const checkOutLabel = formatDateIndonesian(result.checkOut);
  const tiketStr = result.tiketPrice !== null ? formatIDR(result.tiketPrice) : 'Tidak tersedia / Sold Out';
  const compStr = result.cheapestCompetitor
    ? `${result.cheapestCompetitor.otaName} (${formatIDR(result.cheapestCompetitor.price)})`
    : 'Belum ada data kompetitor';

  const gapStr =
    result.gapAmount !== null && result.gapPercent !== null
      ? `${result.gapAmount > 0 ? '+' : ''}${formatIDR(result.gapAmount)} (${formatGapPercent(result.gapPercent)})`
      : 'Tidak tersedia';

  if (result.status === 'DISPARITY') {
    return [
      `Halo Bapak/Ibu Revenue Manager ${result.hotelName},`,
      '',
      `Semoga kabar baik selalu menyertai. Saya dari tim Account Management Tiket.com ingin menginformasikan temuan rate disparity pada monitoring Google Hotels kami:`,
      '',
      `• Properti: ${result.hotelName} (${result.city})`,
      `• Tanggal Menginap: ${checkInLabel} – ${checkOutLabel}`,
      `• Harga Tiket.com: ${tiketStr}`,
      `• Harga OTA Termurah: ${compStr}`,
      `• Selisih / Gap: ${gapStr} (Tiket.com lebih tinggi)`,
      '',
      `Berikut tautan bukti tampilan Google Hotels saat ini:`,
      result.googleHotelsUrl,
      '',
      `Mohon bantuannya untuk melakukan pengecekan serta penyesuaian rate atau alokasi promo agar harga di Tiket.com kembali parity dan kompetitif. Terima kasih banyak atas kerja samanya.`,
    ].join('\n');
  }

  if (result.status === 'SOLD_OUT') {
    return [
      `Halo Bapak/Ibu Revenue Manager ${result.hotelName},`,
      '',
      `Saya dari tim Account Management Tiket.com ingin menginformasikan bahwa pada pengecekan Google Hotels untuk tanggal check-in ${checkInLabel} – ${checkOutLabel}, properti ${result.hotelName} saat ini belum muncul / berstatus Sold Out di kanal Tiket.com, sementara masih tersedia di ${compStr}.`,
      '',
      `• Tautan Bukti Google Hotels: ${result.googleHotelsUrl}`,
      '',
      `Mohon bantuannya untuk mengecek ketersediaan allotment kamar atau mapping rate plan di extranet Tiket.com agar penjualan tetap optimal. Terima kasih.`,
    ].join('\n');
  }

  return [
    `Halo Bapak/Ibu Revenue Manager ${result.hotelName},`,
    '',
    `Terima kasih atas dukungan kerja samanya. Berikut update monitoring rate parity Google Hotels untuk properti ${result.hotelName} (${result.city}) pada tanggal ${checkInLabel} – ${checkOutLabel}:`,
    '',
    `• Status Parity: ${result.status === 'WIN' ? 'WIN (Tiket.com Kompetitif)' : 'PARITY'}`,
    `• Harga Tiket.com: ${tiketStr}`,
    `• Harga Kompetitor Termurah: ${compStr}`,
    `• Selisih / Gap: ${gapStr}`,
    `• Tautan Bukti Google Hotels: ${result.googleHotelsUrl}`,
    '',
    `Mari kita pertahankan performa rate yang kompetitif ini. Terima kasih.`,
  ].join('\n');
}

export function buildWhatsAppUrl(message: string, phoneInput?: string): string {
  const encodedText = encodeURIComponent(message);
  if (!phoneInput) {
    return `https://wa.me/?text=${encodedText}`;
  }
  let digits = phoneInput.replace(/[^\d]/g, '');
  if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`;
  }
  if (!digits) {
    return `https://wa.me/?text=${encodedText}`;
  }
  return `https://wa.me/${digits}?text=${encodedText}`;
}

export function parseBulkHotelsInput(
  rawText: string,
  defaultCity = DEFAULT_PORTFOLIO_CITY
): Array<{ name: string; city: string; entityId?: string }> {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const parsed: Array<{ name: string; city: string; entityId?: string }> = [];
  for (const line of lines) {
    // Support comma, tab, or semicolon separators: "Nama Hotel, Kota[, entityId]"
    const separator = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
    const parts = line.split(separator).map((p) => p.trim()).filter(Boolean);
    if (parts.length === 0) continue;

    // Skip CSV header if pasted directly
    if (
      parsed.length === 0 &&
      parts[0].toLowerCase() === 'name' &&
      (parts[1]?.toLowerCase() === 'city' || parts.length === 1)
    ) {
      continue;
    }

    const name = parts[0];
    const city = parts[1] || defaultCity;
    const entityId = parts[2] ? extractEntityIdFromInput(parts[2]) : undefined;
    if (name.length >= 2) {
      parsed.push({
        name,
        city,
        ...(entityId ? { entityId } : {}),
      });
    }
  }
  return parsed;
}

export interface CityCountItem {
  city: string;
  count: number;
}

export function computeCityCounts(hotels: HotelPortfolioItem[]): CityCountItem[] {
  const counts = new Map<string, number>();
  for (const h of hotels) {
    const city = h.city.trim() || DEFAULT_PORTFOLIO_CITY;
    counts.set(city, (counts.get(city) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([city, count]) => ({ city, count }))
    .sort((a, b) => b.count - a.count || a.city.localeCompare(b.city));
}

export function filterHotelsPortfolio(options: {
  hotels: HotelPortfolioItem[];
  resultsByHotelId: Record<string, HotelParityResult>;
  anyHorizonDisparityHotelIds: Set<string>;
  activeStatusFilter: 'ALL' | ParityStatus;
  selectedCity: string;
  searchQuery: string;
  onlyDisparityToggle: boolean;
}): HotelPortfolioItem[] {
  const {
    hotels,
    resultsByHotelId,
    anyHorizonDisparityHotelIds,
    activeStatusFilter,
    selectedCity,
    searchQuery,
    onlyDisparityToggle,
  } = options;
  const query = searchQuery.trim().toLowerCase();

  return hotels.filter((hotel) => {
    if (selectedCity !== 'ALL' && hotel.city.trim().toLowerCase() !== selectedCity.trim().toLowerCase()) {
      return false;
    }

    if (onlyDisparityToggle && !anyHorizonDisparityHotelIds.has(hotel.id)) {
      return false;
    }

    if (activeStatusFilter !== 'ALL') {
      const activeRes = resultsByHotelId[hotel.id];
      if (!activeRes || activeRes.status !== activeStatusFilter) {
        return false;
      }
    }

    if (query) {
      const hay = `${hotel.name} ${hotel.city} ${getHotelEntityId(hotel) ?? ''}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }

    return true;
  });
}

export function paginateList<T>(
  items: T[],
  requestedPage: number,
  pageSize: number
): {
  pageItems: T[];
  currentPage: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
} {
  const safeSize = Math.max(1, pageSize);
  const totalPages = Math.max(1, Math.ceil(items.length / safeSize));
  const currentPage = Math.min(Math.max(1, requestedPage), totalPages);
  const startIndex = (currentPage - 1) * safeSize;
  const endIndex = Math.min(items.length, startIndex + safeSize);
  return {
    pageItems: items.slice(startIndex, endIndex),
    currentPage,
    totalPages,
    startIndex,
    endIndex,
  };
}
