import * as XLSX from 'xlsx';
import type { HotelPortfolioItem } from '../types/parity.ts';
import {
  DEFAULT_PORTFOLIO_CITY,
  extractEntityIdFromInput,
  getHotelEntityId,
} from './parity.ts';

export interface ImportedHotelRow {
  id?: string;
  name: string;
  city: string;
  entityId?: string;
  whatsappNumber?: string;
}

function normalizeHeaderToken(raw: unknown): string {
  return String(raw ?? '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

const NAME_HEADER_ALIASES = new Set([
  'name',
  'nama',
  'nama hotel',
  'hotel name',
  'hotel',
  'property name',
  'nama properti',
]);

const CITY_HEADER_ALIASES = new Set([
  'city',
  'kota',
  'kabupaten',
  'daerah',
  'location',
  'lokasi',
]);

const ENTITY_HEADER_ALIASES = new Set([
  'entityid',
  'entity id',
  'propertytoken',
  'property token',
  'token',
  'google entity id',
  'google hotels url',
]);

const WHATSAPP_HEADER_ALIASES = new Set([
  'whatsapp',
  'whatsapp number',
  'no whatsapp',
  'nomor whatsapp',
  'no wa',
  'wa',
  'telepon',
  'phone',
]);

interface DetectedHeaderMapping {
  hasHeader: boolean;
  nameIdx: number;
  cityIdx: number;
  entityIdx: number;
  whatsappIdx: number;
}

function detectHeaderColumns(cells: unknown[]): DetectedHeaderMapping {
  const normalized = cells.map(normalizeHeaderToken);
  const nameIdx = normalized.findIndex((c) => NAME_HEADER_ALIASES.has(c));
  const cityIdx = normalized.findIndex((c) => CITY_HEADER_ALIASES.has(c));
  const entityIdx = normalized.findIndex((c) => ENTITY_HEADER_ALIASES.has(c));
  const whatsappIdx = normalized.findIndex((c) => WHATSAPP_HEADER_ALIASES.has(c));

  const hasHeader = nameIdx >= 0 && (cityIdx >= 0 || entityIdx >= 0 || whatsappIdx >= 0);
  if (hasHeader) {
    return {
      hasHeader: true,
      nameIdx,
      cityIdx,
      entityIdx,
      whatsappIdx,
    };
  }

  return {
    hasHeader: false,
    nameIdx: 0,
    cityIdx: 1,
    entityIdx: 2,
    whatsappIdx: 3,
  };
}

function cleanCellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function normalizeImportedWhatsapp(value: unknown): string | undefined {
  const raw = cleanCellText(value);
  if (!raw) return undefined;
  return raw.slice(0, 40);
}

function buildRowFromCells(
  cells: unknown[],
  mapping: DetectedHeaderMapping,
  defaultCity: string
): ImportedHotelRow | null {
  const name = cleanCellText(cells[mapping.nameIdx]).slice(0, 180);
  if (name.length < 2) return null;

  const city =
    (mapping.cityIdx >= 0 ? cleanCellText(cells[mapping.cityIdx]) : '').slice(0, 100) ||
    defaultCity;
  const rawEntity = mapping.entityIdx >= 0 ? cleanCellText(cells[mapping.entityIdx]) : '';
  const entityId = extractEntityIdFromInput(rawEntity);
  const whatsappNumber =
    mapping.whatsappIdx >= 0 ? normalizeImportedWhatsapp(cells[mapping.whatsappIdx]) : undefined;

  return {
    name,
    city,
    ...(entityId ? { entityId } : {}),
    ...(whatsappNumber ? { whatsappNumber } : {}),
  };
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function parseCsvLine(line: string, delimiter: ',' | ';' | '\t'): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function detectDelimiter(sampleLine: string): ',' | ';' | '\t' {
  if (sampleLine.includes('\t')) return '\t';
  if (sampleLine.includes(';') && !sampleLine.includes(',')) return ';';
  return ',';
}

export function exportHotelsToCsv(hotels: HotelPortfolioItem[]): string {
  const rows = ['name,city,entityId,whatsappNumber'];
  for (const h of hotels) {
    const entityId = getHotelEntityId(h) ?? '';
    const wa = h.whatsappNumber ?? '';
    rows.push(
      [
        escapeCsvCell(h.name),
        escapeCsvCell(h.city),
        escapeCsvCell(entityId),
        escapeCsvCell(wa),
      ].join(',')
    );
  }
  return rows.join('\n');
}

export function exportHotelsToJson(hotels: HotelPortfolioItem[]): string {
  const clean = hotels.map((h) => {
    const entityId = getHotelEntityId(h);
    return {
      id: h.id,
      name: h.name,
      city: h.city,
      entityId: entityId ?? '',
      ...(h.whatsappNumber ? { whatsappNumber: h.whatsappNumber } : {}),
    };
  });
  return JSON.stringify(clean, null, 2);
}

export function buildCsvTemplateSample(): string {
  return [
    'Nama Hotel,Kota,Entity ID,WhatsApp',
    'R Hotel Rancamaya Golf & Resort,Bogor,,6281234567890',
    'Bigland Bogor Hotel,Bogor,,',
    'Padma Hotel Bandung,Bandung,,',
  ].join('\n');
}

export function buildExcelTemplateWorkbookBuffer(): Uint8Array {
  const rows = [
    ['Nama Hotel', 'Kota', 'Entity ID', 'WhatsApp'],
    ['R Hotel Rancamaya Golf & Resort', 'Bogor', '', '6281234567890'],
    ['Bigland Bogor Hotel', 'Bogor', '', ''],
    ['Padma Hotel Bandung', 'Bandung', '', ''],
  ];
  const worksheet = XLSX.utils.aoa_to_sheet(rows);
  worksheet['!cols'] = [
    { wch: 36 },
    { wch: 18 },
    { wch: 36 },
    { wch: 18 },
  ];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Daftar Hotel');
  return XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as Uint8Array;
}

export function parseCsvHotels(
  rawCsv: string,
  defaultCity = DEFAULT_PORTFOLIO_CITY
): ImportedHotelRow[] {
  const cleaned = rawCsv.replace(/^\uFEFF/, '');
  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  const delimiter = detectDelimiter(lines[0]);
  const firstCells = parseCsvLine(lines[0], delimiter);
  const mapping = detectHeaderColumns(firstCells);
  const startIndex = mapping.hasHeader ? 1 : 0;

  const rows: ImportedHotelRow[] = [];
  for (let i = startIndex; i < lines.length; i++) {
    const cells = parseCsvLine(lines[i], delimiter);
    const parsed = buildRowFromCells(cells, mapping, defaultCity);
    if (parsed) rows.push(parsed);
  }

  return rows;
}

export function parseExcelHotelsFromBuffer(
  buffer: ArrayBuffer | Uint8Array,
  defaultCity = DEFAULT_PORTFOLIO_CITY
): ImportedHotelRow[] {
  const workbook = XLSX.read(buffer, { type: 'array' });
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;

    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
      blankrows: false,
    });
    if (!Array.isArray(matrix) || matrix.length === 0) continue;

    const nonEmptyRows = matrix.filter(
      (row) => Array.isArray(row) && row.some((cell) => cleanCellText(cell).length > 0)
    );
    if (nonEmptyRows.length === 0) continue;

    const mapping = detectHeaderColumns(nonEmptyRows[0]);
    const startIndex = mapping.hasHeader ? 1 : 0;
    const rows: ImportedHotelRow[] = [];

    for (let i = startIndex; i < nonEmptyRows.length; i++) {
      const parsed = buildRowFromCells(nonEmptyRows[i], mapping, defaultCity);
      if (parsed) rows.push(parsed);
    }

    if (rows.length > 0) {
      return rows;
    }
  }

  return [];
}

function getObjectFieldCaseInsensitive(
  obj: Record<string, unknown>,
  aliases: Set<string>
): unknown {
  for (const [k, v] of Object.entries(obj)) {
    if (aliases.has(normalizeHeaderToken(k))) {
      return v;
    }
  }
  return undefined;
}

export function parseJsonHotels(
  rawJson: string,
  defaultCity = DEFAULT_PORTFOLIO_CITY
): ImportedHotelRow[] {
  const parsed = JSON.parse(rawJson) as unknown;
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { hotels?: unknown }).hotels)
    ? (parsed as { hotels: unknown[] }).hotels
    : null;

  if (!list) {
    throw new Error('Format JSON harus berupa array hotel ([{ name, city, entityId }]).');
  }

  const rows: ImportedHotelRow[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawName = getObjectFieldCaseInsensitive(obj, NAME_HEADER_ALIASES);
    const name = cleanCellText(rawName).slice(0, 180);
    if (name.length < 2) continue;

    const rawCity = getObjectFieldCaseInsensitive(obj, CITY_HEADER_ALIASES);
    const city = cleanCellText(rawCity).slice(0, 100) || defaultCity;
    const rawEntity = getObjectFieldCaseInsensitive(obj, ENTITY_HEADER_ALIASES);
    const entityId = extractEntityIdFromInput(cleanCellText(rawEntity));
    const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : undefined;
    const rawWa = getObjectFieldCaseInsensitive(obj, WHATSAPP_HEADER_ALIASES);
    const whatsappNumber = normalizeImportedWhatsapp(rawWa);

    rows.push({
      ...(id ? { id } : {}),
      name,
      city,
      ...(entityId ? { entityId } : {}),
      ...(whatsappNumber ? { whatsappNumber } : {}),
    });
  }

  return rows;
}

export interface MergeImportedHotelsOptions {
  skipDuplicates?: boolean;
}

export function mergeImportedHotels(
  existing: HotelPortfolioItem[],
  incoming: ImportedHotelRow[],
  options: MergeImportedHotelsOptions = {}
): {
  nextHotels: HotelPortfolioItem[];
  addedCount: number;
  updatedCount: number;
  skippedCount: number;
} {
  const skipDuplicates = options.skipDuplicates ?? true;
  const nextHotels = existing.map((h) => ({ ...h }));
  const byNameCity = new Map<string, number>();
  const byEntityId = new Map<string, number>();

  const registerIndex = (hotel: HotelPortfolioItem, idx: number) => {
    byNameCity.set(`${hotel.name.trim().toLowerCase()}::${hotel.city.trim().toLowerCase()}`, idx);
    const entityId = getHotelEntityId(hotel);
    if (entityId) {
      byEntityId.set(entityId, idx);
    }
  };

  nextHotels.forEach((h, idx) => registerIndex(h, idx));

  let addedCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;

  for (let i = 0; i < incoming.length; i++) {
    const item = incoming[i];
    const cleanName = item.name.trim();
    const cleanCity = item.city.trim() || DEFAULT_PORTFOLIO_CITY;
    if (cleanName.length < 2) {
      skippedCount++;
      continue;
    }

    const cleanEntity = extractEntityIdFromInput(item.entityId);
    const nameKey = `${cleanName.toLowerCase()}::${cleanCity.toLowerCase()}`;

    const matchedIdx =
      (cleanEntity !== undefined ? byEntityId.get(cleanEntity) : undefined) ??
      byNameCity.get(nameKey);

    if (matchedIdx !== undefined) {
      if (skipDuplicates) {
        skippedCount++;
        continue;
      }

      const target = nextHotels[matchedIdx];
      let updated = false;
      if (cleanEntity && !getHotelEntityId(target)) {
        target.entityId = cleanEntity;
        delete target.propertyToken;
        byEntityId.set(cleanEntity, matchedIdx);
        updated = true;
      }
      if (item.whatsappNumber && !target.whatsappNumber) {
        target.whatsappNumber = item.whatsappNumber;
        updated = true;
      }
      if (updated) {
        updatedCount++;
      } else {
        skippedCount++;
      }
      continue;
    }

    const newItem: HotelPortfolioItem = {
      id: item.id?.trim() || `hotel-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      city: cleanCity,
      ...(cleanEntity ? { entityId: cleanEntity } : {}),
      ...(item.whatsappNumber ? { whatsappNumber: item.whatsappNumber } : {}),
    };

    const newIdx = nextHotels.length;
    nextHotels.push(newItem);
    registerIndex(newItem, newIdx);
    addedCount++;
  }

  return { nextHotels, addedCount, updatedCount, skippedCount };
}

export function downloadTextFile(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadBinaryFile(
  content: Uint8Array | ArrayBuffer,
  filename: string,
  mimeType: string
): void {
  const bytes = content instanceof Uint8Array ? new Uint8Array(content) : new Uint8Array(content);
  const blob = new Blob([bytes.buffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
