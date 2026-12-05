import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  Copy,
  Download,
  ExternalLink,
  RefreshCw,
  X,
} from 'lucide-react';
import type {
  HotelParityResult,
  HotelPortfolioItem,
  HotelScreenshotResult,
} from '../types/parity.ts';
import {
  formatDateIndonesian,
  formatGapPercent,
  formatIDR,
  isSafeHttpUrl,
  makeResultKey,
} from '../utils/parity.ts';
import {
  buildScreenshotFilename,
  copyImageDataUrlToClipboard,
  downloadImageDataUrl,
} from '../utils/screenshot.ts';

export interface DisparitySlotItem {
  key: string;
  hotel: HotelPortfolioItem;
  result: HotelParityResult;
  horizonLabel?: string;
}

interface DisparityScreenshotsModalProps {
  isOpen: boolean;
  activeCheckIn: string;
  activeCheckOut: string;
  activeDateDisparities: DisparitySlotItem[];
  allHorizonDisparities: DisparitySlotItem[];
  screenshotsByKey: Record<string, HotelScreenshotResult>;
  capturingKeys: Record<string, boolean>;
  errorByKey: Record<string, string>;
  onClose: () => void;
  onCaptureScreenshot: (
    hotel: HotelPortfolioItem,
    checkIn: string,
    checkOut: string,
    forceRefresh?: boolean
  ) => Promise<HotelScreenshotResult | null>;
}

export function DisparityScreenshotsModal({
  isOpen,
  activeCheckIn,
  activeCheckOut,
  activeDateDisparities,
  allHorizonDisparities,
  screenshotsByKey,
  capturingKeys,
  errorByKey,
  onClose,
  onCaptureScreenshot,
}: DisparityScreenshotsModalProps) {
  const [scope, setScope] = useState<'active' | 'all'>('active');
  const [isBatchCapturing, setIsBatchCapturing] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{
    completed: number;
    total: number;
    currentLabel?: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [clipboardFeedback, setClipboardFeedback] = useState<string | null>(null);

  const wasOpenRef = useRef(false);
  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    wasOpenRef.current = isOpen;
    if (!justOpened) return;

    if (activeDateDisparities.length === 0 && allHorizonDisparities.length > 0) {
      setScope('all');
    } else {
      setScope('active');
    }
    setClipboardFeedback(null);
    setCopiedKey(null);
  }, [isOpen, activeDateDisparities.length, allHorizonDisparities.length]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
    function handleKey(e: KeyboardEvent) {
      onKey(e);
    }
  }, [isOpen, onClose]);

  const items = useMemo(
    () => (scope === 'active' ? activeDateDisparities : allHorizonDisparities),
    [scope, activeDateDisparities, allHorizonDisparities]
  );

  if (!isOpen) return null;

  const capturedItems = items.filter((item) => Boolean(screenshotsByKey[item.key]));

  const handleCaptureAll = async () => {
    if (isBatchCapturing || items.length === 0) return;
    setIsBatchCapturing(true);
    setClipboardFeedback(null);
    setBatchProgress({
      completed: 0,
      total: items.length,
      currentLabel: items[0].hotel.name,
    });

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      setBatchProgress({
        completed: i,
        total: items.length,
        currentLabel: `${item.hotel.name} (${item.horizonLabel ?? item.result.checkIn})`,
      });
      await onCaptureScreenshot(item.hotel, item.result.checkIn, item.result.checkOut, false);
    }

    setBatchProgress({
      completed: items.length,
      total: items.length,
    });
    setIsBatchCapturing(false);
    window.setTimeout(() => setBatchProgress(null), 1200);
  };

  const handleDownloadAll = () => {
    capturedItems.forEach((item, idx) => {
      const shot = screenshotsByKey[item.key];
      if (!shot) return;
      window.setTimeout(() => {
        downloadImageDataUrl(
          shot.imageDataUrl,
          buildScreenshotFilename(item.hotel.name, item.result.checkIn)
        );
      }, idx * 180);
    });
  };

  const handleCopyImage = async (item: DisparitySlotItem, shot: HotelScreenshotResult) => {
    const res = await copyImageDataUrlToClipboard(shot.imageDataUrl);
    if (res.ok) {
      setClipboardFeedback(null);
      setCopiedKey(item.key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === item.key ? null : prev)), 2500);
    } else {
      setClipboardFeedback(res.reason);
    }
  };

  const formatTime = (iso?: string) => {
    if (!iso) return '';
    try {
      return new Intl.DateTimeFormat('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(iso));
    } catch {
      return '';
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-slate-900/45 backdrop-blur-[1px]"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Rekap Screenshot Harga Disparity"
        className="relative z-10 w-full max-w-4xl bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-bold text-slate-900">
              Rekap Screenshot Harga Kalah (Disparity)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Tangkapan layar langsung halaman Google Hotels untuk hotel yang lebih mahal dari OTA kompetitor (tanpa Official Site).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal screenshot disparity"
            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Controls Strip */}
        <div className="px-6 py-3.5 bg-slate-50/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            <button
              type="button"
              onClick={() => setScope('active')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                scope === 'active'
                  ? 'bg-white text-[#0064D2] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Tanggal Aktif ({activeDateDisparities.length})
            </button>
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                scope === 'all'
                  ? 'bg-white text-[#0064D2] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Semua Horizon H0–H+30 ({allHorizonDisparities.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {capturedItems.length > 0 && (
              <button
                type="button"
                onClick={handleDownloadAll}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                <span>Unduh Semua PNG ({capturedItems.length})</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                void handleCaptureAll();
              }}
              disabled={isBatchCapturing || items.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0064D2] hover:bg-[#004BA0] disabled:bg-slate-300 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Camera
                className={`w-3.5 h-3.5 ${isBatchCapturing ? 'animate-pulse' : ''}`}
                aria-hidden="true"
              />
              <span>
                {isBatchCapturing ? 'Mengambil Screenshot...' : `Ambil Semua Screenshot (${items.length})`}
              </span>
            </button>
          </div>
        </div>

        {/* Progress / Feedback Alerts */}
        {(batchProgress || clipboardFeedback) && (
          <div className="px-6 py-2.5 border-b border-slate-200 bg-white space-y-2">
            {batchProgress && (
              <div>
                <div className="flex items-center justify-between text-xs text-slate-600 mb-1.5">
                  <span className="truncate">
                    Memproses screenshot Google Hotels
                    {batchProgress.currentLabel ? `: ${batchProgress.currentLabel}` : '...'}
                  </span>
                  <span className="font-mono font-semibold text-slate-800 tabular-nums shrink-0">
                    {batchProgress.completed} / {batchProgress.total}
                  </span>
                </div>
                <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#0064D2] transition-all duration-200 rounded-full"
                    style={{
                      width: `${Math.max(
                        Math.round((batchProgress.completed / Math.max(1, batchProgress.total)) * 100),
                        8
                      )}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {clipboardFeedback && (
              <p role="alert" className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 px-3 py-2 rounded-lg">
                {clipboardFeedback}
              </p>
            )}
          </div>
        )}

        {/* Body List */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {items.length === 0 ? (
            <div className="p-10 text-center border border-dashed border-slate-200 rounded-xl bg-slate-50/50">
              <p className="text-sm font-semibold text-slate-800">
                Tidak ada hotel berstatus DISPARITY / LOSE pada{' '}
                {scope === 'active'
                  ? `tanggal ${formatDateIndonesian(activeCheckIn)} – ${formatDateIndonesian(activeCheckOut)}`
                  : 'rentang H0–H+30'}
                .
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Lakukan Sync All terlebih dahulu atau ubah cakupan ke Semua Horizon untuk melihat daftar harga yang kalah.
              </p>
            </div>
          ) : (
            items.map((item) => {
              const key = makeResultKey(item.hotel.id, item.result.checkIn, item.result.checkOut);
              const shot = screenshotsByKey[key];
              const isCapturing = Boolean(capturingKeys[key]);
              const errMsg = errorByKey[key];
              const isCopied = copiedKey === key;
              const safeEvidenceUrl = isSafeHttpUrl(item.result.googleHotelsUrl)
                ? item.result.googleHotelsUrl
                : '#';

              return (
                <article
                  key={key}
                  className="border border-slate-200 rounded-xl bg-white overflow-hidden"
                >
                  <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-display text-sm font-bold text-slate-900">
                          {item.hotel.name}
                        </h3>
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded-md whitespace-nowrap">
                          <AlertTriangle className="w-3 h-3 text-red-600" aria-hidden="true" />
                          DISPARITY / LOSE
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                        <span>{item.hotel.city}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {item.horizonLabel ? `${item.horizonLabel} · ` : ''}
                          {formatDateIndonesian(item.result.checkIn)} –{' '}
                          {formatDateIndonesian(item.result.checkOut)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-slate-700 tabular-nums">
                          Tiket {formatIDR(item.result.tiketPrice)} vs{' '}
                          {item.result.cheapestCompetitor?.otaName ?? 'Kompetitor'}{' '}
                          {formatIDR(item.result.cheapestCompetitor?.price)}
                        </span>
                        {item.result.gapPercent != null && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono font-semibold text-red-600 tabular-nums">
                              {formatGapPercent(item.result.gapPercent)}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          void onCaptureScreenshot(
                            item.hotel,
                            item.result.checkIn,
                            item.result.checkOut,
                            Boolean(shot)
                          );
                        }}
                        disabled={isCapturing}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0064D2] bg-[#EEF6FF] hover:bg-[#DCEBFF] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${isCapturing ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        <span>
                          {isCapturing
                            ? 'Mengambil...'
                            : shot
                            ? 'Ambil Ulang'
                            : 'Ambil Screenshot'}
                        </span>
                      </button>

                      {shot && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              void handleCopyImage(item, shot);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            {isCopied ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                                <span className="text-emerald-700">Gambar Tersalin</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                                <span>Copy Gambar</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              downloadImageDataUrl(
                                shot.imageDataUrl,
                                buildScreenshotFilename(item.hotel.name, item.result.checkIn)
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Unduh PNG</span>
                          </button>
                        </>
                      )}

                      {safeEvidenceUrl !== '#' && (
                        <a
                          href={safeEvidenceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Buka Google Hotels ${item.hotel.name}`}
                          className="p-1.5 text-slate-400 hover:text-[#0064D2] rounded-md transition-colors"
                        >
                          <ExternalLink className="w-4 h-4" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  </div>

                  {/* Preview / Loading / Error Area */}
                  <div className="p-4 bg-slate-50/70">
                    {isCapturing && !shot ? (
                      <div className="h-48 rounded-lg border border-slate-200 bg-white flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
                        <RefreshCw className="w-5 h-5 text-[#0064D2] animate-spin" aria-hidden="true" />
                        <span>Merender halaman Google Hotels live di server...</span>
                      </div>
                    ) : errMsg && !shot ? (
                      <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
                        {errMsg}
                      </div>
                    ) : shot ? (
                      <div className="space-y-2">
                        <div className="rounded-lg border border-slate-200 overflow-hidden bg-white">
                          <img
                            src={shot.imageDataUrl}
                            alt={`Screenshot Google Hotels ${item.hotel.name} tanggal ${item.result.checkIn}`}
                            className="w-full h-auto max-h-[360px] object-contain bg-white"
                          />
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                          <span>
                            Sumber:{' '}
                            {shot.captureMode === 'live_rate_sheet'
                              ? 'Bukti Tarif Live Google Hotels (Server Render)'
                              : 'Halaman Live Google Hotels'}{' '}
                            ({item.result.checkIn})
                            {shot.cached ? ' · Cache 15m' : ''}
                          </span>
                          <span>Diambil pukul {formatTime(shot.capturedAt)}</span>
                        </div>
                      </div>
                    ) : (
                      <div className="py-5 text-center text-xs text-slate-500">
                        Klik <span className="font-semibold text-slate-700">Ambil Screenshot</span> di kanan atas kartu untuk menangkap tampilan Google Hotels hotel ini.
                      </div>
                    )}
                  </div>
                </article>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
