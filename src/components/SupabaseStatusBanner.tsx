import { useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronUp, Copy, RefreshCw } from 'lucide-react';
import type { StorageStatus } from '../types/parity.ts';

interface SupabaseStatusBannerProps {
  storageStatus: StorageStatus | null;
  isReloading: boolean;
  onReload: () => void;
}

export function SupabaseStatusBanner({
  storageStatus,
  isReloading,
  onReload,
}: SupabaseStatusBannerProps) {
  const [showSql, setShowSql] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  if (!storageStatus || storageStatus.ready) {
    return null;
  }

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(storageStatus.sqlSetup);
      setCopiedSql(true);
      window.setTimeout(() => setCopiedSql(false), 2500);
    } catch {
      setShowSql(true);
    }
  };

  return (
    <section
      role="status"
      aria-label="Status koneksi database Supabase"
      className="bg-amber-50/80 border border-amber-200 rounded-xl p-3.5 sm:px-5 space-y-3"
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <AlertTriangle
            className="w-4 h-4 text-amber-600 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <div className="min-w-0 space-y-0.5">
            <p className="text-xs sm:text-sm font-semibold text-amber-950">
              {storageStatus.missingEnv
                ? 'Supabase Belum Dikonfigurasi (Mode Memori Sementara Aktif)'
                : storageStatus.missingTables
                ? 'Tabel Supabase Belum Dibuat (Mode Memori Sementara Aktif)'
                : 'Koneksi Supabase Terkendala (Mode Memori Sementara Aktif)'}
            </p>
            <p className="text-xs text-amber-900/90 leading-relaxed">
              {storageStatus.message}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleCopySql()}
            className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-semibold text-amber-950 bg-white border border-amber-300 hover:bg-amber-100/70 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedSql ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                <span>SQL Setup Disalin</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-amber-700" aria-hidden="true" />
                <span>Salin SQL Setup</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowSql((prev) => !prev)}
            className="h-8 px-3 inline-flex items-center gap-1 text-xs font-semibold text-amber-900 bg-amber-100/80 hover:bg-amber-200/70 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>{showSql ? 'Tutup SQL' : 'Lihat SQL'}</span>
            {showSql ? (
              <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={onReload}
            disabled={isReloading}
            className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-[#0064D2] hover:bg-[#004BA0] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isReloading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{isReloading ? 'Memeriksa...' : 'Coba Hubungkan Ulang'}</span>
          </button>
        </div>
      </div>

      {showSql && (
        <div className="bg-slate-900 text-slate-100 rounded-lg p-3 overflow-x-auto">
          <pre className="font-mono text-[11px] leading-relaxed whitespace-pre">
            {storageStatus.sqlSetup}
          </pre>
        </div>
      )}
    </section>
  );
}
