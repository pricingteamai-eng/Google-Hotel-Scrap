import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDaysToIsoDate,
  addSelectedDate,
  buildSelectedDateWindows,
  buildSyncTasks,
  buildWaveSyncTasks,
  buildWhatsAppUrl,
  calculateParityMetrics,
  compute429BackoffMs,
  computeCityCounts,
  computeParitySummary,
  computeRandomJitterMs,
  detectDatePreset,
  extractEntityIdFromInput,
  filterHotelsPortfolio,
  formatCompactIDR,
  generateHotelReportMessage,
  getDefaultDateRange,
  getHorizonOffset,
  getHorizonWindows,
  getHotelEntityId,
  getJakartaDateString,
  getPresetCheckIns,
  getTieredCacheTtlMs,
  isResultFresh,
  isSafeHttpUrl,
  makeResultKey,
  normalizeHotelItem,
  paginateList,
  parseBulkHotelsInput,
  prunePastResults,
  pruneSelectedDatesForRollover,
  removeSelectedDate,
  resolveFocusedCheckIn,
  TIER_1_TTL_MS,
  TIER_2_TTL_MS,
  TIER_3_TTL_MS,
} from './parity.ts';
import * as XLSX from 'xlsx';
import {
  buildExcelTemplateWorkbookBuffer,
  exportHotelsToCsv,
  exportHotelsToJson,
  mergeImportedHotels,
  parseCsvHotels,
  parseExcelHotelsFromBuffer,
  parseJsonHotels,
} from './portfolioIo.ts';
import {
  loadStoredHotels,
  saveResultsToStorage,
  type StorageLike,
} from './storage.ts';
import {
  generateMultiDateEmailHtml,
  generateMultiDateEmailPlainText,
  generateMultiDateWhatsAppReport,
} from './report.ts';
import { buildScreenshotFilename, dataUrlToBlob } from './screenshot.ts';
import { buildEvidenceSheetHtml, isGoogleBlockedPage } from '../../server/screenshotTemplate.ts';
import type { HotelParityResult, HotelPortfolioItem } from '../types/parity.ts';

test('getJakartaDateString & getDefaultDateRange follow 00:00 WIB (Asia/Jakarta) rollover', () => {
  const beforeMidnightWib = new Date('2026-12-04T16:59:59.000Z'); // 23:59:59 WIB
  const afterMidnightWib = new Date('2026-12-04T17:00:01.000Z'); // 00:00:01 WIB

  assert.equal(getJakartaDateString(beforeMidnightWib), '2026-12-04');
  assert.equal(getJakartaDateString(afterMidnightWib), '2026-12-05');

  const rangeBefore = getDefaultDateRange(beforeMidnightWib);
  assert.deepEqual(rangeBefore, { checkIn: '2026-12-04', checkOut: '2026-12-05' });

  const rangeAfter = getDefaultDateRange(afterMidnightWib);
  assert.deepEqual(rangeAfter, { checkIn: '2026-12-05', checkOut: '2026-12-06' });
  assert.equal(addDaysToIsoDate('2026-12-05', 30), '2027-01-04');
});

test('getHorizonWindows returns 31 consecutive days (H0..H+30) and buildSyncTasks deduplicates properly', () => {
  const sampleDate = new Date('2026-12-03T10:00:00.000Z'); // 17:00 WIB on 2026-12-03
  const windows = getHorizonWindows(sampleDate);
  assert.equal(windows.length, 31);
  assert.equal(windows[0].label, 'H0');
  assert.equal(windows[0].checkIn, '2026-12-03');
  assert.equal(windows[0].checkOut, '2026-12-04');
  assert.equal(windows[7].label, 'H+7');
  assert.equal(windows[7].checkIn, '2026-12-10');
  assert.equal(windows[30].label, 'H+30');
  assert.equal(windows[30].checkIn, '2027-01-02');
  assert.equal(windows[30].checkOut, '2027-01-03');
  assert.equal(makeResultKey('h1', '2026-12-10', '2026-12-11'), 'h1::2026-12-10::2026-12-11');
  assert.equal(formatCompactIDR(1222720), 'Rp 1,22 jt');
  assert.equal(formatCompactIDR(490000), 'Rp 490 rb');

  const sampleHotels: HotelPortfolioItem[] = [{ id: 'h1', name: 'Hotel A', city: 'Bogor' }];
  // When active date matches H0, total tasks = 31 (deduplicated)
  assert.equal(buildSyncTasks(sampleHotels, '2026-12-03', '2026-12-04', windows).length, 31);
  // When active date is custom outside H0..H+30, total tasks = 32 (1 custom + 31 horizons)
  assert.equal(buildSyncTasks(sampleHotels, '2027-01-20', '2027-01-21', windows).length, 32);
});

test('prunePastResults removes expired check-in dates before minCheckInIso', () => {
  const base: HotelParityResult = {
    hotelId: 'h1',
    hotelName: 'Hotel A',
    city: 'Bogor',
    checkIn: '2026-12-04',
    checkOut: '2026-12-05',
    googleHotelsUrl: 'https://www.google.com/travel/search',
    rates: [],
    tiketPrice: 500000,
    cheapestCompetitor: null,
    gapAmount: null,
    gapPercent: null,
    status: 'WIN',
    source: 'rpc',
    cached: false,
    fetchedAt: '2026-12-04T10:00:00Z',
  };
  const pruned = prunePastResults(
    {
      'h1::2026-12-04::2026-12-05': base,
      'h1::2026-12-05::2026-12-06': { ...base, checkIn: '2026-12-05', checkOut: '2026-12-06' },
    },
    '2026-12-05'
  );
  assert.equal(Object.keys(pruned).length, 1);
  assert.ok(pruned['h1::2026-12-05::2026-12-06']);
  assert.equal(pruned['h1::2026-12-04::2026-12-05'], undefined);
});

test('calculateParityMetrics classifies WIN, PARITY, DISPARITY, and SOLD_OUT accurately', () => {
  // WIN: Tiket is >1% cheaper than cheapest competitor
  const win = calculateParityMetrics([
    { otaName: 'Tiket.com', price: 850000, currency: 'IDR' },
    { otaName: 'Traveloka', price: 920000, currency: 'IDR' },
    { otaName: 'Agoda', price: 950000, currency: 'IDR' },
  ]);
  assert.equal(win.status, 'WIN');
  assert.equal(win.tiketPrice, 850000);
  assert.equal(win.cheapestCompetitor?.otaName, 'Traveloka');
  assert.equal(win.gapAmount, -70000);

  // PARITY: within <= 1%
  const parity = calculateParityMetrics([
    { otaName: 'Tiket.com', price: 1005000, currency: 'IDR' },
    { otaName: 'Booking.com', price: 1000000, currency: 'IDR' },
  ]);
  assert.equal(parity.status, 'PARITY');
  assert.equal(parity.gapPercent, 0.5);

  // DISPARITY: Tiket >1% more expensive
  const disparity = calculateParityMetrics([
    { otaName: 'Tiket.com', price: 1100000, currency: 'IDR' },
    { otaName: 'Agoda', price: 1000000, currency: 'IDR' },
  ]);
  assert.equal(disparity.status, 'DISPARITY');
  assert.equal(disparity.gapAmount, 100000);
  assert.equal(disparity.gapPercent, 10);

  // SOLD_OUT: Tiket not listed
  const soldOut = calculateParityMetrics([
    { otaName: 'Traveloka', price: 900000, currency: 'IDR' },
  ]);
  assert.equal(soldOut.status, 'SOLD_OUT');
  assert.equal(soldOut.tiketPrice, null);
  assert.equal(soldOut.cheapestCompetitor?.otaName, 'Traveloka');

  // OFFICIAL WEBSITE EXCLUDED: Official Site cheaper than Tiket must NOT be counted as competitor
  const excludeOfficial = calculateParityMetrics([
    { otaName: 'Official Site (Bigland Bogor Hotel)', price: 385000, currency: 'IDR', isOfficialSite: true },
    { otaName: 'Official Website', price: 390000, currency: 'IDR' },
    { otaName: 'Tiket.com', price: 544544, currency: 'IDR' },
    { otaName: 'Agoda', price: 545000, currency: 'IDR' },
  ]);
  assert.equal(excludeOfficial.cheapestCompetitor?.otaName, 'Agoda');
  assert.equal(excludeOfficial.cheapestCompetitor?.price, 545000);
  assert.equal(excludeOfficial.status, 'PARITY');

  // ONLY OFFICIAL SITE + TIKET: WIN with no OTA competitor
  const onlyOfficial = calculateParityMetrics([
    { otaName: 'Official Site', price: 400000, currency: 'IDR', isOfficialSite: true },
    { otaName: 'Tiket.com', price: 544544, currency: 'IDR' },
  ]);
  assert.equal(onlyOfficial.cheapestCompetitor, null);
  assert.equal(onlyOfficial.status, 'WIN');
});

test('computeParitySummary calculates KPI metrics accurately', () => {
  const hotels: HotelPortfolioItem[] = [
    { id: '1', name: 'Hotel A', city: 'Bogor' },
    { id: '2', name: 'Hotel B', city: 'Bogor' },
    { id: '3', name: 'Hotel C', city: 'Bogor' },
    { id: '4', name: 'Hotel D', city: 'Bogor' },
  ];

  const results: Record<string, HotelParityResult> = {
    '1': {
      hotelId: '1',
      hotelName: 'Hotel A',
      city: 'Bogor',
      checkIn: '2026-12-03',
      checkOut: '2026-12-04',
      googleHotelsUrl: 'https://www.google.com/travel/search',
      rates: [],
      tiketPrice: 800000,
      cheapestCompetitor: { otaName: 'Agoda', price: 900000 },
      gapAmount: -100000,
      gapPercent: -11.11,
      status: 'WIN',
      source: 'rpc',
      cached: false,
      fetchedAt: '2026-12-03T10:00:00Z',
    },
    '2': {
      hotelId: '2',
      hotelName: 'Hotel B',
      city: 'Bogor',
      checkIn: '2026-12-03',
      checkOut: '2026-12-04',
      googleHotelsUrl: 'https://www.google.com/travel/search',
      rates: [],
      tiketPrice: 900000,
      cheapestCompetitor: { otaName: 'Traveloka', price: 900000 },
      gapAmount: 0,
      gapPercent: 0,
      status: 'PARITY',
      source: 'rpc',
      cached: false,
      fetchedAt: '2026-12-03T10:00:00Z',
    },
    '3': {
      hotelId: '3',
      hotelName: 'Hotel C',
      city: 'Bogor',
      checkIn: '2026-12-03',
      checkOut: '2026-12-04',
      googleHotelsUrl: 'https://www.google.com/travel/search',
      rates: [],
      tiketPrice: 1100000,
      cheapestCompetitor: { otaName: 'Agoda', price: 1000000 },
      gapAmount: 100000,
      gapPercent: 10,
      status: 'DISPARITY',
      source: 'rpc',
      cached: false,
      fetchedAt: '2026-12-03T10:00:00Z',
    },
    '4': {
      hotelId: '4',
      hotelName: 'Hotel D',
      city: 'Bogor',
      checkIn: '2026-12-03',
      checkOut: '2026-12-04',
      googleHotelsUrl: 'https://www.google.com/travel/search',
      rates: [],
      tiketPrice: null,
      cheapestCompetitor: { otaName: 'Trip.com', price: 850000 },
      gapAmount: null,
      gapPercent: null,
      status: 'SOLD_OUT',
      source: 'html_fallback',
      cached: false,
      fetchedAt: '2026-12-03T10:00:00Z',
    },
  };

  const summary = computeParitySummary(hotels, results);
  assert.equal(summary.totalHotels, 4);
  assert.equal(summary.syncedHotels, 4);
  assert.equal(summary.winCount, 1);
  assert.equal(summary.parityCount, 1);
  assert.equal(summary.disparityCount, 1);
  assert.equal(summary.soldOutCount, 1);
  assert.equal(summary.winParityPercent, 50);
  assert.equal(summary.averageGapPercent, 10);
});

test('generateHotelReportMessage & buildWhatsAppUrl include hotel, dates, rates, gap, and proof link', () => {
  const result: HotelParityResult = {
    hotelId: '1',
    hotelName: 'R Hotel Rancamaya Golf & Resort',
    city: 'Bogor',
    checkIn: '2026-12-03',
    checkOut: '2026-12-04',
    googleHotelsUrl: 'https://www.google.com/travel/hotels/entity/ChgTest123/prices',
    rates: [],
    tiketPrice: 1450000,
    cheapestCompetitor: { otaName: 'Agoda', price: 1250000 },
    gapAmount: 200000,
    gapPercent: 16,
    status: 'DISPARITY',
    source: 'rpc',
    cached: false,
    fetchedAt: '2026-12-03T10:00:00Z',
  };

  const msg = generateHotelReportMessage(result);
  assert.ok(msg.includes('R Hotel Rancamaya Golf & Resort'));
  assert.ok(msg.includes('3 Desember 2026'));
  assert.ok(msg.includes('Agoda'));
  assert.ok(msg.includes('+16.0%'));
  assert.ok(msg.includes('https://www.google.com/travel/hotels/entity/ChgTest123/prices'));

  const waDefault = buildWhatsAppUrl(msg);
  assert.ok(waDefault.startsWith('https://wa.me/?text='));

  const waWithPhone = buildWhatsAppUrl(msg, '0812-3456-7890');
  assert.ok(waWithPhone.startsWith('https://wa.me/6281234567890?text='));
});

test('parseBulkHotelsInput parses comma/tab/semicolon hotel lines and applies default city', () => {
  const parsed = parseBulkHotelsInput(
    'Aston Bogor Hotel & Resort, Bogor\nPadma Hotel Bandung; Bandung\nPullman Ciawi Vimala Hills',
    'Bogor'
  );
  assert.deepEqual(parsed, [
    { name: 'Aston Bogor Hotel & Resort', city: 'Bogor' },
    { name: 'Padma Hotel Bandung', city: 'Bandung' },
    { name: 'Pullman Ciawi Vimala Hills', city: 'Bogor' },
  ]);
});

test('isSafeHttpUrl rejects javascript: and data: schemes', () => {
  assert.equal(isSafeHttpUrl('https://www.google.com/travel/search'), true);
  assert.equal(isSafeHttpUrl('http://example.com'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('data:text/html,hi'), false);
});

test('buildScreenshotFilename and dataUrlToBlob produce valid PNG metadata', () => {
  assert.equal(
    buildScreenshotFilename('R Hotel Rancamaya Golf & Resort', '2026-12-06'),
    'bukti-disparity-r-hotel-rancamaya-golf-resort-2026-12-06.png'
  );
  const blob = dataUrlToBlob('data:image/png;base64,iVBORw0KGgo=');
  assert.equal(blob.type, 'image/png');
  assert.ok(blob.size > 0);
});

test('isGoogleBlockedPage detects Google /sorry/ URLs and Indonesian reCAPTCHA text', () => {
  assert.equal(
    isGoogleBlockedPage('https://www.google.com/sorry/index?continue=...', ''),
    true
  );
  assert.equal(
    isGoogleBlockedPage(
      'https://www.google.com/travel/hotels/entity/ChgTest/prices',
      'Sistem kami telah mendeteksi adanya lalu lintas yang tidak wajar dari jaringan komputer Anda.'
    ),
    true
  );
  assert.equal(
    isGoogleBlockedPage(
      'https://www.google.com/travel/hotels/entity/ChgTest/prices',
      'Tiket.com Rp 1.910.976 Traveloka Rp 1.617.344'
    ),
    false
  );
});

test('buildEvidenceSheetHtml escapes HTML and renders live rate comparison safely', () => {
  const html = buildEvidenceSheetHtml({
    hotelId: '1',
    hotelName: 'Bigland <Script> Bogor',
    city: 'Bogor',
    checkIn: '2026-12-04',
    checkOut: '2026-12-05',
    googleHotelsUrl: 'https://www.google.com/travel/hotels/entity/ChgTest/prices',
    rates: [
      { otaName: 'Official Site (Bigland)', price: 385000, currency: 'IDR', isOfficialSite: true },
      { otaName: 'Agoda', price: 480000, currency: 'IDR', freeCancellation: true },
      { otaName: 'Tiket.com', price: 544544, currency: 'IDR', breakfastIncluded: true },
    ],
    tiketPrice: 544544,
    cheapestCompetitor: { otaName: 'Agoda', price: 480000 },
    gapAmount: 64544,
    gapPercent: 13.45,
    status: 'DISPARITY',
    source: 'rpc',
    cached: false,
    fetchedAt: '2026-12-04T07:50:00.000Z',
  });

  assert.ok(!html.includes('<Script>'));
  assert.ok(html.includes('Bigland &lt;Script&gt; Bogor'));
  assert.ok(html.includes('DISPARITY / LOSE'));
  assert.ok(html.includes('Kompetitor Termurah'));
  assert.ok(html.includes('Situs Resmi (Non-Kompetitor)'));
  assert.ok(html.includes('Agoda'));
  assert.ok(html.includes('Tiket.com'));
});

test('multi-date WA and Rich Email HTML builders include all losing dates, links, and inline screenshots safely', () => {
  const entries = [
    {
      horizonLabel: 'H+1',
      result: {
        hotelId: '1',
        hotelName: 'Hotel <Test>',
        city: 'Bogor',
        checkIn: '2026-12-05',
        checkOut: '2026-12-06',
        googleHotelsUrl: 'https://www.google.com/travel/hotels/entity/ChgOne/prices',
        rates: [],
        tiketPrice: 950000,
        cheapestCompetitor: { otaName: 'Agoda', price: 820000 },
        gapAmount: 130000,
        gapPercent: 15.85,
        status: 'DISPARITY' as const,
        source: 'rpc' as const,
        cached: false,
        fetchedAt: '2026-12-04T10:00:00Z',
      },
      screenshot: {
        hotelId: '1',
        hotelName: 'Hotel <Test>',
        city: 'Bogor',
        checkIn: '2026-12-05',
        checkOut: '2026-12-06',
        googleHotelsUrl: 'https://www.google.com/travel/hotels/entity/ChgOne/prices',
        imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
        mimeType: 'image/png' as const,
        capturedAt: '2026-12-04T10:01:00Z',
        cached: false,
        captureMode: 'live_browser' as const,
      },
    },
    {
      horizonLabel: 'H+5',
      result: {
        hotelId: '1',
        hotelName: 'Hotel <Test>',
        city: 'Bogor',
        checkIn: '2026-12-09',
        checkOut: '2026-12-10',
        googleHotelsUrl: 'https://www.google.com/travel/hotels/entity/ChgTwo/prices',
        rates: [],
        tiketPrice: 1050000,
        cheapestCompetitor: { otaName: 'Traveloka', price: 900000 },
        gapAmount: 150000,
        gapPercent: 16.67,
        status: 'DISPARITY' as const,
        source: 'rpc' as const,
        cached: false,
        fetchedAt: '2026-12-04T10:00:00Z',
      },
      screenshot: null,
    },
  ];

  const waText = generateMultiDateWhatsAppReport('Hotel <Test>', 'Bogor', entries);
  assert.ok(waText.includes('2 tanggal berikut'));
  assert.ok(waText.includes('https://www.google.com/travel/hotels/entity/ChgOne/prices'));
  assert.ok(waText.includes('https://www.google.com/travel/hotels/entity/ChgTwo/prices'));
  assert.ok(waText.includes('Screenshot bukti PNG terlampir'));

  const emailPlain = generateMultiDateEmailPlainText('Hotel <Test>', 'Bogor', entries);
  assert.ok(!emailPlain.includes('*'));

  const emailHtml = generateMultiDateEmailHtml('Hotel <Test>', 'Bogor', entries);
  assert.ok(!emailHtml.includes('Hotel <Test>'));
  assert.ok(emailHtml.includes('Hotel &lt;Test&gt;'));
  assert.ok(emailHtml.includes('<table'));
  assert.ok(emailHtml.includes('data:image/png;base64,iVBORw0KGgo='));
  assert.ok(emailHtml.includes('ChgTwo/prices'));
});

test('Tiered Cache TTL returns 2h for H0-H+3, 6h for H+4-H+14, and 18h for H+15-H+30', () => {
  assert.equal(getHorizonOffset('2026-12-05', '2026-12-05'), 0);
  assert.equal(getHorizonOffset('2026-12-19', '2026-12-05'), 14);
  assert.equal(getHorizonOffset('2027-01-04', '2026-12-05'), 30);

  assert.equal(getTieredCacheTtlMs(0), TIER_1_TTL_MS);
  assert.equal(getTieredCacheTtlMs(3), TIER_1_TTL_MS);
  assert.equal(getTieredCacheTtlMs(4), TIER_2_TTL_MS);
  assert.equal(getTieredCacheTtlMs(14), TIER_2_TTL_MS);
  assert.equal(getTieredCacheTtlMs(15), TIER_3_TTL_MS);
  assert.equal(getTieredCacheTtlMs(30), TIER_3_TTL_MS);

  const now = Date.parse('2026-12-05T10:00:00.000Z');
  const freshH1: HotelParityResult = {
    hotelId: 'h1',
    hotelName: 'Hotel A',
    city: 'Bogor',
    checkIn: '2026-12-06',
    checkOut: '2026-12-07',
    googleHotelsUrl: 'https://www.google.com/travel/search',
    rates: [],
    tiketPrice: 500000,
    cheapestCompetitor: null,
    gapAmount: null,
    gapPercent: null,
    status: 'WIN',
    source: 'rpc',
    cached: false,
    fetchedAt: new Date(now - 60 * 60 * 1000).toISOString(), // 1h ago
  };
  assert.equal(isResultFresh(freshH1, 1, now), true); // < 2h
  const staleH1 = { ...freshH1, fetchedAt: new Date(now - 3 * 60 * 60 * 1000).toISOString() };
  assert.equal(isResultFresh(staleH1, 1, now), false); // > 2h
  assert.equal(isResultFresh(staleH1, 10, now), true); // H+10 is 6h TTL
  assert.equal(isResultFresh({ ...freshH1, source: 'error', error: 'HTTP 429' }, 1, now), false);
});

test('buildWaveSyncTasks prioritizes Wave 1 (H0-H+6) before Wave 2 (H+7-H+30) and skips fresh cache', () => {
  const windows = getHorizonWindows('2026-12-05');
  const hotels: HotelPortfolioItem[] = [
    { id: 'h1', name: 'Hotel 1', city: 'Bogor', entityId: 'ChgHotelOne12345' },
    { id: 'h2', name: 'Hotel 2', city: 'Bandung', entityId: 'ChgHotelTwo12345' },
  ];
  const now = Date.parse('2026-12-05T10:00:00.000Z');
  const h0Key = makeResultKey('h1', windows[0].checkIn, windows[0].checkOut);
  const cachedResults: Record<string, HotelParityResult> = {
    [h0Key]: {
      hotelId: 'h1',
      hotelName: 'Hotel 1',
      city: 'Bogor',
      checkIn: windows[0].checkIn,
      checkOut: windows[0].checkOut,
      googleHotelsUrl: 'https://www.google.com/travel/search',
      rates: [],
      tiketPrice: 600000,
      cheapestCompetitor: null,
      gapAmount: null,
      gapPercent: null,
      status: 'WIN',
      source: 'rpc',
      cached: false,
      fetchedAt: new Date(now - 10 * 60 * 1000).toISOString(), // 10m ago -> fresh!
    },
  };

  const { tasks, skippedFreshCount } = buildWaveSyncTasks({
    hotels,
    horizons: windows,
    activeCheckIn: windows[0].checkIn,
    activeCheckOut: windows[0].checkOut,
    resultsByKey: cachedResults,
    forceRefresh: false,
    nowMs: now,
  });

  assert.equal(skippedFreshCount, 1);
  assert.equal(tasks.length, 61);
  const firstWave2Idx = tasks.findIndex((t) => t.wave === 2);
  const lastWave1Idx = tasks.map((t) => t.wave).lastIndexOf(1);
  assert.ok(lastWave1Idx < firstWave2Idx, 'All Wave 1 (H0-H+6) tasks must precede Wave 2 (H+7-H+30)');
  assert.equal(tasks[0].hotel.id, 'h2');
  assert.equal(tasks[0].offset, 0);
  assert.equal(tasks[firstWave2Idx].offset, 7);
});

test('Anti-429 random jitter stays within 1500-3000ms and exponential backoff scales properly', () => {
  assert.equal(computeRandomJitterMs(1500, 3000, () => 0), 1500);
  assert.equal(computeRandomJitterMs(1500, 3000, () => 1), 3000);
  assert.equal(computeRandomJitterMs(1500, 3000, () => 0.5), 2250);

  const b0 = compute429BackoffMs(0, 4000, 32000, () => 0);
  const b1 = compute429BackoffMs(1, 4000, 32000, () => 0);
  const b2 = compute429BackoffMs(2, 4000, 32000, () => 0);
  assert.equal(b0, 4000);
  assert.equal(b1, 8000);
  assert.equal(b2, 16000);
});

test('entityId extraction, migration from propertyToken, and CSV/JSON import/export handle 100+ hotels', () => {
  assert.equal(
    extractEntityIdFromInput('https://www.google.com/travel/hotels/entity/ChgI5r6y1_qK4e7aARoLL2cvMTFiN3l2dzUQAQ/prices?hl=id&gl=id&curr=IDR'),
    'ChgI5r6y1_qK4e7aARoLL2cvMTFiN3l2dzUQAQ'
  );
  const migrated = normalizeHotelItem({
    id: 'h-old',
    name: 'Legacy Hotel',
    city: 'Bogor',
    propertyToken: 'ChIlegacyToken1234',
  });
  assert.equal(getHotelEntityId(migrated), 'ChIlegacyToken1234');
  assert.equal(migrated.entityId, 'ChIlegacyToken1234');

  const csvRows = [
    'name,city,entityId',
    '"Grand Hotel, Jakarta",Jakarta,ChIjakarta001',
    'Aston Bogor Hotel,Bogor,https://www.google.com/travel/hotels/entity/ChIbogor002/prices',
    'Hotel Tanpa Entity,Bandung,',
  ];
  for (let i = 1; i <= 102; i++) {
    csvRows.push(`Hotel Nusantara ${i},${i % 2 === 0 ? 'Bali' : 'Surabaya'},ChIautoEntity_${i}`);
  }
  const parsedCsv = parseCsvHotels(csvRows.join('\n'));
  assert.equal(parsedCsv.length, 105);
  assert.equal(parsedCsv[0].name, 'Grand Hotel, Jakarta');
  assert.equal(parsedCsv[1].entityId, 'ChIbogor002');
  assert.equal(parsedCsv[2].entityId, undefined);

  const merged = mergeImportedHotels([], parsedCsv);
  assert.equal(merged.addedCount, 105);

  const exportedCsv = exportHotelsToCsv(merged.nextHotels);
  const reParsedCsv = parseCsvHotels(exportedCsv);
  assert.equal(reParsedCsv.length, 105);

  const exportedJson = exportHotelsToJson(merged.nextHotels);
  const reParsedJson = parseJsonHotels(exportedJson);
  assert.equal(reParsedJson.length, 105);
  assert.equal(reParsedJson[0].entityId, 'ChIjakarta001');

  const counts = computeCityCounts(merged.nextHotels);
  assert.equal(counts.find((c) => c.city === 'Bali')?.count, 51);
  assert.equal(counts.find((c) => c.city === 'Surabaya')?.count, 51);
});

test('filterHotelsPortfolio and paginateList slice 100+ hotels accurately', () => {
  const hotels: HotelPortfolioItem[] = Array.from({ length: 105 }, (_, i) => ({
    id: `h-${i + 1}`,
    name: `Hotel ${i + 1}`,
    city: i < 40 ? 'Bogor' : i < 80 ? 'Bali' : 'Bandung',
  }));
  const anyDisparityIds = new Set(['h-2', 'h-45', 'h-85']);

  const bogorOnly = filterHotelsPortfolio({
    hotels,
    resultsByHotelId: {},
    anyHorizonDisparityHotelIds: anyDisparityIds,
    activeStatusFilter: 'ALL',
    selectedCity: 'Bogor',
    searchQuery: '',
    onlyDisparityToggle: false,
  });
  assert.equal(bogorOnly.length, 40);

  const disparityOnly = filterHotelsPortfolio({
    hotels,
    resultsByHotelId: {},
    anyHorizonDisparityHotelIds: anyDisparityIds,
    activeStatusFilter: 'ALL',
    selectedCity: 'ALL',
    searchQuery: '',
    onlyDisparityToggle: true,
  });
  assert.deepEqual(disparityOnly.map((h) => h.id), ['h-2', 'h-45', 'h-85']);

  const page2 = paginateList(hotels, 2, 25);
  assert.equal(page2.currentPage, 2);
  assert.equal(page2.totalPages, 5);
  assert.equal(page2.pageItems.length, 25);
  assert.equal(page2.startIndex, 25);
  assert.equal(page2.endIndex, 50);
  assert.equal(page2.pageItems[0].id, 'h-26');
});

test('saveResultsToStorage prunes past < wibToday and survives QuotaExceededError via compaction/eviction', () => {
  const store = new Map<string, string>();
  let simulateTightQuota = false;
  const mockStorage: StorageLike = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => {
      if (simulateTightQuota && v.length > 2500) {
        throw new Error('QuotaExceededError');
      }
      store.set(k, v);
    },
  };

  store.set(
    'tiket_parity_hotels_v1',
    JSON.stringify([{ id: 'h1', name: 'Old Hotel', city: 'Bogor', propertyToken: 'ChIoldToken1234' }])
  );
  const loadedHotels = loadStoredHotels(mockStorage);
  assert.equal(loadedHotels[0].entityId, 'ChIoldToken1234');

  const baseRes: HotelParityResult = {
    hotelId: 'h1',
    hotelName: 'Hotel Test',
    city: 'Bogor',
    checkIn: '2026-12-04',
    checkOut: '2026-12-05',
    googleHotelsUrl: 'https://www.google.com/travel/search',
    rates: [
      { otaName: 'Tiket.com', price: 900000, currency: 'IDR', bookingUrl: `https://example.com/${'x'.repeat(300)}` },
    ],
    tiketPrice: 900000,
    cheapestCompetitor: null,
    gapAmount: null,
    gapPercent: null,
    status: 'WIN',
    source: 'rpc',
    cached: false,
    fetchedAt: '2026-12-05T08:00:00Z',
  };

  const map: Record<string, HotelParityResult> = {
    'h1::2026-12-04::2026-12-05': baseRes, // expired (< wibToday 2026-12-05)
  };
  for (let offset = 0; offset < 25; offset++) {
    const ci = addDaysToIsoDate('2026-12-05', offset);
    const co = addDaysToIsoDate(ci, 1);
    map[`h1::${ci}::${co}`] = { ...baseRes, checkIn: ci, checkOut: co };
  }

  simulateTightQuota = true;
  const saveOutcome = saveResultsToStorage(map, '2026-12-05', mockStorage);
  assert.equal(saveOutcome.saved, true);
  assert.equal(saveOutcome.compacted, true);
  const rawSaved = store.get('tiket_parity_results_v2') ?? '{}';
  assert.ok(!rawSaved.includes('2026-12-04'), 'Expired date < wibToday must be pruned');
});

test('dynamic date presets, custom calendar addition, chip removal, and focused freeze work accurately', () => {
  const wibToday = '2026-12-08';

  const h0Only = getPresetCheckIns('h0', wibToday);
  assert.deepEqual(h0Only, ['2026-12-08']);
  assert.equal(detectDatePreset(h0Only, wibToday), 'h0');

  const keyDates = getPresetCheckIns('key_dates', wibToday);
  assert.equal(keyDates.length, 6);
  assert.deepEqual(keyDates, [
    '2026-12-08',
    '2026-12-09',
    '2026-12-10',
    '2026-12-15',
    '2026-12-22',
    '2027-01-07',
  ]);
  assert.equal(detectDatePreset(keyDates, wibToday), 'key_dates');

  const all31 = getPresetCheckIns('all_31', wibToday);
  assert.equal(all31.length, 31);
  assert.equal(detectDatePreset(all31, wibToday), 'all_31');

  // Adding past date < wibToday is ignored; adding future date sorts chronologically & switches to custom
  let custom = addSelectedDate(h0Only, '2026-12-07', wibToday);
  assert.deepEqual(custom, ['2026-12-08']);

  custom = addSelectedDate(custom, '2026-12-25', wibToday);
  custom = addSelectedDate(custom, '2026-12-20', wibToday);
  assert.deepEqual(custom, ['2026-12-08', '2026-12-20', '2026-12-25']);
  assert.equal(detectDatePreset(custom, wibToday), 'custom');

  // Removing chip leaves at least 1 active date
  custom = removeSelectedDate(custom, '2026-12-08');
  assert.deepEqual(custom, ['2026-12-20', '2026-12-25']);
  const windows = buildSelectedDateWindows(custom, wibToday);
  assert.equal(windows.length, 2);
  assert.equal(windows[0].label, 'H+12');
  assert.equal(windows[1].label, 'H+17');

  // Focus fallback when removed date was focused
  assert.equal(resolveFocusedCheckIn('2026-12-08', windows), '2026-12-20');
  assert.equal(resolveFocusedCheckIn('2026-12-25', windows), '2026-12-25');

  // Cannot remove the last remaining date
  const downToOne = removeSelectedDate(custom, '2026-12-25');
  assert.deepEqual(downToOne, ['2026-12-20']);
  assert.deepEqual(removeSelectedDate(downToOne, '2026-12-20'), ['2026-12-20']);

  // Selective sync builds tasks strictly for targetHotels x selected active windows
  const hotels: HotelPortfolioItem[] = [
    { id: 'h1', name: 'Hotel Satu', city: 'Jakarta' },
    { id: 'h2', name: 'Hotel Dua', city: 'Bandung' },
  ];
  const { tasks } = buildWaveSyncTasks({
    hotels,
    horizons: windows,
    activeCheckIn: windows[0].checkIn,
    activeCheckOut: windows[0].checkOut,
    forceRefresh: true,
  });
  assert.equal(tasks.length, 4); // 2 hotels x 2 selected dates

  // Midnight rollover prunes expired dates and falls back to Key Dates if all expired
  assert.deepEqual(
    pruneSelectedDatesForRollover(['2026-12-08', '2026-12-20'], '2026-12-09'),
    ['2026-12-20']
  );
  assert.equal(
    pruneSelectedDatesForRollover(['2026-12-08'], '2026-12-09').length,
    6
  );
});

test('Excel workbook template & flexible case-insensitive xlsx parser + skip-duplicate merge work accurately', () => {
  const templateBytes = buildExcelTemplateWorkbookBuffer();
  assert.ok(templateBytes.byteLength > 100);
  const parsedTemplate = parseExcelHotelsFromBuffer(templateBytes);
  assert.equal(parsedTemplate.length, 3);
  assert.equal(parsedTemplate[0].name, 'R Hotel Rancamaya Golf & Resort');
  assert.equal(parsedTemplate[0].city, 'Bogor');
  assert.equal(parsedTemplate[0].whatsappNumber, '6281234567890');

  // Build custom Excel workbook with mixed case-insensitive Indonesian/English headers & Google Hotels URL
  const sheet = XLSX.utils.aoa_to_sheet([
    ['nama hotel', 'KOTA', 'entity_id', 'whatsapp_number'],
    [
      'Hotel Mulia Senayan',
      'Jakarta',
      'https://www.google.com/travel/hotels/entity/ChImuliaToken99/prices?hl=id&gl=id',
      '081199887766',
    ],
    ['R Hotel Rancamaya Golf & Resort', 'Bogor', 'ChInewShouldBeSkipped', '0899999999'],
    ['The Gaia Hotel Bandung', 'Bandung', '', 628155566677],
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, 'Hotels');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as Uint8Array;

  const parsedCustom = parseExcelHotelsFromBuffer(buf);
  assert.equal(parsedCustom.length, 3);
  assert.equal(parsedCustom[0].entityId, 'ChImuliaToken99');
  assert.equal(parsedCustom[0].whatsappNumber, '081199887766');
  assert.equal(parsedCustom[2].entityId, undefined);
  assert.equal(parsedCustom[2].whatsappNumber, '628155566677');

  // Skip-duplicate policy: existing R Hotel Rancamaya must be skipped, only 2 new hotels added
  const existing: HotelPortfolioItem[] = [
    {
      id: 'existing-1',
      name: 'R Hotel Rancamaya Golf & Resort',
      city: 'Bogor',
      whatsappNumber: '6281234567890',
    },
  ];
  const merged = mergeImportedHotels(existing, parsedCustom);
  assert.equal(merged.addedCount, 2);
  assert.equal(merged.skippedCount, 1);
  assert.equal(merged.updatedCount, 0);
  assert.equal(merged.nextHotels.length, 3);
  assert.equal(merged.nextHotels[0].entityId, undefined);
  assert.equal(merged.nextHotels[0].whatsappNumber, '6281234567890');
});



