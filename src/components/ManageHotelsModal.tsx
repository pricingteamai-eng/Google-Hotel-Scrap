import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  EntityResolveProgress,
  EntityResolveStatus,
  HotelPortfolioItem,
} from '../types/parity.ts';
import {
  DEFAULT_PORTFOLIO_CITY,
  extractEntityIdFromInput,
  getHotelEntityId,
  parseBulkHotelsInput,
} from '../utils/parity.ts';

type ManageHotelStatusFilter = 'all' | 'unresolved' | 'locked';

export interface EditHotelPayload {
  name: string;
  city: string;
  entityId: string;
  whatsappNumber: string;
}

interface ManageHotelsModalProps {
  isOpen: boolean;
  hotels: HotelPortfolioItem[];
  failedEntityHotelIds: Set<string>;
  entityResolveStatus: EntityResolveStatus;
  entityResolveProgress: EntityResolveProgress | null;
  onStartBatchEntityResolve: () => void;
  onPauseEntityResolve: () => void;
  onResumeEntityResolve: () => void;
  onCancelEntityResolve: () => void;
  onClose: () => void;
  onAddHotels: (items: Array<{ name: string; city: string; entityId?: string }>) => Promise<void> | void;
  onEditHotel: (
    hotelId: string,
    payload: EditHotelPayload
  ) => Promise<{ ok: boolean; error?: string; cacheCleared?: boolean }>;
  onDeleteHotel: (hotelId: string) => Promise<void> | void;
  onResetDefaults: () => Promise<void> | void;
  onImportPortfolioFile: (file: File) => Promise<void> | void;
  onExportCsv: () => void;
  onExportJson: () => void;
  onDownloadCsvTemplate: () => void;
  onDownloadExcelTemplate: () => void;
}

export function ManageHotelsModal({
  isOpen,
  hotels,
  failedEntityHotelIds,
  entityResolveStatus,
  entityResolveProgress,
  onStartBatchEntityResolve,
  onPauseEntityResolve,
  onResumeEntityResolve,
  onCancelEntityResolve,
  onClose,
  onAddHotels,
  onEditHotel,
  onDeleteHotel,
  onResetDefaults,
  onImportPortfolioFile,
  onExportCsv,
  onExportJson,
  onDownloadCsvTemplate,
  onDownloadExcelTemplate,
}: ManageHotelsModalProps) {
  const [activeTab, setActiveTab] = useState<'manual' | 'bulk' | 'csvjson'>('manual');
  const [statusFilter, setStatusFilter] = useState<ManageHotelStatusFilter>('all');
  const [hotelName, setHotelName] = useState('');
  const [city, setCity] = useState(DEFAULT_PORTFOLIO_CITY);
  const [entityIdInput, setEntityIdInput] = useState('');
  const [bulkText, setBulkText] = useState('');
  const [listSearch, setListSearch] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Inline row edit state
  const [editingHotelId, setEditingHotelId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editCity, setEditCity] = useState('');
  const [editEntityInput, setEditEntityInput] = useState('');
  const [editWhatsapp, setEditWhatsapp] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingHotelId) {
          setEditingHotelId(null);
          setEditError(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editingHotelId, isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) {
      setEditingHotelId(null);
      setEditError(null);
    }
  }, [isOpen]);

  const parsedBulk = useMemo(
    () => parseBulkHotelsInput(bulkText, DEFAULT_PORTFOLIO_CITY),
    [bulkText]
  );

  const lockedCount = useMemo(
    () => hotels.filter((h) => Boolean(getHotelEntityId(h))).length,
    [hotels]
  );
  const unresolvedCount = hotels.length - lockedCount;

  const filteredList = useMemo(() => {
    const q = listSearch.trim().toLowerCase();
    return hotels.filter((h) => {
      const hasEntity = Boolean(getHotelEntityId(h));
      if (statusFilter === 'locked' && !hasEntity) return false;
      if (statusFilter === 'unresolved' && hasEntity) return false;
      if (!q) return true;
      return (
        h.name.toLowerCase().includes(q) ||
        h.city.toLowerCase().includes(q) ||
        (getHotelEntityId(h) ?? '').toLowerCase().includes(q) ||
        (h.whatsappNumber ?? '').toLowerCase().includes(q)
      );
    });
  }, [hotels, listSearch, statusFilter]);

  if (!isOpen) return null;

  const isResolving = entityResolveStatus !== 'idle';
  const resolvePercent =
    entityResolveProgress && entityResolveProgress.total > 0
      ? Math.round((entityResolveProgress.completed / entityResolveProgress.total) * 100)
      : 0;

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleanName = hotelName.trim();
    const cleanCity = city.trim();
    const rawEntity = entityIdInput.trim();
    const extractedEntity = rawEntity ? extractEntityIdFromInput(rawEntity) : undefined;

    if (cleanName.length < 2) {
      setFormError('Nama hotel minimal 2 karakter.');
      return;
    }
    if (cleanCity.length < 2) {
      setFormError('Label kota wajib diisi.');
      return;
    }
    if (rawEntity && !extractedEntity) {
      setFormError(
        'Format Entity ID atau link Google Hotels tidak valid (contoh: Ch... atau URL /travel/hotels/entity/...).'
      );
      return;
    }

    setFormError(null);
    void onAddHotels([
      {
        name: cleanName,
        city: cleanCity,
        entityId: extractedEntity,
      },
    ]);
    setHotelName('');
    setEntityIdInput('');
  };

  const handleBulkSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (parsedBulk.length === 0) {
      setFormError(
        'Masukkan minimal 1 baris hotel dengan format: Nama Hotel, Kota, EntityId(opsional)'
      );
      return;
    }
    setFormError(null);
    void onAddHotels(parsedBulk);
    setBulkText('');
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void onImportPortfolioFile(file);
    }
    e.target.value = '';
  };

  const beginInlineEdit = (hotel: HotelPortfolioItem) => {
    setEditingHotelId(hotel.id);
    setEditName(hotel.name);
    setEditCity(hotel.city);
    setEditEntityInput(getHotelEntityId(hotel) ?? '');
    setEditWhatsapp(hotel.whatsappNumber ?? '');
    setEditError(null);
  };

  const cancelInlineEdit = () => {
    setEditingHotelId(null);
    setEditError(null);
  };

  const handleSaveInlineEdit = async (hotel: HotelPortfolioItem) => {
    const cleanName = editName.trim();
    const cleanCity = editCity.trim();
    const rawEntity = editEntityInput.trim();
    const extractedEntity = rawEntity ? extractEntityIdFromInput(rawEntity) : '';

    if (cleanName.length < 2) {
      setEditError('Nama hotel minimal 2 karakter.');
      return;
    }
    if (cleanCity.length < 2) {
      setEditError('Kota minimal 2 karakter.');
      return;
    }
    if (rawEntity && !extractedEntity) {
      setEditError(
        'Format Entity ID atau URL Google Hotels tidak valid (contoh: Chg... atau link /travel/hotels/entity/...).'
      );
      return;
    }

    setEditError(null);
    setIsSavingEdit(true);
    try {
      const outcome = await onEditHotel(hotel.id, {
        name: cleanName,
        city: cleanCity,
        entityId: extractedEntity ?? '',
        whatsappNumber: editWhatsapp.trim(),
      });
      if (!outcome.ok) {
        setEditError(outcome.error || 'Gagal menyimpan perubahan hotel.');
        return;
      }
      setEditingHotelId(null);
    } finally {
      setIsSavingEdit(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-slate-900/45"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Kelola Daftar Hotel"
        className="relative z-10 w-full max-w-3xl bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        {/* Modal Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">Kelola Daftar Hotel</h2>
            <p className="text-xs text-slate-500">
              Tambah manual, bulk paste, impor Excel/CSV/JSON, sunting inline, dan auto-resolve Entity ID batch.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal kelola hotel"
            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-4 sm:space-y-6">
          {/* Tabs */}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
            <button
              type="button"
              onClick={() => {
                setActiveTab('manual');
                setFormError(null);
              }}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'manual'
                  ? 'bg-white text-[#0064D2] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Tambah Manual
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('bulk');
                setFormError(null);
              }}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'bulk'
                  ? 'bg-white text-[#0064D2] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Bulk Paste
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('csvjson');
                setFormError(null);
              }}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'csvjson'
                  ? 'bg-white text-[#0064D2] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Import / Export Excel · CSV · JSON
            </button>
          </div>

          {formError && (
            <p
              role="alert"
              className="text-xs font-medium text-red-600 bg-red-50 border border-red-200 px-3 py-2 rounded-lg"
            >
              {formError}
            </p>
          )}

          {activeTab === 'manual' ? (
            <form onSubmit={handleManualSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="manual-hotel-name"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Nama Hotel
                  </label>
                  <input
                    id="manual-hotel-name"
                    type="text"
                    value={hotelName}
                    onChange={(e) => setHotelName(e.target.value)}
                    placeholder="Contoh: Pullman Ciawi Vimala Hills"
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0064D2] focus:ring-2 focus:ring-[#0064D2]/15"
                  />
                </div>
                <div>
                  <label
                    htmlFor="manual-hotel-city"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Label Kota
                  </label>
                  <input
                    id="manual-hotel-city"
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="Contoh: Bogor"
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0064D2] focus:ring-2 focus:ring-[#0064D2]/15"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="manual-hotel-entity"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Entity ID Google Hotels atau URL /travel/hotels/entity/... (opsional)
                </label>
                <input
                  id="manual-hotel-entity"
                  type="text"
                  value={entityIdInput}
                  onChange={(e) => setEntityIdInput(e.target.value)}
                  placeholder="Chg... atau tempel URL Google Hotels"
                  className="w-full h-10 px-3 text-sm font-mono bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0064D2] focus:ring-2 focus:ring-[#0064D2]/15"
                />
              </div>

              <button
                type="submit"
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#0064D2] hover:bg-[#004BA0] rounded-lg transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>Tambah ke Daftar</span>
              </button>
            </form>
          ) : activeTab === 'bulk' ? (
            <form onSubmit={handleBulkSubmit} className="space-y-3">
              <div>
                <label
                  htmlFor="bulk-hotels-input"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Tempel daftar hotel (1 baris per hotel, format: Nama Hotel, Kota, EntityID opsional)
                </label>
                <textarea
                  id="bulk-hotels-input"
                  rows={5}
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  placeholder={`Aston Bogor Hotel & Resort, Bogor\nNovotel Bogor Golf Resort, Bogor, ChI...\nPadma Hotel Bandung, Bandung`}
                  className="w-full p-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0064D2] focus:ring-2 focus:ring-[#0064D2]/15"
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-slate-500 tabular-nums">
                  {parsedBulk.length} hotel terdeteksi siap diimpor
                </span>
                <button
                  type="submit"
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#0064D2] hover:bg-[#004BA0] rounded-lg transition-colors cursor-pointer"
                >
                  <Upload className="w-4 h-4" aria-hidden="true" />
                  <span>Impor Semua</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-4 p-4 bg-slate-50 border border-slate-200 rounded-xl">
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-slate-900">
                  Import / Export Massal (Excel .xlsx/.xls · CSV · JSON)
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Header fleksibel (case-insensitive): wajib{' '}
                  <code className="font-mono whitespace-nowrap bg-white px-1.5 py-0.5 rounded border border-slate-200">
                    Nama Hotel
                  </code>{' '}
                  (atau <code className="font-mono whitespace-nowrap">name</code>) dan{' '}
                  <code className="font-mono whitespace-nowrap bg-white px-1.5 py-0.5 rounded border border-slate-200">
                    Kota
                  </code>{' '}
                  (atau <code className="font-mono whitespace-nowrap">city</code>); opsional{' '}
                  <code className="font-mono whitespace-nowrap bg-white px-1.5 py-0.5 rounded border border-slate-200">
                    Entity ID
                  </code>{' '}
                  dan{' '}
                  <code className="font-mono whitespace-nowrap bg-white px-1.5 py-0.5 rounded border border-slate-200">
                    WhatsApp
                  </code>
                  . Duplikat yang sudah terdaftar akan dilewati otomatis.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv,.json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv,application/json"
                  onChange={handleFileChange}
                  className="sr-only"
                  aria-label="Pilih file Excel, CSV, atau JSON"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#0064D2] hover:bg-[#004BA0] rounded-lg transition-colors cursor-pointer"
                >
                  <Upload className="w-4 h-4" aria-hidden="true" />
                  <span>Unggah Excel / CSV / JSON</span>
                </button>

                <button
                  type="button"
                  onClick={onDownloadExcelTemplate}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#004BA0] bg-[#EEF6FF] border border-[#BFD9FF] hover:bg-[#DCEBFF] rounded-lg transition-colors cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4 text-[#0064D2]" aria-hidden="true" />
                  <span>Unduh Template Excel (.xlsx)</span>
                </button>

                <button
                  type="button"
                  onClick={onDownloadCsvTemplate}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                  <span>Template CSV</span>
                </button>

                <button
                  type="button"
                  onClick={onExportCsv}
                  disabled={hotels.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                  <span>Export CSV ({hotels.length})</span>
                </button>

                <button
                  type="button"
                  onClick={onExportJson}
                  disabled={hotels.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                  <span>Export JSON ({hotels.length})</span>
                </button>
              </div>
            </div>
          )}

          {/* Active Portfolio List + Status Filters + Batch Auto-Resolve Entity ID */}
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-sm font-bold text-slate-900">
                  Daftar Hotel Aktif ({hotels.length})
                </h3>
                {(unresolvedCount > 0 || isResolving) && !isResolving && (
                  <button
                    type="button"
                    onClick={onStartBatchEntityResolve}
                    className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-[#0064D2] hover:bg-[#004BA0] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Auto-Resolve Entity ID ({unresolvedCount} Hotel)</span>
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={onResetDefaults}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-[#0064D2] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Pulihkan Default Bogor</span>
              </button>
            </div>

            {/* Batch Auto-Resolve Progress Panel */}
            {isResolving && entityResolveProgress && (
              <div
                aria-live="polite"
                className="p-3 bg-[#F8FAFC] border border-[#BFD9FF] rounded-lg space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <span className="font-semibold text-[#0064D2]">
                      {entityResolveStatus === 'paused'
                        ? 'Auto-Resolve Dijeda'
                        : entityResolveStatus === 'cooldown'
                        ? `Anti-429 Cool-down (${entityResolveProgress.cooldownSecondsRemaining ?? 5} dtk)`
                        : 'Mencari Entity ID Google Hotels'}
                    </span>
                    {entityResolveProgress.currentHotelName && (
                      <span className="text-slate-600 ml-1.5 truncate">
                        · {entityResolveProgress.currentHotelName}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono font-semibold text-slate-800 tabular-nums">
                      {entityResolveProgress.completed} / {entityResolveProgress.total} ({resolvePercent}%)
                    </span>
                    {entityResolveStatus === 'paused' ? (
                      <button
                        type="button"
                        onClick={onResumeEntityResolve}
                        className="h-7 px-2.5 inline-flex items-center gap-1 text-[11px] font-semibold text-white bg-[#0064D2] hover:bg-[#004BA0] rounded-md cursor-pointer"
                      >
                        <Play className="w-3 h-3" aria-hidden="true" />
                        <span>Resume</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={onPauseEntityResolve}
                        className="h-7 px-2.5 inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-300 hover:bg-amber-100 rounded-md cursor-pointer"
                      >
                        <Pause className="w-3 h-3" aria-hidden="true" />
                        <span>Pause</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onCancelEntityResolve}
                      className="h-7 px-2.5 inline-flex items-center gap-1 text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-md cursor-pointer"
                    >
                      <Square className="w-3 h-3" aria-hidden="true" />
                      <span>Cancel</span>
                    </button>
                  </div>
                </div>
                <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-200 rounded-full ${
                      entityResolveStatus === 'paused' ? 'bg-amber-500' : 'bg-[#0064D2]'
                    }`}
                    style={{ width: `${Math.max(resolvePercent, 4)}%` }}
                  />
                </div>
                <p className="text-[11px] text-slate-500 tabular-nums">
                  Berhasil terkunci: <strong className="text-emerald-700">{entityResolveProgress.resolvedCount}</strong> · Perlu cek ID: <strong className="text-amber-700">{entityResolveProgress.failedCount}</strong>
                </p>
              </div>
            )}

            {/* Status Filter Tabs + Search Input */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div
                role="tablist"
                aria-label="Filter status Entity ID hotel"
                className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === 'all'}
                  onClick={() => setStatusFilter('all')}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                    statusFilter === 'all'
                      ? 'bg-white text-[#0064D2] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Semua ({hotels.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === 'unresolved'}
                  onClick={() => setStatusFilter('unresolved')}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                    statusFilter === 'unresolved'
                      ? 'bg-white text-amber-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Belum Ada / Perlu Cek ID ({unresolvedCount})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === 'locked'}
                  onClick={() => setStatusFilter('locked')}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                    statusFilter === 'locked'
                      ? 'bg-white text-emerald-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  ID Terkunci ({lockedCount})
                </button>
              </div>

              <div className="relative flex-1 sm:max-w-[260px]">
                <Search
                  className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={listSearch}
                  onChange={(e) => setListSearch(e.target.value)}
                  placeholder="Cari nama, kota, Entity ID, WA..."
                  className="w-full h-9 pl-8 pr-3 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0064D2]"
                />
              </div>
            </div>

            {hotels.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-200 rounded-lg">
                Belum ada hotel dalam portofolio.
              </p>
            ) : filteredList.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-200 rounded-lg">
                Tidak ada hotel yang cocok dengan filter status atau kata kunci pencarian.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-72 overflow-y-auto">
                {filteredList.slice(0, 120).map((hotel) => {
                  const entityId = getHotelEntityId(hotel);
                  const isFailed = !entityId && failedEntityHotelIds.has(hotel.id);
                  const isEditingThis = editingHotelId === hotel.id;

                  if (isEditingThis) {
                    const extractedPreview = editEntityInput.trim()
                      ? extractEntityIdFromInput(editEntityInput.trim())
                      : null;
                    const originalEntity = entityId ?? '';
                    const isEntityChanging = (extractedPreview ?? '') !== originalEntity;

                    return (
                      <li key={hotel.id} className="p-3.5 bg-[#F8FAFC] space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#0064D2]">
                            Edit Detail Hotel
                          </span>
                          {isEntityChanging && (
                            <span className="text-[11px] font-medium text-amber-700">
                              Mengubah Entity ID akan menghapus cache harga lama hotel ini
                            </span>
                          )}
                        </div>

                        {editError && (
                          <p
                            role="alert"
                            className="text-xs font-medium text-red-600 bg-red-50 border border-red-200 px-2.5 py-1.5 rounded-md"
                          >
                            {editError}
                          </p>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div>
                            <label
                              htmlFor={`edit-name-${hotel.id}`}
                              className="block text-[11px] font-medium text-slate-600 mb-1"
                            >
                              Nama Hotel
                            </label>
                            <input
                              id={`edit-name-${hotel.id}`}
                              type="text"
                              value={editName}
                              onChange={(e) => setEditName(e.target.value)}
                              className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-[#0064D2]"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`edit-city-${hotel.id}`}
                              className="block text-[11px] font-medium text-slate-600 mb-1"
                            >
                              Kota
                            </label>
                            <input
                              id={`edit-city-${hotel.id}`}
                              type="text"
                              value={editCity}
                              onChange={(e) => setEditCity(e.target.value)}
                              className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-[#0064D2]"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`edit-entity-${hotel.id}`}
                              className="block text-[11px] font-medium text-slate-600 mb-1"
                            >
                              Entity ID / Tempel URL Google Hotels
                            </label>
                            <input
                              id={`edit-entity-${hotel.id}`}
                              type="text"
                              value={editEntityInput}
                              onChange={(e) => setEditEntityInput(e.target.value)}
                              placeholder="Kosongkan untuk buka kunci, atau tempel URL Google Hotels"
                              className="w-full h-9 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-[#0064D2]"
                            />
                            {editEntityInput.includes('google.com') && extractedPreview && (
                              <p className="mt-0.5 text-[10px] font-mono text-emerald-700">
                                Token terekstrak: {extractedPreview}
                              </p>
                            )}
                          </div>
                          <div>
                            <label
                              htmlFor={`edit-wa-${hotel.id}`}
                              className="block text-[11px] font-medium text-slate-600 mb-1"
                            >
                              Nomor WhatsApp
                            </label>
                            <input
                              id={`edit-wa-${hotel.id}`}
                              type="text"
                              value={editWhatsapp}
                              onChange={(e) => setEditWhatsapp(e.target.value)}
                              placeholder="Contoh: 6281234567890"
                              className="w-full h-9 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-[#0064D2]"
                            />
                          </div>
                        </div>

                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={cancelInlineEdit}
                            disabled={isSavingEdit}
                            className="h-8 px-3 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                          >
                            Batal
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleSaveInlineEdit(hotel)}
                            disabled={isSavingEdit}
                            className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-[#0064D2] hover:bg-[#004BA0] disabled:opacity-60 rounded-md cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{isSavingEdit ? 'Menyimpan...' : 'Simpan Perubahan'}</span>
                          </button>
                        </div>
                      </li>
                    );
                  }

                  return (
                    <li
                      key={hotel.id}
                      className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-medium text-slate-900 truncate">{hotel.name}</p>
                          {entityId ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                              <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                              ID Terkunci
                            </span>
                          ) : isFailed ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                              <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                              Perlu Cek ID
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200 rounded">
                              Belum Ada ID
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 truncate font-mono tabular-nums">
                          <span className="font-sans">{hotel.city}</span>
                          {entityId ? ` · ${entityId}` : ''}
                          {hotel.whatsappNumber ? ` · WA: ${hotel.whatsappNumber}` : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => beginInlineEdit(hotel)}
                          aria-label={`Edit ${hotel.name}`}
                          title="Edit detail hotel"
                          className="h-8 px-2.5 inline-flex items-center gap-1 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:border-[#BFD9FF] hover:text-[#0064D2] hover:bg-[#EEF6FF]/50 rounded-md transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteHotel(hotel.id)}
                          aria-label={`Hapus ${hotel.name}`}
                          className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  );
                })}
                {filteredList.length > 120 && (
                  <li className="px-4 py-2 text-xs text-slate-500 text-center bg-slate-50">
                    Menampilkan 120 dari {filteredList.length} hotel. Gunakan kotak pencarian di atas untuk menyaring.
                  </li>
                )}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
