import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  extractEntityIdFromInput,
  getJakartaDateString,
  isValidIsoDate,
} from './src/utils/parity.ts';
import type { ImportedHotelRow } from './src/utils/portfolioIo.ts';
import {
  getBackendCacheStats,
  resolveEntityId,
  syncHotelParityLive,
  type SyncHotelInput,
} from './server/googleHotelsLive.ts';
import {
  captureGoogleHotelsScreenshot,
  getScreenshotCacheCount,
} from './server/googleHotelsScreenshot.ts';
import { parityStore } from './server/supabaseStore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ENTITY_ID_REGEX = /^[A-Za-z0-9_-]{8,140}$/;

function validateSyncInput(body: unknown): SyncHotelInput | string {
  if (!body || typeof body !== 'object') {
    return 'Payload tidak valid.';
  }
  const obj = body as Record<string, unknown>;
  const hotelId = typeof obj.hotelId === 'string' ? obj.hotelId.trim().slice(0, 120) : '';
  const hotelName = typeof obj.hotelName === 'string' ? obj.hotelName.trim().slice(0, 180) : '';
  const city = typeof obj.city === 'string' ? obj.city.trim().slice(0, 100) : '';
  const checkIn = typeof obj.checkIn === 'string' ? obj.checkIn.trim() : '';
  const checkOut = typeof obj.checkOut === 'string' ? obj.checkOut.trim() : '';
  const rawEntity =
    typeof obj.entityId === 'string'
      ? obj.entityId.trim()
      : typeof obj.propertyToken === 'string'
      ? obj.propertyToken.trim()
      : '';
  const forceRefresh = Boolean(obj.forceRefresh);

  if (!hotelId || !hotelName) {
    return 'hotelId dan hotelName wajib diisi.';
  }
  if (!isValidIsoDate(checkIn) || !isValidIsoDate(checkOut)) {
    return 'Format tanggal checkIn/checkOut harus YYYY-MM-DD.';
  }
  if (checkOut <= checkIn) {
    return 'Tanggal checkOut harus setelah checkIn.';
  }

  let entityId: string | undefined;
  if (rawEntity) {
    const extracted = extractEntityIdFromInput(rawEntity);
    if (!extracted || !ENTITY_ID_REGEX.test(extracted)) {
      return 'Format entityId Google Hotels tidak valid.';
    }
    entityId = extracted;
  }

  return {
    hotelId,
    hotelName,
    city,
    checkIn,
    checkOut,
    entityId,
    propertyToken: entityId,
    forceRefresh,
  };
}

function validateImportedHotelRow(raw: unknown): ImportedHotelRow | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 180) : '';
  if (name.length < 2) return null;

  const city =
    typeof obj.city === 'string' && obj.city.trim() ? obj.city.trim().slice(0, 100) : 'Bogor';
  const rawEntity =
    typeof obj.entityId === 'string'
      ? obj.entityId.trim()
      : typeof obj.entity_id === 'string'
      ? obj.entity_id.trim()
      : typeof obj.propertyToken === 'string'
      ? obj.propertyToken.trim()
      : '';
  const extractedEntity = extractEntityIdFromInput(rawEntity);
  const entityId =
    extractedEntity && ENTITY_ID_REGEX.test(extractedEntity) ? extractedEntity : undefined;

  const id =
    typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 120) : undefined;
  const rawWa =
    typeof obj.whatsappNumber === 'string'
      ? obj.whatsappNumber.trim()
      : typeof obj.whatsapp_number === 'string'
      ? obj.whatsapp_number.trim()
      : '';
  const whatsappNumber = rawWa ? rawWa.slice(0, 40) : undefined;

  return {
    ...(id ? { id } : {}),
    name,
    city,
    ...(entityId ? { entityId } : {}),
    ...(whatsappNumber ? { whatsappNumber } : {}),
  };
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    const status = parityStore.getStorageStatus();
    res.json({
      ok: true,
      storage: {
        mode: status.mode,
        configured: status.configured,
        ready: status.ready,
      },
      cache: {
        ...getBackendCacheStats(),
        cachedScreenshotsCount: getScreenshotCacheCount(),
      },
    });
  });

  // Load master hotels + non-expired parity_cache from Supabase (with rollover pruning < wibToday)
  app.get('/api/hotels', async (_req, res) => {
    try {
      const snapshot = await parityStore.loadDashboardSnapshot(getJakartaDateString());
      res.json(snapshot);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Gagal memuat daftar hotel dari database.';
      res.status(500).json({ error: message });
    }
  });

  // Add single hotel (or small batch) directly to Supabase
  app.post('/api/hotels', async (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Payload hotel tidak valid.' });
      return;
    }

    try {
      if (Array.isArray(body.hotels)) {
        const validRows = body.hotels
          .slice(0, 1000)
          .map(validateImportedHotelRow)
          .filter((r): r is ImportedHotelRow => Boolean(r));
        if (validRows.length === 0) {
          res.status(400).json({ error: 'Tidak ada data hotel valid untuk disimpan.' });
          return;
        }
        const imported = await parityStore.importHotels(validRows);
        res.json(imported);
        return;
      }

      const row = validateImportedHotelRow(body);
      if (!row) {
        res.status(400).json({ error: 'Nama hotel minimal 2 karakter.' });
        return;
      }

      const saved = await parityStore.upsertSingleHotel(row);
      res.json(saved);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal menyimpan hotel ke database.';
      res.status(500).json({ error: message });
    }
  });

  // Bulk import 100+ hotels (CSV/JSON) into Supabase with deduplication
  app.post('/api/hotels/import', async (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || !Array.isArray(body.hotels)) {
      res.status(400).json({ error: 'Field hotels wajib berupa array.' });
      return;
    }

    const validRows = body.hotels
      .slice(0, 1000)
      .map(validateImportedHotelRow)
      .filter((r): r is ImportedHotelRow => Boolean(r));

    if (validRows.length === 0) {
      res.status(400).json({ error: 'Tidak ada baris hotel valid pada payload impor.' });
      return;
    }

    try {
      const result = await parityStore.importHotels(validRows);
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal mengimpor hotel ke database.';
      res.status(500).json({ error: message });
    }
  });

  // Update hotel metadata (name, city, entity_id, whatsapp_number) in Supabase & clear stale cache if entity_id changes
  app.patch('/api/hotels/:id', async (req, res) => {
    const hotelId = req.params.id?.trim().slice(0, 120) ?? '';
    if (!hotelId) {
      res.status(400).json({ error: 'ID hotel tidak valid.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const patch: {
      name?: string;
      city?: string;
      entityId?: string | null;
      whatsappNumber?: string | null;
    } = {};

    if (body.name !== undefined) {
      const cleanName = typeof body.name === 'string' ? body.name.trim().slice(0, 180) : '';
      if (cleanName.length < 2) {
        res.status(400).json({ error: 'Nama hotel minimal 2 karakter.' });
        return;
      }
      patch.name = cleanName;
    }
    if (body.city !== undefined) {
      const cleanCity = typeof body.city === 'string' ? body.city.trim().slice(0, 100) : '';
      if (cleanCity.length < 2) {
        res.status(400).json({ error: 'Label kota minimal 2 karakter.' });
        return;
      }
      patch.city = cleanCity;
    }
    if (body.entityId !== undefined || body.entity_id !== undefined) {
      const rawEntity =
        typeof body.entityId === 'string'
          ? body.entityId
          : typeof body.entity_id === 'string'
          ? body.entity_id
          : '';
      if (!rawEntity.trim()) {
        patch.entityId = null;
      } else {
        const extracted = extractEntityIdFromInput(rawEntity.trim());
        if (!extracted || !ENTITY_ID_REGEX.test(extracted)) {
          res.status(400).json({ error: 'Format Entity ID atau link Google Hotels tidak valid.' });
          return;
        }
        patch.entityId = extracted;
      }
    }
    if (body.whatsappNumber !== undefined || body.whatsapp_number !== undefined) {
      const rawWa =
        typeof body.whatsappNumber === 'string'
          ? body.whatsappNumber
          : typeof body.whatsapp_number === 'string'
          ? body.whatsapp_number
          : '';
      patch.whatsappNumber = rawWa.trim().slice(0, 40) || null;
    }

    try {
      const updated = await parityStore.updateHotelFields(hotelId, patch);
      if (!updated.hotel) {
        res.status(404).json({ error: 'Hotel tidak ditemukan.' });
        return;
      }
      res.json(updated);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal memperbarui hotel di database.';
      res.status(500).json({ error: message });
    }
  });

  // Manual batch single-item Entity ID resolver (Indonesian local signals + Rate-Limit Guard + Supabase writeback)
  app.post('/api/hotels/resolve-entity', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const hotelId = typeof body.hotelId === 'string' ? body.hotelId.trim().slice(0, 120) : '';
    const hotelName = typeof body.hotelName === 'string' ? body.hotelName.trim().slice(0, 180) : '';
    const city = typeof body.city === 'string' ? body.city.trim().slice(0, 100) : '';

    if (!hotelId || hotelName.length < 2) {
      res.status(400).json({ error: 'hotelId dan hotelName minimal 2 karakter wajib diisi.' });
      return;
    }

    try {
      const resolvedEntity = await resolveEntityId(hotelName, city || 'Indonesia');
      if (!resolvedEntity) {
        res.json({
          hotelId,
          entityId: null,
          resolved: false,
          rateLimited: false,
          storageStatus: parityStore.getStorageStatus(),
          error: 'Entity ID belum ditemukan di Google Hotels.',
        });
        return;
      }

      const persisted = await parityStore.persistResolvedEntityId(hotelId, resolvedEntity);
      res.json({
        hotelId,
        entityId: resolvedEntity,
        resolved: true,
        rateLimited: false,
        hotel: persisted?.hotel ?? null,
        storageStatus: persisted?.storageStatus ?? parityStore.getStorageStatus(),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal mencari Entity ID.';
      if (message.includes('HTTP_429')) {
        res.status(429).json({
          hotelId,
          entityId: null,
          resolved: false,
          rateLimited: true,
          storageStatus: parityStore.getStorageStatus(),
          error: 'Google Hotels membatasi permintaan sementara (HTTP 429).',
        });
        return;
      }
      res.json({
        hotelId,
        entityId: null,
        resolved: false,
        rateLimited: false,
        storageStatus: parityStore.getStorageStatus(),
        error: message,
      });
    }
  });

  // Delete single hotel (and cascade parity_cache) from Supabase
  app.delete('/api/hotels/:id', async (req, res) => {
    const hotelId = req.params.id?.trim().slice(0, 120) ?? '';
    if (!hotelId) {
      res.status(400).json({ error: 'ID hotel tidak valid.' });
      return;
    }

    try {
      const outcome = await parityStore.deleteHotel(hotelId);
      res.json(outcome);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal menghapus hotel dari database.';
      res.status(500).json({ error: message });
    }
  });

  // Restore default 3 Bogor hotels in Supabase
  app.post('/api/hotels/reset-defaults', async (_req, res) => {
    try {
      const outcome = await parityStore.resetDefaults();
      res.json(outcome);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal memulihkan daftar default.';
      res.status(500).json({ error: message });
    }
  });

  // Midnight 00:00 WIB rollover cleanup of expired parity_cache rows (check_in < wibToday)
  app.post('/api/hotels/rollover-cleanup', async (req, res) => {
    const requestedDate =
      typeof (req.body as { wibToday?: unknown } | undefined)?.wibToday === 'string'
        ? ((req.body as { wibToday: string }).wibToday || '').trim()
        : '';
    const wibToday = isValidIsoDate(requestedDate) ? requestedDate : getJakartaDateString();

    try {
      const prunedCount = await parityStore.prunePastCache(wibToday);
      res.json({ ok: true, wibToday, prunedCount });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Gagal membersihkan cache tanggal lampau.';
      res.status(500).json({ error: message });
    }
  });

  // Live Parity Sync with Supabase Tiered Cache lookup, entity_id auto-resolve writeback, and parity_cache upsert
  app.post('/api/hotels/sync', async (req, res) => {
    const validated = validateSyncInput(req.body);
    if (typeof validated === 'string') {
      res.status(400).json({ error: validated });
      return;
    }

    try {
      const wibToday = getJakartaDateString();
      if (!validated.forceRefresh) {
        const dbCached = await parityStore.getFreshCachedParity(
          validated.hotelId,
          validated.checkIn,
          validated.checkOut,
          wibToday
        );
        if (dbCached) {
          res.json(dbCached);
          return;
        }
      }

      const result = await syncHotelParityLive(validated);
      const resolvedEntity = result.entityId ?? result.propertyToken;
      if (resolvedEntity && resolvedEntity !== validated.entityId) {
        await parityStore.persistResolvedEntityId(validated.hotelId, resolvedEntity);
      }

      if (result.rateLimited) {
        res.status(429).json(result);
        return;
      }

      if (result.source !== 'error') {
        await parityStore.saveParityCacheResult(result);
      }

      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal melakukan sinkronisasi hotel.';
      res.status(500).json({ error: message });
    }
  });

  // On-demand sequential 1-by-1 screenshot capture (also writes back resolved entity_id if missing)
  app.post('/api/hotels/screenshot', async (req, res) => {
    const validated = validateSyncInput(req.body);
    if (typeof validated === 'string') {
      res.status(400).json({ error: validated });
      return;
    }

    try {
      const result = await captureGoogleHotelsScreenshot(validated);
      const resolvedEntity = result.entityId ?? result.propertyToken;
      if (resolvedEntity && resolvedEntity !== validated.entityId) {
        await parityStore.persistResolvedEntityId(validated.hotelId, resolvedEntity);
      }
      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Gagal mengambil screenshot halaman Google Hotels.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/hotels/sync-batch', async (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || !Array.isArray(body.hotels)) {
      res.status(400).json({ error: 'Daftar hotels wajib berupa array.' });
      return;
    }

    const checkIn = typeof body.checkIn === 'string' ? body.checkIn.trim() : '';
    const checkOut = typeof body.checkOut === 'string' ? body.checkOut.trim() : '';
    const forceRefresh = Boolean(body.forceRefresh);

    if (!isValidIsoDate(checkIn) || !isValidIsoDate(checkOut) || checkOut <= checkIn) {
      res.status(400).json({ error: 'Rentang tanggal checkIn/checkOut tidak valid.' });
      return;
    }

    const items = body.hotels.slice(0, 50);
    const inputs: SyncHotelInput[] = [];

    for (const item of items) {
      const validated = validateSyncInput({
        ...(typeof item === 'object' && item !== null ? item : {}),
        checkIn,
        checkOut,
        forceRefresh,
      });
      if (typeof validated === 'string') {
        res.status(400).json({ error: validated });
        return;
      }
      inputs.push(validated);
    }

    const wibToday = getJakartaDateString();
    const results = await Promise.all(
      inputs.map(async (inp) => {
        if (!inp.forceRefresh) {
          const cached = await parityStore.getFreshCachedParity(
            inp.hotelId,
            inp.checkIn,
            inp.checkOut,
            wibToday
          );
          if (cached) return cached;
        }
        const live = await syncHotelParityLive(inp);
        const resolvedEntity = live.entityId ?? live.propertyToken;
        if (resolvedEntity && resolvedEntity !== inp.entityId) {
          await parityStore.persistResolvedEntityId(inp.hotelId, resolvedEntity);
        }
        if (live.source !== 'error' && !live.rateLimited) {
          await parityStore.saveParityCacheResult(live);
        }
        return live;
      })
    );
    res.json({ results });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

const port = Number(process.env.PORT) || 3000;
createApp()
  .then((app) => {
    app.listen(port, '0.0.0.0', () => {
      console.log(`Tiket.com Rate Parity server listening on http://localhost:${port}`);
    });
  })
  .catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
