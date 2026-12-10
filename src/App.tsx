import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DisparityScreenshotsModal,
  type DisparitySlotItem,
} from './components/DisparityScreenshotsModal.tsx';
import { InspectorDrawer } from './components/InspectorDrawer.tsx';
import { ManageHotelsModal, type EditHotelPayload } from './components/ManageHotelsModal.tsx';
import { ParityMatrixTable, type ParityFilter } from './components/ParityMatrixTable.tsx';
import { SummaryStrip } from './components/SummaryStrip.tsx';
import { SupabaseStatusBanner } from './components/SupabaseStatusBanner.tsx';
import { TopBar } from './components/TopBar.tsx';
import {
  WorkspaceToolbar,
  type WaveSyncProgress,
} from './components/WorkspaceToolbar.tsx';
import type {
  ColumnFilterState,
  DashboardSnapshotResponse,
  DatePresetKey,
  EntityResolveProgress,
  EntityResolveStatus,
  HotelParityResult,
  HotelPortfolioItem,
  HotelScreenshotResult,
  MatrixSortState,
  PageSizeOption,
  StorageStatus,
  SyncEngineStatus,
  SyncScope,
} from './types/parity.ts';
import {
  applyColumnFilters,
  DEFAULT_COLUMN_FILTERS,
  DEFAULT_MATRIX_SORT,
  extractAvailableCompetitorOtas,
  sortMatrixHotels,
} from './utils/matrixSortFilter.ts';
import {
  addDaysToIsoDate,
  addSelectedDate,
  buildSelectedDateWindows,
  buildWaveSyncTasks,
  compute429BackoffMs,
  computeCityCounts,
  computeParitySummary,
  computeRandomJitterMs,
  detectDatePreset,
  filterHotelsPortfolio,
  getHotelEntityId,
  getJakartaDateString,
  getPresetCheckIns,
  isValidIsoDate,
  makeResultKey,
  paginateList,
  prunePastResults,
  pruneSelectedDatesForRollover,
  reconcileParityResult,
  removeSelectedDate,
  type HorizonWindow,
  type SyncTask,
} from './utils/parity.ts';
import {
  buildCsvTemplateSample,
  buildExcelTemplateWorkbookBuffer,
  downloadBinaryFile,
  downloadTextFile,
  exportHotelsToCsv,
  exportHotelsToJson,
  parseCsvHotels,
  parseExcelHotelsFromBuffer,
  parseJsonHotels,
} from './utils/portfolioIo.ts';
import type { DisparityReportEntry } from './utils/report.ts';

const MAX_CLIENT_CONCURRENCY = 2;
const MAX_429_QUEUE_RETRIES = 3;
const TAB_SYNC_THROTTLE_MS = 10000;
const FAILED_ENTITY_IDS_STORAGE_KEY = 'tiket_parity_failed_entity_ids_v1';

function loadFailedEntityIds(): Set<string> {
  try {
    const raw = window.localStorage.getItem(FAILED_ENTITY_IDS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? new Set(parsed.filter((item): item is string => typeof item === 'string' && Boolean(item)))
      : new Set();
  } catch {
    return new Set();
  }
}

export default function App() {
  const [wibToday, setWibToday] = useState<string>(() => getJakartaDateString());
  const [selectedCheckIns, setSelectedCheckIns] = useState<string[]>(() =>
    getPresetCheckIns('key_dates', getJakartaDateString())
  );
  const activeWindows = useMemo(
    () => buildSelectedDateWindows(selectedCheckIns, wibToday),
    [selectedCheckIns, wibToday]
  );
  const activePreset = useMemo(
    () => detectDatePreset(selectedCheckIns, wibToday),
    [selectedCheckIns, wibToday]
  );

  const [focusedCheckIn, setFocusedCheckIn] = useState<string>(() => getJakartaDateString());
  const focusedWindow = useMemo(
    () => activeWindows.find((w) => w.checkIn === focusedCheckIn) ?? activeWindows[0],
    [activeWindows, focusedCheckIn]
  );
  const checkIn = focusedWindow.checkIn;
  const checkOut = focusedWindow.checkOut;

  const [hotels, setHotels] = useState<HotelPortfolioItem[]>([]);
  const [resultsByKey, setResultsByKey] = useState<Record<string, HotelParityResult>>({});
  const [storageStatus, setStorageStatus] = useState<StorageStatus | null>(null);
  const [isLoadingDatabase, setIsLoadingDatabase] = useState<boolean>(true);

  // Sync Engine State (100% Manual Selective Sync Live)
  const [syncScope, setSyncScope] = useState<SyncScope>('page');
  const [forceRefreshSync, setForceRefreshSync] = useState<boolean>(false);
  const [syncStatus, setSyncStatus] = useState<SyncEngineStatus>('idle');
  const [syncProgress, setSyncProgress] = useState<WaveSyncProgress | null>(null);
  const [syncingKeys, setSyncingKeys] = useState<Record<string, boolean>>({});
  const [portfolioFeedback, setPortfolioFeedback] = useState<string | null>(null);

  // Filters, Column Sort & Pagination State
  const [activeFilter, setActiveFilter] = useState<ParityFilter>('ALL');
  const [selectedCity, setSelectedCity] = useState<string>('ALL');
  const [onlyDisparityHotels, setOnlyDisparityHotels] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [matrixSortState, setMatrixSortState] = useState<MatrixSortState>(DEFAULT_MATRIX_SORT);
  const [columnFilters, setColumnFilters] = useState<ColumnFilterState>(DEFAULT_COLUMN_FILTERS);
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

  // Manual Batch Auto-Resolve Entity ID State (Opsi A)
  const [failedEntityHotelIds, setFailedEntityHotelIds] = useState<Set<string>>(() =>
    loadFailedEntityIds()
  );
  const [entityResolveStatus, setEntityResolveStatus] = useState<EntityResolveStatus>('idle');
  const [entityResolveProgress, setEntityResolveProgress] =
    useState<EntityResolveProgress | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        FAILED_ENTITY_IDS_STORAGE_KEY,
        JSON.stringify(Array.from(failedEntityHotelIds))
      );
    } catch {
      // Ignore storage write quota failures
    }
  }, [failedEntityHotelIds]);

  const resolvedEntityIdsRef = useRef<Record<string, string>>({});
  useEffect(() => {
    const nextIds: Record<string, string> = {};
    const unlockedWithId: string[] = [];
    for (const h of hotels) {
      const entityId = getHotelEntityId(h);
      if (entityId) {
        nextIds[h.id] = entityId;
        unlockedWithId.push(h.id);
      }
    }
    resolvedEntityIdsRef.current = nextIds;

    if (unlockedWithId.length > 0) {
      setFailedEntityHotelIds((prev) => {
        let changed = false;
        const copy = new Set(prev);
        for (const id of unlockedWithId) {
          if (copy.delete(id)) changed = true;
        }
        return changed ? copy : prev;
      });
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
      for (const h of activeWindows) {
        const res = resultsByKey[makeResultKey(hotel.id, h.checkIn, h.checkOut)];
        if (res?.status === 'DISPARITY') {
          set.add(hotel.id);
          break;
        }
      }
    }
    return set;
  }, [activeWindows, hotels, resultsByHotelId, resultsByKey]);

  const cityCounts = useMemo(() => computeCityCounts(hotels), [hotels]);

  const cityHotels = useMemo(() => {
    if (selectedCity === 'ALL') return hotels;
    const lower = selectedCity.trim().toLowerCase();
    return hotels.filter((h) => h.city.trim().toLowerCase() === lower);
  }, [hotels, selectedCity]);

  // Prune date-specific column filter/sort when active date windows change
  useEffect(() => {
    const activeSet = new Set(activeWindows.map((w) => w.checkIn));
    setColumnFilters((prev) => {
      if (prev.disparityCheckIns.length === 0) return prev;
      const nextDates = prev.disparityCheckIns.filter((d) => activeSet.has(d));
      return nextDates.length === prev.disparityCheckIns.length
        ? prev
        : { ...prev, disparityCheckIns: nextDates };
    });
    setMatrixSortState((prev) => {
      if (
        (prev.field === 'date_gap_desc' || prev.field === 'date_tiket_asc') &&
        prev.checkIn &&
        !activeSet.has(prev.checkIn)
      ) {
        return DEFAULT_MATRIX_SORT;
      }
      return prev;
    });
  }, [activeWindows]);

  const availableCompetitorOtas = useMemo(
    () => extractAvailableCompetitorOtas(hotels, resultsByHotelId),
    [hotels, resultsByHotelId]
  );

  const filteredHotels = useMemo(() => {
    const baseFiltered = filterHotelsPortfolio({
      hotels,
      resultsByHotelId,
      anyHorizonDisparityHotelIds,
      activeStatusFilter: activeFilter,
      selectedCity,
      searchQuery,
      onlyDisparityToggle: onlyDisparityHotels,
    });
    const columnFiltered = applyColumnFilters({
      hotels: baseFiltered,
      resultsByHotelId,
      resultsByKey,
      columnFilters,
    });
    return sortMatrixHotels({
      hotels: columnFiltered,
      resultsByHotelId,
      resultsByKey,
      sortState: matrixSortState,
    });
  }, [
    activeFilter,
    anyHorizonDisparityHotelIds,
    columnFilters,
    hotels,
    matrixSortState,
    onlyDisparityHotels,
    resultsByHotelId,
    resultsByKey,
    searchQuery,
    selectedCity,
  ]);

  const pagination = useMemo(
    () => paginateList(filteredHotels, currentPage, pageSize),
    [filteredHotels, currentPage, pageSize]
  );

  useEffect(() => {
    if (pagination.currentPage !== currentPage) {
      setCurrentPage(pagination.currentPage);
    }
  }, [pagination.currentPage, currentPage]);

  const syncTargetHotels = useMemo(() => {
    if (syncScope === 'page') return pagination.pageItems;
    if (syncScope === 'city') return cityHotels;
    return filteredHotels;
  }, [cityHotels, filteredHotels, pagination.pageItems, syncScope]);

  const syncPlanPreview = useMemo(
    () =>
      buildWaveSyncTasks({
        hotels: syncTargetHotels,
        horizons: activeWindows,
        activeCheckIn: checkIn,
        activeCheckOut: checkOut,
        resultsByKey,
        forceRefresh: forceRefreshSync,
      }),
    [activeWindows, checkIn, checkOut, forceRefreshSync, resultsByKey, syncTargetHotels]
  );

  const estimatedTotalSlots = syncTargetHotels.length * activeWindows.length;
  const estimatedPendingSlots = syncPlanPreview.tasks.length;
  const estimatedSkippedFresh = syncPlanPreview.skippedFreshCount;

  const handleStartWaveSync = useCallback(() => {
    if (syncStatusRef.current !== 'idle' || syncTargetHotels.length === 0 || activeWindows.length === 0) {
      return;
    }
    void runWaveSyncQueue(
      syncPlanPreview.tasks,
      syncPlanPreview.skippedFreshCount,
      forceRefreshSync
    );
  }, [
    activeWindows.length,
    forceRefreshSync,
    runWaveSyncQueue,
    syncPlanPreview.skippedFreshCount,
    syncPlanPreview.tasks,
    syncTargetHotels.length,
  ]);

  const handleSyncSingleHotelAllHorizons = useCallback(
    async (hotel: HotelPortfolioItem) => {
      if (syncStatusRef.current !== 'idle' || activeWindows.length === 0) return;
      const { tasks, skippedFreshCount } = buildWaveSyncTasks({
        hotels: [hotel],
        horizons: activeWindows,
        activeCheckIn: checkIn,
        activeCheckOut: checkOut,
        resultsByKey,
        forceRefresh: forceRefreshSync,
      });
      if (tasks.length === 0) {
        // Explicit row Sync click when all active dates already have fresh cache refreshes focused date
        await syncHotelForDates(hotel, checkIn, checkOut, true);
        return;
      }
      await runWaveSyncQueue(tasks, skippedFreshCount, forceRefreshSync);
    },
    [
      activeWindows,
      checkIn,
      checkOut,
      forceRefreshSync,
      resultsByKey,
      runWaveSyncQueue,
      syncHotelForDates,
    ]
  );

  // Automatic 00:00 WIB (Asia/Jakarta) midnight rollover watcher (NEVER triggers Google Hotels scrape)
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
      setSelectedCheckIns((prev) => pruneSelectedDatesForRollover(prev, latestWibToday));
      setFocusedCheckIn((prev) => (prev < latestWibToday ? nextCheckIn : prev));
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
      const lowerName = file.name.toLowerCase();
      const isExcel = lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls');
      let rows;
      let formatLabel: 'Excel' | 'JSON' | 'CSV' = 'CSV';

      if (isExcel) {
        const buffer = await file.arrayBuffer();
        rows = parseExcelHotelsFromBuffer(buffer);
        formatLabel = 'Excel';
      } else {
        const text = await file.text();
        const isJson =
          lowerName.endsWith('.json') ||
          text.trimStart().startsWith('[') ||
          text.trimStart().startsWith('{');
        rows = isJson ? parseJsonHotels(text) : parseCsvHotels(text);
        formatLabel = isJson ? 'JSON' : 'CSV';
      }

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
        `Impor ${formatLabel} selesai: ${data.addedCount ?? 0} hotel baru ditambahkan, ${
          data.skippedCount ?? 0
        } duplikat dilewati (Total: ${nextHotels.length} hotel).`
      );
    } catch (err) {
      setPortfolioFeedback(
        err instanceof Error ? err.message : 'Gagal mengimpor file Excel/CSV/JSON portofolio.'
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

  const handleDownloadExcelTemplate = useCallback(() => {
    const bytes = buildExcelTemplateWorkbookBuffer();
    downloadBinaryFile(
      bytes,
      'template-import-hotel.xlsx',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
  }, []);

  const clearHotelClientCaches = useCallback((hotelId: string) => {
    setResultsByKey((prev) => {
      let changed = false;
      const next: Record<string, HotelParityResult> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (v.hotelId === hotelId) {
          changed = true;
        } else {
          next[k] = v;
        }
      }
      return changed ? next : prev;
    });
    setScreenshotsByKey((prev) => {
      let changed = false;
      const next: Record<string, HotelScreenshotResult> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (v.hotelId === hotelId) {
          changed = true;
        } else {
          next[k] = v;
        }
      }
      return changed ? next : prev;
    });
    setScreenshotErrorByKey((prev) => {
      const prefix = `${hotelId}::`;
      let changed = false;
      const next: Record<string, string> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (k.startsWith(prefix)) {
          changed = true;
        } else {
          next[k] = v;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  const handleEditHotel = useCallback(
    async (
      hotelId: string,
      payload: EditHotelPayload
    ): Promise<{ ok: boolean; error?: string; cacheCleared?: boolean }> => {
      try {
        const res = await fetch(`/api/hotels/${encodeURIComponent(hotelId)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: payload.name,
            city: payload.city,
            entityId: payload.entityId,
            whatsappNumber: payload.whatsappNumber,
          }),
        });
        const data = (await res.json()) as {
          hotel?: HotelPortfolioItem | null;
          cacheCleared?: boolean;
          cacheClearedCount?: number;
          storageStatus?: StorageStatus;
          error?: string;
        };
        if (!res.ok || !data.hotel) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }

        const updatedHotel = data.hotel;
        setHotels((prev) => prev.map((h) => (h.id === hotelId ? updatedHotel : h)));

        const nextEntityId = getHotelEntityId(updatedHotel);
        if (nextEntityId) {
          resolvedEntityIdsRef.current[hotelId] = nextEntityId;
        } else {
          delete resolvedEntityIdsRef.current[hotelId];
        }

        setFailedEntityHotelIds((prev) => {
          if (!prev.has(hotelId)) return prev;
          const copy = new Set(prev);
          copy.delete(hotelId);
          return copy;
        });

        if (data.storageStatus) {
          setStorageStatus(data.storageStatus);
        }

        if (data.cacheCleared) {
          clearHotelClientCaches(hotelId);
          setPortfolioFeedback(
            `Data "${updatedHotel.name}" diperbarui & ${
              data.cacheClearedCount ?? 0
            } cache harga lama otomatis dibersihkan karena Entity ID berubah.`
          );
        } else {
          setPortfolioFeedback(`Detail "${updatedHotel.name}" berhasil disimpan.`);
        }

        return { ok: true, cacheCleared: Boolean(data.cacheCleared) };
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Gagal memperbarui detail hotel di database.';
        return { ok: false, error: message };
      }
    },
    [clearHotelClientCaches]
  );

  // Manual Batch Auto-Resolve Entity ID Queue (Opsi A — Zero Auto-Scrape on Load)
  const resolveRunIdRef = useRef(0);
  const resolvePausedRef = useRef(false);
  const resolvePauseWaitersRef = useRef<Array<() => void>>([]);
  const resolveCooldownUntilRef = useRef(0);
  const entityResolveStatusRef = useRef<EntityResolveStatus>(entityResolveStatus);
  entityResolveStatusRef.current = entityResolveStatus;

  const releaseResolvePauseWaiters = useCallback(() => {
    const waiters = resolvePauseWaitersRef.current.splice(0);
    waiters.forEach((resolve) => resolve());
  }, []);

  const waitResolvePauseOrCooldown = useCallback(async (runId: number): Promise<boolean> => {
    while (resolveRunIdRef.current === runId) {
      if (resolvePausedRef.current) {
        await new Promise<void>((resolve) => {
          resolvePauseWaitersRef.current.push(resolve);
        });
        continue;
      }
      const now = Date.now();
      if (resolveCooldownUntilRef.current > now) {
        const waitMs = Math.min(1000, resolveCooldownUntilRef.current - now);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      return true;
    }
    return false;
  }, []);

  const unresolvedHotels = useMemo(
    () => hotels.filter((h) => !getHotelEntityId(h)),
    [hotels]
  );

  const handleStartBatchEntityResolve = useCallback(() => {
    if (
      entityResolveStatusRef.current !== 'idle' ||
      syncStatusRef.current !== 'idle' ||
      unresolvedHotels.length === 0
    ) {
      return;
    }

    const targets = unresolvedHotels.map((hotel) => ({ hotel, retry429: 0 }));
    const runId = ++resolveRunIdRef.current;
    resolvePausedRef.current = false;
    resolveCooldownUntilRef.current = 0;
    setEntityResolveStatus('running');

    const total = targets.length;
    let completed = 0;
    let resolvedCount = 0;
    let failedCount = 0;
    const startedAt = Date.now();

    const updateProgress = (
      currentHotelName?: string,
      cooldownSecondsRemaining: number | null = null
    ) => {
      if (resolveRunIdRef.current !== runId) return;
      const elapsedSec = (Date.now() - startedAt) / 1000;
      const etaSeconds =
        completed >= 1 && total > completed && elapsedSec > 0
          ? Math.max(1, ((total - completed) * elapsedSec) / completed)
          : null;
      setEntityResolveProgress({
        completed,
        total,
        resolvedCount,
        failedCount,
        currentHotelName,
        etaSeconds,
        cooldownSecondsRemaining,
      });
    };

    updateProgress(targets[0]?.hotel.name);

    void (async () => {
      const workerCount = Math.min(MAX_CLIENT_CONCURRENCY, targets.length);
      const worker = async (workerIdx: number) => {
        if (workerIdx > 0) {
          await new Promise((r) => setTimeout(r, 850));
        }

        while (resolveRunIdRef.current === runId) {
          const canContinue = await waitResolvePauseOrCooldown(runId);
          if (!canContinue) break;

          const item = targets.shift();
          if (!item) break;

          updateProgress(item.hotel.name);

          let outcome: {
            resolved: boolean;
            entityId: string | null;
            rateLimited: boolean;
            hotel?: HotelPortfolioItem | null;
            storageStatus?: StorageStatus;
          } = {
            resolved: false,
            entityId: null,
            rateLimited: false,
          };

          try {
            const res = await fetch('/api/hotels/resolve-entity', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                hotelId: item.hotel.id,
                hotelName: item.hotel.name,
                city: item.hotel.city,
              }),
            });
            const data = (await res.json()) as {
              resolved?: boolean;
              entityId?: string | null;
              rateLimited?: boolean;
              hotel?: HotelPortfolioItem | null;
              storageStatus?: StorageStatus;
            };
            outcome = {
              resolved: Boolean(data.resolved && data.entityId),
              entityId: data.entityId ?? null,
              rateLimited: res.status === 429 || Boolean(data.rateLimited),
              hotel: data.hotel,
              storageStatus: data.storageStatus,
            };
          } catch {
            outcome = { resolved: false, entityId: null, rateLimited: false };
          }

          if (resolveRunIdRef.current !== runId) break;

          if (outcome.rateLimited && item.retry429 < MAX_429_QUEUE_RETRIES) {
            const backoffMs = compute429BackoffMs(item.retry429, 5000, 30000);
            item.retry429 += 1;
            targets.push(item);

            const until = Date.now() + backoffMs;
            if (until > resolveCooldownUntilRef.current) {
              resolveCooldownUntilRef.current = until;
            }
            if (!resolvePausedRef.current) {
              setEntityResolveStatus('cooldown');
            }
            while (
              resolveRunIdRef.current === runId &&
              Date.now() < resolveCooldownUntilRef.current &&
              !resolvePausedRef.current
            ) {
              const remSec = Math.max(
                1,
                Math.ceil((resolveCooldownUntilRef.current - Date.now()) / 1000)
              );
              updateProgress(item.hotel.name, remSec);
              await new Promise((r) => setTimeout(r, 500));
            }
            if (resolveRunIdRef.current === runId && !resolvePausedRef.current) {
              setEntityResolveStatus('running');
            }
            continue;
          }

          if (outcome.storageStatus) {
            setStorageStatus(outcome.storageStatus);
          }

          if (outcome.resolved && outcome.entityId) {
            resolvedCount++;
            const newId = outcome.entityId;
            resolvedEntityIdsRef.current[item.hotel.id] = newId;
            setHotels((prev) =>
              prev.map((h) =>
                h.id === item.hotel.id
                  ? outcome.hotel ?? { ...h, entityId: newId, propertyToken: undefined }
                  : h
              )
            );
            setFailedEntityHotelIds((prev) => {
              if (!prev.has(item.hotel.id)) return prev;
              const copy = new Set(prev);
              copy.delete(item.hotel.id);
              return copy;
            });
          } else {
            failedCount++;
            setFailedEntityHotelIds((prev) => {
              if (prev.has(item.hotel.id)) return prev;
              const copy = new Set(prev);
              copy.add(item.hotel.id);
              return copy;
            });
          }

          completed++;
          const next = targets[0];
          updateProgress(next?.hotel.name, null);

          if (targets.length > 0 && resolveRunIdRef.current === runId) {
            const jitterEnd = Date.now() + computeRandomJitterMs(1500, 3000);
            while (
              targets.length > 0 &&
              resolveRunIdRef.current === runId &&
              Date.now() < jitterEnd
            ) {
              await new Promise((r) => setTimeout(r, Math.min(250, Math.max(0, jitterEnd - Date.now()))));
            }
          }
        }
      };

      await Promise.all(Array.from({ length: workerCount }, (_, idx) => worker(idx)));

      if (resolveRunIdRef.current === runId) {
        setEntityResolveStatus('idle');
        setEntityResolveProgress(null);
        setPortfolioFeedback(
          `Auto-Resolve Entity ID selesai: ${resolvedCount} hotel terkunci${
            failedCount > 0 ? `, ${failedCount} hotel ditandai Perlu Cek ID` : ''
          }.`
        );
      }
    })();
  }, [unresolvedHotels, waitResolvePauseOrCooldown]);

  const handlePauseEntityResolve = useCallback(() => {
    if (entityResolveStatusRef.current === 'idle') return;
    resolvePausedRef.current = true;
    setEntityResolveStatus('paused');
  }, []);

  const handleResumeEntityResolve = useCallback(() => {
    if (entityResolveStatusRef.current !== 'paused') return;
    resolvePausedRef.current = false;
    setEntityResolveStatus(resolveCooldownUntilRef.current > Date.now() ? 'cooldown' : 'running');
    releaseResolvePauseWaiters();
  }, [releaseResolvePauseWaiters]);

  const handleCancelEntityResolve = useCallback(() => {
    resolveRunIdRef.current += 1;
    resolvePausedRef.current = false;
    resolveCooldownUntilRef.current = 0;
    releaseResolvePauseWaiters();
    setEntityResolveStatus('idle');
    setEntityResolveProgress(null);
  }, [releaseResolvePauseWaiters]);

  const handleDeleteHotel = async (hotelId: string) => {
    setHotels((prev) => prev.filter((h) => h.id !== hotelId));
    clearHotelClientCaches(hotelId);
    setFailedEntityHotelIds((prev) => {
      if (!prev.has(hotelId)) return prev;
      const copy = new Set(prev);
      copy.delete(hotelId);
      return copy;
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

  // Dynamic Date Selection Handlers (100% cache-only, ZERO auto-scrape)
  const handleApplyPreset = useCallback(
    (preset: Exclude<DatePresetKey, 'custom'>) => {
      const nextDates = getPresetCheckIns(preset, wibToday);
      setSelectedCheckIns(nextDates);
      setFocusedCheckIn((prev) => (nextDates.includes(prev) ? prev : nextDates[0]));
    },
    [wibToday]
  );

  const handleAddCustomDate = useCallback(
    (candidateIso: string) => {
      if (!isValidIsoDate(candidateIso) || candidateIso < wibToday) return;
      setSelectedCheckIns((prev) => addSelectedDate(prev, candidateIso, wibToday));
      setFocusedCheckIn(candidateIso);
    },
    [wibToday]
  );

  const handleRemoveDateChip = useCallback((targetIso: string) => {
    setSelectedCheckIns((prev) => removeSelectedDate(prev, targetIso));
  }, []);

  const handleFocusWindow = useCallback((horizon: HorizonWindow) => {
    setFocusedCheckIn(horizon.checkIn);
  }, []);

  const handleInspectHorizonCell = useCallback(
    (hotel: HotelPortfolioItem, horizon: HorizonWindow) => {
      setFocusedCheckIn(horizon.checkIn);
      setInspectorTarget({
        hotelId: hotel.id,
        checkIn: horizon.checkIn,
        checkOut: horizon.checkOut,
      });
    },
    []
  );

  const syncingHotelIds = useMemo(() => {
    const map: Record<string, boolean> = {};
    for (const hotel of pagination.pageItems) {
      const activeSyncing = syncingKeys[makeResultKey(hotel.id, checkIn, checkOut)];
      const windowSyncing = activeWindows.some(
        (h) => syncingKeys[makeResultKey(hotel.id, h.checkIn, h.checkOut)]
      );
      if (activeSyncing || windowSyncing) {
        map[hotel.id] = true;
      }
    }
    return map;
  }, [activeWindows, checkIn, checkOut, pagination.pageItems, syncingKeys]);

  const summary = useMemo(
    () => computeParitySummary(hotels, resultsByHotelId),
    [hotels, resultsByHotelId]
  );

  const selectedHotel = useMemo(
    () => (inspectorTarget ? hotels.find((h) => h.id === inspectorTarget.hotelId) ?? null : null),
    [hotels, inspectorTarget]
  );

  const activeDateDisparities = useMemo<DisparitySlotItem[]>(() => {
    const matchedWindow = activeWindows.find(
      (h) => h.checkIn === checkIn && h.checkOut === checkOut
    );
    const items: DisparitySlotItem[] = [];
    for (const hotel of hotels) {
      const res = resultsByHotelId[hotel.id];
      if (res?.status === 'DISPARITY') {
        items.push({
          key: makeResultKey(hotel.id, res.checkIn, res.checkOut),
          hotel,
          result: res,
          horizonLabel: matchedWindow?.label,
        });
      }
    }
    return items;
  }, [activeWindows, checkIn, checkOut, hotels, resultsByHotelId]);

  const allHorizonDisparities = useMemo<DisparitySlotItem[]>(() => {
    const items: DisparitySlotItem[] = [];
    for (const hotel of hotels) {
      for (const h of activeWindows) {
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
  }, [activeWindows, hotels, resultsByKey]);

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

  // Panel Detail Disparity Scope: strictly aligned to the active selected dates in the table
  const selectedHotelDisparities = useMemo<DisparityReportEntry[]>(() => {
    if (!selectedHotel) return [];
    const entries: DisparityReportEntry[] = [];
    for (const h of activeWindows) {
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
  }, [activeWindows, resultsByKey, screenshotsByKey, selectedHotel]);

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
          activePreset={activePreset}
          activeWindows={activeWindows}
          focusedCheckIn={checkIn}
          focusedCheckOut={checkOut}
          onApplyPreset={handleApplyPreset}
          onAddCustomDate={handleAddCustomDate}
          onRemoveDateChip={handleRemoveDateChip}
          onFocusWindow={handleFocusWindow}
          syncScope={syncScope}
          onChangeSyncScope={setSyncScope}
          forceRefreshSync={forceRefreshSync}
          onToggleForceRefreshSync={setForceRefreshSync}
          syncStatus={syncStatus}
          syncProgress={syncProgress}
          onStartWaveSync={handleStartWaveSync}
          onPauseSync={handlePauseSync}
          onResumeSync={handleResumeSync}
          onCancelSync={handleCancelSync}
          selectedCity={selectedCity}
          pageHotelCount={pagination.pageItems.length}
          cityHotelCount={cityHotels.length}
          filteredHotelCount={filteredHotels.length}
          hotelCount={hotels.length}
          estimatedTargetHotels={syncTargetHotels.length}
          estimatedTotalSlots={estimatedTotalSlots}
          estimatedPendingSlots={estimatedPendingSlots}
          estimatedSkippedFresh={estimatedSkippedFresh}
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
          unresolvedHotelCount={unresolvedHotels.length}
          entityResolveStatus={entityResolveStatus}
          entityResolveProgress={entityResolveProgress}
          onStartBatchEntityResolve={handleStartBatchEntityResolve}
          onPauseEntityResolve={handlePauseEntityResolve}
          onResumeEntityResolve={handleResumeEntityResolve}
          onCancelEntityResolve={handleCancelEntityResolve}
        />

        <SummaryStrip summary={summary} />

        <ParityMatrixTable
          hotels={hotels}
          filteredHotels={filteredHotels}
          paginatedHotels={pagination.pageItems}
          horizons={activeWindows}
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
          sortState={matrixSortState}
          columnFilters={columnFilters}
          availableCompetitorOtas={availableCompetitorOtas}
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
          onChangeSort={(nextSort) => {
            setMatrixSortState(nextSort);
            setCurrentPage(1);
          }}
          onChangeColumnFilters={(updater) => {
            setColumnFilters((prev) => updater(prev));
            setCurrentPage(1);
          }}
          onResetColumnFiltersAndSort={() => {
            setColumnFilters(DEFAULT_COLUMN_FILTERS);
            setMatrixSortState(DEFAULT_MATRIX_SORT);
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
          onSelectHorizonDate={handleFocusWindow}
          onInspectHorizonCell={handleInspectHorizonCell}
          onOpenManageHotels={() => setIsManageModalOpen(true)}
          disparityScreenshotCount={activeDateDisparities.length}
          onOpenDisparityScreenshots={() => setIsDisparityScreenshotsOpen(true)}
        />
      </main>

      <footer className="max-w-[1480px] w-full mx-auto px-4 sm:px-6 py-4 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80">
        <span>Tiket.com Account Management · Hotel Rate Parity Dashboard (Pasar Indonesia · IDR)</span>
        <span>Pilih tanggal di atas lalu klik Sync Live untuk menarik tarif · Klik sel untuk detail OTA &amp; laporan.</span>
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
          setFocusedCheckIn(nextCheckIn);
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
        failedEntityHotelIds={failedEntityHotelIds}
        entityResolveStatus={entityResolveStatus}
        entityResolveProgress={entityResolveProgress}
        onStartBatchEntityResolve={handleStartBatchEntityResolve}
        onPauseEntityResolve={handlePauseEntityResolve}
        onResumeEntityResolve={handleResumeEntityResolve}
        onCancelEntityResolve={handleCancelEntityResolve}
        onClose={() => setIsManageModalOpen(false)}
        onAddHotels={handleAddHotels}
        onEditHotel={handleEditHotel}
        onDeleteHotel={handleDeleteHotel}
        onResetDefaults={handleResetDefaults}
        onImportPortfolioFile={handleImportPortfolioFile}
        onExportCsv={handleExportCsv}
        onExportJson={handleExportJson}
        onDownloadCsvTemplate={handleDownloadCsvTemplate}
        onDownloadExcelTemplate={handleDownloadExcelTemplate}
      />
    </div>
  );
}
