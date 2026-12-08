import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  CalendarPlus,
  Download,
  Pause,
  Play,
  RefreshCw,
  RotateCw,
  Sparkles,
  Square,
  Upload,
  X,
} from 'lucide-react';
import type {
  DatePresetKey,
  EntityResolveProgress,
  EntityResolveStatus,
  SyncEngineStatus,
  SyncScope,
} from '../types/parity.ts';
import {
  formatDateIndonesian,
  isValidIsoDate,
  type HorizonWindow,
} from '../utils/parity.ts';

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
  activePreset: DatePresetKey;
  activeWindows: HorizonWindow[];
  focusedCheckIn: string;
  focusedCheckOut: string;
  onApplyPreset: (preset: Exclude<DatePresetKey, 'custom'>) => void;
  onAddCustomDate: (checkInIso: string) => void;
  onRemoveDateChip: (checkInIso: string) => void;
  onFocusWindow: (horizon: HorizonWindow) => void;
  syncScope: SyncScope;
  onChangeSyncScope: (scope: SyncScope) => void;
  forceRefreshSync: boolean;
  onToggleForceRefreshSync: (next: boolean) => void;
  syncStatus: SyncEngineStatus;
  syncProgress: WaveSyncProgress | null;
  onStartWaveSync: () => void;
  onPauseSync: () => void;
  onResumeSync: () => void;
  onCancelSync: () => void;
  selectedCity: string;
  pageHotelCount: number;
  cityHotelCount: number;
  filteredHotelCount: number;
  hotelCount: number;
  estimatedTargetHotels: number;
  estimatedTotalSlots: number;
  estimatedPendingSlots: number;
  estimatedSkippedFresh: number;
  onImportPortfolioFile: (file: File) => void;
  onExportCsv: () => void;
  onExportJson: () => void;
  onReloadData: () => void;
  isReloadingData?: boolean;
  portfolioFeedback: string | null;
  unresolvedHotelCount: number;
  entityResolveStatus: EntityResolveStatus;
  entityResolveProgress: EntityResolveProgress | null;
  onStartBatchEntityResolve: () => void;
  onPauseEntityResolve: () => void;
  onResumeEntityResolve: () => void;
  onCancelEntityResolve: () => void;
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
  activePreset,
  activeWindows,
  focusedCheckIn,
  focusedCheckOut,
  onApplyPreset,
  onAddCustomDate,
  onRemoveDateChip,
  onFocusWindow,
  syncScope,
  onChangeSyncScope,
  forceRefreshSync,
  onToggleForceRefreshSync,
  syncStatus,
  syncProgress,
  onStartWaveSync,
  onPauseSync,
  onResumeSync,
  onCancelSync,
  selectedCity,
  pageHotelCount,
  cityHotelCount,
  filteredHotelCount,
  hotelCount,
  estimatedTargetHotels,
  estimatedTotalSlots,
  estimatedPendingSlots,
  estimatedSkippedFresh,
  onImportPortfolioFile,
  onExportCsv,
  onExportJson,
  onReloadData,
  isReloadingData = false,
  portfolioFeedback,
  unresolvedHotelCount,
  entityResolveStatus,
  entityResolveProgress,
  onStartBatchEntityResolve,
  onPauseEntityResolve,
  onResumeEntityResolve,
  onCancelEntityResolve,
}: WorkspaceToolbarProps) {
  const stripRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [customDateInput, setCustomDateInput] = useState<string>(wibToday);

  useEffect(() => {
    setCustomDateInput((prev) => (isValidIsoDate(prev) && prev >= wibToday ? prev : wibToday));
  }, [wibToday]);

  const isQueueActive = syncStatus !== 'idle';
  const isResolvingEntities = entityResolveStatus !== 'idle';
  const progressPercent =
    syncProgress && syncProgress.total > 0
      ? Math.round((syncProgress.completed / syncProgress.total) * 100)
      : 0;
  const resolvePercent =
    entityResolveProgress && entityResolveProgress.total > 0
      ? Math.round((entityResolveProgress.completed / entityResolveProgress.total) * 100)
      : 0;

  useEffect(() => {
    const container = stripRef.current;
    if (!container) return;
    const activeChip = container.querySelector<HTMLElement>('[data-focused-date="true"]');
    if (activeChip) {
      activeChip.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  }, [focusedCheckIn, activeWindows]);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onImportPortfolioFile(file);
    }
    e.target.value = '';
  };

  const canAddCustomDate =
    isValidIsoDate(customDateInput) &&
    customDateInput >= wibToday &&
    !activeWindows.some((w) => w.checkIn === customDateInput);

  const focusedWindow =
    activeWindows.find((w) => w.checkIn === focusedCheckIn && w.checkOut === focusedCheckOut) ??
    activeWindows[0];

  const handleAddDateSubmit = () => {
    if (!canAddCustomDate) return;
    onAddCustomDate(customDateInput);
  };

  return (
    <section
      aria-label="Kontrol jadwal, portofolio, dan sinkronisasi"
      className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5"
    >
      <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-4">
        {/* Title, IO Controls & WIB Context */}
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 whitespace-nowrap">
              Hotel Rate Parity Monitor
            </h1>
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv,.json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv,application/json"
                onChange={handleFileChange}
                className="sr-only"
                aria-label="Unggah file Excel, CSV, atau JSON daftar hotel"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="h-7 px-2.5 inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#0064D2] bg-[#EEF6FF] hover:bg-[#DCEBFF] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-3 h-3" aria-hidden="true" />
                <span>Import Excel/CSV/JSON</span>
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
                disabled={isReloadingData || isQueueActive || isResolvingEntities}
                title="Muat ulang daftar hotel & cache terbaru dari Supabase tanpa menembak Google Hotels"
                className="h-7 px-2.5 inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3 h-3 text-[#0064D2] ${isReloadingData ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{isReloadingData ? 'Memuat...' : 'Muat Ulang Data'}</span>
              </button>
              {(unresolvedHotelCount > 0 || isResolvingEntities) && !isResolvingEntities && (
                <button
                  type="button"
                  onClick={onStartBatchEntityResolve}
                  disabled={isQueueActive}
                  title="Cari Entity ID Google Hotels secara manual untuk hotel yang belum terkunci"
                  className="h-7 px-2.5 inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-300 hover:bg-amber-100 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Sparkles className="w-3 h-3 text-amber-700" aria-hidden="true" />
                  <span>Auto-Resolve Entity ID ({unresolvedHotelCount} Hotel)</span>
                </button>
              )}
            </div>
          </div>
          <p className="text-sm text-slate-600">
            Tarif live Tiket.com vs OTA kompetitor (Google Hotels IDR) · Hari ini (WIB):{' '}
            <span className="font-semibold text-slate-800 whitespace-nowrap">
              {formatDateIndonesian(wibToday)}
            </span>
          </p>
        </div>

        {/* Manual & Selective Sync Live Controls */}
        <div className="flex flex-col items-stretch xl:items-end gap-1.5 shrink-0">
          <div className="flex flex-wrap lg:flex-nowrap items-end gap-2">
            <div className="flex flex-col gap-1">
              <label htmlFor="sync-scope-select" className="text-xs font-medium text-slate-600">
                Cakupan Sync Manual
              </label>
              <select
                id="sync-scope-select"
                value={syncScope}
                disabled={isQueueActive}
                onChange={(e) => onChangeSyncScope(e.target.value as SyncScope)}
                className="h-10 max-w-[238px] px-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:border-[#0064D2] focus:ring-2 focus:ring-[#0064D2]/15 cursor-pointer"
              >
                <option value="page">Sync: Halaman Ini ({pageHotelCount} hotel)</option>
                <option value="city">
                  {selectedCity === 'ALL'
                    ? `Sync: Kota Terpilih (Semua: ${cityHotelCount})`
                    : `Sync: Kota Terpilih (${selectedCity}: ${cityHotelCount})`}
                </option>
                <option value="filtered">
                  Sync: Hasil Filter Aktif ({filteredHotelCount} hotel)
                </option>
              </select>
            </div>

            <label
              title="Abaikan Tiered Cache (2j/6j/18j) dan paksa tarik ulang harga live dari Google Hotels"
              className={`h-10 px-3 inline-flex items-center gap-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 select-none ${
                isQueueActive
                  ? 'bg-slate-50 text-slate-400 border-slate-200 cursor-not-allowed'
                  : forceRefreshSync
                  ? 'bg-[#EEF6FF] text-[#004BA0] border-[#0064D2] cursor-pointer'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50 cursor-pointer'
              }`}
            >
              <input
                type="checkbox"
                checked={forceRefreshSync}
                disabled={isQueueActive}
                onChange={(e) => onToggleForceRefreshSync(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 accent-[#0064D2] cursor-pointer"
              />
              <RotateCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Paksa Refresh</span>
            </label>

            {!isQueueActive ? (
              <button
                key="start-wave-sync-btn"
                type="button"
                onClick={onStartWaveSync}
                disabled={estimatedTargetHotels === 0 || activeWindows.length === 0}
                className="h-10 px-4 inline-flex items-center justify-center gap-2 text-sm font-semibold text-white bg-[#0064D2] hover:bg-[#004BA0] disabled:bg-slate-300 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0064D2]"
              >
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
                <span>Sync Live</span>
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

          {/* Slot Estimate Caption */}
          <p className="text-[11px] text-slate-500 font-mono tabular-nums">
            Estimasi:{' '}
            <span className="font-semibold text-slate-700">
              {estimatedTargetHotels} hotel × {activeWindows.length} tanggal = {estimatedTotalSlots}{' '}
              slot
            </span>
            {estimatedTotalSlots > 0 && !forceRefreshSync && (
              <span className="font-sans text-slate-500">
                {' '}
                ·{' '}
                {estimatedPendingSlots > 0
                  ? `${estimatedPendingSlots} perlu tarik (${estimatedSkippedFresh} cache segar)`
                  : 'semua cache segar'}
              </span>
            )}
            {estimatedTotalSlots > 0 && forceRefreshSync && (
              <span className="font-sans text-[#004BA0] font-medium">
                {' '}
                · tarik ulang seluruh {estimatedTotalSlots} slot
              </span>
            )}
          </p>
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

      {/* Dynamic Date Picker Row: Presets + Free Date Picker + Removable Active Chips */}
      <div className="mt-3.5 pt-3.5 border-t border-slate-100 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-600 whitespace-nowrap">
              Preset Tanggal:
            </span>
            <div
              className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg"
              role="group"
              aria-label="Preset rentang tanggal tabel"
            >
              <button
                type="button"
                onClick={() => onApplyPreset('h0')}
                aria-pressed={activePreset === 'h0'}
                className={`h-7 px-2.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activePreset === 'h0'
                    ? 'bg-white text-[#0064D2] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                H0 Saja
              </button>
              <button
                type="button"
                onClick={() => onApplyPreset('key_dates')}
                aria-pressed={activePreset === 'key_dates'}
                className={`h-7 px-2.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activePreset === 'key_dates'
                    ? 'bg-white text-[#0064D2] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Key Dates (6)
              </button>
              <button
                type="button"
                onClick={() => onApplyPreset('all_31')}
                aria-pressed={activePreset === 'all_31'}
                className={`h-7 px-2.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activePreset === 'all_31'
                    ? 'bg-white text-[#0064D2] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Semua 31 Hari
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor="add-custom-date-input"
              className="text-xs font-medium text-slate-600 whitespace-nowrap"
            >
              Tambah Tanggal Bebas:
            </label>
            <input
              id="add-custom-date-input"
              type="date"
              min={wibToday}
              value={customDateInput}
              onChange={(e) => setCustomDateInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddDateSubmit();
                }
              }}
              className="h-8 px-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 tabular-nums focus:outline-none focus:border-[#0064D2] focus:ring-2 focus:ring-[#0064D2]/15"
            />
            <button
              type="button"
              onClick={handleAddDateSubmit}
              disabled={!canAddCustomDate}
              title={
                !isValidIsoDate(customDateInput) || customDateInput < wibToday
                  ? `Pilih tanggal minimal ${wibToday}`
                  : activeWindows.some((w) => w.checkIn === customDateInput)
                  ? 'Tanggal ini sudah ada di daftar aktif'
                  : 'Tambahkan tanggal ke tabel & daftar sync'
              }
              className="h-8 px-2.5 inline-flex items-center gap-1 text-xs font-semibold text-[#0064D2] bg-[#EEF6FF] hover:bg-[#DCEBFF] disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <CalendarPlus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Tambah Tanggal</span>
            </button>
          </div>
        </div>

        {/* Removable Active Date Chips */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2">
          <div
            ref={stripRef}
            className="flex items-center gap-1.5 overflow-x-auto pb-0.5 w-full lg:w-auto lg:flex-1 min-w-0"
            aria-label="Daftar chip tanggal aktif di tabel"
          >
            {activeWindows.map((w) => {
              const isFocused = w.checkIn === focusedCheckIn && w.checkOut === focusedCheckOut;
              const canRemove = activeWindows.length > 1;
              return (
                <div
                  key={w.checkIn}
                  data-focused-date={isFocused ? 'true' : 'false'}
                  className={`inline-flex items-center rounded-md border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                    isFocused
                      ? 'bg-[#0064D2] text-white border-[#0064D2]'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-[#BFD9FF]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onFocusWindow(w)}
                    title={`Fokuskan kolom ringkasan kiri ke ${w.label} (${formatDateIndonesian(w.checkIn)})`}
                    className={`py-1 pl-2.5 ${canRemove ? 'pr-1.5' : 'pr-2.5'} cursor-pointer`}
                  >
                    {w.label} · {w.shortDate}
                  </button>
                  {canRemove && (
                    <button
                      type="button"
                      onClick={() => onRemoveDateChip(w.checkIn)}
                      aria-label={`Hapus tanggal ${w.shortDate}`}
                      title={`Hapus ${w.shortDate} dari tabel`}
                      className={`py-1 pr-1.5 pl-0.5 cursor-pointer transition-colors ${
                        isFocused
                          ? 'text-white/80 hover:text-white'
                          : 'text-slate-400 hover:text-red-600'
                      }`}
                    >
                      <X className="w-3 h-3" aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {focusedWindow && (
            <span className="text-[11px] text-slate-500 whitespace-nowrap shrink-0 tabular-nums">
              Fokus ringkasan kiri:{' '}
              <span className="font-semibold text-slate-800">
                {focusedWindow.label} ({focusedWindow.shortDate})
              </span>{' '}
              · {activeWindows.length} kolom aktif
            </span>
          )}
        </div>
      </div>

      {/* Real-time Wave Sync Progress Bar */}
      {isQueueActive && syncProgress && (
        <div className="mt-4 pt-4 border-t border-slate-100 space-y-2" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-semibold text-[#0064D2] whitespace-nowrap shrink-0">
                {syncProgress.activeWave === 1
                  ? 'Wave 1 (Prioritas H0–H+6)'
                  : 'Wave 2 (Lanjutan ≥ H+7)'}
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

      {/* Real-time Batch Entity ID Auto-Resolve Progress Bar */}
      {isResolvingEntities && entityResolveProgress && (
        <div className="mt-4 pt-4 border-t border-slate-100 space-y-2" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-semibold text-amber-800 whitespace-nowrap shrink-0">
                Auto-Resolve Entity ID
              </span>
              <span aria-hidden="true">·</span>
              <span className="truncate max-w-md">
                {entityResolveStatus === 'paused'
                  ? 'Antrean dijeda'
                  : entityResolveStatus === 'cooldown'
                  ? `Anti-429 Cool-down (${entityResolveProgress.cooldownSecondsRemaining ?? 5} dtk)...`
                  : entityResolveProgress.currentHotelName
                  ? `Mencari: ${entityResolveProgress.currentHotelName}`
                  : 'Menyiapkan pencarian ID...'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 font-mono text-xs text-slate-800 tabular-nums shrink-0">
              <span className="font-sans text-emerald-700 font-medium">
                {entityResolveProgress.resolvedCount} terkunci
              </span>
              {entityResolveProgress.failedCount > 0 && (
                <span className="font-sans text-amber-700 font-medium">
                  · {entityResolveProgress.failedCount} perlu cek ID
                </span>
              )}
              <span className="font-semibold">
                {entityResolveProgress.completed} / {entityResolveProgress.total} ({resolvePercent}%)
              </span>
              <span className="font-sans text-slate-500">
                Estimasi: {formatEta(entityResolveProgress.etaSeconds)}
              </span>
              {entityResolveStatus === 'paused' ? (
                <button
                  type="button"
                  onClick={onResumeEntityResolve}
                  className="h-7 px-2.5 inline-flex items-center gap-1 font-sans text-[11px] font-semibold text-white bg-[#0064D2] hover:bg-[#004BA0] rounded-md cursor-pointer"
                >
                  <Play className="w-3 h-3" aria-hidden="true" />
                  <span>Resume</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onPauseEntityResolve}
                  className="h-7 px-2.5 inline-flex items-center gap-1 font-sans text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-300 hover:bg-amber-100 rounded-md cursor-pointer"
                >
                  <Pause className="w-3 h-3" aria-hidden="true" />
                  <span>Pause</span>
                </button>
              )}
              <button
                type="button"
                onClick={onCancelEntityResolve}
                className="h-7 px-2.5 inline-flex items-center gap-1 font-sans text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-md cursor-pointer"
              >
                <Square className="w-3 h-3" aria-hidden="true" />
                <span>Cancel</span>
              </button>
            </div>
          </div>

          <div
            role="progressbar"
            aria-label="Progres Auto-Resolve Entity ID"
            aria-valuenow={resolvePercent}
            aria-valuemin={0}
            aria-valuemax={100}
            className="w-full h-2 bg-slate-100 rounded-full overflow-hidden"
          >
            <div
              className={`h-full transition-all duration-200 rounded-full ${
                entityResolveStatus === 'paused'
                  ? 'bg-amber-500'
                  : entityResolveStatus === 'cooldown'
                  ? 'bg-amber-600'
                  : 'bg-[#0064D2]'
              }`}
              style={{ width: `${Math.max(resolvePercent, 4)}%` }}
            />
          </div>
        </div>
      )}
    </section>
  );
}
