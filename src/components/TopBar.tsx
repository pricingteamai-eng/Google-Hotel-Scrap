import { Building2, SlidersHorizontal } from 'lucide-react';

interface TopBarProps {
  hotelCount: number;
  onOpenManageHotels: () => void;
  onSelectFilter: (filter: 'ALL' | 'DISPARITY' | 'WIN' | 'SOLD_OUT') => void;
}

export function TopBar({ hotelCount, onOpenManageHotels, onSelectFilter }: TopBarProps) {
  return (
    <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
      <div className="max-w-[1360px] mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-3 md:gap-8">
        {/* Zone 1: Single-line brand mark */}
        <a
          href="#top"
          className="flex items-center gap-2 sm:gap-2.5 text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#0064D2] rounded-md"
        >
          <span
            aria-hidden="true"
            className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-[#0064D2] text-white flex items-center justify-center font-bold text-xs sm:text-sm tracking-tight"
          >
            t.
          </span>
          <span className="font-display font-bold text-base sm:text-lg tracking-tight text-slate-900">
            Tiket.com Rate Parity
          </span>
        </a>

        {/* Zone 2: Clean single-line navigation links */}
        <nav aria-label="Navigasi utama" className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          <button
            type="button"
            onClick={() => onSelectFilter('ALL')}
            className="hover:text-[#0064D2] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Semua Hotel
          </button>
          <button
            type="button"
            onClick={() => onSelectFilter('DISPARITY')}
            className="hover:text-[#0064D2] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Pantau Disparity
          </button>
          <button
            type="button"
            onClick={() => onSelectFilter('WIN')}
            className="hover:text-[#0064D2] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Kompetitif Win
          </button>
          <a
            href="#matrix-parity"
            className="hover:text-[#0064D2] transition-colors whitespace-nowrap shrink-0"
          >
            Matrix Harga
          </a>
        </nav>

        {/* Zone 3: Single primary management action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onOpenManageHotels}
            className="inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 hover:border-slate-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#0064D2]"
          >
            <Building2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#0064D2]" aria-hidden="true" />
            <span>Kelola Hotel ({hotelCount})</span>
            <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400 hidden sm:inline" aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
}
