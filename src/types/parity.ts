export type ParityStatus = 'WIN' | 'PARITY' | 'DISPARITY' | 'SOLD_OUT';

export type SyncScope = 'page' | 'city' | 'filtered';

export type DatePresetKey = 'h0' | 'key_dates' | 'all_31' | 'custom';

export type SyncEngineStatus = 'idle' | 'running' | 'paused' | 'cooldown';

export type EntityResolveStatus = 'idle' | 'running' | 'paused' | 'cooldown';

export type EntityStatusFilter = 'ALL' | 'LOCKED' | 'UNRESOLVED';

export type ColumnStatusFilter = 'ALL' | ParityStatus | 'NOT_SYNCED';

export type MatrixSortField =
  | 'none'
  | 'name_asc'
  | 'name_desc'
  | 'comp_asc'
  | 'comp_desc'
  | 'gap_amt_desc'
  | 'gap_amt_asc'
  | 'gap_pct_desc'
  | 'gap_pct_asc'
  | 'tiket_asc'
  | 'tiket_desc'
  | 'status_priority'
  | 'date_gap_desc'
  | 'date_tiket_asc';

export interface MatrixSortState {
  field: MatrixSortField;
  checkIn?: string;
  checkOut?: string;
}

export interface ColumnFilterState {
  entityStatus: EntityStatusFilter;
  competitorOta: string;
  columnStatus: ColumnStatusFilter;
  disparityCheckIns: string[];
}

export interface EntityResolveProgress {
  completed: number;
  total: number;
  resolvedCount: number;
  failedCount: number;
  currentHotelName?: string;
  etaSeconds: number | null;
  cooldownSecondsRemaining: number | null;
}

export type PageSizeOption = 15 | 25 | 50;

export interface OtaRate {
  otaName: string;
  price: number;
  currency: string;
  isOfficialSite?: boolean;
  freeCancellation?: boolean;
  breakfastIncluded?: boolean;
  bookingUrl?: string;
}

export interface HotelPortfolioItem {
  id: string;
  name: string;
  city: string;
  entityId?: string;
  /** @deprecated legacy alias migrated automatically to entityId */
  propertyToken?: string;
  whatsappNumber?: string;
}

export interface HotelParityResult {
  hotelId: string;
  hotelName: string;
  city: string;
  checkIn: string;
  checkOut: string;
  entityId?: string;
  /** @deprecated legacy alias migrated automatically to entityId */
  propertyToken?: string;
  googleHotelsUrl: string;
  rates: OtaRate[];
  tiketPrice: number | null;
  cheapestCompetitor: {
    otaName: string;
    price: number;
    bookingUrl?: string;
  } | null;
  gapAmount: number | null; // Positive means Tiket.com is more expensive
  gapPercent: number | null;
  status: ParityStatus;
  source: 'rpc' | 'html_fallback' | 'cache' | 'error';
  cached: boolean;
  cacheTtlMs?: number;
  rateLimited?: boolean;
  fetchedAt: string;
  error?: string;
}

export interface ParitySummary {
  totalHotels: number;
  syncedHotels: number;
  winCount: number;
  parityCount: number;
  disparityCount: number;
  soldOutCount: number;
  winParityPercent: number;
  averageGapPercent: number;
}

export interface HotelScreenshotResult {
  hotelId: string;
  hotelName: string;
  city: string;
  checkIn: string;
  checkOut: string;
  entityId?: string;
  /** @deprecated legacy alias migrated automatically to entityId */
  propertyToken?: string;
  googleHotelsUrl: string;
  imageDataUrl: string;
  mimeType: 'image/png';
  capturedAt: string;
  cached: boolean;
  captureMode?: 'live_browser' | 'live_rate_sheet';
}

export interface StorageStatus {
  mode: 'supabase' | 'memory';
  configured: boolean;
  ready: boolean;
  missingEnv: boolean;
  missingTables: boolean;
  message: string;
  sqlSetup: string;
}

export interface DashboardSnapshotResponse {
  hotels: HotelPortfolioItem[];
  resultsByKey: Record<string, HotelParityResult>;
  wibToday: string;
  prunedCount?: number;
  storageStatus: StorageStatus;
}
