import { useEffect, useRef } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronRight,
  CircleSlash,
  Equal,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import type { HotelParityResult, HotelPortfolioItem, ParityStatus } from '../types/parity.ts';
import {
  formatCompactIDR,
  formatGapPercent,
  formatIDR,
  makeResultKey,
  type HorizonWindow,
} from '../utils/parity.ts';

export type ParityFilter = 'ALL' | 'DISPARITY' | 'WIN' | 'SOLD_OUT';

interface ParityMatrixTableProps {
  hotels: HotelPortfolioItem[];
  horizons: HorizonWindow[];
  activeCheckIn: string;
  activeCheckOut: string;
  resultsByHotelId: Record<string, HotelParityResult>;
  resultsByKey: Record<string, HotelParityResult>;
  syncingHotelIds: Record<string, boolean>;
  syncingKeys: Record<string, boolean>;
  selectedHotelId: string | null;
  activeFilter: ParityFilter;
  searchQuery: string;
  onChangeFilter: (filter: ParityFilter) => void;
  onChangeSearch: (query: string) => void;
  onSelectHotel: (hotelId: string) => void;
  onSyncHotel: (hotel: HotelPortfolioItem) => void;
  onSelectHorizonDate: (horizon: HorizonWindow) => void;
  onInspectHorizonCell: (hotel: HotelPortfolioItem, horizon: HorizonWindow) => void;
  onOpenManageHotels: () => void;
  disparityScreenshotCount: number;
  onOpenDisparityScreenshots: () => void;
}

function StatusBadge({ status }: { status?: ParityStatus }) {
  if (!status) {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-500 bg-slate-100 rounded-md whitespace-nowrap">
        Belum Sync
      </span>
    );
  }

  switch (status) {
    case 'WIN':
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md whitespace-nowrap">
          <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" aria-hidden="true" />
          WIN
        </span>
      );
    case 'PARITY':
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-semibold text-[#0064D2] bg-[#EEF6FF] border border-[#BFD9FF] rounded-md whitespace-nowrap">
          <Equal className="w-3 h-3 text-[#0064D2] shrink-0" aria-hidden="true" />
          PARITY
        </span>
      );
    case 'DISPARITY':
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded-md whitespace-nowrap">
          <AlertTriangle className="w-3 h-3 text-red-600 shrink-0" aria-hidden="true" />
          DISPARITY / LOSE
        </span>
      );
    case 'SOLD_OUT':
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-semibold text-slate-600 bg-slate-100 border border-slate-200 rounded-md whitespace-nowrap">
          <CircleSlash className="w-3 h-3 text-slate-500 shrink-0" aria-hidden="true" />
          SOLD OUT / UNLISTED
        </span>
      );
  }
}

export function ParityMatrixTable({
  hotels,
  horizons,
  activeCheckIn,
  activeCheckOut,
  resultsByHotelId,
  resultsByKey,
  syncingHotelIds,
  syncingKeys,
  selectedHotelId,
  activeFilter,
  searchQuery,
  onChangeFilter,
  onChangeSearch,
  onSelectHotel,
  onSyncHotel,
  onSelectHorizonDate,
  onInspectHorizonCell,
  onOpenManageHotels,
  disparityScreenshotCount,
  onOpenDisparityScreenshots,
}: ParityMatrixTableProps) {
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const normalizedQuery = searchQuery.trim().toLowerCase();

  useEffect(() => {
    const container = tableScrollRef.current;
    if (!container) return;
    const activeHorizon = horizons.find(
      (h) => h.checkIn === activeCheckIn && h.checkOut === activeCheckOut
    );
    if (!activeHorizon) return;
    if (activeHorizon.offset === 0) {
      container.scrollTo({ left: 0, behavior: 'smooth' });
      return;
    }
    const th = container.querySelector<HTMLElement>(`[data-horizon-col="${activeHorizon.label}"]`);
    if (th) {
      th.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  }, [activeCheckIn, activeCheckOut, horizons]);

  const counts = {
    ALL: hotels.length,
    DISPARITY: hotels.filter((h) => resultsByHotelId[h.id]?.status === 'DISPARITY').length,
    WIN: hotels.filter((h) => resultsByHotelId[h.id]?.status === 'WIN').length,
    SOLD_OUT: hotels.filter((h) => resultsByHotelId[h.id]?.status === 'SOLD_OUT').length,
  };

  const filteredHotels = hotels.filter((hotel) => {
    const result = resultsByHotelId[hotel.id];
    if (activeFilter !== 'ALL') {
      if (!result || result.status !== activeFilter) return false;
    }
    if (normalizedQuery) {
      const hay = `${hotel.name} ${hotel.city}`.toLowerCase();
      if (!hay.includes(normalizedQuery)) return false;
    }
    return true;
  });

  const filterButtons: Array<{ id: ParityFilter; label: string; count: number }> = [
    { id: 'ALL', label: 'All', count: counts.ALL },
    { id: 'DISPARITY', label: 'Disparity Only', count: counts.DISPARITY },
    { id: 'WIN', label: 'Win', count: counts.WIN },
    { id: 'SOLD_OUT', label: 'Sold Out', count: counts.SOLD_OUT },
  ];

  const formatTime = (iso?: string) => {
    if (!iso) return null;
    try {
      return new Intl.DateTimeFormat('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(iso));
    } catch {
      return null;
    }
  };

  return (
    <section
      id="matrix-parity"
      aria-label="Tabel Matrix Parity Hotel"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Filter Tabs & Search Header */}
      <div className="p-4 sm:px-5 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div role="tablist" aria-label="Filter status parity" className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
          {filterButtons.map((btn) => {
            const isActive = activeFilter === btn.id;
            return (
              <button
                key={btn.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onChangeFilter(btn.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'bg-white text-[#0064D2] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {btn.label} ({btn.count})
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto justify-end">
          <button
            type="button"
            onClick={onOpenDisparityScreenshots}
            className={`h-9 px-3 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              disparityScreenshotCount > 0
                ? 'text-red-700 bg-red-50 border-red-200 hover:bg-red-100/80'
                : 'text-slate-700 bg-white border-slate-300 hover:bg-slate-50'
            }`}
          >
            <Camera className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Screenshot Disparity ({disparityScreenshotCount})</span>
          </button>

          <div className="relative w-full sm:w-64">
            <label htmlFor="search-hotel" className="sr-only">
              Cari nama hotel atau kota
            </label>
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="search-hotel"
              type="text"
              value={searchQuery}
              onChange={(e) => onChangeSearch(e.target.value)}
              placeholder="Cari nama hotel atau kota..."
              className="w-full h-9 pl-9 pr-8 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0064D2] focus:ring-2 focus:ring-[#0064D2]/15"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onChangeSearch('')}
                aria-label="Hapus pencarian"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Unified Horizontal Table with Sticky Nama Hotel + Inline H0..H+30 */}
      {hotels.length === 0 ? (
        <div className="p-12 text-center">
          <p className="text-sm font-medium text-slate-800">Daftar hotel masih kosong</p>
          <p className="mt-1 text-xs text-slate-500">
            Tambahkan hotel secara manual atau melalui bulk paste untuk mulai memantau rate parity.
          </p>
          <button
            type="button"
            onClick={onOpenManageHotels}
            className="mt-4 px-4 py-2 text-sm font-semibold text-white bg-[#0064D2] hover:bg-[#004BA0] rounded-lg transition-colors cursor-pointer"
          >
            Tambah Hotel Pertama
          </button>
        </div>
      ) : filteredHotels.length === 0 ? (
        <div className="p-12 text-center">
          <p className="text-sm font-medium text-slate-800">Tidak ada hotel yang cocok dengan filter</p>
          <p className="mt-1 text-xs text-slate-500">
            Ubah kata kunci pencarian atau pilih tab filter All untuk melihat semua properti.
          </p>
          <button
            type="button"
            onClick={() => {
              onChangeFilter('ALL');
              onChangeSearch('');
            }}
            className="mt-4 px-4 py-2 text-xs font-semibold text-[#0064D2] bg-[#EEF6FF] hover:bg-[#DCEBFF] rounded-lg transition-colors cursor-pointer"
          >
            Reset Filter
          </button>
        </div>
      ) : (
        <div ref={tableScrollRef} className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                <th
                  scope="col"
                  className="py-2.5 px-3 min-w-[175px] max-w-[195px] md:sticky md:left-0 z-20 bg-slate-50 md:shadow-[1px_0_0_0_rgba(226,232,240,1)]"
                >
                  Nama Hotel
                </th>
                <th scope="col" className="py-2.5 px-2 text-right leading-tight min-w-[92px]">
                  Harga Tiket.com
                </th>
                <th scope="col" className="py-2.5 px-2 text-right leading-tight min-w-[104px]">
                  Kompetitor Termurah
                </th>
                <th scope="col" className="py-2.5 px-2 text-right leading-tight min-w-[88px]">
                  Gap (Rp & %)
                </th>
                <th scope="col" className="py-2.5 px-2 whitespace-nowrap">
                  Status
                </th>
                {horizons.map((horizon) => {
                  const isActiveDate =
                    horizon.checkIn === activeCheckIn && horizon.checkOut === activeCheckOut;
                  return (
                    <th
                      key={horizon.label}
                      data-horizon-col={horizon.label}
                      scope="col"
                      className="py-1.5 px-0.5 text-center w-[76px] min-w-[74px] whitespace-nowrap"
                    >
                      <button
                        type="button"
                        onClick={() => onSelectHorizonDate(horizon)}
                        title={`Pilih tanggal ${horizon.checkIn} – ${horizon.checkOut}`}
                        className={`w-full py-1 px-1 rounded-md transition-colors cursor-pointer ${
                          isActiveDate
                            ? 'bg-[#EEF6FF] text-[#0064D2]'
                            : 'hover:bg-slate-200/60 text-slate-700'
                        }`}
                      >
                        <div className="text-[11px] font-bold leading-tight">{horizon.label}</div>
                        <div className="text-[9.5px] font-medium text-slate-500 tabular-nums">
                          {horizon.shortDate}
                        </div>
                      </button>
                    </th>
                  );
                })}
                <th
                  scope="col"
                  className="py-2.5 px-2.5 text-right whitespace-nowrap lg:sticky lg:right-0 z-20 bg-slate-50 lg:shadow-[-1px_0_0_0_rgba(226,232,240,1)]"
                >
                  Aksi
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredHotels.map((hotel) => {
                const result = resultsByHotelId[hotel.id];
                const isSyncing = Boolean(syncingHotelIds[hotel.id]);
                const isSelected = selectedHotelId === hotel.id;
                const timeStr = formatTime(result?.fetchedAt);

                return (
                  <tr
                    key={hotel.id}
                    onClick={() => onSelectHotel(hotel.id)}
                    className={`group transition-colors cursor-pointer ${
                      isSelected ? 'bg-[#EEF6FF]/70' : 'hover:bg-slate-50/90'
                    }`}
                  >
                    {/* Sticky Nama Hotel + Unboxed Metadata */}
                    <td
                      className={`py-2.5 px-3 align-middle md:sticky md:left-0 z-10 md:shadow-[1px_0_0_0_rgba(226,232,240,1)] transition-colors ${
                        isSelected
                          ? 'bg-[#F3F8FF]'
                          : 'bg-white group-hover:bg-slate-50'
                      }`}
                    >
                      <div className="font-semibold text-[12.5px] text-slate-900 leading-snug">{hotel.name}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10.5px] text-slate-500">
                        <span>{hotel.city}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {hotel.propertyToken || result?.propertyToken
                            ? 'Token tersimpan'
                            : 'Auto-resolve'}
                        </span>
                        {timeStr && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">
                              Sync {timeStr}
                              {result?.cached ? ' (cache)' : ''}
                            </span>
                          </>
                        )}
                      </div>
                      {result?.error && (
                        <p className="mt-1 text-[10.5px] text-amber-700 leading-tight">{result.error}</p>
                      )}
                    </td>

                    {/* Harga Tiket.com */}
                    <td className="py-2.5 px-2 text-right align-middle font-mono text-[12.5px] font-medium tabular-nums whitespace-nowrap">
                      {isSyncing && !result ? (
                        <span className="inline-block h-4 w-20 bg-slate-100 rounded animate-pulse" />
                      ) : result?.tiketPrice != null ? (
                        <span className="text-slate-900">{formatIDR(result.tiketPrice)}</span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>

                    {/* Kompetitor Termurah */}
                    <td className="py-2.5 px-2 text-right align-middle whitespace-nowrap">
                      {isSyncing && !result ? (
                        <span className="inline-block h-4 w-24 bg-slate-100 rounded animate-pulse" />
                      ) : result?.cheapestCompetitor ? (
                        <div>
                          <div className="font-mono text-[12.5px] font-medium text-slate-900 tabular-nums">
                            {formatIDR(result.cheapestCompetitor.price)}
                          </div>
                          <div className="text-[10.5px] text-slate-500 max-w-[115px] truncate ml-auto">
                            {result.cheapestCompetitor.otaName}
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-400 font-mono">—</span>
                      )}
                    </td>

                    {/* Gap (Rp & %) */}
                    <td className="py-2.5 px-2 text-right align-middle whitespace-nowrap">
                      {isSyncing && !result ? (
                        <span className="inline-block h-4 w-20 bg-slate-100 rounded animate-pulse" />
                      ) : result?.gapAmount != null && result?.gapPercent != null ? (
                        <div
                          className={`font-mono tabular-nums ${
                            result.status === 'DISPARITY'
                              ? 'text-red-600'
                              : result.status === 'WIN'
                              ? 'text-emerald-600'
                              : 'text-[#0064D2]'
                          }`}
                        >
                          <div className="text-[12.5px] font-semibold">
                            {result.gapAmount > 0 ? '+' : ''}
                            {formatIDR(result.gapAmount)}
                          </div>
                          <div className="text-[10.5px] font-medium">
                            {formatGapPercent(result.gapPercent)}
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-400 font-mono">—</span>
                      )}
                    </td>

                    {/* Status Badge */}
                    <td className="py-2.5 px-2 align-middle">
                      {isSyncing && !result ? (
                        <span className="text-xs text-slate-500 whitespace-nowrap">Menarik data...</span>
                      ) : (
                        <StatusBadge status={result?.status} />
                      )}
                    </td>

                    {/* Inline H0, H+1, H+2, H+3, H+7, H+8, H+9 Horizon Cells */}
                    {horizons.map((horizon) => {
                      const key = makeResultKey(hotel.id, horizon.checkIn, horizon.checkOut);
                      const hRes = resultsByKey[key];
                      const isCellSyncing = Boolean(syncingKeys[key]);

                      let cellStyle =
                        'border-slate-200 bg-slate-50/70 text-slate-500 hover:border-[#0064D2]/50 hover:bg-[#EEF6FF]/40';
                      if (hRes?.status === 'WIN') {
                        cellStyle =
                          'border-emerald-200 bg-emerald-50/80 text-emerald-800 hover:border-emerald-400';
                      } else if (hRes?.status === 'PARITY') {
                        cellStyle =
                          'border-[#BFD9FF] bg-[#EEF6FF]/80 text-[#0064D2] hover:border-[#0064D2]';
                      } else if (hRes?.status === 'DISPARITY') {
                        cellStyle =
                          'border-red-200 bg-red-50/85 text-red-700 hover:border-red-400';
                      } else if (hRes?.status === 'SOLD_OUT') {
                        cellStyle =
                          'border-slate-200 bg-slate-100/80 text-slate-600 hover:border-slate-400';
                      }

                      return (
                        <td
                          key={horizon.label}
                          className="py-2 px-0.5 align-middle"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => onInspectHorizonCell(hotel, horizon)}
                            aria-label={`${hotel.name} ${horizon.label} (${horizon.shortDate})`}
                            title={
                              hRes
                                ? `${hotel.name} · ${horizon.label} (${horizon.shortDate}): Tiket ${formatIDR(
                                    hRes.tiketPrice
                                  )} vs ${hRes.cheapestCompetitor?.otaName ?? '-'} ${formatIDR(
                                    hRes.cheapestCompetitor?.price
                                  )}`
                                : `Klik untuk cek tarif ${hotel.name} pada ${horizon.shortDate}`
                            }
                            className={`w-full min-h-[44px] px-1.5 py-1 rounded-md border text-left transition-colors cursor-pointer ${cellStyle}`}
                          >
                            {isCellSyncing && !hRes ? (
                              <div className="space-y-1.5 py-0.5">
                                <div className="h-3 w-11 bg-slate-200/80 rounded animate-pulse" />
                                <div className="h-2.5 w-8 bg-slate-200/60 rounded animate-pulse" />
                              </div>
                            ) : !hRes ? (
                              <div>
                                <div className="text-[10.5px] font-mono text-slate-400">—</div>
                                <div className="text-[9.5px] text-slate-400">Cek</div>
                              </div>
                            ) : hRes.status === 'SOLD_OUT' ? (
                              <div>
                                <div className="text-[10.5px] font-semibold text-slate-600 leading-tight">
                                  Sold Out
                                </div>
                                <div className="text-[9.5px] font-mono text-slate-500 tabular-nums truncate">
                                  {hRes.cheapestCompetitor
                                    ? formatCompactIDR(hRes.cheapestCompetitor.price)
                                    : 'Unlisted'}
                                </div>
                              </div>
                            ) : (
                              <div>
                                <div className="font-mono text-[10.5px] font-bold text-slate-900 tabular-nums truncate">
                                  {formatCompactIDR(hRes.tiketPrice)}
                                </div>
                                <div className="text-[9.5px] font-semibold tabular-nums truncate">
                                  {hRes.gapPercent != null
                                    ? `${formatGapPercent(hRes.gapPercent)} · ${
                                        hRes.status === 'DISPARITY'
                                          ? 'Lose'
                                          : hRes.status === 'WIN'
                                          ? 'Win'
                                          : 'Parity'
                                      }`
                                    : hRes.status === 'WIN'
                                    ? 'Win'
                                    : 'Parity'}
                                </div>
                              </div>
                            )}
                          </button>
                        </td>
                      );
                    })}

                    {/* Aksi */}
                    <td
                      className={`py-2.5 px-2.5 text-right align-middle whitespace-nowrap lg:sticky lg:right-0 z-10 lg:shadow-[-1px_0_0_0_rgba(226,232,240,1)] transition-colors ${
                        isSelected
                          ? 'bg-[#F3F8FF]'
                          : 'bg-white group-hover:bg-slate-50'
                      }`}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onSyncHotel(hotel)}
                          disabled={isSyncing}
                          aria-label={`Sync ${hotel.name}`}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 hover:border-slate-400 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <RefreshCw
                            className={`w-3 h-3 text-[#0064D2] ${isSyncing ? 'animate-spin' : ''}`}
                            aria-hidden="true"
                          />
                          <span>{isSyncing ? 'Sync...' : 'Sync'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectHotel(hotel.id)}
                          aria-label={`Lihat detail ${hotel.name}`}
                          className="inline-flex items-center gap-0.5 px-2 py-1 text-[11px] font-semibold text-[#0064D2] bg-[#EEF6FF] hover:bg-[#DCEBFF] rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <span>Detail</span>
                          <ChevronRight className="w-3 h-3" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
