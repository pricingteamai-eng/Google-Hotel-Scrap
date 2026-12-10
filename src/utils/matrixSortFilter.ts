import type {
  ColumnFilterState,
  HotelParityResult,
  HotelPortfolioItem,
  MatrixSortState,
  ParityStatus,
} from '../types/parity.ts';
import { addDaysToIsoDate, getHotelEntityId, makeResultKey } from './parity.ts';

export const DEFAULT_COLUMN_FILTERS: ColumnFilterState = {
  entityStatus: 'ALL',
  competitorOta: 'ALL',
  columnStatus: 'ALL',
  disparityCheckIns: [],
};

export const DEFAULT_MATRIX_SORT: MatrixSortState = {
  field: 'none',
};

export interface CompetitorOtaOption {
  otaName: string;
  count: number;
}

const STATUS_PRIORITY_ORDER: Record<ParityStatus, number> = {
  DISPARITY: 0,
  PARITY: 1,
  WIN: 2,
  SOLD_OUT: 3,
};

function getStatusSortRank(res?: HotelParityResult): number {
  if (!res) return 4; // Belum Sync
  return STATUS_PRIORITY_ORDER[res.status] ?? 4;
}

function compareNullableNumbers(
  a: number | null | undefined,
  b: number | null | undefined,
  direction: 'asc' | 'desc'
): number {
  const aValid = typeof a === 'number' && Number.isFinite(a);
  const bValid = typeof b === 'number' && Number.isFinite(b);
  if (!aValid && !bValid) return 0;
  if (!aValid) return 1; // Push missing/Sold Out rows to bottom
  if (!bValid) return -1;
  return direction === 'asc' ? a - b : b - a;
}

export function extractAvailableCompetitorOtas(
  hotels: HotelPortfolioItem[],
  resultsByHotelId: Record<string, HotelParityResult>
): CompetitorOtaOption[] {
  const counts = new Map<string, number>();
  for (const hotel of hotels) {
    const otaName = resultsByHotelId[hotel.id]?.cheapestCompetitor?.otaName?.trim();
    if (!otaName) continue;
    counts.set(otaName, (counts.get(otaName) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([otaName, count]) => ({ otaName, count }))
    .sort((a, b) => a.otaName.localeCompare(b.otaName, 'id'));
}

export function applyColumnFilters(options: {
  hotels: HotelPortfolioItem[];
  resultsByHotelId: Record<string, HotelParityResult>;
  resultsByKey: Record<string, HotelParityResult>;
  columnFilters: ColumnFilterState;
}): HotelPortfolioItem[] {
  const { hotels, resultsByHotelId, resultsByKey, columnFilters } = options;

  const hasEntityFilter = columnFilters.entityStatus !== 'ALL';
  const hasOtaFilter = columnFilters.competitorOta !== 'ALL';
  const hasStatusFilter = columnFilters.columnStatus !== 'ALL';
  const hasDateDisparityFilter = columnFilters.disparityCheckIns.length > 0;

  if (!hasEntityFilter && !hasOtaFilter && !hasStatusFilter && !hasDateDisparityFilter) {
    return hotels;
  }

  return hotels.filter((hotel) => {
    if (hasEntityFilter) {
      const hasEntity = Boolean(getHotelEntityId(hotel));
      if (columnFilters.entityStatus === 'LOCKED' && !hasEntity) return false;
      if (columnFilters.entityStatus === 'UNRESOLVED' && hasEntity) return false;
    }

    const activeRes = resultsByHotelId[hotel.id];

    if (hasOtaFilter) {
      const cheapestOta = activeRes?.cheapestCompetitor?.otaName?.trim();
      if (
        !cheapestOta ||
        cheapestOta.toLowerCase() !== columnFilters.competitorOta.trim().toLowerCase()
      ) {
        return false;
      }
    }

    if (hasStatusFilter) {
      if (columnFilters.columnStatus === 'NOT_SYNCED') {
        if (activeRes) return false;
      } else if (!activeRes || activeRes.status !== columnFilters.columnStatus) {
        return false;
      }
    }

    if (hasDateDisparityFilter) {
      for (const dateCheckIn of columnFilters.disparityCheckIns) {
        const dateCheckOut = addDaysToIsoDate(dateCheckIn, 1);
        const dateRes = resultsByKey[makeResultKey(hotel.id, dateCheckIn, dateCheckOut)];
        if (!dateRes || dateRes.status !== 'DISPARITY') {
          return false;
        }
      }
    }

    return true;
  });
}

export function sortMatrixHotels(options: {
  hotels: HotelPortfolioItem[];
  resultsByHotelId: Record<string, HotelParityResult>;
  resultsByKey: Record<string, HotelParityResult>;
  sortState: MatrixSortState;
}): HotelPortfolioItem[] {
  const { hotels, resultsByHotelId, resultsByKey, sortState } = options;
  if (sortState.field === 'none' || hotels.length <= 1) {
    return hotels;
  }

  const targetDateKeyForHotel = (hotelId: string): HotelParityResult | undefined => {
    if (!sortState.checkIn) return undefined;
    const checkOut = sortState.checkOut ?? addDaysToIsoDate(sortState.checkIn, 1);
    return resultsByKey[makeResultKey(hotelId, sortState.checkIn, checkOut)];
  };

  return [...hotels].sort((a, b) => {
    const resA = resultsByHotelId[a.id];
    const resB = resultsByHotelId[b.id];
    let diff = 0;

    switch (sortState.field) {
      case 'name_asc':
        diff = a.name.localeCompare(b.name, 'id', { sensitivity: 'base' });
        break;
      case 'name_desc':
        diff = b.name.localeCompare(a.name, 'id', { sensitivity: 'base' });
        break;
      case 'comp_asc':
        diff = compareNullableNumbers(
          resA?.cheapestCompetitor?.price,
          resB?.cheapestCompetitor?.price,
          'asc'
        );
        break;
      case 'comp_desc':
        diff = compareNullableNumbers(
          resA?.cheapestCompetitor?.price,
          resB?.cheapestCompetitor?.price,
          'desc'
        );
        break;
      case 'gap_amt_desc':
        diff = compareNullableNumbers(resA?.gapAmount, resB?.gapAmount, 'desc');
        break;
      case 'gap_amt_asc':
        diff = compareNullableNumbers(resA?.gapAmount, resB?.gapAmount, 'asc');
        break;
      case 'gap_pct_desc':
        diff = compareNullableNumbers(resA?.gapPercent, resB?.gapPercent, 'desc');
        break;
      case 'gap_pct_asc':
        diff = compareNullableNumbers(resA?.gapPercent, resB?.gapPercent, 'asc');
        break;
      case 'tiket_asc':
        diff = compareNullableNumbers(resA?.tiketPrice, resB?.tiketPrice, 'asc');
        break;
      case 'tiket_desc':
        diff = compareNullableNumbers(resA?.tiketPrice, resB?.tiketPrice, 'desc');
        break;
      case 'status_priority':
        diff = getStatusSortRank(resA) - getStatusSortRank(resB);
        if (diff === 0) {
          diff = compareNullableNumbers(resA?.gapAmount, resB?.gapAmount, 'desc');
        }
        break;
      case 'date_gap_desc': {
        const dA = targetDateKeyForHotel(a.id);
        const dB = targetDateKeyForHotel(b.id);
        diff = compareNullableNumbers(dA?.gapAmount, dB?.gapAmount, 'desc');
        break;
      }
      case 'date_tiket_asc': {
        const dA = targetDateKeyForHotel(a.id);
        const dB = targetDateKeyForHotel(b.id);
        diff = compareNullableNumbers(dA?.tiketPrice, dB?.tiketPrice, 'asc');
        break;
      }
      default:
        diff = 0;
    }

    if (diff !== 0) return diff;
    return a.name.localeCompare(b.name, 'id', { sensitivity: 'base' });
  });
}

export function countActiveColumnFiltersAndSort(
  columnFilters: ColumnFilterState,
  sortState: MatrixSortState
): number {
  let count = 0;
  if (columnFilters.entityStatus !== 'ALL') count++;
  if (columnFilters.competitorOta !== 'ALL') count++;
  if (columnFilters.columnStatus !== 'ALL') count++;
  count += columnFilters.disparityCheckIns.length;
  if (sortState.field !== 'none') count++;
  return count;
}
