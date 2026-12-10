import test from 'node:test';
import assert from 'node:assert/strict';
import type { HotelParityResult, HotelPortfolioItem } from '../types/parity.ts';
import {
  applyColumnFilters,
  DEFAULT_COLUMN_FILTERS,
  extractAvailableCompetitorOtas,
  sortMatrixHotels,
} from './matrixSortFilter.ts';
import { makeResultKey } from './parity.ts';

function makeResult(
  hotelId: string,
  checkIn: string,
  checkOut: string,
  overrides: Partial<HotelParityResult>
): HotelParityResult {
  return {
    hotelId,
    hotelName: hotelId,
    city: 'Bogor',
    checkIn,
    checkOut,
    googleHotelsUrl: 'https://www.google.com/travel/hotels',
    rates: [],
    tiketPrice: null,
    cheapestCompetitor: null,
    gapAmount: null,
    gapPercent: null,
    status: 'SOLD_OUT',
    source: 'cache',
    cached: true,
    fetchedAt: '2026-12-10T01:00:00.000Z',
    ...overrides,
  };
}

const HOTELS: HotelPortfolioItem[] = [
  { id: 'h1', name: 'Aston Sentul', city: 'Bogor', entityId: 'ChIaston1' },
  { id: 'h2', name: 'Braja Mustika', city: 'Bogor' },
  { id: 'h3', name: 'Ciawi Pullman', city: 'Bogor', entityId: 'ChIpullman3' },
  { id: 'h4', name: 'Darmawan Park', city: 'Bogor', entityId: 'ChIdarmawan4' },
  { id: 'h5', name: 'El Hotel Bandung', city: 'Bandung' },
];

const D1_IN = '2026-12-10';
const D1_OUT = '2026-12-11';
const D2_IN = '2026-12-11';
const D2_OUT = '2026-12-12';

const RESULTS_BY_HOTEL_ID: Record<string, HotelParityResult> = {
  h1: makeResult('h1', D1_IN, D1_OUT, {
    tiketPrice: 1_200_000,
    cheapestCompetitor: { otaName: 'Agoda', price: 1_000_000 },
    gapAmount: 200_000,
    gapPercent: 20,
    status: 'DISPARITY',
  }),
  h2: makeResult('h2', D1_IN, D1_OUT, {
    tiketPrice: 800_000,
    cheapestCompetitor: { otaName: 'Traveloka', price: 800_000 },
    gapAmount: 0,
    gapPercent: 0,
    status: 'PARITY',
  }),
  h3: makeResult('h3', D1_IN, D1_OUT, {
    tiketPrice: 1_500_000,
    cheapestCompetitor: { otaName: 'Booking.com', price: 1_650_000 },
    gapAmount: -150_000,
    gapPercent: -9.09,
    status: 'WIN',
  }),
  h4: makeResult('h4', D1_IN, D1_OUT, {
    tiketPrice: null,
    cheapestCompetitor: null,
    gapAmount: null,
    gapPercent: null,
    status: 'SOLD_OUT',
  }),
  // h5 intentionally unsynced (Belum Sync)
};

const RESULTS_BY_KEY: Record<string, HotelParityResult> = {
  [makeResultKey('h1', D1_IN, D1_OUT)]: RESULTS_BY_HOTEL_ID.h1,
  [makeResultKey('h2', D1_IN, D1_OUT)]: RESULTS_BY_HOTEL_ID.h2,
  [makeResultKey('h3', D1_IN, D1_OUT)]: RESULTS_BY_HOTEL_ID.h3,
  [makeResultKey('h4', D1_IN, D1_OUT)]: RESULTS_BY_HOTEL_ID.h4,
  [makeResultKey('h1', D2_IN, D2_OUT)]: makeResult('h1', D2_IN, D2_OUT, {
    tiketPrice: 1_100_000,
    cheapestCompetitor: { otaName: 'Agoda', price: 1_050_000 },
    gapAmount: 50_000,
    gapPercent: 4.76,
    status: 'DISPARITY',
  }),
  [makeResultKey('h3', D2_IN, D2_OUT)]: makeResult('h3', D2_IN, D2_OUT, {
    tiketPrice: 900_000,
    cheapestCompetitor: { otaName: 'Traveloka', price: 600_000 },
    gapAmount: 300_000,
    gapPercent: 50,
    status: 'DISPARITY',
  }),
};

test('extractAvailableCompetitorOtas collects unique sorted OTAs with counts', () => {
  const otas = extractAvailableCompetitorOtas(HOTELS, RESULTS_BY_HOTEL_ID);
  assert.deepEqual(otas, [
    { otaName: 'Agoda', count: 1 },
    { otaName: 'Booking.com', count: 1 },
    { otaName: 'Traveloka', count: 1 },
  ]);
});

test('applyColumnFilters combines Entity ID, Competitor OTA, Status, and Date Disparity cumulatively', () => {
  const lockedOnly = applyColumnFilters({
    hotels: HOTELS,
    resultsByHotelId: RESULTS_BY_HOTEL_ID,
    resultsByKey: RESULTS_BY_KEY,
    columnFilters: { ...DEFAULT_COLUMN_FILTERS, entityStatus: 'LOCKED' },
  });
  assert.deepEqual(lockedOnly.map((h) => h.id), ['h1', 'h3', 'h4']);

  const notSyncedOnly = applyColumnFilters({
    hotels: HOTELS,
    resultsByHotelId: RESULTS_BY_HOTEL_ID,
    resultsByKey: RESULTS_BY_KEY,
    columnFilters: { ...DEFAULT_COLUMN_FILTERS, columnStatus: 'NOT_SYNCED' },
  });
  assert.deepEqual(notSyncedOnly.map((h) => h.id), ['h5']);

  const combined = applyColumnFilters({
    hotels: HOTELS,
    resultsByHotelId: RESULTS_BY_HOTEL_ID,
    resultsByKey: RESULTS_BY_KEY,
    columnFilters: {
      entityStatus: 'LOCKED',
      competitorOta: 'Agoda',
      columnStatus: 'DISPARITY',
      disparityCheckIns: [D2_IN],
    },
  });
  assert.deepEqual(combined.map((h) => h.id), ['h1']);
});

test('sortMatrixHotels sorts Nama, Competitor, Gap, Tiket, Status Priority, and Date columns while keeping nulls at bottom', () => {
  const byNameDesc = sortMatrixHotels({
    hotels: HOTELS,
    resultsByHotelId: RESULTS_BY_HOTEL_ID,
    resultsByKey: RESULTS_BY_KEY,
    sortState: { field: 'name_desc' },
  });
  assert.deepEqual(byNameDesc.map((h) => h.id), ['h5', 'h4', 'h3', 'h2', 'h1']);

  const byCompAsc = sortMatrixHotels({
    hotels: HOTELS,
    resultsByHotelId: RESULTS_BY_HOTEL_ID,
    resultsByKey: RESULTS_BY_KEY,
    sortState: { field: 'comp_asc' },
  });
  assert.deepEqual(byCompAsc.map((h) => h.id), ['h2', 'h1', 'h3', 'h4', 'h5']);

  const byCompDesc = sortMatrixHotels({
    hotels: HOTELS,
    resultsByHotelId: RESULTS_BY_HOTEL_ID,
    resultsByKey: RESULTS_BY_KEY,
    sortState: { field: 'comp_desc' },
  });
  assert.deepEqual(byCompDesc.map((h) => h.id), ['h3', 'h1', 'h2', 'h4', 'h5']);

  const byGapDesc = sortMatrixHotels({
    hotels: HOTELS,
    resultsByHotelId: RESULTS_BY_HOTEL_ID,
    resultsByKey: RESULTS_BY_KEY,
    sortState: { field: 'gap_amt_desc' },
  });
  assert.deepEqual(byGapDesc.map((h) => h.id), ['h1', 'h2', 'h3', 'h4', 'h5']);

  const byTiketAsc = sortMatrixHotels({
    hotels: HOTELS,
    resultsByHotelId: RESULTS_BY_HOTEL_ID,
    resultsByKey: RESULTS_BY_KEY,
    sortState: { field: 'tiket_asc' },
  });
  assert.deepEqual(byTiketAsc.map((h) => h.id), ['h2', 'h1', 'h3', 'h4', 'h5']);

  const byStatusPriority = sortMatrixHotels({
    hotels: HOTELS,
    resultsByHotelId: RESULTS_BY_HOTEL_ID,
    resultsByKey: RESULTS_BY_KEY,
    sortState: { field: 'status_priority' },
  });
  assert.deepEqual(byStatusPriority.map((h) => h.id), ['h1', 'h2', 'h3', 'h4', 'h5']);

  const byDate2GapDesc = sortMatrixHotels({
    hotels: HOTELS,
    resultsByHotelId: RESULTS_BY_HOTEL_ID,
    resultsByKey: RESULTS_BY_KEY,
    sortState: { field: 'date_gap_desc', checkIn: D2_IN, checkOut: D2_OUT },
  });
  assert.equal(byDate2GapDesc[0].id, 'h3');
  assert.equal(byDate2GapDesc[1].id, 'h1');

  const byDate2TiketAsc = sortMatrixHotels({
    hotels: HOTELS,
    resultsByHotelId: RESULTS_BY_HOTEL_ID,
    resultsByKey: RESULTS_BY_KEY,
    sortState: { field: 'date_tiket_asc', checkIn: D2_IN, checkOut: D2_OUT },
  });
  assert.equal(byDate2TiketAsc[0].id, 'h3');
  assert.equal(byDate2TiketAsc[1].id, 'h1');
});
