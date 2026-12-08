import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Coffee,
  Copy,
  Download,
  ExternalLink,
  Mail,
  MessageCircle,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  HotelParityResult,
  HotelPortfolioItem,
  HotelScreenshotResult,
} from '../types/parity.ts';
import {
  buildWhatsAppUrl,
  formatDateIndonesian,
  formatGapPercent,
  formatIDR,
  generateHotelReportMessage,
  getHorizonOffset,
  getHotelEntityId,
  getTieredCacheLabel,
  isOfficialWebsiteRate,
  isSafeHttpUrl,
  makeResultKey,
} from '../utils/parity.ts';
import {
  copyRichEmailToClipboard,
  generateMultiDateEmailHtml,
  generateMultiDateEmailPlainText,
  generateMultiDateWhatsAppReport,
  type DisparityReportEntry,
} from '../utils/report.ts';
import {
  createAllDisparitySelection,
  filterSelectedDisparityEntries,
  getDisparityEntryKey,
  getQuickHorizonButtons,
  reconcileSelectedDisparityKeys,
  toggleHorizonOffsetSelection,
  toggleSingleDisparityKey,
} from '../utils/reportSelection.ts';
import {
  buildScreenshotFilename,
  copyImageDataUrlToClipboard,
  downloadImageDataUrl,
} from '../utils/screenshot.ts';

type ReportScope = 'all_disparity' | 'selected_date';

interface InspectorDrawerProps {
  hotel: HotelPortfolioItem | null;
  result: HotelParityResult | null;
  screenshot: HotelScreenshotResult | null;
  isCapturingScreenshot: boolean;
  screenshotError: string | null;
  checkIn: string;
  checkOut: string;
  isSyncing: boolean;
  disparityEntries: DisparityReportEntry[];
  screenshotsByKey: Record<string, HotelScreenshotResult>;
  capturingKeys: Record<string, boolean>;
  onClose: () => void;
  onSyncHotel: (hotel: HotelPortfolioItem) => void;
  onCaptureScreenshot: (hotel: HotelPortfolioItem, forceRefresh?: boolean) => void;
  onCaptureMissingDisparityScreenshots: (
    hotel: HotelPortfolioItem,
    entries: DisparityReportEntry[]
  ) => Promise<void>;
  onSelectDisparityDate?: (checkIn: string, checkOut: string) => void;
  onUpdateWhatsapp: (hotelId: string, whatsappNumber: string) => void;
}

export function InspectorDrawer({
  hotel,
  result,
  screenshot,
  isCapturingScreenshot,
  screenshotError,
  checkIn,
  checkOut,
  isSyncing,
  disparityEntries,
  screenshotsByKey,
  capturingKeys,
  onClose,
  onSyncHotel,
  onCaptureScreenshot,
  onCaptureMissingDisparityScreenshots,
  onSelectDisparityDate,
  onUpdateWhatsapp,
}: InspectorDrawerProps) {
  const [reportScope, setReportScope] = useState<ReportScope>('all_disparity');
  const [selectedDisparityKeys, setSelectedDisparityKeys] = useState<Set<string>>(() => new Set());
  const [draftMessage, setDraftMessage] = useState('');
  const [copiedWa, setCopiedWa] = useState(false);
  const [emailFeedback, setEmailFeedback] = useState<string | null>(null);
  const [emailCopyError, setEmailCopyError] = useState<string | null>(null);
  const [imageCopied, setImageCopied] = useState(false);
  const [imageCopyError, setImageCopyError] = useState<string | null>(null);
  const [isDownloadingBatch, setIsDownloadingBatch] = useState(false);

  const lastHotelIdRef = useRef<string | null>(null);
  const knownDisparityKeysRef = useRef<Set<string>>(new Set());
  const userChangedScopeRef = useRef(false);
  const isDraftEditedRef = useRef(false);

  const fallbackGoogleUrl = hotel
    ? `https://www.google.com/travel/search?${new URLSearchParams({
        q: `${hotel.name} ${hotel.city}`.trim(),
        gl: 'id',
        hl: 'id',
        curr: 'IDR',
      }).toString()}`
    : 'https://www.google.com/travel/hotels?gl=id&hl=id&curr=IDR';

  const evidenceUrl =
    result && isSafeHttpUrl(result.googleHotelsUrl) ? result.googleHotelsUrl : fallbackGoogleUrl;

  const enrichedDisparityEntries = useMemo<DisparityReportEntry[]>(() => {
    if (!hotel) return [];
    return disparityEntries.map((entry) => {
      const key = makeResultKey(hotel.id, entry.result.checkIn, entry.result.checkOut);
      return {
        ...entry,
        screenshot: screenshotsByKey[key] ?? entry.screenshot ?? null,
      };
    });
  }, [disparityEntries, hotel, screenshotsByKey]);

  const disparityKeysSignature = useMemo(
    () => enrichedDisparityEntries.map(getDisparityEntryKey).join(','),
    [enrichedDisparityEntries]
  );

  // Synchronize scope + multi-select disparity checkboxes when opening/switching hotels or syncing new dates
  useEffect(() => {
    if (!hotel) {
      lastHotelIdRef.current = null;
      knownDisparityKeysRef.current = new Set();
      userChangedScopeRef.current = false;
      isDraftEditedRef.current = false;
      setSelectedDisparityKeys(new Set());
      return;
    }

    if (lastHotelIdRef.current !== hotel.id) {
      lastHotelIdRef.current = hotel.id;
      userChangedScopeRef.current = false;
      isDraftEditedRef.current = false;
      const initial = createAllDisparitySelection(enrichedDisparityEntries);
      knownDisparityKeysRef.current = initial.known;
      setSelectedDisparityKeys(initial.selected);
      setReportScope(enrichedDisparityEntries.length > 0 ? 'all_disparity' : 'selected_date');
      setCopiedWa(false);
      setEmailFeedback(null);
      setEmailCopyError(null);
      setImageCopied(false);
      setImageCopyError(null);
      return;
    }

    setSelectedDisparityKeys((prev) => {
      const reconciled = reconcileSelectedDisparityKeys(
        prev,
        knownDisparityKeysRef.current,
        enrichedDisparityEntries
      );
      knownDisparityKeysRef.current = reconciled.known;
      return reconciled.selected;
    });

    if (
      !userChangedScopeRef.current &&
      enrichedDisparityEntries.length > 0 &&
      reportScope !== 'all_disparity'
    ) {
      setReportScope('all_disparity');
    }
  }, [hotel?.id, disparityKeysSignature]);

  const selectedDisparityEntries = useMemo(
    () => filterSelectedDisparityEntries(enrichedDisparityEntries, selectedDisparityKeys),
    [enrichedDisparityEntries, selectedDisparityKeys]
  );

  const quickHorizonButtons = useMemo(
    () => getQuickHorizonButtons(enrichedDisparityEntries, selectedDisparityKeys),
    [enrichedDisparityEntries, selectedDisparityKeys]
  );

  const missingSelectedCount = useMemo(
    () => selectedDisparityEntries.filter((e) => !e.screenshot).length,
    [selectedDisparityEntries]
  );

  const selectedCapturedCount = selectedDisparityEntries.length - missingSelectedCount;

  const isBatchCapturing = useMemo(() => {
    if (!hotel) return false;
    return enrichedDisparityEntries.some(
      (entry) =>
        capturingKeys[makeResultKey(hotel.id, entry.result.checkIn, entry.result.checkOut)]
    );
  }, [capturingKeys, enrichedDisparityEntries, hotel]);

  const buildDraftForScope = (
    scope: ReportScope,
    customSelectedEntries = selectedDisparityEntries
  ): string => {
    if (!hotel) return '';
    if (scope === 'all_disparity' && enrichedDisparityEntries.length > 0) {
      if (customSelectedEntries.length === 0) {
        return 'Belum ada tanggal disparity yang dipilih. Centang minimal 1 tanggal kalah di atas untuk membuat pesan laporan.';
      }
      return generateMultiDateWhatsAppReport(hotel.name, hotel.city, customSelectedEntries);
    }
    if (result) {
      return generateHotelReportMessage(result);
    }
    const placeholderResult: HotelParityResult = {
      hotelId: hotel.id,
      hotelName: hotel.name,
      city: hotel.city,
      checkIn,
      checkOut,
      entityId: getHotelEntityId(hotel),
      googleHotelsUrl: fallbackGoogleUrl,
      rates: [],
      tiketPrice: null,
      cheapestCompetitor: null,
      gapAmount: null,
      gapPercent: null,
      status: 'SOLD_OUT',
      source: 'cache',
      cached: false,
      fetchedAt: new Date().toISOString(),
    };
    return generateHotelReportMessage(placeholderResult);
  };

  const selectedDisparitySignature = useMemo(
    () =>
      selectedDisparityEntries
        .map(
          (e) =>
            `${e.result.checkIn}:${e.result.tiketPrice ?? 'x'}:${e.result.cheapestCompetitor?.price ?? 'x'}:${
              e.screenshot ? '1' : '0'
            }`
        )
        .join('|'),
    [selectedDisparityEntries]
  );

  useEffect(() => {
    if (!hotel || isDraftEditedRef.current) return;
    setDraftMessage(buildDraftForScope(reportScope, selectedDisparityEntries));
  }, [
    hotel?.id,
    reportScope,
    checkIn,
    checkOut,
    result?.fetchedAt,
    result?.status,
    result?.tiketPrice,
    selectedDisparitySignature,
    enrichedDisparityEntries.length,
  ]);

  useEffect(() => {
    if (!hotel) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [hotel, onClose]);

  if (!hotel) return null;

  const isMultiDisparityMode =
    reportScope === 'all_disparity' && enrichedDisparityEntries.length > 0;

  const activeReportEntries: DisparityReportEntry[] = isMultiDisparityMode
    ? selectedDisparityEntries
    : result
    ? [{ result, screenshot }]
    : [];

  const activeReportCount = activeReportEntries.length;
  const isReportActionDisabled = activeReportCount === 0;
  const activeCapturedEntries = activeReportEntries.filter((e) =>
    Boolean(e.screenshot?.imageDataUrl)
  );

  const applyNewSelection = (nextKeys: Set<string>) => {
    isDraftEditedRef.current = false;
    setSelectedDisparityKeys(nextKeys);
    setCopiedWa(false);
    setEmailFeedback(null);
    setEmailCopyError(null);
    if (!userChangedScopeRef.current && enrichedDisparityEntries.length > 0) {
      setReportScope('all_disparity');
    }
  };

  const handleToggleDateKey = (entryKey: string) => {
    applyNewSelection(toggleSingleDisparityKey(selectedDisparityKeys, entryKey));
  };

  const handleSelectAllDates = () => {
    applyNewSelection(new Set(enrichedDisparityEntries.map(getDisparityEntryKey)));
  };

  const handleResetSelectedDates = () => {
    applyNewSelection(new Set());
  };

  const handleToggleQuickHorizon = (offset: number) => {
    applyNewSelection(
      toggleHorizonOffsetSelection(selectedDisparityKeys, enrichedDisparityEntries, offset)
    );
  };

  const handleSelectScope = (nextScope: ReportScope) => {
    userChangedScopeRef.current = true;
    isDraftEditedRef.current = false;
    setReportScope(nextScope);
    setDraftMessage(buildDraftForScope(nextScope, selectedDisparityEntries));
    setCopiedWa(false);
    setEmailFeedback(null);
    setEmailCopyError(null);
  };

  const handleCopyWa = async () => {
    if (isReportActionDisabled) return;
    try {
      await navigator.clipboard.writeText(draftMessage);
      setCopiedWa(true);
      window.setTimeout(() => setCopiedWa(false), 2500);
    } catch {
      const textarea = document.getElementById('wa-message-draft') as HTMLTextAreaElement | null;
      if (textarea) {
        textarea.select();
        document.execCommand('copy');
        setCopiedWa(true);
        window.setTimeout(() => setCopiedWa(false), 2500);
      }
    }
  };

  const handleCopyRichEmail = async () => {
    if (isReportActionDisabled) return;
    setEmailCopyError(null);
    setEmailFeedback(null);

    const html = generateMultiDateEmailHtml(hotel.name, hotel.city, activeReportEntries);
    const plain = generateMultiDateEmailPlainText(hotel.name, hotel.city, activeReportEntries);
    const res = await copyRichEmailToClipboard(html, plain);
    if (res.ok) {
      setEmailFeedback(
        res.withHtml
          ? activeCapturedEntries.length > 0
            ? 'Email + Gambar Tersalin'
            : 'Tabel Email Tersalin'
          : 'Email Teks Tersalin'
      );
      window.setTimeout(() => setEmailFeedback(null), 3000);
    } else {
      setEmailCopyError(res.reason);
    }
  };

  const handleDownloadAllPngs = async () => {
    if (isReportActionDisabled || activeCapturedEntries.length === 0 || isDownloadingBatch) return;
    setIsDownloadingBatch(true);
    try {
      for (const entry of activeCapturedEntries) {
        if (!entry.screenshot?.imageDataUrl) continue;
        downloadImageDataUrl(
          entry.screenshot.imageDataUrl,
          buildScreenshotFilename(hotel.name, entry.result.checkIn)
        );
        await new Promise((resolve) => window.setTimeout(resolve, 160));
      }
    } finally {
      setIsDownloadingBatch(false);
    }
  };

  const handleResetDraft = () => {
    isDraftEditedRef.current = false;
    setDraftMessage(buildDraftForScope(reportScope, selectedDisparityEntries));
  };

  const handleCopyScreenshot = async () => {
    if (!screenshot) return;
    const res = await copyImageDataUrlToClipboard(screenshot.imageDataUrl);
    if (res.ok) {
      setImageCopyError(null);
      setImageCopied(true);
      window.setTimeout(() => setImageCopied(false), 2500);
    } else {
      setImageCopyError(res.reason);
    }
  };

  const whatsappHref = buildWhatsAppUrl(draftMessage, hotel.whatsappNumber);

  const sourceLabel =
    result?.source === 'rpc'
      ? 'Google Travel Live (lvkpBc)'
      : result?.source === 'html_fallback'
      ? 'Google Travel HTML (ds:1)'
      : result?.source === 'error'
      ? 'Gagal Tarik Live'
      : 'Belum Sync';

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      {/* Backdrop */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-slate-900/40 transition-opacity"
      />

      {/* Slide-over Panel */}
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Detail parity ${hotel.name}`}
        className="relative z-10 w-full max-w-xl bg-white h-full border-l border-slate-200 shadow-2xl flex flex-col"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-bold text-slate-900 truncate">
              {hotel.name}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {hotel.city} · {formatDateIndonesian(checkIn)} – {formatDateIndonesian(checkOut)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup panel detail"
            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Quick Actions & Evidence Link */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div className="text-xs text-slate-500 space-y-0.5">
              <div>
                Sumber: <span className="font-medium text-slate-700">{sourceLabel}</span>
                {result?.cached ? ` · ${getTieredCacheLabel(getHorizonOffset(checkIn))}` : ''}
              </div>
              {(result?.entityId || result?.propertyToken || getHotelEntityId(hotel)) && (
                <div className="font-mono text-[11px] text-slate-400">
                  Entity ID: {result?.entityId ?? result?.propertyToken ?? getHotelEntityId(hotel)}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onSyncHotel(hotel)}
                disabled={isSyncing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 text-[#0064D2] ${isSyncing ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{isSyncing ? 'Menarik...' : 'Force Refresh'}</span>
              </button>

              <button
                type="button"
                onClick={() => onCaptureScreenshot(hotel, Boolean(screenshot))}
                disabled={isCapturingScreenshot}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0064D2] hover:bg-[#004BA0] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Camera
                  className={`w-3.5 h-3.5 ${isCapturingScreenshot ? 'animate-pulse' : ''}`}
                  aria-hidden="true"
                />
                <span>
                  {isCapturingScreenshot
                    ? 'Mengambil...'
                    : screenshot
                    ? 'Screenshot Ulang'
                    : 'Ambil Screenshot'}
                </span>
              </button>

              <a
                href={evidenceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0064D2] bg-[#EEF6FF] hover:bg-[#DCEBFF] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <span>Bukti Google Hotels</span>
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
            </div>
          </div>

          {/* Parity Snapshot Summary */}
          {result && (
            <div className="grid grid-cols-3 gap-3">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <p className="text-[11px] font-medium text-slate-500">Harga Tiket.com</p>
                <p className="mt-1 font-mono text-sm font-bold text-slate-900 tabular-nums">
                  {result.tiketPrice != null ? formatIDR(result.tiketPrice) : 'Sold Out'}
                </p>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <p className="text-[11px] font-medium text-slate-500">OTA Termurah</p>
                <p className="mt-1 font-mono text-sm font-bold text-slate-900 tabular-nums">
                  {result.cheapestCompetitor ? formatIDR(result.cheapestCompetitor.price) : '—'}
                </p>
                {result.cheapestCompetitor && (
                  <p className="text-[11px] text-slate-500 truncate">
                    {result.cheapestCompetitor.otaName}
                  </p>
                )}
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <p className="text-[11px] font-medium text-slate-500">Gap</p>
                <p
                  className={`mt-1 font-mono text-sm font-bold tabular-nums ${
                    result.status === 'DISPARITY'
                      ? 'text-red-600'
                      : result.status === 'WIN'
                      ? 'text-emerald-600'
                      : 'text-[#0064D2]'
                  }`}
                >
                  {result.gapPercent != null ? formatGapPercent(result.gapPercent) : '—'}
                </p>
                {result.gapAmount != null && (
                  <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                    {result.gapAmount > 0 ? '+' : ''}
                    {formatIDR(result.gapAmount)}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Multi-Date Losing Summary across H0-H+30 with Multi-Select Checkboxes & Quick Horizon Toggles */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900">
                  Ringkasan Tanggal Kalah (Tanggal Aktif): {enrichedDisparityEntries.length} Tanggal
                </h3>
                <p className="text-xs text-slate-500 tabular-nums">
                  {enrichedDisparityEntries.length === 0
                    ? 'Belum ditemukan tanggal disparity pada tanggal aktif yang sedang dipilih di tabel.'
                    : selectedDisparityEntries.length === 0
                    ? 'Belum ada tanggal dipilih. Centang tanggal di bawah atau klik tombol cepat.'
                    : `${selectedDisparityEntries.length} dari ${enrichedDisparityEntries.length} tanggal dipilih · ${selectedCapturedCount} sudah memiliki screenshot.`}
                </p>
              </div>
              {enrichedDisparityEntries.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (selectedDisparityEntries.length === 0 || isBatchCapturing) return;
                    void onCaptureMissingDisparityScreenshots(hotel, selectedDisparityEntries);
                  }}
                  disabled={isBatchCapturing || selectedDisparityEntries.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0064D2] hover:bg-[#004BA0] disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums"
                >
                  {isBatchCapturing ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      <span>Mengambil Screenshot...</span>
                    </>
                  ) : (
                    <>
                      <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {selectedDisparityEntries.length > 0 && missingSelectedCount === 0
                          ? `Perbarui Screenshot (${selectedDisparityEntries.length} Tanggal Terpilih)`
                          : `Ambil Screenshot (${selectedDisparityEntries.length} Tanggal Terpilih)`}
                      </span>
                    </>
                  )}
                </button>
              )}
            </div>

            {enrichedDisparityEntries.length > 0 && (
              <>
                {/* Quick Select & Horizon Toggles */}
                <div
                  className="flex flex-wrap items-center gap-1.5"
                  role="group"
                  aria-label="Pemilihan cepat tanggal kalah"
                >
                  <button
                    type="button"
                    onClick={handleSelectAllDates}
                    disabled={selectedDisparityEntries.length === enrichedDisparityEntries.length}
                    className="h-7 px-2.5 text-[11px] font-semibold text-[#0064D2] bg-white border border-[#BFD9FF] hover:bg-[#EEF6FF] disabled:opacity-45 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Pilih Semua
                  </button>
                  <button
                    type="button"
                    onClick={handleResetSelectedDates}
                    disabled={selectedDisparityEntries.length === 0}
                    className="h-7 px-2.5 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-45 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Reset
                  </button>

                  <span aria-hidden="true" className="h-4 w-px bg-slate-200 mx-0.5" />

                  {quickHorizonButtons.map((btn) => (
                    <button
                      key={`quick-${btn.label}`}
                      type="button"
                      onClick={() => handleToggleQuickHorizon(btn.offset)}
                      disabled={!btn.available}
                      aria-pressed={btn.active}
                      title={
                        btn.available
                          ? `Toggle tanggal kalah ${btn.label}`
                          : `Tidak ada disparity pada ${btn.label}`
                      }
                      className={`h-7 px-2.5 text-[11px] font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                        !btn.available
                          ? 'bg-slate-100 text-slate-400 border-slate-200 opacity-60 cursor-not-allowed'
                          : btn.active
                          ? 'bg-[#0064D2] text-white border-[#0064D2] cursor-pointer'
                          : 'bg-white text-slate-700 border-slate-300 hover:border-[#0064D2] hover:text-[#0064D2] cursor-pointer'
                      }`}
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>

                {/* Interactive Checkbox List */}
                <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-56 overflow-y-auto">
                  {enrichedDisparityEntries.map((entry) => {
                    const entryKey = getDisparityEntryKey(entry);
                    const isChecked = selectedDisparityKeys.has(entryKey);
                    const captureKey = makeResultKey(
                      hotel.id,
                      entry.result.checkIn,
                      entry.result.checkOut
                    );
                    const isEntryCapturing = Boolean(capturingKeys[captureKey]);
                    const isCurrentDate =
                      entry.result.checkIn === checkIn && entry.result.checkOut === checkOut;
                    const entryUrl = isSafeHttpUrl(entry.result.googleHotelsUrl)
                      ? entry.result.googleHotelsUrl
                      : fallbackGoogleUrl;

                    return (
                      <div
                        key={captureKey}
                        className={`px-3 py-2 flex items-center justify-between gap-2.5 text-xs transition-colors ${
                          isCurrentDate
                            ? 'bg-[#EEF6FF]/60'
                            : isChecked
                            ? 'bg-white'
                            : 'bg-slate-50/50 opacity-70'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => handleToggleDateKey(entryKey)}
                            aria-label={`Pilih tanggal ${
                              entry.horizonLabel ? `${entry.horizonLabel} ` : ''
                            }${formatDateIndonesian(entry.result.checkIn)}`}
                            className="w-4 h-4 rounded border-slate-300 accent-[#0064D2] cursor-pointer shrink-0"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              onSelectDisparityDate?.(entry.result.checkIn, entry.result.checkOut)
                            }
                            className="min-w-0 text-left flex-1 hover:text-[#0064D2] cursor-pointer"
                          >
                            <div className="font-semibold text-slate-900 truncate">
                              {entry.horizonLabel ? `${entry.horizonLabel} · ` : ''}
                              {formatDateIndonesian(entry.result.checkIn)}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono tabular-nums truncate">
                              Tiket {formatIDR(entry.result.tiketPrice)} vs{' '}
                              {entry.result.cheapestCompetitor?.otaName ?? 'OTA'}{' '}
                              {formatIDR(entry.result.cheapestCompetitor?.price)} (
                              {formatGapPercent(entry.result.gapPercent)})
                            </div>
                          </button>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={`text-[11px] font-semibold whitespace-nowrap ${
                              isEntryCapturing
                                ? 'text-[#0064D2]'
                                : entry.screenshot
                                ? 'text-emerald-700'
                                : 'text-slate-400'
                            }`}
                          >
                            {isEntryCapturing
                              ? 'Memproses...'
                              : entry.screenshot
                              ? 'Screenshot Siap'
                              : 'Belum'}
                          </span>
                          <a
                            href={entryUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Bukti Google Hotels ${entry.result.checkIn}`}
                            className="p-1 text-slate-400 hover:text-[#0064D2] rounded"
                          >
                            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                          </a>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          {/* Full OTA Comparison List */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="font-display text-sm font-bold text-slate-900">
                Daftar Harga Semua OTA di Google Hotels
              </h3>
              {result && result.rates.length > 0 && (
                <span className="text-xs text-slate-500 tabular-nums">
                  {result.rates.length} kanal
                </span>
              )}
            </div>

            {!result ? (
              <div className="p-5 bg-slate-50 border border-slate-200 rounded-lg text-center">
                <p className="text-sm text-slate-700 font-medium">
                  Hotel ini belum disinkronkan untuk tanggal {formatDateIndonesian(checkIn)}.
                </p>
                <button
                  type="button"
                  onClick={() => onSyncHotel(hotel)}
                  disabled={isSyncing}
                  className="mt-3 px-4 py-2 text-xs font-semibold text-white bg-[#0064D2] hover:bg-[#004BA0] rounded-lg transition-colors cursor-pointer"
                >
                  Tarik Harga Live Sekarang
                </button>
              </div>
            ) : result.rates.length === 0 ? (
              <div className="p-4 bg-amber-50/70 border border-amber-200 rounded-lg text-xs text-amber-900 space-y-1.5">
                <p className="font-semibold">Tidak ada tarif OTA yang berhasil ditarik</p>
                <p>
                  {result.error ||
                    'Google Hotels tidak menampilkan ketersediaan kamar untuk tanggal yang dipilih atau membatasi permintaan sementara.'}
                </p>
              </div>
            ) : (
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-60 overflow-y-auto">
                {result.rates.map((rate) => {
                  const isTiket = rate.otaName === 'Tiket.com';
                  const isOfficial = isOfficialWebsiteRate(rate);
                  const isCheapestCompetitor =
                    !isTiket &&
                    !isOfficial &&
                    result.cheapestCompetitor?.otaName === rate.otaName &&
                    result.cheapestCompetitor?.price === rate.price;
                  const hasValidUrl = isSafeHttpUrl(rate.bookingUrl);
                  const showOfficialTag =
                    isOfficial && !rate.otaName.startsWith('Official Site');

                  return (
                    <div
                      key={`${rate.otaName}-${rate.price}`}
                      className={`px-4 py-2.5 flex items-center justify-between gap-3 ${
                        isTiket ? 'bg-[#EEF6FF]/75' : isOfficial ? 'bg-slate-50/70' : 'bg-white'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-slate-900 truncate">
                            {rate.otaName}
                          </span>
                          {isCheapestCompetitor && (
                            <span className="text-[11px] font-semibold text-emerald-700 shrink-0">
                              · Kompetitor Termurah
                            </span>
                          )}
                          {isTiket && (
                            <span className="text-[11px] font-semibold text-[#0064D2] shrink-0">
                              · Kanal Anda
                            </span>
                          )}
                          {isOfficial && (
                            <span className="text-[11px] font-medium text-slate-500 shrink-0">
                              · Situs Resmi (Non-Kompetitor)
                            </span>
                          )}
                        </div>
                        {(rate.freeCancellation || rate.breakfastIncluded || showOfficialTag) && (
                          <div className="mt-0.5 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                            {rate.freeCancellation && (
                              <span className="inline-flex items-center gap-1">
                                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                                Pembatalan gratis
                              </span>
                            )}
                            {rate.breakfastIncluded && (
                              <span className="inline-flex items-center gap-1">
                                <Coffee className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
                                Sarapan termasuk
                              </span>
                            )}
                            {showOfficialTag && <span>Situs Resmi Hotel</span>}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                          {formatIDR(rate.price)}
                        </span>
                        {hasValidUrl && (
                          <a
                            href={rate.bookingUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Buka link ${rate.otaName}`}
                            className="p-1.5 text-slate-400 hover:text-[#0064D2] rounded-md transition-colors"
                          >
                            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Screenshot Bukti Google Hotels */}
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900">
                  Screenshot Halaman Google Hotels
                </h3>
                <p className="text-xs text-slate-500">
                  Tangkapan layar langsung dari server untuk lampiran bukti parity ke hotel.
                </p>
              </div>
              {!screenshot && (
                <button
                  type="button"
                  onClick={() => onCaptureScreenshot(hotel, false)}
                  disabled={isCapturingScreenshot}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0064D2] bg-[#EEF6FF] hover:bg-[#DCEBFF] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{isCapturingScreenshot ? 'Memproses...' : 'Ambil Screenshot'}</span>
                </button>
              )}
            </div>

            {isCapturingScreenshot && !screenshot ? (
              <div className="p-6 border border-slate-200 rounded-lg bg-slate-50 flex flex-col items-center justify-center gap-2 text-xs text-slate-600">
                <RefreshCw className="w-5 h-5 text-[#0064D2] animate-spin" aria-hidden="true" />
                <span>Mengambil tangkapan layar Google Hotels langsung dari server...</span>
              </div>
            ) : screenshotError && !screenshot ? (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
                {screenshotError}
              </div>
            ) : screenshot ? (
              <div className="space-y-3">
                <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50">
                  <img
                    src={screenshot.imageDataUrl}
                    alt={`Screenshot Google Hotels ${hotel.name} tanggal ${checkIn}`}
                    className="w-full h-auto max-h-72 object-contain bg-white"
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                  <span>
                    Sumber:{' '}
                    {screenshot.captureMode === 'live_rate_sheet'
                      ? 'Bukti Tarif Live Google Hotels (Server Render)'
                      : 'Halaman Live Google Hotels'}
                    {screenshot.cached ? ' · Cache 15m' : ''}
                  </span>
                  <span>
                    {new Intl.DateTimeFormat('id-ID', {
                      hour: '2-digit',
                      minute: '2-digit',
                    }).format(new Date(screenshot.capturedAt))}
                  </span>
                </div>

                {imageCopyError && (
                  <p role="alert" className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 px-3 py-2 rounded-lg">
                    {imageCopyError}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      void handleCopyScreenshot();
                    }}
                    className="flex-1 min-w-[140px] h-9 inline-flex items-center justify-center gap-1.5 px-3 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {imageCopied ? (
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
                        screenshot.imageDataUrl,
                        buildScreenshotFilename(hotel.name, checkIn)
                      )
                    }
                    className="flex-1 min-w-[140px] h-9 inline-flex items-center justify-center gap-1.5 px-3 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Unduh PNG</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-4 border border-dashed border-slate-200 rounded-lg bg-slate-50/60 text-xs text-slate-500">
                Belum ada screenshot untuk tanggal ini. Klik <span className="font-semibold text-slate-700">Ambil Screenshot</span> untuk menangkap bukti visual langsung dari Google Hotels.
              </div>
            )}
          </div>

          {/* Generator Pesan ke Hotel (Multi-Date Email & WhatsApp) */}
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-sm font-bold text-slate-900">
                Generator Pesan ke Revenue Manager Hotel
              </h3>
              <button
                type="button"
                onClick={handleResetDraft}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-[#0064D2] cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                Reset Draf
              </button>
            </div>

            {enrichedDisparityEntries.length > 0 && (
              <div
                role="tablist"
                aria-label="Cakupan laporan hotel"
                className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={reportScope === 'all_disparity'}
                  onClick={() => handleSelectScope('all_disparity')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                    reportScope === 'all_disparity'
                      ? 'bg-white text-[#0064D2] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Tanggal Kalah Terpilih ({selectedDisparityEntries.length}/{enrichedDisparityEntries.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={reportScope === 'selected_date'}
                  onClick={() => handleSelectScope('selected_date')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    reportScope === 'selected_date'
                      ? 'bg-white text-[#0064D2] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Tanggal Aktif ({formatDateIndonesian(checkIn)})
                </button>
              </div>
            )}

            <div>
              <label htmlFor="hotel-wa-number" className="block text-xs font-medium text-slate-600 mb-1">
                Nomor WhatsApp Revenue Manager (opsional)
              </label>
              <input
                id="hotel-wa-number"
                type="tel"
                value={hotel.whatsappNumber ?? ''}
                onChange={(e) => onUpdateWhatsapp(hotel.id, e.target.value)}
                placeholder="Contoh: 081234567890 (kosongkan untuk pilih kontak di WhatsApp)"
                className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0064D2] focus:ring-2 focus:ring-[#0064D2]/15"
              />
            </div>

            <div>
              <label htmlFor="wa-message-draft" className="block text-xs font-medium text-slate-600 mb-1">
                Draf Pesan Laporan (Bahasa Indonesia)
              </label>
              <textarea
                id="wa-message-draft"
                rows={10}
                value={draftMessage}
                onChange={(e) => {
                  isDraftEditedRef.current = true;
                  setDraftMessage(e.target.value);
                }}
                className="w-full p-3 text-xs leading-relaxed bg-slate-50 border border-slate-300 rounded-lg text-slate-800 focus:bg-white focus:outline-none focus:border-[#0064D2] focus:ring-2 focus:ring-[#0064D2]/15"
              />
            </div>

            {emailCopyError && (
              <p role="alert" className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 px-3 py-2 rounded-lg">
                {emailCopyError}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                disabled={isReportActionDisabled}
                onClick={() => {
                  void handleCopyRichEmail();
                }}
                className="h-10 inline-flex items-center justify-center gap-1.5 px-3 text-xs font-semibold text-white bg-[#0064D2] hover:bg-[#004BA0] disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer whitespace-nowrap tabular-nums"
              >
                {emailFeedback ? (
                  <>
                    <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{emailFeedback}</span>
                  </>
                ) : (
                  <>
                    <Mail className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Copy Email (Tabel + Gambar · {activeReportCount})</span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={isReportActionDisabled}
                onClick={() => {
                  void handleCopyWa();
                }}
                className="h-10 inline-flex items-center justify-center gap-1.5 px-3 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:bg-slate-100 disabled:text-slate-400 disabled:border-slate-200 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap tabular-nums"
              >
                {copiedWa ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
                    <span className="text-emerald-700">Pesan WA Tersalin</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                    <span>Copy Pesan WA ({activeReportCount})</span>
                  </>
                )}
              </button>

              {isReportActionDisabled ? (
                <button
                  type="button"
                  disabled
                  className="h-10 inline-flex items-center justify-center gap-1.5 px-3 text-xs font-semibold bg-slate-200 text-slate-400 cursor-not-allowed rounded-lg whitespace-nowrap tabular-nums"
                >
                  <MessageCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Kirim via WhatsApp (0)</span>
                </button>
              ) : (
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-10 inline-flex items-center justify-center gap-1.5 px-3 text-xs font-semibold text-white bg-[#16A34A] hover:bg-[#15803D] rounded-lg transition-colors whitespace-nowrap tabular-nums"
                >
                  <MessageCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Kirim via WhatsApp ({activeReportCount})</span>
                </a>
              )}

              <button
                type="button"
                onClick={() => {
                  void handleDownloadAllPngs();
                }}
                disabled={isReportActionDisabled || activeCapturedEntries.length === 0 || isDownloadingBatch}
                className="h-10 inline-flex items-center justify-center gap-1.5 px-3 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer whitespace-nowrap tabular-nums"
              >
                <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  {isDownloadingBatch
                    ? 'Mengunduh...'
                    : `Unduh PNG (${activeCapturedEntries.length})`}
                </span>
              </button>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
