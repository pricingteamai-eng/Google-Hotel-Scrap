import test from 'node:test';
import assert from 'node:assert/strict';
import type { DisparityReportEntry } from './report.ts';
import type { HotelParityResult } from '../types/parity.ts';
import {
  createAllDisparitySelection,
  filterSelectedDisparityEntries,
  getDisparityEntryKey,
  getQuickHorizonButtons,
  reconcileSelectedDisparityKeys,
  toggleHorizonOffsetSelection,
  toggleSingleDisparityKey,
} from './reportSelection.ts';

function makeDisparityEntry(
  checkIn: string,
  checkOut: string,
  horizonLabel: string
): DisparityReportEntry {
  const result: HotelParityResult = {
    hotelId: 'h-test',
    hotelName: 'Hotel Uji Multi Select',
    city: 'Jakarta',
    checkIn,
    checkOut,
    googleHotelsUrl: 'https://www.google.com/travel/hotels/entity/ChItest/prices',
    rates: [
      { otaName: 'Agoda', price: 850000, currency: 'IDR' },
      { otaName: 'Tiket.com', price: 950000, currency: 'IDR' },
    ],
    tiketPrice: 950000,
    cheapestCompetitor: { otaName: 'Agoda', price: 850000 },
    gapAmount: 100000,
    gapPercent: 11.76,
    status: 'DISPARITY',
    source: 'rpc',
    cached: false,
    fetchedAt: '2026-12-05T08:00:00Z',
  };
  return {
    result,
    horizonLabel,
    screenshot: null,
  };
}

test('createAllDisparitySelection selects all disparity dates by default', () => {
  const entries = [
    makeDisparityEntry('2026-12-05', '2026-12-06', 'H0'),
    makeDisparityEntry('2026-12-07', '2026-12-08', 'H+2'),
    makeDisparityEntry('2026-12-12', '2026-12-13', 'H+7'),
  ];

  const { selected, known } = createAllDisparitySelection(entries);
  assert.equal(selected.size, 3);
  assert.equal(known.size, 3);
  assert.ok(selected.has(getDisparityEntryKey(entries[0])));
  assert.ok(selected.has(getDisparityEntryKey(entries[1])));
  assert.ok(selected.has(getDisparityEntryKey(entries[2])));
});

test('toggleHorizonOffsetSelection toggles H0/H+2/H+7 cumulatively and ignores unavailable offsets', () => {
  const entries = [
    makeDisparityEntry('2026-12-05', '2026-12-06', 'H0'),
    makeDisparityEntry('2026-12-07', '2026-12-08', 'H+2'),
    makeDisparityEntry('2026-12-12', '2026-12-13', 'H+7'),
  ];
  const baseDate = '2026-12-05';
  let selected = createAllDisparitySelection(entries).selected;

  // Toggle H+2 off -> keeps H0 and H+7
  selected = toggleHorizonOffsetSelection(selected, entries, 2, baseDate);
  assert.equal(selected.size, 2);
  assert.equal(selected.has('2026-12-07::2026-12-08'), false);
  assert.equal(selected.has('2026-12-05::2026-12-06'), true);
  assert.equal(selected.has('2026-12-12::2026-12-13'), true);

  // Toggle unavailable H+14 -> selection unchanged
  const afterUnavailable = toggleHorizonOffsetSelection(selected, entries, 14, baseDate);
  assert.deepEqual([...afterUnavailable], [...selected]);

  // Toggle H+2 back on -> all 3 selected again
  selected = toggleHorizonOffsetSelection(selected, entries, 2, baseDate);
  assert.equal(selected.size, 3);
  assert.equal(selected.has('2026-12-07::2026-12-08'), true);
});

test('getQuickHorizonButtons marks availability and active status accurately', () => {
  const entries = [
    makeDisparityEntry('2026-12-05', '2026-12-06', 'H0'),
    makeDisparityEntry('2026-12-12', '2026-12-13', 'H+7'),
    makeDisparityEntry('2027-01-04', '2027-01-05', 'H+30'),
  ];
  const selected = new Set(['2026-12-05::2026-12-06', '2027-01-04::2027-01-05']);
  const buttons = getQuickHorizonButtons(entries, selected, '2026-12-05');

  const h0 = buttons.find((b) => b.label === 'H0');
  const h1 = buttons.find((b) => b.label === 'H+1');
  const h7 = buttons.find((b) => b.label === 'H+7');
  const h30 = buttons.find((b) => b.label === 'H+30');

  assert.equal(h0?.available, true);
  assert.equal(h0?.active, true);
  assert.equal(h1?.available, false);
  assert.equal(h1?.active, false);
  assert.equal(h7?.available, true);
  assert.equal(h7?.active, false);
  assert.equal(h30?.available, true);
  assert.equal(h30?.active, true);
});

test('reconcileSelectedDisparityKeys preserves manual unchecks and auto-selects newly synced disparity dates', () => {
  const initialEntries = [
    makeDisparityEntry('2026-12-05', '2026-12-06', 'H0'),
    makeDisparityEntry('2026-12-07', '2026-12-08', 'H+2'),
  ];
  const init = createAllDisparitySelection(initialEntries);
  const afterManualUncheck = toggleSingleDisparityKey(init.selected, '2026-12-07::2026-12-08');

  // New H+14 disparity arrives via background sync
  const updatedEntries = [
    ...initialEntries,
    makeDisparityEntry('2026-12-19', '2026-12-20', 'H+14'),
  ];
  const reconciled = reconcileSelectedDisparityKeys(afterManualUncheck, init.known, updatedEntries);

  assert.equal(reconciled.selected.has('2026-12-05::2026-12-06'), true);
  assert.equal(reconciled.selected.has('2026-12-07::2026-12-08'), false);
  assert.equal(reconciled.selected.has('2026-12-19::2026-12-20'), true);

  const filtered = filterSelectedDisparityEntries(updatedEntries, reconciled.selected);
  assert.deepEqual(
    filtered.map((e) => e.horizonLabel),
    ['H0', 'H+14']
  );
});
