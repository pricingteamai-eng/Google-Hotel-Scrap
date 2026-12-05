import { memo, useEffect, useRef } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleSlash,
  Equal,
  MapPin,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import type {
  HotelParityResult,
  HotelPortfolioItem,
  PageSizeOption,
  ParityStatus,
} from '../types/parity.ts';
import {
  formatCompactIDR,
  formatGapPercent,
  formatIDR,
  getHotelEntityId,
  makeResultKey,
  type CityCountItem,
  type HorizonWindow,
} from '../utils/parity.ts';

export type ParityFilter = 'ALL' | 'DISPARITY' | 'WIN' | 'SOLD_OUT';

interface ParityMatrixTableProps {
  hotels: HotelPortfolioItem[];
  filteredHotels: HotelPortfolioItem[];
  paginatedHotels: HotelPortfolioItem[];
  horizons: HorizonWindow[];
  activeCheckIn: string;
  activeCheckOut: string;
  resultsByHotelId: Record<string, HotelParityResult>;
  resultsByKey: Record<string, HotelParityResult>;
  syncingHotelIds: Record<string, boolean>;
  syncingKeys: Record<string, boolean>;
  selectedHotelId: string | null;
  activeFilter: ParityFilter;
  selectedCity: string;
  cityCounts: CityCountItem[];
  onlyDisparityHotels: boolean;
  disparityHotelsCount: number;
  searchQuery: string;
  currentPage: number;
  totalPages: number;
  pageSize: PageSizeOption;
  startIndex: number;
  endIndex: number;
  onChangeFilter: (filter: ParityFilter) => void;
  onChangeCity: (city: string) => void;
  onToggleOnlyDisparity: () => void;
  onChangeSearch: (query: string) => void;
  onChangePage: (page: number) => void;
  onChangePageSize: (size: PageSizeOption) => void;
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

function formatSyncTime(iso?: string): string | null {
  if (!iso) return null;
  try {
    return new Intl.DateTimeFormat('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return null;
  }
}

interface ParityMatrixRowProps {
  hotel: HotelPortfolioItem;
  horizons: HorizonWindow[];
  result?: HotelParityResult;
  resultsByKey: Record<string, HotelParityResult>;
  isSyncing: boolean;
  syncingKeys: Record<string, boolean>;
  isSelected: boolean;
  onSelectHotel: (hotelId: string) => void;
  onSyncHotel: (hotel: HotelPortfolioItem) => void;
  onInspectHorizonCell: (hotel: HotelPortfolioItem, horizon: HorizonWindow) => void;
}

const ParityMatrixRow = memo(function ParityMatrixRow({
  hotel,
  horizons,
  result,
  resultsByKey,
  isSyncing,
  syncingKeys,
  isSelected,
  onSelectHotel,
  onSyncHotel,
  onInspectHorizonCell,
}: ParityMatrixRowProps) {
  const timeStr = formatSyncTime(result?.fetchedAt);
  const entityId = getHotelEntityId(hotel) ?? result?.entityId ?? result?.propertyToken;

  return (
    <tr
      onClick={() => onSelectHotel(hotel.id)}
      className={`group transition-colors cursor-pointer ${
        isSelected ? 'bg-[#EEF6FF]/70' : 'hover:bg-slate-50/90'
      }`}
    >
      {/* Sticky Nama Hotel + Badge Label Kota */}
      <td
        className={`py-2.5 px-3 align-middle md:sticky md:left-0 z-10 md:shadow-[1px_0_0_0_rgba(226,232,240,1)] transition-colors ${
          isSelected ? 'bg-[#F3F8FF]' : 'bg-white group-hover:bg-slate-50'
        }`}
      >
        <div className="font-semibold text-[12.5px] text-slate-900 leading-snug">
          {hotel.name}
        </div>
        <div className="mt-1 flex items-center gap-1.5 text-[10.5px] text-slate-500 whitespace-nowrap">
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200/80 text-[10px] font-semibold text-slate-700 whitespace-nowrap shrink-0">
            <MapPin className="w-2.5 h-2.5 text-[#0064D2] shrink-0" aria-hidden="true" />
            {hotel.city}
          </span>
          <span className="shrink-0">{entityId ? 'Entity ID terkunci' : 'Auto-resolve'}</span>
          {timeStr && (
            <>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums shrink-0">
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

      {/* Inline H0..H+30 Horizon Cells */}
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
          isSelected ? 'bg-[#F3F8FF]' : 'bg-white group-hover:bg-slate-50'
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
});

export function ParityMatrixTable({
  hotels,
  filteredHotels,
  paginatedHotels,
  horizons,
  activeCheckIn,
  activeCheckOut,
  resultsByHotelId,
  resultsByKey,
  syncingHotelIds,
  syncingKeys,
  selectedHotelId,
  activeFilter,
  selectedCity,
  cityCounts,
  onlyDisparityHotels,
  disparityHotelsCount,
  searchQuery,
  currentPage,
  totalPages,
  pageSize,
  startIndex,
  endIndex,
  onChangeFilter,
  onChangeCity,
  onToggleOnlyDisparity,
  onChangeSearch,
  onChangePage,
  onChangePageSize,
  onSelectHotel,
  onSyncHotel,
  onSelectHorizonDate,
  onInspectHorizonCell,
  onOpenManageHotels,
  disparityScreenshotCount,
  onOpenDisparityScreenshots,
}: ParityMatrixTableProps) {
  const tableScrollRef = useRef<HTMLDivElement | null>(null);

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

  const filterButtons: Array<{ id: ParityFilter; label: string; count: number }> = [
    { id: 'ALL', label: 'All', count: counts.ALL },
    { id: 'DISPARITY', label: 'Disparity Only', count: counts.DISPARITY },
    { id: 'WIN', label: 'Win', count: counts.WIN },
    { id: 'SOLD_OUT', label: 'Sold Out', count: counts.SOLD_OUT },
  ];

  return (
    <section
      id="matrix-parity"
      aria-label="Tabel Matrix Parity Hotel"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Filter Tabs, City Filter, Disparity Toggle & Search Header */}
      <div className="p-4 sm:px-5 border-b border-slate-200 space-y-3">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="tablist"
              aria-label="Filter status parity tanggal aktif"
              className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit"
            >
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

            <button
              type="button"
              aria-pressed={onlyDisparityHotels}
              onClick={onToggleOnlyDisparity}
              className={`h-9 px-3 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                onlyDisparityHotels
                  ? 'bg-red-600 text-white border-red-600'
                  : 'bg-white text-slate-700 border-slate-300 hover:border-red-300 hover:text-red-700'
              }`}
            >
              <AlertTriangle
                className={`w-3.5 h-3.5 ${onlyDisparityHotels ? 'text-white' : 'text-red-600'}`}
                aria-hidden="true"
              />
              <span>Hanya Hotel dengan Disparity / Lose ({disparityHotelsCount})</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 justify-end">
            <div>
              <label htmlFor="city-filter-select" className="sr-only">
                Filter Label Kota
              </label>
              <select
                id="city-filter-select"
                value={selectedCity}
                onChange={(e) => onChangeCity(e.target.value)}
                className="h-9 px-3 text-xs font-semibold bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:border-[#0064D2] focus:ring-2 focus:ring-[#0064D2]/15 cursor-pointer"
              >
                <option value="ALL">Semua Kota ({hotels.length})</option>
                {cityCounts.map((item) => (
                  <option key={item.city} value={item.city}>
                    {item.city} ({item.count})
                  </option>
                ))}
              </select>
            </div>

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

            <div className="relative w-full sm:w-60">
              <label htmlFor="search-hotel" className="sr-only">
                Cari nama hotel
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
                placeholder="Cari nama hotel..."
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

        {/* City Filter Chips strip when more than 1 city */}
        {cityCounts.length > 1 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5" aria-label="Filter cepat kota">
            <button
              type="button"
              onClick={() => onChangeCity('ALL')}
              className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                selectedCity === 'ALL'
                  ? 'bg-[#0064D2] text-white border-[#0064D2]'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-[#EEF6FF] hover:text-[#0064D2]'
              }`}
            >
              Semua Kota ({hotels.length})
            </button>
            {cityCounts.slice(0, 12).map((item) => {
              const active = selectedCity.toLowerCase() === item.city.toLowerCase();
              return (
                <button
                  key={`chip-${item.city}`}
                  type="button"
                  onClick={() => onChangeCity(item.city)}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                    active
                      ? 'bg-[#0064D2] text-white border-[#0064D2]'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-[#EEF6FF] hover:text-[#0064D2]'
                  }`}
                >
                  {item.city} ({item.count})
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Unified Horizontal Table with Sticky Nama Hotel + Inline H0..H+30 */}
      {hotels.length === 0 ? (
        <div className="p-12 text-center">
          <p className="text-sm font-medium text-slate-800">Daftar hotel masih kosong</p>
          <p className="mt-1 text-xs text-slate-500">
            Tambahkan hotel secara manual atau impor CSV/JSON untuk mulai memantau rate parity.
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
            Ubah kata kunci pencarian, Label Kota, atau matikan filter disparity untuk melihat semua properti.
          </p>
          <button
            type="button"
            onClick={() => {
              onChangeFilter('ALL');
              onChangeCity('ALL');
              if (onlyDisparityHotels) onToggleOnlyDisparity();
              onChangeSearch('');
            }}
            className="mt-4 px-4 py-2 text-xs font-semibold text-[#0064D2] bg-[#EEF6FF] hover:bg-[#DCEBFF] rounded-lg transition-colors cursor-pointer"
          >
            Reset Semua Filter
          </button>
        </div>
      ) : (
        <>
          <div ref={tableScrollRef} className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                  <th
                    scope="col"
                    className="py-2.5 px-3 min-w-[225px] max-w-[260px] md:sticky md:left-0 z-20 bg-slate-50 md:shadow-[1px_0_0_0_rgba(226,232,240,1)]"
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
                {paginatedHotels.map((hotel) => (
                  <ParityMatrixRow
                    key={hotel.id}
                    hotel={hotel}
                    horizons={horizons}
                    result={resultsByHotelId[hotel.id]}
                    resultsByKey={resultsByKey}
                    isSyncing={Boolean(syncingHotelIds[hotel.id])}
                    syncingKeys={syncingKeys}
                    isSelected={selectedHotelId === hotel.id}
                    onSelectHotel={onSelectHotel}
                    onSyncHotel={onSyncHotel}
                    onInspectHorizonCell={onInspectHorizonCell}
                  />
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="px-4 sm:px-5 py-3 border-t border-slate-200 bg-slate-50/60 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
            <div className="flex flex-wrap items-center gap-3">
              <span className="tabular-nums">
                Menampilkan <span className="font-semibold text-slate-900">{startIndex + 1}–{endIndex}</span> dari{' '}
                <span className="font-semibold text-slate-900">{filteredHotels.length}</span> hotel
              </span>

              <div className="flex items-center gap-1.5">
                <label htmlFor="table-page-size" className="text-slate-500">
                  Baris/halaman:
                </label>
                <select
                  id="table-page-size"
                  value={pageSize}
                  onChange={(e) => onChangePageSize(Number(e.target.value) as PageSizeOption)}
                  className="h-8 px-2 text-xs font-semibold bg-white border border-slate-300 rounded-md text-slate-800 focus:outline-none focus:border-[#0064D2] cursor-pointer tabular-nums"
                >
                  <option value={15}>15</option>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                </select>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="font-mono text-xs text-slate-700 tabular-nums">
                Halaman {currentPage} / {totalPages}
              </span>
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onChangePage(currentPage - 1)}
                  disabled={currentPage <= 1}
                  aria-label="Halaman sebelumnya"
                  className="h-8 px-2.5 inline-flex items-center gap-1 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Prev</span>
                </button>
                <button
                  type="button"
                  onClick={() => onChangePage(currentPage + 1)}
                  disabled={currentPage >= totalPages}
                  aria-label="Halaman berikutnya"
                  className="h-8 px-2.5 inline-flex items-center gap-1 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
