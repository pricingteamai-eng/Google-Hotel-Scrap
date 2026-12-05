import type {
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

export interface HorizonWindow {
  offset: number;
  label: string;
  checkIn: string;
  checkOut: string;
  shortDate: string;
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

export function getHorizonWindows(nowOrBaseIso: Date | string = new Date()): HorizonWindow[] {
  const baseIso =
    typeof nowOrBaseIso === 'string' && isValidIsoDate(nowOrBaseIso)
      ? nowOrBaseIso
      : getJakartaDateString(nowOrBaseIso instanceof Date ? nowOrBaseIso : new Date());

  const shortFmt = new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });

  return HORIZON_OFFSETS.map((offset) => {
    const checkIn = addDaysToIsoDate(baseIso, offset);
    const checkOut = addDaysToIsoDate(baseIso, offset + 1);
    const [y, m, d] = checkIn.split('-').map(Number);
    const utcDate = new Date(Date.UTC(y, m - 1, d));
    return {
      offset,
      label: offset === 0 ? 'H0' : `H+${offset}`,
      checkIn,
      checkOut,
      shortDate: shortFmt.format(utcDate),
    };
  });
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

export function makeResultKey(hotelId: string, checkIn: string, checkOut: string): string {
  return `${hotelId}::${checkIn}::${checkOut}`;
}

export interface SyncTask {
  hotel: HotelPortfolioItem;
  checkIn: string;
  checkOut: string;
  label: string;
}

export function buildSyncTasks(
  hotels: HotelPortfolioItem[],
  activeCheckIn: string,
  activeCheckOut: string,
  horizons: HorizonWindow[]
): SyncTask[] {
  const tasks: SyncTask[] = [];
  const seenPerHotel = new Map<string, Set<string>>();
  for (const hotel of hotels) {
    seenPerHotel.set(hotel.id, new Set<string>());
  }

  const pushIfNew = (
    hotel: HotelPortfolioItem,
    checkIn: string,
    checkOut: string,
    label: string
  ) => {
    if (!isValidIsoDate(checkIn) || !isValidIsoDate(checkOut) || checkOut <= checkIn) return;
    const seen = seenPerHotel.get(hotel.id);
    if (!seen) return;
    const dateKey = `${checkIn}::${checkOut}`;
    if (seen.has(dateKey)) return;
    seen.add(dateKey);
    tasks.push({ hotel, checkIn, checkOut, label });
  };

  // Wave 1: Active date first across all hotels so main parity rows fill immediately
  const matchedActiveHorizon = horizons.find(
    (h) => h.checkIn === activeCheckIn && h.checkOut === activeCheckOut
  );
  for (const hotel of hotels) {
    pushIfNew(
      hotel,
      activeCheckIn,
      activeCheckOut,
      matchedActiveHorizon ? matchedActiveHorizon.label : activeCheckIn
    );
  }

  // Wave 2: Horizon columns H0..H+30 sequentially across portfolio
  for (const h of horizons) {
    for (const hotel of hotels) {
      pushIfNew(hotel, h.checkIn, h.checkOut, h.label);
    }
  }

  return tasks;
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
  if (!Array.isArray(result.rates) || result.rates.length === 0) {
    if (result.cheapestCompetitor && isOfficialWebsiteRate({ otaName: result.cheapestCompetitor.otaName })) {
      return {
        ...result,
        cheapestCompetitor: null,
        gapAmount: null,
        gapPercent: null,
        status: result.tiketPrice != null ? 'WIN' : 'SOLD_OUT',
      };
    }
    return result;
  }
  const metrics = calculateParityMetrics(result.rates);
  return {
    ...result,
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
): Array<{ name: string; city: string }> {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const parsed: Array<{ name: string; city: string }> = [];
  for (const line of lines) {
    // Support comma, tab, or semicolon separators: "Nama Hotel, Kota"
    const separator = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
    const parts = line.split(separator).map((p) => p.trim()).filter(Boolean);
    if (parts.length === 0) continue;
    const name = parts[0];
    const city = parts.slice(1).join(', ') || defaultCity;
    if (name.length >= 2) {
      parsed.push({ name, city });
    }
  }
  return parsed;
}
