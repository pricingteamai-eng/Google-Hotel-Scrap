import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, RotateCcw } from 'lucide-react';
import type {
  ColumnFilterState,
  ColumnStatusFilter,
  EntityStatusFilter,
  MatrixSortState,
} from '../types/parity.ts';
import type { CompetitorOtaOption } from '../utils/matrixSortFilter.ts';
import type { HorizonWindow } from '../utils/parity.ts';

export type ActiveHeaderMenu =
  | { kind: 'name'; triggerEl: HTMLElement }
  | { kind: 'competitor'; triggerEl: HTMLElement }
  | { kind: 'gap'; triggerEl: HTMLElement }
  | { kind: 'status'; triggerEl: HTMLElement }
  | { kind: 'date'; horizon: HorizonWindow; triggerEl: HTMLElement };

interface MatrixHeaderMenuProps {
  activeMenu: ActiveHeaderMenu | null;
  sortState: MatrixSortState;
  columnFilters: ColumnFilterState;
  availableOtas: CompetitorOtaOption[];
  onClose: () => void;
  onChangeSort: (nextSort: MatrixSortState) => void;
  onChangeColumnFilters: (
    updater: (prev: ColumnFilterState) => ColumnFilterState
  ) => void;
}

function MenuOption({
  label,
  active,
  onClick,
  trailing,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  trailing?: string | number;
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={active}
      onClick={onClick}
      className={`w-full px-2.5 py-1.5 text-left text-xs rounded-md flex items-center justify-between gap-2 transition-colors cursor-pointer ${
        active
          ? 'bg-[#EEF6FF] text-[#0064D2] font-semibold'
          : 'text-slate-700 hover:bg-slate-100 font-medium'
      }`}
    >
      <span className="leading-snug">{label}</span>
      <span className="inline-flex items-center gap-1.5 shrink-0">
        {trailing != null && (
          <span className="text-[10px] font-mono tabular-nums text-slate-400">
            {trailing}
          </span>
        )}
        {active && <Check className="w-3.5 h-3.5 text-[#0064D2]" aria-hidden="true" />}
      </span>
    </button>
  );
}

export function MatrixHeaderMenu({
  activeMenu,
  sortState,
  columnFilters,
  availableOtas,
  onClose,
  onChangeSort,
  onChangeColumnFilters,
}: MatrixHeaderMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ top: number; left: number; maxHeight: number }>({
    top: 0,
    left: 0,
    maxHeight: 380,
  });

  useLayoutEffect(() => {
    if (!activeMenu) return;
    const rect = activeMenu.triggerEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const menuWidth = Math.min(264, vw - 16);

    const preferRightAlign = activeMenu.kind === 'competitor' || activeMenu.kind === 'gap';
    const rawLeft = preferRightAlign ? rect.right - menuWidth : rect.left;
    const left = Math.max(8, Math.min(rawLeft, vw - menuWidth - 8));

    const spaceBelow = vh - rect.bottom - 14;
    const spaceAbove = rect.top - 14;
    const openUpward = spaceBelow < 220 && spaceAbove > spaceBelow;

    const measuredHeight = menuRef.current?.offsetHeight ?? 320;
    const maxHeight = Math.max(180, Math.min(400, openUpward ? spaceAbove : spaceBelow));
    const effectiveHeight = Math.min(measuredHeight, maxHeight);
    const top = openUpward
      ? Math.max(8, rect.top - effectiveHeight - 6)
      : Math.max(8, rect.bottom + 6);

    setCoords({ top, left, maxHeight });
  }, [activeMenu]);

  useEffect(() => {
    if (!activeMenu) return;

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (menuRef.current?.contains(target)) return;
      if (activeMenu.triggerEl.contains(target)) return;
      onClose();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        activeMenu.triggerEl.focus();
      }
    };

    const handleResize = () => onClose();

    document.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResize);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  }, [activeMenu, onClose]);

  if (!activeMenu || typeof document === 'undefined') return null;

  const isDateSortActive = (field: 'date_gap_desc' | 'date_tiket_asc', checkIn: string) =>
    sortState.field === field && sortState.checkIn === checkIn;

  const renderContent = () => {
    switch (activeMenu.kind) {
      case 'name': {
        const entityOptions: Array<{ id: EntityStatusFilter; label: string }> = [
          { id: 'ALL', label: 'Semua' },
          { id: 'LOCKED', label: 'ID Terkunci' },
          { id: 'UNRESOLVED', label: 'Belum Ada / Perlu Cek ID' },
        ];
        const hasActive =
          sortState.field === 'name_asc' ||
          sortState.field === 'name_desc' ||
          columnFilters.entityStatus !== 'ALL';

        return (
          <>
            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Urutkan Nama Hotel
            </div>
            <MenuOption
              label="Nama A → Z"
              active={sortState.field === 'name_asc'}
              onClick={() => {
                onChangeSort({ field: sortState.field === 'name_asc' ? 'none' : 'name_asc' });
                onClose();
              }}
            />
            <MenuOption
              label="Nama Z → A"
              active={sortState.field === 'name_desc'}
              onClick={() => {
                onChangeSort({ field: sortState.field === 'name_desc' ? 'none' : 'name_desc' });
                onClose();
              }}
            />

            <div className="my-1.5 border-t border-slate-100" />
            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Filter Status Entity ID
            </div>
            {entityOptions.map((opt) => (
              <MenuOption
                key={opt.id}
                label={opt.label}
                active={columnFilters.entityStatus === opt.id}
                onClick={() => {
                  onChangeColumnFilters((prev) => ({ ...prev, entityStatus: opt.id }));
                  onClose();
                }}
              />
            ))}

            <div className="my-1.5 border-t border-slate-100" />
            <button
              type="button"
              disabled={!hasActive}
              onClick={() => {
                onChangeColumnFilters((prev) => ({ ...prev, entityStatus: 'ALL' }));
                if (sortState.field === 'name_asc' || sortState.field === 'name_desc') {
                  onChangeSort({ field: 'none' });
                }
                onClose();
              }}
              className="w-full px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:text-red-700 hover:bg-red-50 disabled:opacity-40 disabled:pointer-events-none rounded-md flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reset Filter/Urutan</span>
            </button>
          </>
        );
      }

      case 'competitor': {
        const hasActive =
          sortState.field === 'comp_asc' ||
          sortState.field === 'comp_desc' ||
          columnFilters.competitorOta !== 'ALL';

        return (
          <>
            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Urutkan Harga Kompetitor
            </div>
            <MenuOption
              label="Harga Kompetitor Termurah"
              active={sortState.field === 'comp_asc'}
              onClick={() => {
                onChangeSort({ field: sortState.field === 'comp_asc' ? 'none' : 'comp_asc' });
                onClose();
              }}
            />
            <MenuOption
              label="Harga Kompetitor Termahal"
              active={sortState.field === 'comp_desc'}
              onClick={() => {
                onChangeSort({ field: sortState.field === 'comp_desc' ? 'none' : 'comp_desc' });
                onClose();
              }}
            />

            <div className="my-1.5 border-t border-slate-100" />
            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Filter OTA Kompetitor
            </div>
            <div className="max-h-44 overflow-y-auto space-y-0.5 pr-0.5">
              <MenuOption
                label="Semua OTA"
                active={columnFilters.competitorOta === 'ALL'}
                onClick={() => {
                  onChangeColumnFilters((prev) => ({ ...prev, competitorOta: 'ALL' }));
                  onClose();
                }}
              />
              {availableOtas.length === 0 ? (
                <p className="px-2.5 py-1.5 text-[11px] text-slate-400">
                  Belum ada data OTA pada tanggal fokus.
                </p>
              ) : (
                availableOtas.map((ota) => (
                  <MenuOption
                    key={ota.otaName}
                    label={ota.otaName}
                    trailing={ota.count}
                    active={
                      columnFilters.competitorOta.toLowerCase() === ota.otaName.toLowerCase()
                    }
                    onClick={() => {
                      onChangeColumnFilters((prev) => ({ ...prev, competitorOta: ota.otaName }));
                      onClose();
                    }}
                  />
                ))
              )}
            </div>

            <div className="my-1.5 border-t border-slate-100" />
            <button
              type="button"
              disabled={!hasActive}
              onClick={() => {
                onChangeColumnFilters((prev) => ({ ...prev, competitorOta: 'ALL' }));
                if (sortState.field === 'comp_asc' || sortState.field === 'comp_desc') {
                  onChangeSort({ field: 'none' });
                }
                onClose();
              }}
              className="w-full px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:text-red-700 hover:bg-red-50 disabled:opacity-40 disabled:pointer-events-none rounded-md flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reset Filter/Urutan</span>
            </button>
          </>
        );
      }

      case 'gap': {
        const gapSortFields = [
          'gap_amt_desc',
          'gap_amt_asc',
          'gap_pct_desc',
          'gap_pct_asc',
          'tiket_asc',
          'tiket_desc',
        ] as const;
        const hasActive = (gapSortFields as readonly string[]).includes(sortState.field);

        return (
          <>
            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Urutkan Gap & Harga Tiket
            </div>
            <MenuOption
              label="Gap Rp Terbesar"
              active={sortState.field === 'gap_amt_desc'}
              onClick={() => {
                onChangeSort({
                  field: sortState.field === 'gap_amt_desc' ? 'none' : 'gap_amt_desc',
                });
                onClose();
              }}
            />
            <MenuOption
              label="Gap Rp Terkecil"
              active={sortState.field === 'gap_amt_asc'}
              onClick={() => {
                onChangeSort({
                  field: sortState.field === 'gap_amt_asc' ? 'none' : 'gap_amt_asc',
                });
                onClose();
              }}
            />
            <MenuOption
              label="Gap % Terbesar"
              active={sortState.field === 'gap_pct_desc'}
              onClick={() => {
                onChangeSort({
                  field: sortState.field === 'gap_pct_desc' ? 'none' : 'gap_pct_desc',
                });
                onClose();
              }}
            />
            <MenuOption
              label="Gap % Terkecil"
              active={sortState.field === 'gap_pct_asc'}
              onClick={() => {
                onChangeSort({
                  field: sortState.field === 'gap_pct_asc' ? 'none' : 'gap_pct_asc',
                });
                onClose();
              }}
            />
            <div className="my-1 border-t border-slate-100" />
            <MenuOption
              label="Harga Tiket Termurah"
              active={sortState.field === 'tiket_asc'}
              onClick={() => {
                onChangeSort({ field: sortState.field === 'tiket_asc' ? 'none' : 'tiket_asc' });
                onClose();
              }}
            />
            <MenuOption
              label="Harga Tiket Termahal"
              active={sortState.field === 'tiket_desc'}
              onClick={() => {
                onChangeSort({ field: sortState.field === 'tiket_desc' ? 'none' : 'tiket_desc' });
                onClose();
              }}
            />

            <div className="my-1.5 border-t border-slate-100" />
            <button
              type="button"
              disabled={!hasActive}
              onClick={() => {
                if (hasActive) {
                  onChangeSort({ field: 'none' });
                }
                onClose();
              }}
              className="w-full px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:text-red-700 hover:bg-red-50 disabled:opacity-40 disabled:pointer-events-none rounded-md flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reset Filter/Urutan</span>
            </button>
          </>
        );
      }

      case 'status': {
        const statusOptions: Array<{ id: ColumnStatusFilter; label: string }> = [
          { id: 'ALL', label: 'Semua Status' },
          { id: 'DISPARITY', label: 'Disparity / Lose' },
          { id: 'PARITY', label: 'Parity' },
          { id: 'WIN', label: 'Win' },
          { id: 'SOLD_OUT', label: 'Sold Out' },
          { id: 'NOT_SYNCED', label: 'Belum Sync' },
        ];
        const hasActive =
          sortState.field === 'status_priority' || columnFilters.columnStatus !== 'ALL';

        return (
          <>
            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Urutkan Prioritas
            </div>
            <MenuOption
              label="Disparity → Parity → Win → Sold Out → Belum Sync"
              active={sortState.field === 'status_priority'}
              onClick={() => {
                onChangeSort({
                  field: sortState.field === 'status_priority' ? 'none' : 'status_priority',
                });
                onClose();
              }}
            />

            <div className="my-1.5 border-t border-slate-100" />
            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Filter Status Kolom
            </div>
            {statusOptions.map((opt) => (
              <MenuOption
                key={opt.id}
                label={opt.label}
                active={columnFilters.columnStatus === opt.id}
                onClick={() => {
                  onChangeColumnFilters((prev) => ({ ...prev, columnStatus: opt.id }));
                  onClose();
                }}
              />
            ))}

            <div className="my-1.5 border-t border-slate-100" />
            <button
              type="button"
              disabled={!hasActive}
              onClick={() => {
                onChangeColumnFilters((prev) => ({ ...prev, columnStatus: 'ALL' }));
                if (sortState.field === 'status_priority') {
                  onChangeSort({ field: 'none' });
                }
                onClose();
              }}
              className="w-full px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:text-red-700 hover:bg-red-50 disabled:opacity-40 disabled:pointer-events-none rounded-md flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reset Filter/Urutan</span>
            </button>
          </>
        );
      }

      case 'date': {
        const { horizon } = activeMenu;
        const isDisparityChecked = columnFilters.disparityCheckIns.includes(horizon.checkIn);
        const sortOnThisDate =
          (sortState.field === 'date_gap_desc' || sortState.field === 'date_tiket_asc') &&
          sortState.checkIn === horizon.checkIn;
        const hasActive = isDisparityChecked || sortOnThisDate;

        return (
          <>
            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              {horizon.label} · {horizon.shortDate}
            </div>
            <MenuOption
              label="Urutkan Gap Terbesar (Tanggal Ini)"
              active={isDateSortActive('date_gap_desc', horizon.checkIn)}
              onClick={() => {
                onChangeSort(
                  isDateSortActive('date_gap_desc', horizon.checkIn)
                    ? { field: 'none' }
                    : {
                        field: 'date_gap_desc',
                        checkIn: horizon.checkIn,
                        checkOut: horizon.checkOut,
                      }
                );
                onClose();
              }}
            />
            <MenuOption
              label="Urutkan Harga Tiket Termurah (Tanggal Ini)"
              active={isDateSortActive('date_tiket_asc', horizon.checkIn)}
              onClick={() => {
                onChangeSort(
                  isDateSortActive('date_tiket_asc', horizon.checkIn)
                    ? { field: 'none' }
                    : {
                        field: 'date_tiket_asc',
                        checkIn: horizon.checkIn,
                        checkOut: horizon.checkOut,
                      }
                );
                onClose();
              }}
            />

            <div className="my-1.5 border-t border-slate-100" />
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={isDisparityChecked}
              onClick={() => {
                onChangeColumnFilters((prev) => {
                  const exists = prev.disparityCheckIns.includes(horizon.checkIn);
                  return {
                    ...prev,
                    disparityCheckIns: exists
                      ? prev.disparityCheckIns.filter((d) => d !== horizon.checkIn)
                      : [...prev.disparityCheckIns, horizon.checkIn],
                  };
                });
                onClose();
              }}
              className={`w-full px-2.5 py-1.5 text-left text-xs rounded-md flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                isDisparityChecked
                  ? 'bg-red-50 text-red-700 font-semibold'
                  : 'text-slate-700 hover:bg-slate-100 font-medium'
              }`}
            >
              <span>Hanya Disparity di Tanggal Ini</span>
              <span
                className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                  isDisparityChecked
                    ? 'bg-red-600 border-red-600 text-white'
                    : 'bg-white border-slate-300'
                }`}
              >
                {isDisparityChecked && <Check className="w-3 h-3" aria-hidden="true" />}
              </span>
            </button>

            <div className="my-1.5 border-t border-slate-100" />
            <button
              type="button"
              disabled={!hasActive}
              onClick={() => {
                onChangeColumnFilters((prev) => ({
                  ...prev,
                  disparityCheckIns: prev.disparityCheckIns.filter((d) => d !== horizon.checkIn),
                }));
                if (sortOnThisDate) {
                  onChangeSort({ field: 'none' });
                }
                onClose();
              }}
              className="w-full px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:text-red-700 hover:bg-red-50 disabled:opacity-40 disabled:pointer-events-none rounded-md flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reset Filter/Urutan</span>
            </button>
          </>
        );
      }
    }
  };

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label="Menu urutkan dan filter kolom"
      style={{
        position: 'fixed',
        top: `${coords.top}px`,
        left: `${coords.left}px`,
        width: 'min(264px, calc(100vw - 16px))',
        maxHeight: `${coords.maxHeight}px`,
      }}
      className="z-50 overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-xl p-1.5 text-slate-800"
    >
      {renderContent()}
    </div>,
    document.body
  );
}
