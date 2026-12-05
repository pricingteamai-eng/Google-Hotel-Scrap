import { useEffect, useRef } from 'react';
import { Calendar, RefreshCw, Clock } from 'lucide-react';
import { formatDateIndonesian, type HorizonWindow } from '../utils/parity.ts';

export type AutoSyncIntervalSeconds = 0 | 10 | 30 | 60 | 300 | 900 | 1800;

interface WorkspaceToolbarProps {
  wibToday: string;
  checkIn: string;
  checkOut: string;
  horizons: HorizonWindow[];
  onSelectHorizon: (horizon: HorizonWindow) => void;
  onChangeCheckIn: (date: string) => void;
  onChangeCheckOut: (date: string) => void;
  autoSyncSeconds: AutoSyncIntervalSeconds;
  onChangeAutoSync: (seconds: AutoSyncIntervalSeconds) => void;
  nextAutoSyncSeconds: number | null;
  isSyncingAll: boolean;
  syncProgress: { completed: number; total: number; currentHotelName?: string } | null;
  onSyncAll: () => void;
  hotelCount: number;
  dateError: string | null;
}

export function WorkspaceToolbar({
  wibToday,
  checkIn,
  checkOut,
  horizons,
  onSelectHorizon,
  onChangeCheckIn,
  onChangeCheckOut,
  autoSyncSeconds,
  onChangeAutoSync,
  nextAutoSyncSeconds,
  isSyncingAll,
  syncProgress,
  onSyncAll,
  hotelCount,
  dateError,
}: WorkspaceToolbarProps) {
  const stripRef = useRef<HTMLDivElement | null>(null);
  const progressPercent =
    syncProgress && syncProgress.total > 0
      ? Math.round((syncProgress.completed / syncProgress.total) * 100)
      : 0;

  const formatCountdown = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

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

  return (
    <section
      aria-label="Kontrol jadwal dan sinkronisasi"
      className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5"
    >
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
        {/* Title & Context */}
        <div className="space-y-1 min-w-0">
          <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Hotel Rate Parity Monitor
          </h1>
          <p className="text-sm text-slate-600">
            Tarif live Tiket.com vs OTA kompetitor (Google Hotels IDR) · Hari ini (WIB):{' '}
            <span className="font-semibold text-slate-800">{formatDateIndonesian(wibToday)}</span>
          </p>
        </div>

        {/* Date Pickers, Auto-Sync & Sync All */}
        <div className="flex flex-wrap sm:flex-nowrap items-end gap-2.5 shrink-0">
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
              className="h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 tabular-nums focus:outline-none focus:border-[#0064D2] focus:ring-2 focus:ring-[#0064D2]/15"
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
              className="h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 tabular-nums focus:outline-none focus:border-[#0064D2] focus:ring-2 focus:ring-[#0064D2]/15"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="autosync-select" className="text-xs font-medium text-slate-600 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              Auto-Sync
              {autoSyncSeconds > 0 && nextAutoSyncSeconds !== null && (
                <span className="font-mono text-[11px] text-[#0064D2] tabular-nums">
                  ({formatCountdown(nextAutoSyncSeconds)})
                </span>
              )}
            </label>
            <select
              id="autosync-select"
              value={autoSyncSeconds}
              onChange={(e) => onChangeAutoSync(Number(e.target.value) as AutoSyncIntervalSeconds)}
              className="h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-[#0064D2] focus:ring-2 focus:ring-[#0064D2]/15 cursor-pointer"
            >
              <option value={0}>Nonaktif</option>
              <option value={10}>Setiap 10 detik</option>
              <option value={30}>Setiap 30 detik</option>
              <option value={60}>Setiap 1 menit</option>
              <option value={300}>Setiap 5 menit</option>
              <option value={900}>Setiap 15 menit</option>
              <option value={1800}>Setiap 30 menit</option>
            </select>
          </div>

          <button
            type="button"
            onClick={onSyncAll}
            disabled={isSyncingAll || hotelCount === 0 || Boolean(dateError)}
            className="h-10 px-5 inline-flex items-center justify-center gap-2 text-sm font-semibold text-white bg-[#0064D2] hover:bg-[#004BA0] disabled:bg-slate-300 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0064D2]"
          >
            <RefreshCw
              className={`w-4 h-4 ${isSyncingAll ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{isSyncingAll ? 'Menyinkronkan...' : 'Sync All'}</span>
          </button>
        </div>
      </div>

      {/* Quick Horizon Selector Row (H0 - H+30 Scrollable Strip + Quick Jump) */}
      <div className="mt-3.5 pt-3.5 border-t border-slate-100 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-500">
            Horizon Cepat (H0–H+30 · Auto-reset 00:00 WIB):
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

      {/* Progress Bar during Sync All */}
      {isSyncingAll && syncProgress && (
        <div className="mt-4 pt-4 border-t border-slate-100" aria-live="polite">
          <div className="flex items-center justify-between text-xs text-slate-600 mb-2">
            <span className="truncate max-w-md">
              Menarik tarif live Google Hotels
              {syncProgress.currentHotelName ? `: ${syncProgress.currentHotelName}` : '...'}
            </span>
            <span className="font-mono font-medium text-slate-800 tabular-nums shrink-0">
              {syncProgress.completed} / {syncProgress.total} slot ({progressPercent}%)
            </span>
          </div>
          <div
            role="progressbar"
            aria-valuenow={progressPercent}
            aria-valuemin={0}
            aria-valuemax={100}
            className="w-full h-2 bg-slate-100 rounded-full overflow-hidden"
          >
            <div
              className="h-full bg-[#0064D2] transition-all duration-200 rounded-full"
              style={{ width: `${Math.max(progressPercent, 6)}%` }}
            />
          </div>
        </div>
      )}
    </section>
  );
}
