import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractPropertyToken,
  parseAfInitDataCallbackHtml,
  parseBatchExecuteResponse,
} from './googleHotelsParser.ts';
import {
  BROWSER_HEADERS,
  buildGoogleHotelsEvidenceUrl,
  buildIndonesiaResolveQuery,
  buildIndonesiaResolveSearchUrl,
  ConcurrencyLimiter,
  FALLBACK_BROWSER_HEADERS,
  TtlCache,
} from './googleHotelsLive.ts';
import {
  buildIndonesiaBrowserContextOptions,
  ensureIndonesiaGoogleHotelsUrl,
} from './googleHotelsScreenshot.ts';

test('extractPropertyToken extracts Google Travel Ch... entity token from URL or HTML', () => {
  const fromUrl = extractPropertyToken(
    'https://www.google.com/travel/hotels/entity/ChgI5r6y1_qK4e7aARoLL2cvMTFiN3l2dzUQAQ/prices?gl=id'
  );
  assert.equal(fromUrl, 'ChgI5r6y1_qK4e7aARoLL2cvMTFiN3l2dzUQAQ');

  const fromHtml = extractPropertyToken(
    `<script>var data = ["R Hotel Rancamaya", "ChIabcDEF1234567890xyz"];</script>`
  );
  assert.equal(fromHtml, 'ChIabcDEF1234567890xyz');
});

test('parseBatchExecuteResponse extracts OTA rates, flags, and booking URLs from lvkpBc payload', () => {
  const innerData = [
    [
      [
        'Agoda',
        'Rp 1.150.000',
        1150000,
        'https://www.google.com/travel/clk?pc=agoda123',
        ['Pembatalan gratis'],
      ],
      [
        'tiket.com',
        'Rp 1.250.000',
        1250000,
        '/travel/clk?pc=tiket456',
        ['Sarapan gratis', 'Pembatalan gratis'],
      ],
      [
        'Traveloka',
        'Rp 1.200.000',
        1200000,
        'https://www.google.com/travel/clk?pc=tvlk789',
        [],
      ],
    ],
  ];

  const rpcEnvelope = [
    ['wrb.fr', 'lvkpBc', JSON.stringify(innerData), null, null, null, 'generic'],
  ];

  const rawBody = `)]}'\n\n245\n${JSON.stringify(rpcEnvelope)}\n25\n[["e",4,null,null,270]]\n`;
  const rates = parseBatchExecuteResponse(rawBody);

  assert.equal(rates.length, 3);
  assert.equal(rates[0].otaName, 'Agoda');
  assert.equal(rates[0].price, 1150000);
  assert.equal(rates[0].freeCancellation, true);

  const tiket = rates.find((r) => r.otaName === 'Tiket.com');
  assert.ok(tiket);
  assert.equal(tiket.price, 1250000);
  assert.equal(tiket.breakfastIncluded, true);
  assert.equal(tiket.freeCancellation, true);
  assert.equal(tiket.bookingUrl, 'https://www.google.com/travel/clk?pc=tiket456');

  // Canonical live Google Travel lvkpBc tuple test
  const canonicalTuple = [
    ['Tiket.com', 912077827, '/travel/lodging/clk?pc=abc', null, null, false],
    null, null, null, null, null, null, null, null, null, null, null,
    [
      null, null, null, null,
      ['Rp\u00a01.222.720', null, 1222720, null, 1222720],
      ['Rp\u00a01.222.720', null, 1222720, null, 1222720],
      null, null, null, null, null, null,
      [[2, null, 1], [true, '9 Des'], null, [null, ''], null, null, null, null, [[true]]],
    ],
  ];
  const canonicalBody = `)]}'\n${JSON.stringify([['wrb.fr', 'lvkpBc', JSON.stringify([[canonicalTuple]]), null, null, null, 'generic']])}\n`;
  const canonicalRates = parseBatchExecuteResponse(canonicalBody);
  assert.equal(canonicalRates.length, 1);
  assert.equal(canonicalRates[0].otaName, 'Tiket.com');
  assert.equal(canonicalRates[0].price, 1222720);
  assert.equal(canonicalRates[0].freeCancellation, true);
  assert.equal(canonicalRates[0].breakfastIncluded, true);
  assert.equal(canonicalRates[0].bookingUrl, 'https://www.google.com/travel/lodging/clk?pc=abc');
});

test('parseAfInitDataCallbackHtml extracts fallback rates from ds:1 script block', () => {
  const ds1Payload = [
    'Bigland Bogor Hotel',
    [
      [
        'Booking.com',
        680000,
        'https://www.google.com/travel/clk?pc=booking1',
        ['Free cancellation'],
      ],
      [
        'Tiket.com',
        650000,
        'https://www.google.com/travel/clk?pc=tiket1',
        ['Free breakfast'],
      ],
      [
        'Official Site',
        720000,
        'https://biglandbogor.example.com',
        ['Official site'],
      ],
    ],
  ];

  const html = `
    <html>
      <body>
        <script>AF_initDataCallback({key: 'ds:0', hash: '1', data:["meta"]});</script>
        <script>AF_initDataCallback({key: 'ds:1', hash: '2', data:${JSON.stringify(ds1Payload)}, sideChannel: {}});</script>
      </body>
    </html>
  `;

  const rates = parseAfInitDataCallbackHtml(html);
  assert.equal(rates.length, 3);
  assert.equal(rates[0].otaName, 'Tiket.com');
  assert.equal(rates[0].price, 650000);
  assert.equal(rates[0].breakfastIncluded, true);
  assert.equal(rates[2].otaName, 'Official Site');
  assert.equal(rates[2].isOfficialSite, true);
});

test('ConcurrencyLimiter caps simultaneous executions to 3', async () => {
  const limiter = new ConcurrencyLimiter(3);
  let active = 0;
  let maxObserved = 0;

  await Promise.all(
    Array.from({ length: 8 }, (_, idx) =>
      limiter.run(async () => {
        active++;
        if (active > maxObserved) maxObserved = active;
        await new Promise((r) => setTimeout(r, 20));
        active--;
        return idx;
      })
    )
  );

  assert.equal(maxObserved, 3);
});

test('TtlCache expires entries after TTL elapses and honors custom tiered TTL', async () => {
  const cache = new TtlCache<string>(30);
  cache.set('k1', 'v1');
  cache.set('k2', 'v2', 120);
  assert.equal(cache.get('k1'), 'v1');
  assert.equal(cache.get('k2'), 'v2');
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(cache.get('k1'), null);
  assert.equal(cache.get('k2'), 'v2');
});

test('Indonesian local signals lock hl=id, gl=id, curr=IDR, Accept-Language, Indonesia query, and Jakarta geolocation', () => {
  assert.equal(
    BROWSER_HEADERS['Accept-Language'],
    'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7'
  );
  assert.equal(
    FALLBACK_BROWSER_HEADERS['Accept-Language'],
    'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7'
  );

  assert.equal(
    buildIndonesiaResolveQuery('Grand Aston', 'Yogyakarta'),
    'Grand Aston Yogyakarta Indonesia'
  );
  assert.equal(
    buildIndonesiaResolveQuery('Hotel Mulia', 'Jakarta, Indonesia'),
    'Hotel Mulia Jakarta, Indonesia'
  );

  const searchUrl = new URL(buildIndonesiaResolveSearchUrl('Bigland Hotel', 'Bogor'));
  assert.equal(searchUrl.searchParams.get('hl'), 'id');
  assert.equal(searchUrl.searchParams.get('gl'), 'id');
  assert.equal(searchUrl.searchParams.get('curr'), 'IDR');
  assert.ok(searchUrl.searchParams.get('q')?.includes('Indonesia'));

  const entityUrl = new URL(
    buildGoogleHotelsEvidenceUrl('Bigland Hotel', 'Bogor', '2026-12-20', '2026-12-21', 'ChIabc123456')
  );
  assert.equal(entityUrl.searchParams.get('hl'), 'id');
  assert.equal(entityUrl.searchParams.get('gl'), 'id');
  assert.equal(entityUrl.searchParams.get('curr'), 'IDR');

  const ctx = buildIndonesiaBrowserContextOptions();
  assert.equal(ctx.locale, 'id-ID');
  assert.equal(ctx.timezoneId, 'Asia/Jakarta');
  assert.deepEqual(ctx.geolocation, { latitude: -6.2088, longitude: 106.8456 });
  assert.deepEqual(ctx.permissions, ['geolocation']);
  assert.equal(ctx.extraHTTPHeaders['Accept-Language'], 'id-ID,id;q=0.9');

  const enforced = new URL(
    ensureIndonesiaGoogleHotelsUrl('https://www.google.com/travel/hotels/entity/ChIabc123/prices?hl=en&curr=USD')
  );
  assert.equal(enforced.searchParams.get('hl'), 'id');
  assert.equal(enforced.searchParams.get('gl'), 'id');
  assert.equal(enforced.searchParams.get('curr'), 'IDR');
});

