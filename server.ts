import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractEntityIdFromInput, isValidIsoDate } from './src/utils/parity.ts';
import {
  getBackendCacheStats,
  syncHotelParityLive,
  type SyncHotelInput,
} from './server/googleHotelsLive.ts';
import {
  captureGoogleHotelsScreenshot,
  getScreenshotCacheCount,
} from './server/googleHotelsScreenshot.ts';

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

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      cache: {
        ...getBackendCacheStats(),
        cachedScreenshotsCount: getScreenshotCacheCount(),
      },
    });
  });

  app.post('/api/hotels/sync', async (req, res) => {
    const validated = validateSyncInput(req.body);
    if (typeof validated === 'string') {
      res.status(400).json({ error: validated });
      return;
    }

    try {
      const result = await syncHotelParityLive(validated);
      if (result.rateLimited) {
        res.status(429).json(result);
        return;
      }
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal melakukan sinkronisasi hotel.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/hotels/screenshot', async (req, res) => {
    const validated = validateSyncInput(req.body);
    if (typeof validated === 'string') {
      res.status(400).json({ error: validated });
      return;
    }

    try {
      const result = await captureGoogleHotelsScreenshot(validated);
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

    const results = await Promise.all(inputs.map((inp) => syncHotelParityLive(inp)));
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
