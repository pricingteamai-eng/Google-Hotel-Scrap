import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDaysToIsoDate,
  buildSyncTasks,
  buildWhatsAppUrl,
  calculateParityMetrics,
  computeParitySummary,
  formatCompactIDR,
  generateHotelReportMessage,
  getDefaultDateRange,
  getHorizonWindows,
  getJakartaDateString,
  isSafeHttpUrl,
  makeResultKey,
  parseBulkHotelsInput,
  prunePastResults,
} from './parity.ts';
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
