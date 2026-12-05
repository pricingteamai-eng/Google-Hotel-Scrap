import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DisparityScreenshotsModal,
  type DisparitySlotItem,
} from './components/DisparityScreenshotsModal.tsx';
import { InspectorDrawer } from './components/InspectorDrawer.tsx';
import { ManageHotelsModal } from './components/ManageHotelsModal.tsx';
import { ParityMatrixTable, type ParityFilter } from './components/ParityMatrixTable.tsx';
import { SummaryStrip } from './components/SummaryStrip.tsx';
import { TopBar } from './components/TopBar.tsx';
import { WorkspaceToolbar, type AutoSyncIntervalSeconds } from './components/WorkspaceToolbar.tsx';
import type {
  HotelParityResult,
  HotelPortfolioItem,
  HotelScreenshotResult,
} from './types/parity.ts';
import {
  addDaysToIsoDate,
  buildSyncTasks,
  computeParitySummary,
  DEFAULT_HOTELS,
  getHorizonWindows,
  getJakartaDateString,
  isValidIsoDate,
  makeResultKey,
  prunePastResults,
  reconcileParityResult,
  type HorizonWindow,
  type SyncTask,
} from './utils/parity.ts';
import type { DisparityReportEntry } from './utils/report.ts';

const STORAGE_HOTELS_KEY = 'tiket_parity_hotels_v1';
const STORAGE_RESULTS_KEY = 'tiket_parity_results_v2';
const LEGACY_RESULTS_KEY = 'tiket_parity_results_v1';

function loadStoredHotels(): HotelPortfolioItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_HOTELS_KEY);
    if (!raw) return DEFAULT_HOTELS;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_HOTELS;
}

function loadStoredResultsByKey(minCheckInIso: string): Record<string, HotelParityResult> {
  try {
    const raw = localStorage.getItem(STORAGE_RESULTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, HotelParityResult>;
      if (parsed && typeof parsed === 'object') {
        const reconciled: Record<string, HotelParityResult> = {};
        for (const [k, res] of Object.entries(parsed)) {
          if (res && typeof res === 'object') {
            reconciled[k] = reconcileParityResult(res);
          }
        }
        return prunePastResults(reconciled, minCheckInIso);
      }
    }
    const legacyRaw = localStorage.getItem(LEGACY_RESULTS_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as Record<string, HotelParityResult>;
      if (legacy && typeof legacy === 'object') {
        const migrated: Record<string, HotelParityResult> = {};
        for (const res of Object.values(legacy)) {
          if (res?.hotelId && res?.checkIn && res?.checkOut) {
            migrated[makeResultKey(res.hotelId, res.checkIn, res.checkOut)] = reconcileParityResult(res);
          }
        }
        return prunePastResults(migrated, minCheckInIso);
      }
    }
  } catch {
    // Ignore storage errors
  }
  return {};
}

export default function App() {
  const [wibToday, setWibToday] = useState<string>(() => getJakartaDateString());
  const horizons = useMemo(() => getHorizonWindows(wibToday), [wibToday]);

  const [hotels, setHotels] = useState<HotelPortfolioItem[]>(loadStoredHotels);
  const [resultsByKey, setResultsByKey] = useState<Record<string, HotelParityResult>>(() =>
    loadStoredResultsByKey(getJakartaDateString())
  );
  const [checkIn, setCheckIn] = useState<string>(() => getJakartaDateString());
  const [checkOut, setCheckOut] = useState<string>(() =>
    addDaysToIsoDate(getJakartaDateString(), 1)
  );
  const [autoSyncSeconds, setAutoSyncSeconds] = useState<AutoSyncIntervalSeconds>(10);
  const [nextAutoSyncSeconds, setNextAutoSyncSeconds] = useState<number | null>(10);

  const [syncingKeys, setSyncingKeys] = useState<Record<string, boolean>>({});
  const [isSyncingAll, setIsSyncingAll] = useState(false);
  const [syncProgress, setSyncProgress] = useState<{
    completed: number;
    total: number;
    currentHotelName?: string;
  } | null>(null);

  const [activeFilter, setActiveFilter] = useState<ParityFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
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

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_HOTELS_KEY, JSON.stringify(hotels));
    } catch {
      // Ignore quota errors
    }
  }, [hotels]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_RESULTS_KEY, JSON.stringify(resultsByKey));
    } catch {
      // Ignore quota errors
    }
  }, [resultsByKey]);

  const resolvedTokensRef = useRef<Record<string, string>>({});
  useEffect(() => {
    for (const h of hotels) {
      if (h.propertyToken) {
        resolvedTokensRef.current[h.id] = h.propertyToken;
      }
    }
  }, [hotels]);

  const syncHotelForDates = useCallback(
    async (
      hotel: HotelPortfolioItem,
      targetCheckIn: string,
      targetCheckOut: string,
      forceRefresh = false
    ): Promise<HotelParityResult | null> => {
      if (!isValidIsoDate(targetCheckIn) || !isValidIsoDate(targetCheckOut) || targetCheckOut <= targetCheckIn) {
        return null;
      }

      const key = makeResultKey(hotel.id, targetCheckIn, targetCheckOut);
      const latestToken = resolvedTokensRef.current[hotel.id] ?? hotel.propertyToken;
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
            propertyToken: latestToken,
            forceRefresh,
          }),
        });

        const rawData = (await res.json()) as HotelParityResult & { error?: string };
        if (!res.ok) {
          throw new Error(rawData.error || `HTTP ${res.status}`);
        }

        const data = reconcileParityResult(rawData);
        setResultsByKey((prev) => ({ ...prev, [key]: data }));
        if (data.propertyToken) {
          resolvedTokensRef.current[hotel.id] = data.propertyToken;
        }
        if (data.propertyToken && data.propertyToken !== hotel.propertyToken) {
          setHotels((prev) =>
            prev.map((h) => (h.id === hotel.id ? { ...h, propertyToken: data.propertyToken } : h))
          );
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
          propertyToken: hotel.propertyToken,
          googleHotelsUrl: `https://www.google.com/travel/search?${new URLSearchParams({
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
      if (!isValidIsoDate(targetCheckIn) || !isValidIsoDate(targetCheckOut) || targetCheckOut <= targetCheckIn) {
        return null;
      }

      const key = makeResultKey(hotel.id, targetCheckIn, targetCheckOut);
      const latestToken = resolvedTokensRef.current[hotel.id] ?? hotel.propertyToken;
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
            propertyToken: latestToken,
            forceRefresh,
          }),
        });

        const data = (await res.json()) as HotelScreenshotResult & { error?: string };
        if (!res.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }

        setScreenshotsByKey((prev) => ({ ...prev, [key]: data }));
        if (data.propertyToken) {
          resolvedTokensRef.current[hotel.id] = data.propertyToken;
        }
        if (data.propertyToken && data.propertyToken !== hotel.propertyToken) {
          setHotels((prev) =>
            prev.map((h) => (h.id === hotel.id ? { ...h, propertyToken: data.propertyToken } : h))
          );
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
  const runSyncTasks = useCallback(
    async (tasks: SyncTask[], forceRefresh = false) => {
      if (tasks.length === 0) return;

      setIsSyncingAll(true);
      setSyncProgress({
        completed: 0,
        total: tasks.length,
        currentHotelName: `${tasks[0].hotel.name} (${tasks[0].label})`,
      });

      let completed = 0;
      const queue = [...tasks];
      const workerCount = Math.min(3, queue.length);

      const runWorker = async () => {
        while (queue.length > 0) {
          const item = queue.shift();
          if (!item) break;
          setSyncProgress((prev) =>
            prev
              ? { ...prev, currentHotelName: `${item.hotel.name} (${item.label})` }
              : prev
          );
          await syncHotelForDates(item.hotel, item.checkIn, item.checkOut, forceRefresh);
          completed++;
          const next = queue[0];
          setSyncProgress({
            completed,
            total: tasks.length,
            currentHotelName: next ? `${next.hotel.name} (${next.label})` : undefined,
          });
        }
      };

      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
      setIsSyncingAll(false);
      setSyncProgress(null);
    },
    [syncHotelForDates]
  );

  const isSyncingAllRef = useRef(isSyncingAll);
  isSyncingAllRef.current = isSyncingAll;

  const handleSyncAll = useCallback(
    async (forceRefresh = false) => {
      if (isSyncingAllRef.current || hotels.length === 0 || dateError) return;
      const tasks = buildSyncTasks(hotels, checkIn, checkOut, horizons);
      await runSyncTasks(tasks, forceRefresh);
    },
    [checkIn, checkOut, dateError, horizons, hotels, runSyncTasks]
  );

  const handleSyncHotelAllHorizons = useCallback(
    async (hotel: HotelPortfolioItem) => {
      if (dateError) return;
      const tasks = buildSyncTasks([hotel], checkIn, checkOut, horizons);
      const queue = [...tasks];
      const workerCount = Math.min(3, queue.length);
      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (queue.length > 0) {
            const next = queue.shift();
            if (!next) break;
            await syncHotelForDates(next.hotel, next.checkIn, next.checkOut, true);
          }
        })
      );
    },
    [checkIn, checkOut, dateError, horizons, syncHotelForDates]
  );

  const handleSyncAllRef = useRef(handleSyncAll);
  handleSyncAllRef.current = handleSyncAll;

  // Real-time initial background sync on first load when slots are empty
  const didInitialAutoSyncRef = useRef(false);
  useEffect(() => {
    if (didInitialAutoSyncRef.current || hotels.length === 0 || dateError) return;
    didInitialAutoSyncRef.current = true;
    const allTasks = buildSyncTasks(hotels, checkIn, checkOut, horizons);
    const missingTasks = allTasks.filter(
      (t) => !resultsByKey[makeResultKey(t.hotel.id, t.checkIn, t.checkOut)]
    );
    if (missingTasks.length > 0) {
      void runSyncTasks(missingTasks, false);
    }
  }, [checkIn, checkOut, dateError, horizons, hotels, resultsByKey, runSyncTasks]);

  // Periodic real-time Auto-Sync timer (default: every 10 seconds)
  useEffect(() => {
    if (autoSyncSeconds === 0) {
      setNextAutoSyncSeconds(null);
      return;
    }

    let remaining: number = autoSyncSeconds;
    setNextAutoSyncSeconds(remaining);

    const timer = window.setInterval(() => {
      if (isSyncingAllRef.current) {
        return;
      }
      remaining -= 1;
      if (remaining <= 0) {
        void handleSyncAllRef.current(false);
        remaining = autoSyncSeconds;
      }
      setNextAutoSyncSeconds(remaining);
    }, 1000);

    return () => window.clearInterval(timer);
  }, [autoSyncSeconds]);

  const wibTodayRef = useRef(wibToday);
  wibTodayRef.current = wibToday;
  const hotelsRef = useRef(hotels);
  hotelsRef.current = hotels;
  const inspectorTargetRef = useRef(inspectorTarget);
  inspectorTargetRef.current = inspectorTarget;
  const runSyncTasksRef = useRef(runSyncTasks);
  runSyncTasksRef.current = runSyncTasks;

  // Automatic 00:00 WIB (Asia/Jakarta) midnight rollover watcher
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

      const nextHorizons = getHorizonWindows(latestWibToday);
      const tasks = buildSyncTasks(hotelsRef.current, nextCheckIn, nextCheckOut, nextHorizons);
      if (tasks.length > 0 && !isSyncingAllRef.current) {
        void runSyncTasksRef.current(tasks, false);
      }
    };

    const intervalId = window.setInterval(checkRollover, 15000);
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        checkRollover();
      }
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, []);

  const handleAddHotels = (items: Array<{ name: string; city: string; propertyToken?: string }>) => {
    const existingNames = new Set(
      hotels.map((h) => `${h.name.toLowerCase()}::${h.city.toLowerCase()}`)
    );
    const additions: HotelPortfolioItem[] = [];

    for (const item of items) {
      const key = `${item.name.toLowerCase()}::${item.city.toLowerCase()}`;
      if (!existingNames.has(key)) {
        existingNames.add(key);
        additions.push({
          id: `hotel-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: item.name,
          city: item.city,
          propertyToken: item.propertyToken,
        });
      }
    }

    if (additions.length === 0) return;

    setHotels((prev) => [...prev, ...additions]);

    if (!dateError) {
      const tasks = buildSyncTasks(additions, checkIn, checkOut, horizons);
      void runSyncTasks(tasks, false);
    }
  };

  const handleDeleteHotel = (hotelId: string) => {
    setHotels((prev) => prev.filter((h) => h.id !== hotelId));
    if (inspectorTarget?.hotelId === hotelId) {
      setInspectorTarget(null);
    }
  };

  const handleResetDefaults = () => {
    setHotels(DEFAULT_HOTELS);
  };

  const handleUpdateWhatsapp = (hotelId: string, whatsappNumber: string) => {
    setHotels((prev) =>
      prev.map((h) => (h.id === hotelId ? { ...h, whatsappNumber } : h))
    );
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

  const resultsByHotelId = useMemo(() => {
    const map: Record<string, HotelParityResult> = {};
    for (const hotel of hotels) {
      const res = resultsByKey[makeResultKey(hotel.id, checkIn, checkOut)];
      if (res) map[hotel.id] = res;
    }
    return map;
  }, [checkIn, checkOut, hotels, resultsByKey]);

  const syncingHotelIds = useMemo(() => {
    const map: Record<string, boolean> = {};
    for (const hotel of hotels) {
      const activeSyncing = syncingKeys[makeResultKey(hotel.id, checkIn, checkOut)];
      const horizonSyncing = horizons.some(
        (h) => syncingKeys[makeResultKey(hotel.id, h.checkIn, h.checkOut)]
      );
      if (activeSyncing || horizonSyncing) {
        map[hotel.id] = true;
      }
    }
    return map;
  }, [checkIn, checkOut, horizons, hotels, syncingKeys]);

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

  const handleCaptureMissingDisparityScreenshots = useCallback(
    async (hotel: HotelPortfolioItem, entries: DisparityReportEntry[]) => {
      const missing = entries.filter(
        (e) => !screenshotsByKey[makeResultKey(hotel.id, e.result.checkIn, e.result.checkOut)]
      );
      const targets = missing.length > 0 ? missing : entries;
      const forceRefresh = missing.length === 0;
      const queue = [...targets];
      const workerCount = Math.min(2, queue.length);
      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (queue.length > 0) {
            const next = queue.shift();
            if (!next) break;
            await captureHotelScreenshot(
              hotel,
              next.result.checkIn,
              next.result.checkOut,
              forceRefresh
            );
          }
        })
      );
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
          document.getElementById('matrix-parity')?.scrollIntoView({ behavior: 'smooth' });
        }}
      />

      <main className="flex-1 w-full max-w-[1480px] mx-auto px-4 sm:px-6 py-6 space-y-5">
        <WorkspaceToolbar
          wibToday={wibToday}
          checkIn={checkIn}
          checkOut={checkOut}
          horizons={horizons}
          onSelectHorizon={handleSelectHorizon}
          onChangeCheckIn={handleChangeCheckIn}
          onChangeCheckOut={setCheckOut}
          autoSyncSeconds={autoSyncSeconds}
          onChangeAutoSync={setAutoSyncSeconds}
          nextAutoSyncSeconds={nextAutoSyncSeconds}
          isSyncingAll={isSyncingAll}
          syncProgress={syncProgress}
          onSyncAll={() => {
            void handleSyncAll(true);
          }}
          hotelCount={hotels.length}
          dateError={dateError}
        />

        <SummaryStrip summary={summary} />

        <ParityMatrixTable
          hotels={hotels}
          horizons={horizons}
          activeCheckIn={checkIn}
          activeCheckOut={checkOut}
          resultsByHotelId={resultsByHotelId}
          resultsByKey={resultsByKey}
          syncingHotelIds={syncingHotelIds}
          syncingKeys={syncingKeys}
          selectedHotelId={inspectorTarget?.hotelId ?? null}
          activeFilter={activeFilter}
          searchQuery={searchQuery}
          onChangeFilter={setActiveFilter}
          onChangeSearch={setSearchQuery}
          onSelectHotel={(id) =>
            setInspectorTarget({ hotelId: id, checkIn, checkOut })
          }
          onSyncHotel={(hotel) => {
            void handleSyncHotelAllHorizons(hotel);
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
        <span>Klik baris hotel atau sel horizon (H0–H+30) untuk detail OTA & laporan Email / WhatsApp.</span>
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
      />
    </div>
  );
}
