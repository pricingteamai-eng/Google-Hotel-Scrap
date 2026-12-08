import test from 'node:test';
import assert from 'node:assert/strict';
import { ParityDatabaseStore, SUPABASE_SQL_SETUP } from './supabaseStore.ts';
import type { HotelParityResult } from '../src/types/parity.ts';
import { addDaysToIsoDate, makeResultKey } from '../src/utils/parity.ts';

test('ParityDatabaseStore reports missingEnv fallback mode and provides SQL setup script when unconfigured', async () => {
  const store = new ParityDatabaseStore({});
  const status = store.getStorageStatus();

  assert.equal(status.mode, 'memory');
  assert.equal(status.configured, false);
  assert.equal(status.ready, false);
  assert.equal(status.missingEnv, true);
  assert.ok(SUPABASE_SQL_SETUP.includes('CREATE TABLE IF NOT EXISTS public.hotels'));
  assert.ok(SUPABASE_SQL_SETUP.includes('CREATE TABLE IF NOT EXISTS public.parity_cache'));

  const snapshot = await store.loadDashboardSnapshot('2026-12-05');
  assert.equal(snapshot.hotels.length, 3);
  assert.equal(snapshot.wibToday, '2026-12-05');
  assert.equal(snapshot.storageStatus.mode, 'memory');
});

test('ParityDatabaseStore supports 105+ hotel bulk import deduplication, entityId writeback, WA update, and cascade delete', async () => {
  const store = new ParityDatabaseStore({});

  const bulkRows = Array.from({ length: 105 }, (_, idx) => ({
    name: `Hotel Nusantara ${idx + 1}`,
    city: idx % 2 === 0 ? 'Bali' : 'Surabaya',
    entityId: idx < 100 ? `ChIentityNum_${idx + 1}` : undefined,
  }));

  const firstImport = await store.importHotels(bulkRows);
  assert.equal(firstImport.addedCount, 105);
  assert.equal(firstImport.hotels.length, 108);

  // Re-importing same entityIds and same name+city should skip duplicates and only insert new hotels
  const dupImport = await store.importHotels([
    { name: 'Hotel Nusantara 1', city: 'Bali', entityId: 'ChIentityNum_1' },
    { name: 'Hotel Nusantara 101', city: 'Bali', entityId: 'ChIresolvedNew_101' },
    { name: 'Hotel Nusantara Baru', city: 'Bandung', entityId: 'ChIbaru_106' },
  ]);
  assert.equal(dupImport.addedCount, 1);
  assert.equal(dupImport.updatedCount, 0);
  assert.equal(dupImport.skippedCount, 2);

  const target101 = dupImport.hotels.find((h) => h.name === 'Hotel Nusantara 101');
  assert.ok(target101);
  assert.equal(target101.entityId, undefined);

  await store.persistResolvedEntityId(target101.id, 'ChIresolvedLater_101');
  const waUpdated = await store.updateHotelFields(target101.id, { whatsappNumber: '08123456789' });
  assert.equal(waUpdated.hotel?.entityId, 'ChIresolvedLater_101');
  assert.equal(waUpdated.hotel?.whatsappNumber, '08123456789');
  assert.equal(waUpdated.cacheCleared, false);

  // Save cache for target101
  const result: HotelParityResult = {
    hotelId: target101.id,
    hotelName: target101.name,
    city: target101.city,
    checkIn: '2026-12-05',
    checkOut: '2026-12-06',
    googleHotelsUrl: 'https://www.google.com/travel/hotels/entity/ChIresolvedLater_101/prices',
    rates: [{ otaName: 'Tiket.com', price: 800000, currency: 'IDR' }],
    tiketPrice: 800000,
    cheapestCompetitor: null,
    gapAmount: null,
    gapPercent: null,
    status: 'WIN',
    source: 'rpc',
    cached: false,
    fetchedAt: new Date().toISOString(),
  };
  await store.saveParityCacheResult(result);
  assert.ok(await store.getFreshCachedParity(target101.id, '2026-12-05', '2026-12-06', '2026-12-05'));

  // Updating name/whatsapp WITHOUT changing entityId preserves cache
  const metaOnlyUpdate = await store.updateHotelFields(target101.id, {
    name: 'Hotel Nusantara 101 Updated',
    whatsappNumber: '628111222333',
  });
  assert.equal(metaOnlyUpdate.cacheCleared, false);
  assert.ok(await store.getFreshCachedParity(target101.id, '2026-12-05', '2026-12-06', '2026-12-05'));

  // Changing entityId (even via Google Hotels URL) automatically deletes stale cache for that hotel
  const entityChangedUpdate = await store.updateHotelFields(target101.id, {
    entityId: 'https://www.google.com/travel/hotels/entity/ChIupdatedEntity999/prices?hl=id',
  });
  assert.equal(entityChangedUpdate.hotel?.entityId, 'ChIupdatedEntity999');
  assert.equal(entityChangedUpdate.cacheCleared, true);
  assert.equal(entityChangedUpdate.cacheClearedCount, 1);
  assert.equal(
    await store.getFreshCachedParity(target101.id, '2026-12-05', '2026-12-06', '2026-12-05'),
    null
  );

  // Re-save cache and verify deleteHotel cascades both hotel & cache
  await store.saveParityCacheResult(result);
  const deleted = await store.deleteHotel(target101.id);
  assert.equal(deleted.deleted, true);
  assert.equal(
    await store.getFreshCachedParity(target101.id, '2026-12-05', '2026-12-06', '2026-12-05'),
    null
  );

  const reset = await store.resetDefaults();
  assert.equal(reset.hotels.length, 3);
});

test('ParityDatabaseStore honors Tiered Cache TTL (2h/6h/18h), skips error/429 results, and prunes check_in < wibToday', async () => {
  const store = new ParityDatabaseStore({});
  const wibToday = '2026-12-05';
  const nowMs = Date.now();

  const makeRes = (offset: number, ageMinutes: number, overrides: Partial<HotelParityResult> = {}): HotelParityResult => {
    const checkIn = addDaysToIsoDate(wibToday, offset);
    const checkOut = addDaysToIsoDate(checkIn, 1);
    return {
      hotelId: 'aston-bogor',
      hotelName: 'Aston Bogor Hotel & Resort',
      city: 'Bogor',
      checkIn,
      checkOut,
      googleHotelsUrl: 'https://www.google.com/travel/hotels/entity/ChgTest/prices',
      rates: [{ otaName: 'Tiket.com', price: 950000, currency: 'IDR' }],
      tiketPrice: 950000,
      cheapestCompetitor: null,
      gapAmount: null,
      gapPercent: null,
      status: 'WIN',
      source: 'rpc',
      cached: false,
      fetchedAt: new Date(nowMs - ageMinutes * 60 * 1000).toISOString(),
      ...overrides,
    };
  };

  // Past date (< wibToday)
  const pastRes = makeRes(-1, 5);
  await store.saveParityCacheResult(pastRes);

  // H0 fetched 3 hours ago -> expired for Tier 1 (2h TTL)
  const staleH0 = makeRes(0, 180);
  await store.saveParityCacheResult(staleH0);

  // H+10 fetched 3 hours ago -> still fresh for Tier 2 (6h TTL)
  const freshH10 = makeRes(10, 180);
  await store.saveParityCacheResult(freshH10);

  // H+20 fetched 12 hours ago -> still fresh for Tier 3 (18h TTL)
  const freshH20 = makeRes(20, 12 * 60);
  await store.saveParityCacheResult(freshH20);

  // Error / 429 must NEVER be persisted to cache
  const errRes = makeRes(1, 1, { source: 'error', rateLimited: true, error: 'HTTP 429' });
  await store.saveParityCacheResult(errRes);

  assert.equal(
    await store.getFreshCachedParity('aston-bogor', staleH0.checkIn, staleH0.checkOut, wibToday),
    null
  );
  assert.ok(
    await store.getFreshCachedParity('aston-bogor', freshH10.checkIn, freshH10.checkOut, wibToday)
  );
  assert.ok(
    await store.getFreshCachedParity('aston-bogor', freshH20.checkIn, freshH20.checkOut, wibToday)
  );
  assert.equal(
    await store.getFreshCachedParity('aston-bogor', errRes.checkIn, errRes.checkOut, wibToday),
    null
  );

  // Snapshot for wibToday should prune the past date (-1)
  const snapshot = await store.loadDashboardSnapshot(wibToday);
  assert.equal(snapshot.prunedCount, 1);
  assert.equal(
    snapshot.resultsByKey[makeResultKey('aston-bogor', pastRes.checkIn, pastRes.checkOut)],
    undefined
  );
});
