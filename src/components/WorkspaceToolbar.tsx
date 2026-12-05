import { useEffect, useRef, type ChangeEvent } from 'react';
import {
  Calendar,
  Download,
  Pause,
  Play,
  RefreshCw,
  Square,
  Upload,
} from 'lucide-react';
import type { SyncEngineStatus, SyncScope } from '../types/parity.ts';
import { formatDateIndonesian, type HorizonWindow } from '../utils/parity.ts';

export interface WaveSyncProgress {
  completed: number;
  total: number;
  skippedFresh: number;
  activeWave: 1 | 2;
  currentHotelName?: string;
  etaSeconds: number | null;
  cooldownSecondsRemaining: number | null;
}

interface WorkspaceToolbarProps {
  wibToday: string;
  checkIn: string;
  checkOut: string;
  horizons: HorizonWindow[];
  onSelectHorizon: (horizon: HorizonWindow) => void;
  onChangeCheckIn: (date: string) => void;
  onChangeCheckOut: (date: string) => void;
  syncScope: SyncScope;
  onChangeSyncScope: (scope: SyncScope) => void;
  syncStatus: SyncEngineStatus;
  syncProgress: WaveSyncProgress | null;
  onStartWaveSync: () => void;
  onPauseSync: () => void;
  onResumeSync: () => void;
  onCancelSync: () => void;
  selectedCity: string;
  pageHotelCount: number;
  cityHotelCount: number;
  hotelCount: number;
  dateError: string | null;
  onImportPortfolioFile: (file: File) => void;
  onExportCsv: () => void;
  onExportJson: () => void;
  onReloadData: () => void;
  isReloadingData?: boolean;
  portfolioFeedback: string | null;
}

function formatEta(seconds: number | null): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return 'menghitung...';
  if (seconds < 60) return `~${Math.ceil(seconds)} dtk`;
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  return secs > 0 ? `~${mins} mnt ${secs} dtk` : `~${mins} mnt`;
}

export function WorkspaceToolbar({
  wibToday,
  checkIn,
  checkOut,
  horizons,
  onSelectHorizon,
  onChangeCheckIn,
  onChangeCheckOut,
  syncScope,
  onChangeSyncScope,
  syncStatus,
  syncProgress,
  onStartWaveSync,
  onPauseSync,
  onResumeSync,
  onCancelSync,
  selectedCity,
  pageHotelCount,
  cityHotelCount,
  hotelCount,
  dateError,
  onImportPortfolioFile,
  onExportCsv,
  onExportJson,
  onReloadData,
  isReloadingData = false,
  portfolioFeedback,
}: WorkspaceToolbarProps) {
  const stripRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const isQueueActive = syncStatus !== 'idle';
  const progressPercent =
    syncProgress && syncProgress.total > 0
      ? Math.round((syncProgress.completed / syncProgress.total) * 100)
      : 0;

  useEffect(() => {
    const container = stripRef.current;
    if (!container) return;
    const activeBtn = container.querySelector<HTMLButtonElement>('[data-active-horizon="true"]');
    if (activeBtn) {
      activeBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  }, [checkIn, checkOut, horizons]);

  const jumpMilestones = [0, 7, 14, 21, 30]
    .map((offset) => horizons.find((h) => h.offset === offset))
    .filter((h): h is HorizonWindow => Boolean(h));

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onImportPortfolioFile(file);
    }
    e.target.value = '';
  };

  return (
    <section
      aria-label="Kontrol jadwal, portofolio, dan sinkronisasi"
      className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5"
    >
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-3">
        {/* Title & Context */}
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 whitespace-nowrap">
              Hotel Rate Parity Monitor
            </h1>
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.json,text/csv,application/json"
                onChange={handleFileChange}
                className="sr-only"
                aria-label="Unggah file CSV atau JSON daftar hotel"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="h-7 px-2.5 inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#0064D2] bg-[#EEF6FF] hover:bg-[#DCEBFF] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-3 h-3" aria-hidden="true" />
                <span>Import CSV/JSON</span>
              </button>
              <button
                type="button"
                onClick={onExportCsv}
                disabled={hotelCount === 0}
                className="h-7 px-2 inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3 h-3 text-slate-500" aria-hidden="true" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                onClick={onExportJson}
                disabled={hotelCount === 0}
                className="h-7 px-2 inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3 h-3 text-slate-500" aria-hidden="true" />
                <span>JSON</span>
              </button>
              <button
                type="button"
                onClick={onReloadData}
                disabled={isReloadingData || isQueueActive}
                title="Muat ulang daftar hotel & cache terbaru dari Supabase tanpa menembak Google Hotels"
                className="h-7 px-2.5 inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3 h-3 text-[#0064D2] ${isReloadingData ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{isReloadingData ? 'Memuat...' : 'Muat Ulang Data'}</span>
              </button>
            </div>
          </div>
          <p className="text-sm text-slate-600">
            Tarif live Tiket.com vs OTA kompetitor (Google Hotels IDR) · Hari ini (WIB):{' '}
            <span className="font-semibold text-slate-800 whitespace-nowrap">{formatDateIndonesian(wibToday)}</span>
          </p>
        </div>

        {/* Date Pickers & 1-Klik Wave Sync Controls */}
        <div className="flex flex-wrap lg:flex-nowrap items-end gap-2 shrink-0">
          <div className="flex flex-col gap-1">
            <label htmlFor="checkin-date" className="text-xs font-medium text-slate-600 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              Check-in
            </label>
            <input
              id="checkin-date"
              type="date"
              value={checkIn}
              onChange={(e) => onChangeCheckIn(e.target.value)}
              className="h-10 w-[136px] px-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 tabular-nums focus:outline-none focus:border-[#0064D2] focus:ring-2 focus:ring-[#0064D2]/15"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="checkout-date" className="text-xs font-medium text-slate-600 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              Check-out
            </label>
            <input
              id="checkout-date"
              type="date"
              value={checkOut}
              min={checkIn}
              onChange={(e) => onChangeCheckOut(e.target.value)}
              className="h-10 w-[136px] px-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 tabular-nums focus:outline-none focus:border-[#0064D2] focus:ring-2 focus:ring-[#0064D2]/15"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="sync-scope-select" className="text-xs font-medium text-slate-600">
              Cakupan Wave Sync
            </label>
            <select
              id="sync-scope-select"
              value={syncScope}
              disabled={isQueueActive}
              onChange={(e) => onChangeSyncScope(e.target.value as SyncScope)}
              className="h-10 max-w-[225px] px-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:border-[#0064D2] focus:ring-2 focus:ring-[#0064D2]/15 cursor-pointer"
            >
              <option value="page">Sync Halaman Ini ({pageHotelCount} hotel)</option>
              <option value="city">
                {selectedCity === 'ALL'
                  ? `Sync Kota Terpilih (Semua: ${cityHotelCount})`
                  : `Sync Kota Terpilih (${selectedCity}: ${cityHotelCount})`}
              </option>
              <option value="all">Sync Semua Hotel ({hotelCount} hotel)</option>
            </select>
          </div>

          {!isQueueActive ? (
            <button
              key="start-wave-sync-btn"
              type="button"
              onClick={onStartWaveSync}
              disabled={hotelCount === 0 || Boolean(dateError)}
              className="h-10 px-4 inline-flex items-center justify-center gap-2 text-sm font-semibold text-white bg-[#0064D2] hover:bg-[#004BA0] disabled:bg-slate-300 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0064D2]"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              <span>1-Klik Sync</span>
            </button>
          ) : (
            <div className="flex items-center gap-2 shrink-0">
              {syncStatus === 'paused' ? (
                <button
                  key="resume-wave-sync-btn"
                  type="button"
                  onClick={onResumeSync}
                  className="h-10 px-3.5 inline-flex items-center justify-center gap-1.5 text-sm font-semibold text-white bg-[#0064D2] hover:bg-[#004BA0] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Play className="w-4 h-4" aria-hidden="true" />
                  <span>Resume</span>
                </button>
              ) : (
                <button
                  key="pause-wave-sync-btn"
                  type="button"
                  onClick={onPauseSync}
                  className="h-10 px-3.5 inline-flex items-center justify-center gap-1.5 text-sm font-semibold text-slate-800 bg-amber-50 border border-amber-300 hover:bg-amber-100 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Pause className="w-4 h-4 text-amber-700" aria-hidden="true" />
                  <span>Pause</span>
                </button>
              )}

              <button
                key="cancel-wave-sync-btn"
                type="button"
                onClick={onCancelSync}
                className="h-10 px-3 inline-flex items-center justify-center gap-1.5 text-sm font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Cancel</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {portfolioFeedback && (
        <div
          role="status"
          className="mt-3 px-3 py-2 text-xs font-medium text-[#004BA0] bg-[#EEF6FF] border border-[#BFD9FF] rounded-lg"
        >
          {portfolioFeedback}
        </div>
      )}

      {/* Quick Horizon Selector Row (H0 - H+30 Scrollable Strip + Quick Jump) */}
      <div className="mt-3.5 pt-3.5 border-t border-slate-100 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-500">
            Horizon Cepat (H0–H+30 · Auto-reset 00:00 WIB · Tiered Cache 2j / 6j / 18j):
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {jumpMilestones.map((m) => (
              <button
                key={`jump-${m.label}`}
                type="button"
                onClick={() => onSelectHorizon(m)}
                className={`px-2 py-0.5 text-[11px] font-semibold rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  m.checkIn === checkIn && m.checkOut === checkOut
                    ? 'bg-[#EEF6FF] text-[#0064D2] border-[#BFD9FF]'
                    : 'bg-white text-slate-600 border-slate-200 hover:border-[#BFD9FF] hover:text-[#0064D2]'
                }`}
              >
                {m.offset === 0 ? 'Hari Ini (H0)' : m.label}
              </button>
            ))}
          </div>
        </div>

        <div
          ref={stripRef}
          className="flex items-center gap-1.5 overflow-x-auto pb-1"
          aria-label="Daftar tanggal horizon H0 sampai H+30"
        >
          {horizons.map((h) => {
            const isSelected = h.checkIn === checkIn && h.checkOut === checkOut;
            return (
              <button
                key={h.label}
                type="button"
                data-active-horizon={isSelected ? 'true' : 'false'}
                onClick={() => onSelectHorizon(h)}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                  isSelected
                    ? 'bg-[#0064D2] text-white border-[#0064D2]'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-[#EEF6FF] hover:border-[#BFD9FF] hover:text-[#0064D2]'
                }`}
              >
                {h.label} · {h.shortDate}
              </button>
            );
          })}
        </div>
      </div>

      {dateError && (
        <p role="alert" className="mt-3 text-xs font-medium text-red-600">
          {dateError}
        </p>
      )}

      {/* Real-time Wave Sync Progress Bar */}
      {isQueueActive && syncProgress && (
        <div className="mt-4 pt-4 border-t border-slate-100 space-y-2" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-semibold text-[#0064D2] whitespace-nowrap shrink-0">
                {syncProgress.activeWave === 1
                  ? 'Wave 1 (Prioritas H0–H+6)'
                  : 'Wave 2 (Lanjutan H+7–H+30)'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="truncate max-w-md">
                {syncStatus === 'paused'
                  ? 'Antrean dijeda'
                  : syncStatus === 'cooldown'
                  ? `Anti-429 Cool-down (${syncProgress.cooldownSecondsRemaining ?? 5} dtk)...`
                  : syncProgress.currentHotelName
                  ? `Menarik: ${syncProgress.currentHotelName}`
                  : 'Menyiapkan antrean...'}
              </span>
            </div>

            <div className="flex items-center gap-3 font-mono text-xs text-slate-800 tabular-nums shrink-0">
              {syncProgress.skippedFresh > 0 && (
                <span className="font-sans text-slate-500">
                  {syncProgress.skippedFresh} cache segar dilewati
                </span>
              )}
              <span className="font-semibold">
                {syncProgress.completed} / {syncProgress.total} slot ({progressPercent}%)
              </span>
              <span className="font-sans text-slate-500">
                Estimasi: {formatEta(syncProgress.etaSeconds)}
              </span>
            </div>
          </div>

          <div
            role="progressbar"
            aria-valuenow={progressPercent}
            aria-valuemin={0}
            aria-valuemax={100}
            className="w-full h-2 bg-slate-100 rounded-full overflow-hidden"
          >
            <div
              className={`h-full transition-all duration-200 rounded-full ${
                syncStatus === 'paused'
                  ? 'bg-amber-500'
                  : syncStatus === 'cooldown'
                  ? 'bg-amber-600'
                  : 'bg-[#0064D2]'
              }`}
              style={{ width: `${Math.max(progressPercent, 4)}%` }}
            />
          </div>
        </div>
      )}
    </section>
  );
}
