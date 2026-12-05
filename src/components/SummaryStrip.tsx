import type { ParitySummary } from '../types/parity.ts';
import { formatGapPercent } from '../utils/parity.ts';

interface SummaryStripProps {
  summary: ParitySummary;
}

export function SummaryStrip({ summary }: SummaryStripProps) {
  const hasSynced = summary.syncedHotels > 0;

  return (
    <section aria-label="Ringkasan performa parity" className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
        <p className="text-xs font-medium text-slate-500">Total Hotel</p>
        <p className="mt-2 font-display text-2xl sm:text-3xl font-bold text-slate-900 tabular-nums">
          {summary.totalHotels}
        </p>
        <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
          {summary.syncedHotels} dari {summary.totalHotels} hotel tersinkronisasi
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <p className="text-xs font-medium text-slate-500">% Win / Parity</p>
        <p
          className={`mt-2 font-display text-2xl sm:text-3xl font-bold tabular-nums ${
            !hasSynced
              ? 'text-slate-400'
              : summary.winParityPercent >= 80
              ? 'text-emerald-600'
              : summary.winParityPercent >= 50
              ? 'text-[#0064D2]'
              : 'text-amber-600'
          }`}
        >
          {hasSynced ? `${summary.winParityPercent.toFixed(1)}%` : '—'}
        </p>
        <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
          {summary.winCount} Win · {summary.parityCount} Parity
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <p className="text-xs font-medium text-slate-500">Jumlah Disparity</p>
        <p
          className={`mt-2 font-display text-2xl sm:text-3xl font-bold tabular-nums ${
            summary.disparityCount > 0 ? 'text-red-600' : 'text-slate-900'
          }`}
        >
          {hasSynced ? summary.disparityCount : '—'}
        </p>
        <p className="mt-1.5 text-xs text-slate-500">
          {summary.disparityCount > 0
            ? 'Tiket.com lebih mahal dari kompetitor'
            : hasSynced
            ? 'Tidak ada temuan disparity'
            : 'Belum dilakukan sinkronisasi'}
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <p className="text-xs font-medium text-slate-500">Rata-rata Gap (%)</p>
        <p
          className={`mt-2 font-display text-2xl sm:text-3xl font-bold tabular-nums ${
            !hasSynced
              ? 'text-slate-400'
              : summary.averageGapPercent > 1
              ? 'text-red-600'
              : summary.averageGapPercent < 0
              ? 'text-emerald-600'
              : 'text-[#0064D2]'
          }`}
        >
          {hasSynced ? formatGapPercent(summary.averageGapPercent) : '—'}
        </p>
        <p className="mt-1.5 text-xs text-slate-500">
          {summary.disparityCount > 0
            ? `Rata-rata selisih pada ${summary.disparityCount} hotel disparity`
            : hasSynced
            ? 'Selisih terhadap OTA termurah'
            : 'Menunggu hasil tarik harga'}
        </p>
      </div>
    </section>
  );
}
