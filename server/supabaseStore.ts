import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  DashboardSnapshotResponse,
  HotelParityResult,
  HotelPortfolioItem,
  OtaRate,
  ParityStatus,
  StorageStatus,
} from '../src/types/parity.ts';
import {
  DEFAULT_HOTELS,
  extractEntityIdFromInput,
  getHorizonOffset,
  getHotelEntityId,
  getJakartaDateString,
  getTieredCacheTtlMs,
  isResultFresh,
  isValidIsoDate,
  makeResultKey,
  normalizeHotelItem,
  prunePastResults,
  reconcileParityResult,
} from '../src/utils/parity.ts';
import { mergeImportedHotels, type ImportedHotelRow } from '../src/utils/portfolioIo.ts';

export const SUPABASE_SQL_SETUP = `-- Jalankan skrip ini di SQL Editor proyek Supabase Anda
CREATE TABLE IF NOT EXISTS public.hotels (
  id text PRIMARY KEY,
  name text NOT NULL,
  city text NOT NULL DEFAULT 'Bogor',
  entity_id text,
  whatsapp_number text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_hotels_city ON public.hotels (city);
CREATE INDEX IF NOT EXISTS idx_hotels_entity_id ON public.hotels (entity_id);

CREATE TABLE IF NOT EXISTS public.parity_cache (
  cache_key text PRIMARY KEY,
  hotel_id text NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  check_in date NOT NULL,
  check_out date NOT NULL,
  status text NOT NULL,
  tiket_price integer,
  cheapest_competitor jsonb,
  gap_amount integer,
  gap_percent numeric,
  rates jsonb NOT NULL DEFAULT '[]'::jsonb,
  google_hotels_url text NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_parity_cache_hotel_id ON public.parity_cache (hotel_id);
CREATE INDEX IF NOT EXISTS idx_parity_cache_check_in ON public.parity_cache (check_in);

ALTER TABLE public.hotels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.parity_cache ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow API access hotels" ON public.hotels;
CREATE POLICY "Allow API access hotels" ON public.hotels
  FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow API access parity_cache" ON public.parity_cache;
CREATE POLICY "Allow API access parity_cache" ON public.parity_cache
  FOR ALL USING (true) WITH CHECK (true);`;

interface SupabaseHotelRow {
  id: string;
  name: string;
  city: string;
  entity_id: string | null;
  whatsapp_number: string | null;
  created_at?: string;
  updated_at?: string;
}

interface SupabaseParityCacheRow {
  cache_key: string;
  hotel_id: string;
  check_in: string;
  check_out: string;
  status: ParityStatus;
  tiket_price: number | null;
  cheapest_competitor: HotelParityResult['cheapestCompetitor'];
  gap_amount: number | null;
  gap_percent: number | string | null;
  rates: OtaRate[] | null;
  google_hotels_url: string;
  fetched_at: string;
}

function isValidSupabaseHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isMissingTableError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const errObj = error as { code?: string; message?: string; details?: string };
  const code = String(errObj.code ?? '');
  const msg = `${errObj.message ?? ''} ${errObj.details ?? ''}`.toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache')
  );
}

function mapRowToHotel(row: SupabaseHotelRow): HotelPortfolioItem {
  return normalizeHotelItem({
    id: row.id,
    name: row.name,
    city: row.city,
    ...(row.entity_id ? { entityId: row.entity_id } : {}),
    ...(row.whatsapp_number ? { whatsappNumber: row.whatsapp_number } : {}),
  });
}

function mapHotelToRow(
  hotel: HotelPortfolioItem,
  nowIso = new Date().toISOString()
): SupabaseHotelRow {
  const normalized = normalizeHotelItem(hotel);
  return {
    id: normalized.id,
    name: normalized.name,
    city: normalized.city,
    entity_id: getHotelEntityId(normalized) ?? null,
    whatsapp_number: normalized.whatsappNumber?.trim() || null,
    updated_at: nowIso,
  };
}

function mapCacheRowToParityResult(
  row: SupabaseParityCacheRow,
  hotel?: HotelPortfolioItem
): HotelParityResult {
  const parsedGapPercent =
    row.gap_percent == null
      ? null
      : typeof row.gap_percent === 'number'
      ? row.gap_percent
      : Number(row.gap_percent);

  const entityId = hotel ? getHotelEntityId(hotel) : undefined;
  const offset = getHorizonOffset(row.check_in, getJakartaDateString());
  const cacheTtlMs = getTieredCacheTtlMs(offset);

  return reconcileParityResult({
    hotelId: row.hotel_id,
    hotelName: hotel?.name ?? row.hotel_id,
    city: hotel?.city ?? 'Indonesia',
    checkIn: row.check_in,
    checkOut: row.check_out,
    ...(entityId ? { entityId } : {}),
    googleHotelsUrl: row.google_hotels_url,
    rates: Array.isArray(row.rates) ? row.rates : [],
    tiketPrice: row.tiket_price,
    cheapestCompetitor: row.cheapest_competitor,
    gapAmount: row.gap_amount,
    gapPercent:
      parsedGapPercent != null && Number.isFinite(parsedGapPercent) ? parsedGapPercent : null,
    status: row.status,
    source: 'cache',
    cached: true,
    cacheTtlMs,
    fetchedAt: row.fetched_at,
  });
}

function mapParityResultToCacheRow(result: HotelParityResult): SupabaseParityCacheRow {
  const reconciled = reconcileParityResult(result);
  return {
    cache_key: makeResultKey(reconciled.hotelId, reconciled.checkIn, reconciled.checkOut),
    hotel_id: reconciled.hotelId,
    check_in: reconciled.checkIn,
    check_out: reconciled.checkOut,
    status: reconciled.status,
    tiket_price: reconciled.tiketPrice,
    cheapest_competitor: reconciled.cheapestCompetitor,
    gap_amount: reconciled.gapAmount,
    gap_percent: reconciled.gapPercent,
    rates: (reconciled.rates ?? []).slice(0, 30),
    google_hotels_url: reconciled.googleHotelsUrl,
    fetched_at: reconciled.fetchedAt || new Date().toISOString(),
  };
}

export interface ParityStoreConfig {
  supabaseUrl?: string;
  supabaseAnonKey?: string;
}

export class ParityDatabaseStore {
  private readonly client: SupabaseClient | null;
  private readonly configured: boolean;
  private readonly missingEnv: boolean;
  private missingTables = false;
  private lastErrorMessage: string | null = null;

  // Temporary in-memory fallback store used when SUPABASE_URL / SUPABASE_ANON_KEY are missing or tables are unready
  private memoryHotels: HotelPortfolioItem[] = DEFAULT_HOTELS.map((h) => normalizeHotelItem(h));
  private memoryCacheByKey: Record<string, HotelParityResult> = {};
  private hasAutoSeededEmptyDb = false;

  constructor(config: ParityStoreConfig = {}) {
    const rawUrl = (config.supabaseUrl ?? '').trim();
    const rawKey = (config.supabaseAnonKey ?? '').trim();
    this.missingEnv = !rawUrl || !rawKey;
    this.configured = Boolean(rawUrl && rawKey && isValidSupabaseHttpUrl(rawUrl));

    if (this.configured) {
      this.client = createClient(rawUrl, rawKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      });
    } else {
      this.client = null;
      this.lastErrorMessage = !rawUrl || !rawKey
        ? 'Variabel SUPABASE_URL atau SUPABASE_ANON_KEY belum terpasang di server. Aplikasi berjalan dalam mode memori sementara (data belum tersinkronisasi ke Supabase).'
        : 'Format SUPABASE_URL tidak valid (harus https://...). Aplikasi berjalan dalam mode memori sementara.';
    }
  }

  getStorageStatus(): StorageStatus {
    if (!this.client || this.missingEnv || !this.configured) {
      return {
        mode: 'memory',
        configured: false,
        ready: false,
        missingEnv: true,
        missingTables: false,
        message:
          this.lastErrorMessage ||
          'SUPABASE_URL / SUPABASE_ANON_KEY belum dikonfigurasi. Pasang environment variables Supabase agar data laptop & HP tersinkronisasi penuh.',
        sqlSetup: SUPABASE_SQL_SETUP,
      };
    }

    if (this.missingTables || this.lastErrorMessage) {
      return {
        mode: 'memory',
        configured: true,
        ready: false,
        missingEnv: false,
        missingTables: this.missingTables,
        message:
          this.lastErrorMessage ||
          'Tabel Supabase belum siap. Jalankan skrip SQL Setup di Supabase SQL Editor lalu klik Muat Ulang Data.',
        sqlSetup: SUPABASE_SQL_SETUP,
      };
    }

    return {
      mode: 'supabase',
      configured: true,
      ready: true,
      missingEnv: false,
      missingTables: false,
      message: 'Terhubung ke database Supabase (Sinkronisasi Laptop & HP aktif).',
      sqlSetup: SUPABASE_SQL_SETUP,
    };
  }

  private handleSupabaseError(err: unknown, context: string): void {
    const msg =
      err && typeof err === 'object' && 'message' in err
        ? String((err as { message?: unknown }).message)
        : String(err);

    if (isMissingTableError(err)) {
      this.missingTables = true;
      this.lastErrorMessage =
        'Tabel "hotels" atau "parity_cache" belum ditemukan di Supabase. Salin dan jalankan skrip SQL Setup di SQL Editor Supabase.';
      return;
    }

    this.lastErrorMessage = `Koneksi Supabase bermasalah saat ${context}: ${msg}. Beralih ke mode memori sementara.`;
  }

  private clearSupabaseError(): void {
    this.missingTables = false;
    this.lastErrorMessage = null;
  }

  private async fetchAllHotelsFromSupabase(): Promise<HotelPortfolioItem[] | null> {
    if (!this.client) return null;
    const allRows: SupabaseHotelRow[] = [];
    const pageSize = 1000;

    for (let from = 0; from < 10000; from += pageSize) {
      const { data, error } = await this.client
        .from('hotels')
        .select('id, name, city, entity_id, whatsapp_number, created_at, updated_at')
        .order('created_at', { ascending: true })
        .range(from, from + pageSize - 1);

      if (error) {
        this.handleSupabaseError(error, 'memuat daftar hotel');
        return null;
      }

      const batch = (data ?? []) as SupabaseHotelRow[];
      allRows.push(...batch);
      if (batch.length < pageSize) break;
    }

    this.clearSupabaseError();
    return allRows.map(mapRowToHotel);
  }

  private async fetchAllActiveCacheFromSupabase(
    wibToday: string,
    hotelsById: Map<string, HotelPortfolioItem>
  ): Promise<Record<string, HotelParityResult> | null> {
    if (!this.client) return null;
    const map: Record<string, HotelParityResult> = {};
    const pageSize = 1000;

    for (let from = 0; from < 20000; from += pageSize) {
      const { data, error } = await this.client
        .from('parity_cache')
        .select(
          'cache_key, hotel_id, check_in, check_out, status, tiket_price, cheapest_competitor, gap_amount, gap_percent, rates, google_hotels_url, fetched_at'
        )
        .gte('check_in', wibToday)
        .order('check_in', { ascending: true })
        .range(from, from + pageSize - 1);

      if (error) {
        this.handleSupabaseError(error, 'memuat cache parity');
        return null;
      }

      const batch = (data ?? []) as SupabaseParityCacheRow[];
      for (const row of batch) {
        const hotel = hotelsById.get(row.hotel_id);
        const mapped = mapCacheRowToParityResult(row, hotel);
        map[row.cache_key || makeResultKey(mapped.hotelId, mapped.checkIn, mapped.checkOut)] = mapped;
      }

      if (batch.length < pageSize) break;
    }

    this.clearSupabaseError();
    return map;
  }

  async prunePastCache(wibToday: string): Promise<number> {
    if (!isValidIsoDate(wibToday)) return 0;

    const prevKeys = Object.keys(this.memoryCacheByKey).length;
    this.memoryCacheByKey = prunePastResults(this.memoryCacheByKey, wibToday);
    const memoryPruned = Math.max(0, prevKeys - Object.keys(this.memoryCacheByKey).length);

    if (!this.client) return memoryPruned;

    try {
      const { data, error } = await this.client
        .from('parity_cache')
        .delete()
        .lt('check_in', wibToday)
        .select('cache_key');

      if (error) {
        this.handleSupabaseError(error, 'membersihkan cache tanggal lampau');
        return memoryPruned;
      }

      return Array.isArray(data) ? data.length : 0;
    } catch (err) {
      this.handleSupabaseError(err, 'membersihkan cache tanggal lampau');
      return memoryPruned;
    }
  }

  async loadDashboardSnapshot(wibToday = getJakartaDateString()): Promise<DashboardSnapshotResponse> {
    const prunedCount = await this.prunePastCache(wibToday);

    if (this.client) {
      let hotels = await this.fetchAllHotelsFromSupabase();

      // Seed initial 3 Bogor example hotels once when database is brand new & empty
      if (hotels && hotels.length === 0 && !this.hasAutoSeededEmptyDb) {
        this.hasAutoSeededEmptyDb = true;
        const nowIso = new Date().toISOString();
        const seedRows = DEFAULT_HOTELS.map((h) => mapHotelToRow(h, nowIso));
        const { error: seedError } = await this.client
          .from('hotels')
          .upsert(seedRows, { onConflict: 'id' });
        if (seedError) {
          this.handleSupabaseError(seedError, 'mengisi data hotel awal');
        } else {
          hotels = DEFAULT_HOTELS.map((h) => normalizeHotelItem(h));
        }
      } else if (hotels && hotels.length > 0) {
        this.hasAutoSeededEmptyDb = true;
      }

      if (hotels) {
        const hotelsById = new Map(hotels.map((h) => [h.id, h]));
        const cacheMap = await this.fetchAllActiveCacheFromSupabase(wibToday, hotelsById);
        if (cacheMap) {
          this.memoryHotels = hotels;
          this.memoryCacheByKey = cacheMap;
          return {
            hotels,
            resultsByKey: cacheMap,
            wibToday,
            prunedCount,
            storageStatus: this.getStorageStatus(),
          };
        }
      }
    }

    return {
      hotels: this.memoryHotels,
      resultsByKey: prunePastResults(this.memoryCacheByKey, wibToday),
      wibToday,
      prunedCount,
      storageStatus: this.getStorageStatus(),
    };
  }

  async importHotels(incoming: ImportedHotelRow[]): Promise<{
    hotels: HotelPortfolioItem[];
    addedCount: number;
    updatedCount: number;
    skippedCount: number;
    storageStatus: StorageStatus;
  }> {
    let baseHotels = this.memoryHotels;
    if (this.client) {
      const fromDb = await this.fetchAllHotelsFromSupabase();
      if (fromDb) {
        baseHotels = fromDb;
      }
    }

    const merged = mergeImportedHotels(baseHotels, incoming);
    const existingById = new Map(baseHotels.map((h) => [h.id, h]));
    const changedHotels = merged.nextHotels.filter((nextHotel) => {
      const prev = existingById.get(nextHotel.id);
      if (!prev) return true;
      return (
        prev.name !== nextHotel.name ||
        prev.city !== nextHotel.city ||
        getHotelEntityId(prev) !== getHotelEntityId(nextHotel) ||
        prev.whatsappNumber !== nextHotel.whatsappNumber
      );
    });

    this.memoryHotels = merged.nextHotels;

    if (this.client && changedHotels.length > 0) {
      const nowIso = new Date().toISOString();
      const rows = changedHotels.map((h) => mapHotelToRow(h, nowIso));
      for (let i = 0; i < rows.length; i += 200) {
        const chunk = rows.slice(i, i + 200);
        const { error } = await this.client.from('hotels').upsert(chunk, { onConflict: 'id' });
        if (error) {
          this.handleSupabaseError(error, 'mengimpor daftar hotel');
          break;
        }
      }
    }

    return {
      hotels: this.memoryHotels,
      addedCount: merged.addedCount,
      updatedCount: merged.updatedCount,
      skippedCount: merged.skippedCount,
      storageStatus: this.getStorageStatus(),
    };
  }

  async upsertSingleHotel(input: ImportedHotelRow): Promise<{
    hotel: HotelPortfolioItem | null;
    hotels: HotelPortfolioItem[];
    addedCount: number;
    updatedCount: number;
    storageStatus: StorageStatus;
  }> {
    const res = await this.importHotels([input]);
    const cleanName = input.name.trim().toLowerCase();
    const cleanCity = (input.city || 'Bogor').trim().toLowerCase();
    const cleanEntity = extractEntityIdFromInput(input.entityId);
    const matched =
      res.hotels.find((h) => cleanEntity && getHotelEntityId(h) === cleanEntity) ??
      res.hotels.find(
        (h) => h.name.trim().toLowerCase() === cleanName && h.city.trim().toLowerCase() === cleanCity
      ) ??
      null;

    return {
      hotel: matched,
      hotels: res.hotels,
      addedCount: res.addedCount,
      updatedCount: res.updatedCount,
      storageStatus: res.storageStatus,
    };
  }

  async clearHotelParityCache(hotelId: string): Promise<number> {
    const cleanId = hotelId.trim();
    if (!cleanId) return 0;

    let memoryDeleted = 0;
    for (const [key, res] of Object.entries(this.memoryCacheByKey)) {
      if (res.hotelId === cleanId) {
        delete this.memoryCacheByKey[key];
        memoryDeleted++;
      }
    }

    if (!this.client) {
      return memoryDeleted;
    }

    try {
      const { data, error } = await this.client
        .from('parity_cache')
        .delete()
        .eq('hotel_id', cleanId)
        .select('cache_key');

      if (error) {
        this.handleSupabaseError(error, 'menghapus cache parity hotel saat Entity ID diubah');
        return memoryDeleted;
      }

      this.clearSupabaseError();
      return Array.isArray(data) ? data.length : memoryDeleted;
    } catch (err) {
      this.handleSupabaseError(err, 'menghapus cache parity hotel saat Entity ID diubah');
      return memoryDeleted;
    }
  }

  async updateHotelFields(
    hotelId: string,
    patch: {
      name?: string;
      city?: string;
      entityId?: string | null;
      whatsappNumber?: string | null;
    }
  ): Promise<{
    hotel: HotelPortfolioItem | null;
    cacheCleared: boolean;
    cacheClearedCount: number;
    storageStatus: StorageStatus;
  }> {
    const cleanId = hotelId.trim();
    if (!cleanId) {
      return {
        hotel: null,
        cacheCleared: false,
        cacheClearedCount: 0,
        storageStatus: this.getStorageStatus(),
      };
    }

    const existingMem = this.memoryHotels.find((h) => h.id === cleanId) ?? null;
    let prevEntityId: string | null = existingMem ? getHotelEntityId(existingMem) ?? null : null;

    if (this.client) {
      const { data: existingDb, error: lookupErr } = await this.client
        .from('hotels')
        .select('id, entity_id')
        .eq('id', cleanId)
        .maybeSingle();

      if (lookupErr) {
        this.handleSupabaseError(lookupErr, 'memeriksa Entity ID sebelumnya');
      } else if (existingDb) {
        prevEntityId =
          extractEntityIdFromInput((existingDb as { entity_id?: string | null }).entity_id ?? '') ??
          null;
      } else if (!existingMem) {
        return {
          hotel: null,
          cacheCleared: false,
          cacheClearedCount: 0,
          storageStatus: this.getStorageStatus(),
        };
      }
    }

    const updatePayload: Partial<SupabaseHotelRow> = {
      updated_at: new Date().toISOString(),
    };

    if (typeof patch.name === 'string' && patch.name.trim().length >= 2) {
      updatePayload.name = patch.name.trim().slice(0, 180);
    }
    if (typeof patch.city === 'string' && patch.city.trim().length >= 1) {
      updatePayload.city = patch.city.trim().slice(0, 100);
    }
    if (patch.entityId !== undefined) {
      updatePayload.entity_id = patch.entityId
        ? extractEntityIdFromInput(patch.entityId) ?? null
        : null;
    }
    if (patch.whatsappNumber !== undefined) {
      updatePayload.whatsapp_number = patch.whatsappNumber?.trim() || null;
    }

    let updatedHotel: HotelPortfolioItem | null = null;
    this.memoryHotels = this.memoryHotels.map((h) => {
      if (h.id !== cleanId) return h;
      updatedHotel = normalizeHotelItem({
        ...h,
        ...(updatePayload.name ? { name: updatePayload.name } : {}),
        ...(updatePayload.city ? { city: updatePayload.city } : {}),
        ...(patch.entityId !== undefined
          ? { entityId: updatePayload.entity_id ?? undefined, propertyToken: undefined }
          : {}),
        ...(patch.whatsappNumber !== undefined
          ? { whatsappNumber: updatePayload.whatsapp_number ?? undefined }
          : {}),
      });
      return updatedHotel;
    });

    if (this.client) {
      const { data, error } = await this.client
        .from('hotels')
        .update(updatePayload)
        .eq('id', cleanId)
        .select('id, name, city, entity_id, whatsapp_number')
        .maybeSingle();

      if (error) {
        this.handleSupabaseError(error, 'memperbarui data hotel');
      } else if (data) {
        this.clearSupabaseError();
        updatedHotel = mapRowToHotel(data as SupabaseHotelRow);
        const syncedHotel = updatedHotel;
        const idx = this.memoryHotels.findIndex((h) => h.id === syncedHotel.id);
        if (idx >= 0) {
          this.memoryHotels[idx] = syncedHotel;
        } else {
          this.memoryHotels.push(syncedHotel);
        }
      }
    }

    const nextEntityId =
      patch.entityId !== undefined
        ? updatePayload.entity_id ?? null
        : updatedHotel
        ? getHotelEntityId(updatedHotel) ?? null
        : prevEntityId;

    let cacheCleared = false;
    let cacheClearedCount = 0;
    if (updatedHotel && patch.entityId !== undefined && prevEntityId !== nextEntityId) {
      cacheCleared = true;
      cacheClearedCount = await this.clearHotelParityCache(cleanId);
    }

    return {
      hotel: updatedHotel,
      cacheCleared,
      cacheClearedCount,
      storageStatus: this.getStorageStatus(),
    };
  }

  async persistResolvedEntityId(
    hotelId: string,
    entityId: string
  ): Promise<{ hotel: HotelPortfolioItem | null; storageStatus: StorageStatus } | void> {
    const cleanEntity = extractEntityIdFromInput(entityId);
    if (!hotelId.trim() || !cleanEntity) return;
    const res = await this.updateHotelFields(hotelId, { entityId: cleanEntity });
    return { hotel: res.hotel, storageStatus: res.storageStatus };
  }

  async deleteHotel(hotelId: string): Promise<{ deleted: boolean; storageStatus: StorageStatus }> {
    const cleanId = hotelId.trim();
    if (!cleanId) {
      return { deleted: false, storageStatus: this.getStorageStatus() };
    }

    this.hasAutoSeededEmptyDb = true;
    const beforeCount = this.memoryHotels.length;
    this.memoryHotels = this.memoryHotels.filter((h) => h.id !== cleanId);
    for (const [key, res] of Object.entries(this.memoryCacheByKey)) {
      if (res.hotelId === cleanId) {
        delete this.memoryCacheByKey[key];
      }
    }

    if (this.client) {
      const { error: cacheErr } = await this.client
        .from('parity_cache')
        .delete()
        .eq('hotel_id', cleanId);
      if (cacheErr) {
        this.handleSupabaseError(cacheErr, 'menghapus cache hotel');
      }

      const { error: hotelErr } = await this.client.from('hotels').delete().eq('id', cleanId);
      if (hotelErr) {
        this.handleSupabaseError(hotelErr, 'menghapus hotel');
        return { deleted: false, storageStatus: this.getStorageStatus() };
      }
      this.clearSupabaseError();
      return { deleted: true, storageStatus: this.getStorageStatus() };
    }

    return {
      deleted: this.memoryHotels.length < beforeCount,
      storageStatus: this.getStorageStatus(),
    };
  }

  async resetDefaults(): Promise<{ hotels: HotelPortfolioItem[]; storageStatus: StorageStatus }> {
    const defaults = DEFAULT_HOTELS.map((h) => normalizeHotelItem(h));
    if (this.client) {
      const { data: existingIds, error: listErr } = await this.client
        .from('hotels')
        .select('id');
      if (listErr) {
        this.handleSupabaseError(listErr, 'mereset portofolio default');
      } else {
        const defaultIds = new Set(defaults.map((d) => d.id));
        const idsToRemove = (existingIds ?? [])
          .map((r: { id: string }) => r.id)
          .filter((id: string) => !defaultIds.has(id));
        if (idsToRemove.length > 0) {
          await this.client.from('hotels').delete().in('id', idsToRemove);
        }
        const nowIso = new Date().toISOString();
        const { error: upsertErr } = await this.client
          .from('hotels')
          .upsert(
            defaults.map((h) => mapHotelToRow(h, nowIso)),
            { onConflict: 'id' }
          );
        if (upsertErr) {
          this.handleSupabaseError(upsertErr, 'menyimpan portofolio default');
        } else {
          this.clearSupabaseError();
        }
      }
    }

    this.memoryHotels = defaults;
    const defaultIdSet = new Set(defaults.map((d) => d.id));
    for (const [key, res] of Object.entries(this.memoryCacheByKey)) {
      if (!defaultIdSet.has(res.hotelId)) {
        delete this.memoryCacheByKey[key];
      }
    }
    return {
      hotels: defaults,
      storageStatus: this.getStorageStatus(),
    };
  }

  async getFreshCachedParity(
    hotelId: string,
    checkIn: string,
    checkOut: string,
    wibToday = getJakartaDateString()
  ): Promise<HotelParityResult | null> {
    if (!isValidIsoDate(checkIn) || checkIn < wibToday) {
      return null;
    }

    const cacheKey = makeResultKey(hotelId, checkIn, checkOut);
    const offset = getHorizonOffset(checkIn, wibToday);

    if (this.client) {
      const { data, error } = await this.client
        .from('parity_cache')
        .select(
          'cache_key, hotel_id, check_in, check_out, status, tiket_price, cheapest_competitor, gap_amount, gap_percent, rates, google_hotels_url, fetched_at'
        )
        .eq('cache_key', cacheKey)
        .maybeSingle();

      if (error) {
        this.handleSupabaseError(error, 'mengecek cache parity');
      } else if (data) {
        this.clearSupabaseError();
        const row = data as SupabaseParityCacheRow;
        const hotel = this.memoryHotels.find((h) => h.id === hotelId);
        const mapped = mapCacheRowToParityResult(row, hotel);
        if (isResultFresh(mapped, offset)) {
          return mapped;
        }
        return null;
      }
    }

    const mem = this.memoryCacheByKey[cacheKey];
    if (mem && isResultFresh(mem, offset)) {
      return {
        ...mem,
        cached: true,
        cacheTtlMs: getTieredCacheTtlMs(offset),
      };
    }

    return null;
  }

  async saveParityCacheResult(result: HotelParityResult): Promise<void> {
    if (result.source === 'error' || result.rateLimited) return;
    if (!result.hotelId || !isValidIsoDate(result.checkIn) || !isValidIsoDate(result.checkOut)) {
      return;
    }

    const reconciled = reconcileParityResult(result);
    const cacheKey = makeResultKey(reconciled.hotelId, reconciled.checkIn, reconciled.checkOut);
    this.memoryCacheByKey[cacheKey] = reconciled;

    if (!this.client) return;

    const row = mapParityResultToCacheRow(reconciled);
    const { error } = await this.client
      .from('parity_cache')
      .upsert(row, { onConflict: 'cache_key' });

    if (error) {
      this.handleSupabaseError(error, 'menyimpan cache parity ke Supabase');
    } else {
      this.clearSupabaseError();
    }
  }
}

export const parityStore = new ParityDatabaseStore({
  supabaseUrl: process.env.SUPABASE_URL,
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY,
});
