import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DisparityScreenshotsModal,
  type DisparitySlotItem,
} from './components/DisparityScreenshotsModal.tsx';
import { InspectorDrawer } from './components/InspectorDrawer.tsx';
import { ManageHotelsModal } from './components/ManageHotelsModal.tsx';
import { ParityMatrixTable, type ParityFilter } from './components/ParityMatrixTable.tsx';
import { SummaryStrip } from './components/SummaryStrip.tsx';
import { SupabaseStatusBanner } from './components/SupabaseStatusBanner.tsx';
import { TopBar } from './components/TopBar.tsx';
import {
  WorkspaceToolbar,
  type WaveSyncProgress,
} from './components/WorkspaceToolbar.tsx';
import type {
  DashboardSnapshotResponse,
  HotelParityResult,
  HotelPortfolioItem,
  HotelScreenshotResult,
  PageSizeOption,
  StorageStatus,
  SyncEngineStatus,
  SyncScope,
} from './types/parity.ts';
import {
  addDaysToIsoDate,
  buildWaveSyncTasks,
  compute429BackoffMs,
  computeCityCounts,
  computeParitySummary,
  computeRandomJitterMs,
  filterHotelsPortfolio,
  getHorizonWindows,
  getHotelEntityId,
  getJakartaDateString,
  isValidIsoDate,
  makeResultKey,
  paginateList,
  prunePastResults,
  reconcileParityResult,
  type HorizonWindow,
  type SyncTask,
} from './utils/parity.ts';
import {
  buildCsvTemplateSample,
  downloadTextFile,
  exportHotelsToCsv,
  exportHotelsToJson,
  parseCsvHotels,
  parseJsonHotels,
} from './utils/portfolioIo.ts';
import type { DisparityReportEntry } from './utils/report.ts';

const MAX_CLIENT_CONCURRENCY = 2;
const MAX_429_QUEUE_RETRIES = 3;
const TAB_SYNC_THROTTLE_MS = 10000;

export default function App() {
  const [wibToday, setWibToday] = useState<string>(() => getJakartaDateString());
  const horizons = useMemo(() => getHorizonWindows(wibToday), [wibToday]);

  const [hotels, setHotels] = useState<HotelPortfolioItem[]>([]);
  const [resultsByKey, setResultsByKey] = useState<Record<string, HotelParityResult>>({});
  const [storageStatus, setStorageStatus] = useState<StorageStatus | null>(null);
  const [isLoadingDatabase, setIsLoadingDatabase] = useState<boolean>(true);
  const [checkIn, setCheckIn] = useState<string>(() => getJakartaDateString());
  const [checkOut, setCheckOut] = useState<string>(() =>
    addDaysToIsoDate(getJakartaDateString(), 1)
  );

  // Sync Engine State (1-Klik Wave Sync)
  const [syncScope, setSyncScope] = useState<SyncScope>('page');
  const [syncStatus, setSyncStatus] = useState<SyncEngineStatus>('idle');
  const [syncProgress, setSyncProgress] = useState<WaveSyncProgress | null>(null);
  const [syncingKeys, setSyncingKeys] = useState<Record<string, boolean>>({});
  const [portfolioFeedback, setPortfolioFeedback] = useState<string | null>(null);

  // Filters & Pagination State
  const [activeFilter, setActiveFilter] = useState<ParityFilter>('ALL');
  const [selectedCity, setSelectedCity] = useState<string>('ALL');
  const [onlyDisparityHotels, setOnlyDisparityHotels] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [pageSize, setPageSize] = useState<PageSizeOption>(25);
  const [currentPage, setCurrentPage] = useState<number>(1);

  // Modals & Inspector State
  const [inspectorTarget, setInspectorTarget] = useState<{
    hotelId: string;
    checkIn: string;
    checkOut: string;
  } | null>(null);
  const [isManageModalOpen, setIsManageModalOpen] = useState(false);
  const [isDisparityScreenshotsOpen, setIsDisparityScreenshotsOpen] = useState(false);
  const [screenshotsByKey, setScreenshotsByKey] = useState<Record<string, HotelScreenshotResult>>({});
  const [capturingScreenshotKeys, setCapturingScreenshotKeys] = useState<Record<string, boolean>>({});
  const [screenshotErrorByKey, setScreenshotErrorByKey] = useState<Record<string, string>>({});

  const dateError = useMemo(() => {
    if (!isValidIsoDate(checkIn) || !isValidIsoDate(checkOut)) {
      return 'Format tanggal tidak valid.';
    }
    if (checkOut <= checkIn) {
      return 'Tanggal Check-out harus minimal 1 hari setelah Check-in.';
    }
    return null;
  }, [checkIn, checkOut]);

  const resolvedEntityIdsRef = useRef<Record<string, string>>({});
  useEffect(() => {
    for (const h of hotels) {
      const entityId = getHotelEntityId(h);
      if (entityId) {
        resolvedEntityIdsRef.current[h.id] = entityId;
      }
    }
  }, [hotels]);

  const lastDbFetchAtRef = useRef<number>(0);

  const loadSnapshotFromServer = useCallback(async (showFeedback = false) => {
    setIsLoadingDatabase(true);
    try {
      const res = await fetch('/api/hotels');
      const data = (await res.json()) as DashboardSnapshotResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }

      lastDbFetchAtRef.current = Date.now();
      const loadedHotels = Array.isArray(data.hotels) ? data.hotels : [];
      const rawMap = data.resultsByKey && typeof data.resultsByKey === 'object' ? data.resultsByKey : {};
      const reconciledMap: Record<string, HotelParityResult> = {};
      for (const [k, v] of Object.entries(rawMap)) {
        if (v && typeof v === 'object') {
          reconciledMap[k] = reconcileParityResult(v);
        }
      }

      setHotels(loadedHotels);
      setResultsByKey(prunePastResults(reconciledMap, data.wibToday || getJakartaDateString()));
      if (data.storageStatus) {
        setStorageStatus(data.storageStatus);
      }

      if (showFeedback) {
        setPortfolioFeedback(
          `Data dimuat ulang dari ${
            data.storageStatus?.ready ? 'Supabase' : 'server'
          }: ${loadedHotels.length} hotel & ${Object.keys(reconciledMap).length} slot cache.`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memuat data dari server.';
      if (showFeedback) {
        setPortfolioFeedback(msg);
      }
    } finally {
      setIsLoadingDatabase(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshotFromServer(false);
  }, [loadSnapshotFromServer]);

  const syncHotelForDates = useCallback(
    async (
      hotel: HotelPortfolioItem,
      targetCheckIn: string,
      targetCheckOut: string,
      forceRefresh = false
    ): Promise<HotelParityResult | null> => {
      if (
        !isValidIsoDate(targetCheckIn) ||
        !isValidIsoDate(targetCheckOut) ||
        targetCheckOut <= targetCheckIn
      ) {
        return null;
      }

      const key = makeResultKey(hotel.id, targetCheckIn, targetCheckOut);
      const latestEntityId = resolvedEntityIdsRef.current[hotel.id] ?? getHotelEntityId(hotel);
      setSyncingKeys((prev) => ({ ...prev, [key]: true }));
      try {
        const res = await fetch('/api/hotels/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            hotelId: hotel.id,
            hotelName: hotel.name,
            city: hotel.city,
            checkIn: targetCheckIn,
            checkOut: targetCheckOut,
            entityId: latestEntityId,
            forceRefresh,
          }),
        });

        const rawData = (await res.json()) as HotelParityResult & { error?: string };
        if (res.status === 429) {
          const rateLimitedResult = reconcileParityResult({
            ...rawData,
            hotelId: hotel.id,
            hotelName: hotel.name,
            city: hotel.city,
            checkIn: targetCheckIn,
            checkOut: targetCheckOut,
            source: 'error',
            rateLimited: true,
            error:
              rawData.error ||
              'Google Hotels membatasi permintaan sementara (HTTP 429).',
          });
          setResultsByKey((prev) => ({ ...prev, [key]: rateLimitedResult }));
          return rateLimitedResult;
        }

        if (!res.ok) {
          throw new Error(rawData.error || `HTTP ${res.status}`);
        }

        const data = reconcileParityResult(rawData);
        setResultsByKey((prev) => ({ ...prev, [key]: data }));
        const returnedEntityId = data.entityId ?? data.propertyToken;
        if (returnedEntityId) {
          resolvedEntityIdsRef.current[hotel.id] = returnedEntityId;
          if (returnedEntityId !== getHotelEntityId(hotel)) {
            setHotels((prev) =>
              prev.map((h) =>
                h.id === hotel.id
                  ? { ...h, entityId: returnedEntityId, propertyToken: undefined }
                  : h
              )
            );
          }
        }
        return data;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Gagal menghubungi server';
        const errorResult: HotelParityResult = {
          hotelId: hotel.id,
          hotelName: hotel.name,
          city: hotel.city,
          checkIn: targetCheckIn,
          checkOut: targetCheckOut,
          ...(latestEntityId ? { entityId: latestEntityId } : {}),
          googleHotelsUrl: latestEntityId
            ? `https://www.google.com/travel/hotels/entity/${encodeURIComponent(
                latestEntityId
              )}/prices?hl=id&gl=id&curr=IDR`
            : `https://www.google.com/travel/search?${new URLSearchParams({
                q: `${hotel.name} ${hotel.city}`.trim(),
                gl: 'id',
                hl: 'id',
                curr: 'IDR',
              }).toString()}`,
          rates: [],
          tiketPrice: null,
          cheapestCompetitor: null,
          gapAmount: null,
          gapPercent: null,
          status: 'SOLD_OUT',
          source: 'error',
          cached: false,
          fetchedAt: new Date().toISOString(),
          error: message,
        };
        setResultsByKey((prev) => ({ ...prev, [key]: errorResult }));
        return errorResult;
      } finally {
        setSyncingKeys((prev) => ({ ...prev, [key]: false }));
      }
    },
    []
  );

  const captureHotelScreenshot = useCallback(
    async (
      hotel: HotelPortfolioItem,
      targetCheckIn: string,
      targetCheckOut: string,
      forceRefresh = false
    ): Promise<HotelScreenshotResult | null> => {
      if (
        !isValidIsoDate(targetCheckIn) ||
        !isValidIsoDate(targetCheckOut) ||
        targetCheckOut <= targetCheckIn
      ) {
        return null;
      }

      const key = makeResultKey(hotel.id, targetCheckIn, targetCheckOut);
      const latestEntityId = resolvedEntityIdsRef.current[hotel.id] ?? getHotelEntityId(hotel);
      setCapturingScreenshotKeys((prev) => ({ ...prev, [key]: true }));
      setScreenshotErrorByKey((prev) => {
        if (!prev[key]) return prev;
        const copy = { ...prev };
        delete copy[key];
        return copy;
      });

      try {
        const res = await fetch('/api/hotels/screenshot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            hotelId: hotel.id,
            hotelName: hotel.name,
            city: hotel.city,
            checkIn: targetCheckIn,
            checkOut: targetCheckOut,
            entityId: latestEntityId,
            forceRefresh,
          }),
        });

        const data = (await res.json()) as HotelScreenshotResult & { error?: string };
        if (!res.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }

        setScreenshotsByKey((prev) => ({ ...prev, [key]: data }));
        const returnedEntityId = data.entityId ?? data.propertyToken;
        if (returnedEntityId) {
          resolvedEntityIdsRef.current[hotel.id] = returnedEntityId;
          if (returnedEntityId !== getHotelEntityId(hotel)) {
            setHotels((prev) =>
              prev.map((h) =>
                h.id === hotel.id
                  ? { ...h, entityId: returnedEntityId, propertyToken: undefined }
                  : h
              )
            );
          }
        }
        return data;
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Gagal mengambil screenshot Google Hotels.';
        setScreenshotErrorByKey((prev) => ({ ...prev, [key]: message }));
        return null;
      } finally {
        setCapturingScreenshotKeys((prev) => ({ ...prev, [key]: false }));
      }
    },
    []
  );

  // Wave Sync Controller Refs (Pause / Resume / Cancel / Cool-down)
  const syncRunIdRef = useRef(0);
  const isPausedRef = useRef(false);
  const pauseWaitersRef = useRef<Array<() => void>>([]);
  const cooldownUntilRef = useRef(0);
  const syncStatusRef = useRef<SyncEngineStatus>(syncStatus);
  syncStatusRef.current = syncStatus;

  const releasePauseWaiters = useCallback(() => {
    const waiters = pauseWaitersRef.current.splice(0);
    waiters.forEach((resolve) => resolve());
  }, []);

  const waitWhilePausedOrCooldown = useCallback(
    async (runId: number): Promise<boolean> => {
      while (syncRunIdRef.current === runId) {
        if (isPausedRef.current) {
          await new Promise<void>((resolve) => {
            pauseWaitersRef.current.push(resolve);
          });
          continue;
        }
        const now = Date.now();
        if (cooldownUntilRef.current > now) {
          const waitMs = Math.min(1000, cooldownUntilRef.current - now);
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }
        return true;
      }
      return false;
    },
    []
  );

  const runWaveSyncQueue = useCallback(
    async (tasks: SyncTask[], skippedFresh: number, forceRefresh = false) => {
      if (tasks.length === 0) {
        setPortfolioFeedback(
          skippedFresh > 0
            ? `Semua ${skippedFresh} slot sudah memiliki cache segar (Tiered Cache 2j/6j/18j).`
            : 'Tidak ada slot yang perlu disinkronkan.'
        );
        return;
      }

      const runId = ++syncRunIdRef.current;
      isPausedRef.current = false;
      cooldownUntilRef.current = 0;
      setPortfolioFeedback(null);
      setSyncStatus('running');

      const wave1Queue = tasks.filter((t) => t.wave === 1).map((t) => ({ ...t, retry429: 0 }));
      const wave2Queue = tasks.filter((t) => t.wave === 2).map((t) => ({ ...t, retry429: 0 }));
      const total = tasks.length;
      let completed = 0;
      const startedAt = Date.now();

      const updateProgress = (
        activeWave: 1 | 2,
        currentHotelName?: string,
        cooldownSecondsRemaining: number | null = null
      ) => {
        if (syncRunIdRef.current !== runId) return;
        const elapsedSec = (Date.now() - startedAt) / 1000;
        const etaSeconds =
          completed >= 2 && elapsedSec > 0
            ? Math.max(1, ((total - completed) * elapsedSec) / completed)
            : null;
        setSyncProgress({
          completed,
          total,
          skippedFresh,
          activeWave,
          currentHotelName,
          etaSeconds,
          cooldownSecondsRemaining,
        });
      };

      updateProgress(wave1Queue.length > 0 ? 1 : 2, `${tasks[0].hotel.name} (${tasks[0].label})`);

      const runQueuePhase = async (
        queue: Array<SyncTask & { retry429: number }>,
        waveNumber: 1 | 2
      ) => {
        if (queue.length === 0) return;
        const workerCount = Math.min(MAX_CLIENT_CONCURRENCY, queue.length);

        const worker = async (workerIdx: number) => {
          if (workerIdx > 0) {
            await new Promise((r) => setTimeout(r, 850));
          }

          while (syncRunIdRef.current === runId) {
            const canContinue = await waitWhilePausedOrCooldown(runId);
            if (!canContinue) break;

            const item = queue.shift();
            if (!item) break;

            updateProgress(waveNumber, `${item.hotel.name} (${item.label})`);
            const res = await syncHotelForDates(
              item.hotel,
              item.checkIn,
              item.checkOut,
              forceRefresh
            );

            if (syncRunIdRef.current !== runId) break;

            if (res?.rateLimited && item.retry429 < MAX_429_QUEUE_RETRIES) {
              const backoffMs = compute429BackoffMs(item.retry429, 5000, 30000);
              item.retry429 += 1;
              queue.push(item);

              const until = Date.now() + backoffMs;
              if (until > cooldownUntilRef.current) {
                cooldownUntilRef.current = until;
              }
              if (!isPausedRef.current) {
                setSyncStatus('cooldown');
              }
              updateProgress(
                waveNumber,
                `${item.hotel.name} (${item.label})`,
                Math.ceil(backoffMs / 1000)
              );

              while (
                syncRunIdRef.current === runId &&
                Date.now() < cooldownUntilRef.current &&
                !isPausedRef.current
              ) {
                const remSec = Math.max(
                  1,
                  Math.ceil((cooldownUntilRef.current - Date.now()) / 1000)
                );
                updateProgress(waveNumber, `${item.hotel.name} (${item.label})`, remSec);
                await new Promise((r) => setTimeout(r, 500));
              }

              if (syncRunIdRef.current === runId && !isPausedRef.current) {
                setSyncStatus('running');
              }
              continue;
            }

            completed++;
            const next = queue[0];
            updateProgress(
              waveNumber,
              next ? `${next.hotel.name} (${next.label})` : undefined,
              null
            );

            if (queue.length > 0 && syncRunIdRef.current === runId) {
              const jitterMs = computeRandomJitterMs(1500, 3000);
              await new Promise((r) => setTimeout(r, jitterMs));
            }
          }
        };

        await Promise.all(Array.from({ length: workerCount }, (_, idx) => worker(idx)));
      };

      // Wave 1 (H0-H+6) MUST complete for all target hotels before Wave 2 (H+7-H+30)
      await runQueuePhase(wave1Queue, 1);
      if (syncRunIdRef.current === runId && wave2Queue.length > 0) {
        await runQueuePhase(wave2Queue, 2);
      }

      if (syncRunIdRef.current === runId) {
        setSyncStatus('idle');
        setSyncProgress(null);
      }
    },
    [syncHotelForDates, waitWhilePausedOrCooldown]
  );

  const handlePauseSync = useCallback(() => {
    if (syncStatusRef.current === 'idle') return;
    isPausedRef.current = true;
    setSyncStatus('paused');
  }, []);

  const handleResumeSync = useCallback(() => {
    if (syncStatusRef.current !== 'paused') return;
    isPausedRef.current = false;
    setSyncStatus(cooldownUntilRef.current > Date.now() ? 'cooldown' : 'running');
    releasePauseWaiters();
  }, [releasePauseWaiters]);

  const handleCancelSync = useCallback(() => {
    syncRunIdRef.current += 1;
    isPausedRef.current = false;
    cooldownUntilRef.current = 0;
    releasePauseWaiters();
    setSyncStatus('idle');
    setSyncProgress(null);
  }, [releasePauseWaiters]);

  // Derived Parity Maps, City Filter & Pagination
  const resultsByHotelId = useMemo(() => {
    const map: Record<string, HotelParityResult> = {};
    for (const hotel of hotels) {
      const res = resultsByKey[makeResultKey(hotel.id, checkIn, checkOut)];
      if (res) map[hotel.id] = res;
    }
    return map;
  }, [checkIn, checkOut, hotels, resultsByKey]);

  const anyHorizonDisparityHotelIds = useMemo(() => {
    const set = new Set<string>();
    for (const hotel of hotels) {
      const activeRes = resultsByHotelId[hotel.id];
      if (activeRes?.status === 'DISPARITY') {
        set.add(hotel.id);
        continue;
      }
      for (const h of horizons) {
        const res = resultsByKey[makeResultKey(hotel.id, h.checkIn, h.checkOut)];
        if (res?.status === 'DISPARITY') {
          set.add(hotel.id);
          break;
        }
      }
    }
    return set;
  }, [horizons, hotels, resultsByHotelId, resultsByKey]);

  const cityCounts = useMemo(() => computeCityCounts(hotels), [hotels]);

  const cityHotels = useMemo(() => {
    if (selectedCity === 'ALL') return hotels;
    const lower = selectedCity.trim().toLowerCase();
    return hotels.filter((h) => h.city.trim().toLowerCase() === lower);
  }, [hotels, selectedCity]);

  const filteredHotels = useMemo(
    () =>
      filterHotelsPortfolio({
        hotels,
        resultsByHotelId,
        anyHorizonDisparityHotelIds,
        activeStatusFilter: activeFilter,
        selectedCity,
        searchQuery,
        onlyDisparityToggle: onlyDisparityHotels,
      }),
    [
      activeFilter,
      anyHorizonDisparityHotelIds,
      hotels,
      onlyDisparityHotels,
      resultsByHotelId,
      searchQuery,
      selectedCity,
    ]
  );

  const pagination = useMemo(
    () => paginateList(filteredHotels, currentPage, pageSize),
    [filteredHotels, currentPage, pageSize]
  );

  useEffect(() => {
    if (pagination.currentPage !== currentPage) {
      setCurrentPage(pagination.currentPage);
    }
  }, [pagination.currentPage, currentPage]);

  const handleStartWaveSync = useCallback(() => {
    if (syncStatusRef.current !== 'idle' || hotels.length === 0 || dateError) return;
    const targetHotels =
      syncScope === 'page'
        ? pagination.pageItems
        : syncScope === 'city'
        ? cityHotels
        : hotels;
    if (targetHotels.length === 0) return;

    const { tasks, skippedFreshCount } = buildWaveSyncTasks({
      hotels: targetHotels,
      horizons,
      activeCheckIn: checkIn,
      activeCheckOut: checkOut,
      resultsByKey,
      forceRefresh: false,
    });

    void runWaveSyncQueue(tasks, skippedFreshCount, false);
  }, [
    checkIn,
    checkOut,
    cityHotels,
    dateError,
    horizons,
    hotels,
    pagination.pageItems,
    resultsByKey,
    runWaveSyncQueue,
    syncScope,
  ]);

  const handleSyncSingleHotelAllHorizons = useCallback(
    async (hotel: HotelPortfolioItem) => {
      if (dateError || syncStatusRef.current !== 'idle') return;
      const { tasks, skippedFreshCount } = buildWaveSyncTasks({
        hotels: [hotel],
        horizons,
        activeCheckIn: checkIn,
        activeCheckOut: checkOut,
        resultsByKey,
        forceRefresh: false,
      });
      if (tasks.length === 0) {
        // Force refresh H0 if everything was cached
        await syncHotelForDates(hotel, checkIn, checkOut, true);
        return;
      }
      await runWaveSyncQueue(tasks, skippedFreshCount, false);
    },
    [checkIn, checkOut, dateError, horizons, resultsByKey, runWaveSyncQueue, syncHotelForDates]
  );

  // Automatic 00:00 WIB (Asia/Jakarta) midnight rollover watcher
  const wibTodayRef = useRef(wibToday);
  wibTodayRef.current = wibToday;
  const inspectorTargetRef = useRef(inspectorTarget);
  inspectorTargetRef.current = inspectorTarget;

  useEffect(() => {
    const checkRollover = () => {
      const latestWibToday = getJakartaDateString();
      if (latestWibToday === wibTodayRef.current) return;

      wibTodayRef.current = latestWibToday;
      const nextCheckIn = latestWibToday;
      const nextCheckOut = addDaysToIsoDate(latestWibToday, 1);

      setWibToday(latestWibToday);
      setCheckIn(nextCheckIn);
      setCheckOut(nextCheckOut);
      setResultsByKey((prev) => prunePastResults(prev, latestWibToday));

      if (inspectorTargetRef.current && inspectorTargetRef.current.checkIn < latestWibToday) {
        setInspectorTarget({
          hotelId: inspectorTargetRef.current.hotelId,
          checkIn: nextCheckIn,
          checkOut: nextCheckOut,
        });
      }

      void fetch('/api/hotels/rollover-cleanup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wibToday: latestWibToday }),
      }).catch(() => {});
    };

    const intervalId = window.setInterval(checkRollover, 15000);
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        checkRollover();
        const elapsed = Date.now() - lastDbFetchAtRef.current;
        if (syncStatusRef.current === 'idle' && elapsed >= TAB_SYNC_THROTTLE_MS) {
          void loadSnapshotFromServer(false);
        }
      }
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [loadSnapshotFromServer]);

  // Portfolio Management + CSV / JSON Import & Export (Persisted to Supabase API)
  const handleAddHotels = async (
    items: Array<{ name: string; city: string; entityId?: string }>
  ) => {
    try {
      const res = await fetch('/api/hotels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hotels: items }),
      });
      const data = (await res.json()) as {
        hotels?: HotelPortfolioItem[];
        addedCount?: number;
        updatedCount?: number;
        storageStatus?: StorageStatus;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }

      if (Array.isArray(data.hotels)) {
        setHotels(data.hotels);
      }
      if (data.storageStatus) {
        setStorageStatus(data.storageStatus);
      }
      const addedCount = data.addedCount ?? 0;
      const updatedCount = data.updatedCount ?? 0;
      if (addedCount === 0 && updatedCount === 0) {
        setPortfolioFeedback('Semua hotel tersebut sudah ada di portofolio.');
      } else {
        setPortfolioFeedback(
          `Portofolio diperbarui: ${addedCount} hotel ditambahkan, ${updatedCount} diperbarui.`
        );
      }
    } catch (err) {
      setPortfolioFeedback(
        err instanceof Error ? err.message : 'Gagal menambahkan hotel ke database.'
      );
    }
  };

  const handleImportPortfolioFile = useCallback(async (file: File) => {
    try {
      const text = await file.text();
      const isJson =
        file.name.toLowerCase().endsWith('.json') ||
        text.trimStart().startsWith('[') ||
        text.trimStart().startsWith('{');
      const rows = isJson ? parseJsonHotels(text) : parseCsvHotels(text);
      if (rows.length === 0) {
        setPortfolioFeedback('Tidak ada baris hotel valid yang ditemukan dalam file.');
        return;
      }

      const res = await fetch('/api/hotels/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hotels: rows }),
      });
      const data = (await res.json()) as {
        hotels?: HotelPortfolioItem[];
        addedCount?: number;
        updatedCount?: number;
        skippedCount?: number;
        storageStatus?: StorageStatus;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }

      const nextHotels = Array.isArray(data.hotels) ? data.hotels : [];
      setHotels(nextHotels);
      if (data.storageStatus) {
        setStorageStatus(data.storageStatus);
      }
      setCurrentPage(1);
      setPortfolioFeedback(
        `Impor ${isJson ? 'JSON' : 'CSV'} selesai: ${data.addedCount ?? 0} hotel baru, ${
          data.updatedCount ?? 0
        } entityId diperbarui, ${data.skippedCount ?? 0} duplikat dilewati (Total: ${
          nextHotels.length
        } hotel).`
      );
    } catch (err) {
      setPortfolioFeedback(
        err instanceof Error ? err.message : 'Gagal mengimpor file CSV/JSON portofolio.'
      );
    }
  }, []);

  const handleExportCsv = useCallback(() => {
    const csv = `\uFEFF${exportHotelsToCsv(hotels)}`;
    downloadTextFile(csv, `daftar-hotel-parity-${wibToday}.csv`, 'text/csv;charset=utf-8');
    setPortfolioFeedback(`Berhasil mengekspor ${hotels.length} hotel ke CSV.`);
  }, [hotels, wibToday]);

  const handleExportJson = useCallback(() => {
    const json = exportHotelsToJson(hotels);
    downloadTextFile(json, `daftar-hotel-parity-${wibToday}.json`, 'application/json');
    setPortfolioFeedback(`Berhasil mengekspor ${hotels.length} hotel ke JSON.`);
  }, [hotels, wibToday]);

  const handleDownloadCsvTemplate = useCallback(() => {
    const sample = `\uFEFF${buildCsvTemplateSample()}`;
    downloadTextFile(sample, 'template-import-hotel.csv', 'text/csv;charset=utf-8');
  }, []);

  const handleDeleteHotel = async (hotelId: string) => {
    setHotels((prev) => prev.filter((h) => h.id !== hotelId));
    setResultsByKey((prev) => {
      const next: Record<string, HotelParityResult> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (v.hotelId !== hotelId) next[k] = v;
      }
      return next;
    });
    if (inspectorTarget?.hotelId === hotelId) {
      setInspectorTarget(null);
    }

    try {
      const res = await fetch(`/api/hotels/${encodeURIComponent(hotelId)}`, {
        method: 'DELETE',
      });
      const data = (await res.json()) as { storageStatus?: StorageStatus };
      if (data.storageStatus) {
        setStorageStatus(data.storageStatus);
      }
    } catch {
      // Ignore background delete failure; next reload re-syncs DB
    }
  };

  const handleResetDefaults = async () => {
    try {
      const res = await fetch('/api/hotels/reset-defaults', { method: 'POST' });
      const data = (await res.json()) as {
        hotels?: HotelPortfolioItem[];
        storageStatus?: StorageStatus;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      if (Array.isArray(data.hotels)) {
        setHotels(data.hotels);
      }
      if (data.storageStatus) {
        setStorageStatus(data.storageStatus);
      }
      setSelectedCity('ALL');
      setCurrentPage(1);
      setPortfolioFeedback('Portofolio dipulihkan ke 3 hotel default Bogor.');
    } catch (err) {
      setPortfolioFeedback(
        err instanceof Error ? err.message : 'Gagal memulihkan daftar default.'
      );
    }
  };

  const handleUpdateWhatsapp = (hotelId: string, whatsappNumber: string) => {
    setHotels((prev) =>
      prev.map((h) => (h.id === hotelId ? { ...h, whatsappNumber } : h))
    );
    void fetch(`/api/hotels/${encodeURIComponent(hotelId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ whatsappNumber }),
    }).catch(() => {});
  };

  const handleChangeCheckIn = (nextCheckIn: string) => {
    setCheckIn(nextCheckIn);
    if (isValidIsoDate(nextCheckIn) && nextCheckIn >= checkOut) {
      setCheckOut(addDaysToIsoDate(nextCheckIn, 1));
    }
  };

  const handleSelectHorizon = (horizon: HorizonWindow) => {
    setCheckIn(horizon.checkIn);
    setCheckOut(horizon.checkOut);
  };

  const handleInspectHorizonCell = (hotel: HotelPortfolioItem, horizon: HorizonWindow) => {
    setCheckIn(horizon.checkIn);
    setCheckOut(horizon.checkOut);
    setInspectorTarget({
      hotelId: hotel.id,
      checkIn: horizon.checkIn,
      checkOut: horizon.checkOut,
    });
    const key = makeResultKey(hotel.id, horizon.checkIn, horizon.checkOut);
    if (!resultsByKey[key] && !syncingKeys[key]) {
      void syncHotelForDates(hotel, horizon.checkIn, horizon.checkOut, false);
    }
  };

  const syncingHotelIds = useMemo(() => {
    const map: Record<string, boolean> = {};
    for (const hotel of pagination.pageItems) {
      const activeSyncing = syncingKeys[makeResultKey(hotel.id, checkIn, checkOut)];
      const horizonSyncing = horizons.some(
        (h) => syncingKeys[makeResultKey(hotel.id, h.checkIn, h.checkOut)]
      );
      if (activeSyncing || horizonSyncing) {
        map[hotel.id] = true;
      }
    }
    return map;
  }, [checkIn, checkOut, horizons, pagination.pageItems, syncingKeys]);

  const summary = useMemo(
    () => computeParitySummary(hotels, resultsByHotelId),
    [hotels, resultsByHotelId]
  );

  const selectedHotel = useMemo(
    () => (inspectorTarget ? hotels.find((h) => h.id === inspectorTarget.hotelId) ?? null : null),
    [hotels, inspectorTarget]
  );

  const activeDateDisparities = useMemo<DisparitySlotItem[]>(() => {
    const matchedHorizon = horizons.find((h) => h.checkIn === checkIn && h.checkOut === checkOut);
    const items: DisparitySlotItem[] = [];
    for (const hotel of hotels) {
      const res = resultsByHotelId[hotel.id];
      if (res?.status === 'DISPARITY') {
        items.push({
          key: makeResultKey(hotel.id, res.checkIn, res.checkOut),
          hotel,
          result: res,
          horizonLabel: matchedHorizon?.label,
        });
      }
    }
    return items;
  }, [checkIn, checkOut, horizons, hotels, resultsByHotelId]);

  const allHorizonDisparities = useMemo<DisparitySlotItem[]>(() => {
    const items: DisparitySlotItem[] = [];
    for (const hotel of hotels) {
      for (const h of horizons) {
        const key = makeResultKey(hotel.id, h.checkIn, h.checkOut);
        const res = resultsByKey[key];
        if (res?.status === 'DISPARITY') {
          items.push({
            key,
            hotel,
            result: res,
            horizonLabel: h.label,
          });
        }
      }
    }
    return items;
  }, [horizons, hotels, resultsByKey]);

  const selectedResultKey =
    inspectorTarget && selectedHotel
      ? makeResultKey(selectedHotel.id, inspectorTarget.checkIn, inspectorTarget.checkOut)
      : null;

  const selectedResult = selectedResultKey ? resultsByKey[selectedResultKey] ?? null : null;
  const selectedScreenshot = selectedResultKey ? screenshotsByKey[selectedResultKey] ?? null : null;
  const isSelectedHotelSyncing = selectedResultKey ? Boolean(syncingKeys[selectedResultKey]) : false;
  const isSelectedScreenshotCapturing = selectedResultKey
    ? Boolean(capturingScreenshotKeys[selectedResultKey])
    : false;
  const selectedScreenshotError = selectedResultKey
    ? screenshotErrorByKey[selectedResultKey] ?? null
    : null;

  const selectedHotelDisparities = useMemo<DisparityReportEntry[]>(() => {
    if (!selectedHotel) return [];
    const entries: DisparityReportEntry[] = [];
    for (const h of horizons) {
      const key = makeResultKey(selectedHotel.id, h.checkIn, h.checkOut);
      const res = resultsByKey[key];
      if (res?.status === 'DISPARITY') {
        entries.push({
          horizonLabel: h.label,
          result: res,
          screenshot: screenshotsByKey[key] ?? null,
        });
      }
    }
    return entries;
  }, [horizons, resultsByKey, screenshotsByKey, selectedHotel]);

  // Strict 1-by-1 sequential on-demand screenshot capture for Panel Detail
  const handleCaptureMissingDisparityScreenshots = useCallback(
    async (hotel: HotelPortfolioItem, entries: DisparityReportEntry[]) => {
      const missing = entries.filter(
        (e) => !screenshotsByKey[makeResultKey(hotel.id, e.result.checkIn, e.result.checkOut)]
      );
      const targets = missing.length > 0 ? missing : entries;
      const forceRefresh = missing.length === 0;
      for (const next of targets) {
        await captureHotelScreenshot(
          hotel,
          next.result.checkIn,
          next.result.checkOut,
          forceRefresh
        );
      }
    },
    [captureHotelScreenshot, screenshotsByKey]
  );

  return (
    <div id="top" className="min-h-screen flex flex-col bg-[#F8FAFC] text-slate-900">
      <TopBar
        hotelCount={hotels.length}
        onOpenManageHotels={() => setIsManageModalOpen(true)}
        onSelectFilter={(filter) => {
          setActiveFilter(filter);
          setCurrentPage(1);
          document.getElementById('matrix-parity')?.scrollIntoView({ behavior: 'smooth' });
        }}
      />

      <main className="flex-1 w-full max-w-[1480px] mx-auto px-4 sm:px-6 py-6 space-y-5">
        <SupabaseStatusBanner
          storageStatus={storageStatus}
          isReloading={isLoadingDatabase}
          onReload={() => {
            void loadSnapshotFromServer(true);
          }}
        />

        <WorkspaceToolbar
          wibToday={wibToday}
          checkIn={checkIn}
          checkOut={checkOut}
          horizons={horizons}
          onSelectHorizon={handleSelectHorizon}
          onChangeCheckIn={handleChangeCheckIn}
          onChangeCheckOut={setCheckOut}
          syncScope={syncScope}
          onChangeSyncScope={setSyncScope}
          syncStatus={syncStatus}
          syncProgress={syncProgress}
          onStartWaveSync={handleStartWaveSync}
          onPauseSync={handlePauseSync}
          onResumeSync={handleResumeSync}
          onCancelSync={handleCancelSync}
          selectedCity={selectedCity}
          pageHotelCount={pagination.pageItems.length}
          cityHotelCount={cityHotels.length}
          hotelCount={hotels.length}
          dateError={dateError}
          onImportPortfolioFile={(file) => {
            void handleImportPortfolioFile(file);
          }}
          onExportCsv={handleExportCsv}
          onExportJson={handleExportJson}
          onReloadData={() => {
            void loadSnapshotFromServer(true);
          }}
          isReloadingData={isLoadingDatabase}
          portfolioFeedback={portfolioFeedback}
        />

        <SummaryStrip summary={summary} />

        <ParityMatrixTable
          hotels={hotels}
          filteredHotels={filteredHotels}
          paginatedHotels={pagination.pageItems}
          horizons={horizons}
          activeCheckIn={checkIn}
          activeCheckOut={checkOut}
          resultsByHotelId={resultsByHotelId}
          resultsByKey={resultsByKey}
          syncingHotelIds={syncingHotelIds}
          syncingKeys={syncingKeys}
          selectedHotelId={inspectorTarget?.hotelId ?? null}
          activeFilter={activeFilter}
          selectedCity={selectedCity}
          cityCounts={cityCounts}
          onlyDisparityHotels={onlyDisparityHotels}
          disparityHotelsCount={anyHorizonDisparityHotelIds.size}
          searchQuery={searchQuery}
          currentPage={pagination.currentPage}
          totalPages={pagination.totalPages}
          pageSize={pageSize}
          startIndex={pagination.startIndex}
          endIndex={pagination.endIndex}
          onChangeFilter={(f) => {
            setActiveFilter(f);
            setCurrentPage(1);
          }}
          onChangeCity={(city) => {
            setSelectedCity(city);
            setCurrentPage(1);
          }}
          onToggleOnlyDisparity={() => {
            setOnlyDisparityHotels((prev) => !prev);
            setCurrentPage(1);
          }}
          onChangeSearch={(q) => {
            setSearchQuery(q);
            setCurrentPage(1);
          }}
          onChangePage={setCurrentPage}
          onChangePageSize={(size) => {
            setPageSize(size);
            setCurrentPage(1);
          }}
          onSelectHotel={(id) =>
            setInspectorTarget({ hotelId: id, checkIn, checkOut })
          }
          onSyncHotel={(hotel) => {
            void handleSyncSingleHotelAllHorizons(hotel);
          }}
          onSelectHorizonDate={handleSelectHorizon}
          onInspectHorizonCell={handleInspectHorizonCell}
          onOpenManageHotels={() => setIsManageModalOpen(true)}
          disparityScreenshotCount={activeDateDisparities.length}
          onOpenDisparityScreenshots={() => setIsDisparityScreenshotsOpen(true)}
        />
      </main>

      <footer className="max-w-[1480px] w-full mx-auto px-4 sm:px-6 py-4 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80">
        <span>Tiket.com Account Management · Hotel Rate Parity Dashboard (Pasar Indonesia · IDR)</span>
        <span>Klik baris hotel atau sel horizon (H0–H+30) untuk detail OTA, Force Refresh, & laporan Email / WhatsApp.</span>
      </footer>

      <InspectorDrawer
        hotel={selectedHotel}
        result={selectedResult}
        screenshot={selectedScreenshot}
        isCapturingScreenshot={isSelectedScreenshotCapturing}
        screenshotError={selectedScreenshotError}
        checkIn={inspectorTarget?.checkIn ?? checkIn}
        checkOut={inspectorTarget?.checkOut ?? checkOut}
        isSyncing={isSelectedHotelSyncing}
        disparityEntries={selectedHotelDisparities}
        screenshotsByKey={screenshotsByKey}
        capturingKeys={capturingScreenshotKeys}
        onClose={() => setInspectorTarget(null)}
        onSyncHotel={(hotel) => {
          void syncHotelForDates(
            hotel,
            inspectorTarget?.checkIn ?? checkIn,
            inspectorTarget?.checkOut ?? checkOut,
            true
          );
        }}
        onCaptureScreenshot={(hotel, forceRefresh) => {
          void captureHotelScreenshot(
            hotel,
            inspectorTarget?.checkIn ?? checkIn,
            inspectorTarget?.checkOut ?? checkOut,
            forceRefresh
          );
        }}
        onCaptureMissingDisparityScreenshots={handleCaptureMissingDisparityScreenshots}
        onSelectDisparityDate={(nextCheckIn, nextCheckOut) => {
          if (!selectedHotel) return;
          setCheckIn(nextCheckIn);
          setCheckOut(nextCheckOut);
          setInspectorTarget({
            hotelId: selectedHotel.id,
            checkIn: nextCheckIn,
            checkOut: nextCheckOut,
          });
        }}
        onUpdateWhatsapp={handleUpdateWhatsapp}
      />

      <DisparityScreenshotsModal
        isOpen={isDisparityScreenshotsOpen}
        activeCheckIn={checkIn}
        activeCheckOut={checkOut}
        activeDateDisparities={activeDateDisparities}
        allHorizonDisparities={allHorizonDisparities}
        screenshotsByKey={screenshotsByKey}
        capturingKeys={capturingScreenshotKeys}
        errorByKey={screenshotErrorByKey}
        onClose={() => setIsDisparityScreenshotsOpen(false)}
        onCaptureScreenshot={captureHotelScreenshot}
      />

      <ManageHotelsModal
        isOpen={isManageModalOpen}
        hotels={hotels}
        onClose={() => setIsManageModalOpen(false)}
        onAddHotels={handleAddHotels}
        onDeleteHotel={handleDeleteHotel}
        onResetDefaults={handleResetDefaults}
        onImportPortfolioFile={handleImportPortfolioFile}
        onExportCsv={handleExportCsv}
        onExportJson={handleExportJson}
        onDownloadCsvTemplate={handleDownloadCsvTemplate}
      />
    </div>
  );
}
