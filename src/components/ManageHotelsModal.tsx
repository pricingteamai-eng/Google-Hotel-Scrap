import { useEffect, useState, type FormEvent } from 'react';
import { Plus, RotateCcw, Trash2, Upload, X } from 'lucide-react';
import type { HotelPortfolioItem } from '../types/parity.ts';
import { DEFAULT_PORTFOLIO_CITY, parseBulkHotelsInput } from '../utils/parity.ts';

interface ManageHotelsModalProps {
  isOpen: boolean;
  hotels: HotelPortfolioItem[];
  onClose: () => void;
  onAddHotels: (items: Array<{ name: string; city: string; propertyToken?: string }>) => void;
  onDeleteHotel: (hotelId: string) => void;
  onResetDefaults: () => void;
}

export function ManageHotelsModal({
  isOpen,
  hotels,
  onClose,
  onAddHotels,
  onDeleteHotel,
  onResetDefaults,
}: ManageHotelsModalProps) {
  const [activeTab, setActiveTab] = useState<'manual' | 'bulk'>('manual');
  const [hotelName, setHotelName] = useState('');
  const [city, setCity] = useState(DEFAULT_PORTFOLIO_CITY);
  const [propertyToken, setPropertyToken] = useState('');
  const [bulkText, setBulkText] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const parsedBulk = parseBulkHotelsInput(bulkText, DEFAULT_PORTFOLIO_CITY);

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleanName = hotelName.trim();
    const cleanCity = city.trim();
    const cleanToken = propertyToken.trim();

    if (cleanName.length < 2) {
      setFormError('Nama hotel minimal 2 karakter.');
      return;
    }
    if (cleanCity.length < 2) {
      setFormError('Nama kota wajib diisi.');
      return;
    }
    if (cleanToken && !/^Ch[A-Za-z0-9_-]{6,100}$/.test(cleanToken)) {
      setFormError('Format Property Token harus diawali "Ch..." (atau kosongkan untuk auto-resolve).');
      return;
    }

    setFormError(null);
    onAddHotels([
      {
        name: cleanName,
        city: cleanCity,
        propertyToken: cleanToken || undefined,
      },
    ]);
    setHotelName('');
    setPropertyToken('');
  };

  const handleBulkSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (parsedBulk.length === 0) {
      setFormError('Masukkan minimal 1 baris hotel dengan format: Nama Hotel, Kota');
      return;
    }
    setFormError(null);
    onAddHotels(parsedBulk);
    setBulkText('');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Kelola Daftar Hotel"
        className="relative z-10 w-full max-w-2xl bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
      >
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">Kelola Daftar Hotel</h2>
            <p className="text-xs text-slate-500">
              Tambah properti secara manual atau bulk paste untuk monitoring rate parity.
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
        <div className="p-6 overflow-y-auto space-y-6">
          {/* Tabs */}
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
            <button
              type="button"
              onClick={() => {
                setActiveTab('manual');
                setFormError(null);
              }}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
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
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                activeTab === 'bulk'
                  ? 'bg-white text-[#0064D2] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Bulk Paste
            </button>
          </div>

          {formError && (
            <p role="alert" className="text-xs font-medium text-red-600 bg-red-50 border border-red-200 px-3 py-2 rounded-lg">
              {formError}
            </p>
          )}

          {activeTab === 'manual' ? (
            <form onSubmit={handleManualSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="manual-hotel-name" className="block text-xs font-medium text-slate-700 mb-1">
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
                  <label htmlFor="manual-hotel-city" className="block text-xs font-medium text-slate-700 mb-1">
                    Kota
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
                <label htmlFor="manual-hotel-token" className="block text-xs font-medium text-slate-700 mb-1">
                  Property Token Google Hotels (opsional, otomatis dicari bila kosong)
                </label>
                <input
                  id="manual-hotel-token"
                  type="text"
                  value={propertyToken}
                  onChange={(e) => setPropertyToken(e.target.value)}
                  placeholder="Ch..."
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
          ) : (
            <form onSubmit={handleBulkSubmit} className="space-y-3">
              <div>
                <label htmlFor="bulk-hotels-input" className="block text-xs font-medium text-slate-700 mb-1">
                  Tempel daftar hotel (1 baris per hotel, format: Nama Hotel, Kota)
                </label>
                <textarea
                  id="bulk-hotels-input"
                  rows={5}
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  placeholder={`Aston Bogor Hotel & Resort, Bogor\nNovotel Bogor Golf Resort, Bogor\nPadma Hotel Bandung, Bandung`}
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
          )}

          {/* Active Portfolio List */}
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-sm font-bold text-slate-900">
                Daftar Hotel Aktif ({hotels.length})
              </h3>
              <button
                type="button"
                onClick={onResetDefaults}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-[#0064D2] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Pulihkan Default Bogor</span>
              </button>
            </div>

            {hotels.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-200 rounded-lg">
                Belum ada hotel dalam portofolio.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-60 overflow-y-auto">
                {hotels.map((hotel) => (
                  <li
                    key={hotel.id}
                    className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">{hotel.name}</p>
                      <p className="text-xs text-slate-500">
                        {hotel.city}
                        {hotel.propertyToken ? ` · ${hotel.propertyToken}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeleteHotel(hotel.id)}
                      aria-label={`Hapus ${hotel.name}`}
                      className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
