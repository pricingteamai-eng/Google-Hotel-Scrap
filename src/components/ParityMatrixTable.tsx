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
      <span
        title="Belum dilakukan sinkronisasi"
        className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 bg-slate-100 rounded-md whitespace-nowrap"
      >
        Belum Sync
      </span>
    );
  }

  switch (status) {
    case 'WIN':
      return (
        <span
          title="Tiket.com menang harga"
          className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md whitespace-nowrap"
        >
          <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" aria-hidden="true" />
          WIN
        </span>
      );
    case 'PARITY':
      return (
        <span
          title="Harga Tiket.com parity (selisih ≤ 1%)"
          className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold text-[#0064D2] bg-[#EEF6FF] border border-[#BFD9FF] rounded-md whitespace-nowrap"
        >
          <Equal className="w-3 h-3 text-[#0064D2] shrink-0" aria-hidden="true" />
          PARITY
        </span>
      );
    case 'DISPARITY':
      return (
        <span
          title="Disparity / Lose: Tiket.com lebih mahal dari kompetitor"
          className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded-md whitespace-nowrap"
        >
          <AlertTriangle className="w-3 h-3 text-red-600 shrink-0" aria-hidden="true" />
          DISPARITY
        </span>
      );
    case 'SOLD_OUT':
      return (
        <span
          title="Sold Out / Unlisted di Google Hotels"
          className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 bg-slate-100 border border-slate-200 rounded-md whitespace-nowrap"
        >
          <CircleSlash className="w-3 h-3 text-slate-500 shrink-0" aria-hidden="true" />
          SOLD OUT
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
  activeCheckIn: string;
  activeCheckOut: string;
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
  activeCheckIn,
  activeCheckOut,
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

  const stickyRowBg = isSelected ? 'bg-[#EEF6FF]' : 'bg-white group-hover:bg-slate-50';

  return (
    <tr
      onClick={() => onSelectHotel(hotel.id)}
      className={`group transition-colors cursor-pointer ${
        isSelected ? 'bg-[#EEF6FF]' : 'hover:bg-slate-50'
      }`}
    >
      {/* Frozen Col 1 (lg: left-0, w-202px): Nama Hotel + Badge Kota + Entity ID */}
      <td
        className={`py-2 px-2.5 align-middle min-w-[180px] lg:w-[202px] lg:min-w-[202px] lg:max-w-[202px] lg:sticky lg:left-0 lg:z-20 lg:shadow-[inset_-1px_0_0_0_rgba(226,232,240,0.85)] transition-colors ${stickyRowBg}`}
      >
        <div
          title={hotel.name}
          className="font-semibold text-[12px] text-slate-900 leading-snug truncate"
        >
          {hotel.name}
        </div>
        <div className="mt-1 flex items-center gap-1 text-[10px] text-slate-500 whitespace-nowrap overflow-hidden">
          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200/80 text-[10px] font-semibold text-slate-700 whitespace-nowrap shrink-0">
            <MapPin className="w-2.5 h-2.5 text-[#0064D2] shrink-0" aria-hidden="true" />
            {hotel.city}
          </span>
          <span className="truncate">
            {entityId ? 'Entity terkunci' : 'Auto-resolve'}
            {timeStr ? ` · ${timeStr}` : ''}
          </span>
        </div>
        {result?.error && (
          <p title={result.error} className="mt-1 text-[10px] text-amber-700 leading-tight truncate">
            {result.error}
          </p>
        )}
      </td>

      {/* Frozen Col 2 (lg: left-202px, w-114px): Kompetitor Termurah */}
      <td
        className={`py-2 px-2 text-right align-middle whitespace-nowrap min-w-[110px] lg:w-[114px] lg:min-w-[114px] lg:max-w-[114px] lg:sticky lg:left-[202px] lg:z-20 lg:shadow-[inset_-1px_0_0_0_rgba(226,232,240,0.85)] transition-colors ${stickyRowBg}`}
      >
        {isSyncing && !result ? (
          <div className="flex flex-col items-end gap-1">
            <span className="inline-block h-3.5 w-20 bg-slate-100 rounded animate-pulse" />
            <span className="inline-block h-2.5 w-14 bg-slate-100 rounded animate-pulse" />
          </div>
        ) : result?.cheapestCompetitor ? (
          <div className="min-w-0">
            <div className="font-mono text-[11.5px] font-semibold text-slate-900 tabular-nums">
              {formatIDR(result.cheapestCompetitor.price)}
            </div>
            <div
              title={result.cheapestCompetitor.otaName}
              className="text-[10px] text-slate-500 truncate"
            >
              {result.cheapestCompetitor.otaName}
            </div>
          </div>
        ) : (
          <span className="text-slate-400 font-mono text-xs">—</span>
        )}
      </td>

      {/* Frozen Col 3 (lg: left-316px, w-128px): Gap (Rp & %) + Info Harga Tiket.com */}
      <td
        className={`py-2 px-2 text-right align-middle whitespace-nowrap min-w-[122px] lg:w-[128px] lg:min-w-[128px] lg:max-w-[128px] lg:sticky lg:left-[316px] lg:z-20 lg:shadow-[inset_-1px_0_0_0_rgba(226,232,240,0.85)] transition-colors ${stickyRowBg}`}
      >
        {isSyncing && !result ? (
          <div className="flex flex-col items-end gap-1">
            <span className="inline-block h-3.5 w-20 bg-slate-100 rounded animate-pulse" />
            <span className="inline-block h-2.5 w-16 bg-slate-100 rounded animate-pulse" />
          </div>
        ) : result ? (
          <div className="min-w-0">
            {result.gapAmount != null && result.gapPercent != null ? (
              <div
                className={`font-mono tabular-nums ${
                  result.status === 'DISPARITY'
                    ? 'text-red-600'
                    : result.status === 'WIN'
                    ? 'text-emerald-600'
                    : 'text-[#0064D2]'
                }`}
              >
                <div className="text-[11.5px] font-bold leading-tight">
                  {result.gapAmount > 0 ? '+' : ''}
                  {formatIDR(result.gapAmount)}
                </div>
                <div className="text-[10px] font-semibold leading-tight">
                  {formatGapPercent(result.gapPercent)}
                </div>
              </div>
            ) : (
              <div className="text-slate-400 font-mono text-[11px] leading-tight">—</div>
            )}
            <div
              title={
                result.tiketPrice != null
                  ? `Harga Tiket.com: ${formatIDR(result.tiketPrice)}`
                  : 'Tiket.com Sold Out / Unlisted'
              }
              className="mt-0.5 text-[10px] text-slate-500 truncate"
            >
              <span>Tiket: </span>
              <span className="font-mono font-medium text-slate-700 tabular-nums">
                {result.tiketPrice != null ? formatIDR(result.tiketPrice) : 'Sold Out'}
              </span>
            </div>
          </div>
        ) : (
          <span className="text-slate-400 font-mono text-xs">—</span>
        )}
      </td>

      {/* Frozen Col 4 (lg: left-444px, w-104px): Status + Right Divider & Shadow */}
      <td
        className={`py-2 px-2 align-middle whitespace-nowrap min-w-[96px] lg:w-[104px] lg:min-w-[104px] lg:max-w-[104px] lg:sticky lg:left-[444px] lg:z-20 lg:shadow-[inset_-1px_0_0_0_rgba(203,213,225,1),6px_0_12px_-4px_rgba(15,23,42,0.12)] transition-colors ${stickyRowBg}`}
      >
        {isSyncing && !result ? (
          <span className="text-[11px] text-slate-500 whitespace-nowrap">Menarik...</span>
        ) : (
          <StatusBadge status={result?.status} />
        )}
      </td>

      {/* Inline Selected Date Columns */}
      {horizons.map((horizon) => {
        const key = makeResultKey(hotel.id, horizon.checkIn, horizon.checkOut);
        const hRes = resultsByKey[key];
        const isCellSyncing = Boolean(syncingKeys[key]);
        const isFocusedCol =
          horizon.checkIn === activeCheckIn && horizon.checkOut === activeCheckOut;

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
            key={horizon.checkIn}
            className={`py-2 px-1 align-middle ${isFocusedCol ? 'bg-[#EEF6FF]/35' : ''}`}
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
                  : `Klik untuk lihat detail ${hotel.name} pada ${horizon.shortDate}`
              }
              className={`block mx-auto w-full max-w-[148px] min-h-[44px] px-1.5 py-1 rounded-md border text-left transition-colors cursor-pointer ${
                isFocusedCol ? 'ring-1 ring-[#0064D2]/40' : ''
              } ${cellStyle}`}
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

      {/* Aksi (lg: sticky right-0) */}
      <td
        className={`py-2 px-2.5 text-right align-middle whitespace-nowrap lg:w-[132px] lg:min-w-[132px] lg:max-w-[132px] lg:sticky lg:right-0 lg:z-20 lg:shadow-[inset_1px_0_0_0_rgba(226,232,240,1),-6px_0_12px_-4px_rgba(15,23,42,0.08)] transition-colors ${stickyRowBg}`}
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
    const th = container.querySelector<HTMLElement>(`[data-horizon-col="${activeHorizon.checkIn}"]`);
    if (th) {
      const isDesktopFreeze = typeof window !== 'undefined' && window.innerWidth >= 1024;
      if (isDesktopFreeze) {
        const frozenLeftWidth = 548;
        const frozenRightWidth = 132;
        const scrollViewportWidth = Math.max(
          160,
          container.clientWidth - frozenLeftWidth - frozenRightWidth
        );
        const targetLeft = Math.max(
          0,
          th.offsetLeft -
            frozenLeftWidth -
            Math.max(12, Math.round((scrollViewportWidth - th.offsetWidth) / 2))
        );
        container.scrollTo({ left: targetLeft, behavior: 'smooth' });
      } else {
        th.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
      }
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
          <div ref={tableScrollRef} className="overflow-x-auto relative">
            <table className="w-full lg:table-fixed text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                  <th
                    scope="col"
                    className="py-2.5 px-2.5 min-w-[180px] lg:w-[202px] lg:min-w-[202px] lg:max-w-[202px] lg:sticky lg:left-0 lg:z-30 bg-slate-50 lg:shadow-[inset_-1px_0_0_0_rgba(226,232,240,0.85)]"
                  >
                    Nama Hotel
                  </th>
                  <th
                    scope="col"
                    className="py-2.5 px-2 text-right leading-tight min-w-[110px] lg:w-[114px] lg:min-w-[114px] lg:max-w-[114px] lg:sticky lg:left-[202px] lg:z-30 bg-slate-50 lg:shadow-[inset_-1px_0_0_0_rgba(226,232,240,0.85)]"
                  >
                    Kompetitor Termurah
                  </th>
                  <th
                    scope="col"
                    className="py-2.5 px-2 text-right leading-tight min-w-[122px] lg:w-[128px] lg:min-w-[128px] lg:max-w-[128px] lg:sticky lg:left-[316px] lg:z-30 bg-slate-50 lg:shadow-[inset_-1px_0_0_0_rgba(226,232,240,0.85)]"
                  >
                    <div>Gap (Rp & %)</div>
                    <div className="text-[9.5px] font-medium text-slate-400">vs Harga Tiket</div>
                  </th>
                  <th
                    scope="col"
                    className="py-2.5 px-2 whitespace-nowrap min-w-[96px] lg:w-[104px] lg:min-w-[104px] lg:max-w-[104px] lg:sticky lg:left-[444px] lg:z-30 bg-slate-50 lg:shadow-[inset_-1px_0_0_0_rgba(203,213,225,1),6px_0_12px_-4px_rgba(15,23,42,0.12)]"
                  >
                    Status
                  </th>
                  {horizons.map((horizon) => {
                    const isActiveDate =
                      horizon.checkIn === activeCheckIn && horizon.checkOut === activeCheckOut;
                    return (
                      <th
                        key={horizon.checkIn}
                        data-horizon-col={horizon.checkIn}
                        scope="col"
                        className="py-1.5 px-1 text-center w-[78px] min-w-[78px] whitespace-nowrap"
                      >
                        <button
                          type="button"
                          onClick={() => onSelectHorizonDate(horizon)}
                          title={`Fokuskan ringkasan kiri ke ${horizon.checkIn} – ${horizon.checkOut}`}
                          className={`mx-auto block w-full max-w-[148px] py-1 px-1.5 rounded-md transition-colors cursor-pointer ${
                            isActiveDate
                              ? 'bg-[#0064D2] text-white'
                              : 'hover:bg-slate-200/60 text-slate-700'
                          }`}
                        >
                          <div className="text-[11px] font-bold leading-tight">{horizon.label}</div>
                          <div
                            className={`text-[9.5px] font-medium tabular-nums ${
                              isActiveDate ? 'text-white/85' : 'text-slate-500'
                            }`}
                          >
                            {horizon.shortDate}
                          </div>
                        </button>
                      </th>
                    );
                  })}
                  <th
                    scope="col"
                    className="py-2.5 px-2.5 text-right whitespace-nowrap lg:w-[132px] lg:min-w-[132px] lg:max-w-[132px] lg:sticky lg:right-0 lg:z-30 bg-slate-50 lg:shadow-[inset_1px_0_0_0_rgba(226,232,240,1),-6px_0_12px_-4px_rgba(15,23,42,0.08)]"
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
                    activeCheckIn={activeCheckIn}
                    activeCheckOut={activeCheckOut}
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
