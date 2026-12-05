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
  const rows = ['name,city,entityId'];
  for (const h of hotels) {
    const entityId = getHotelEntityId(h) ?? '';
    rows.push(
      [escapeCsvCell(h.name), escapeCsvCell(h.city), escapeCsvCell(entityId)].join(',')
    );
  }
  return rows.join('\n');
}

export function buildCsvTemplateSample(): string {
  return [
    'name,city,entityId',
    'R Hotel Rancamaya Golf & Resort,Bogor,',
    'Bigland Bogor Hotel,Bogor,',
    'Padma Hotel Bandung,Bandung,',
  ].join('\n');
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
  const firstCells = parseCsvLine(lines[0], delimiter).map((c) => c.toLowerCase());

  let startIndex = 0;
  let nameIdx = 0;
  let cityIdx = 1;
  let entityIdx = 2;

  const hasHeader =
    firstCells.some((c) => c === 'name' || c === 'nama' || c === 'nama hotel' || c === 'hotel') &&
    (firstCells.some((c) => c === 'city' || c === 'kota') ||
      firstCells.some((c) => c === 'entityid' || c === 'entity_id' || c === 'token'));

  if (hasHeader) {
    startIndex = 1;
    const foundName = firstCells.findIndex(
      (c) => c === 'name' || c === 'nama' || c === 'nama hotel' || c === 'hotel'
    );
    const foundCity = firstCells.findIndex((c) => c === 'city' || c === 'kota');
    const foundEntity = firstCells.findIndex(
      (c) => c === 'entityid' || c === 'entity_id' || c === 'propertytoken' || c === 'token'
    );
    if (foundName >= 0) nameIdx = foundName;
    if (foundCity >= 0) cityIdx = foundCity;
    if (foundEntity >= 0) entityIdx = foundEntity;
  }

  const rows: ImportedHotelRow[] = [];
  for (let i = startIndex; i < lines.length; i++) {
    const cells = parseCsvLine(lines[i], delimiter);
    const name = (cells[nameIdx] ?? '').trim();
    if (name.length < 2) continue;

    const city = (cells[cityIdx] ?? '').trim() || defaultCity;
    const rawEntity = (cells[entityIdx] ?? '').trim();
    const entityId = extractEntityIdFromInput(rawEntity);

    rows.push({
      name,
      city,
      ...(entityId ? { entityId } : {}),
    });
  }

  return rows;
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
    const rawName = typeof obj.name === 'string' ? obj.name : typeof obj.hotelName === 'string' ? obj.hotelName : '';
    const name = rawName.trim();
    if (name.length < 2) continue;

    const city = typeof obj.city === 'string' && obj.city.trim() ? obj.city.trim() : defaultCity;
    const rawEntity =
      typeof obj.entityId === 'string'
        ? obj.entityId
        : typeof obj.propertyToken === 'string'
        ? obj.propertyToken
        : '';
    const entityId = extractEntityIdFromInput(rawEntity);
    const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : undefined;
    const whatsappNumber =
      typeof obj.whatsappNumber === 'string' && obj.whatsappNumber.trim()
        ? obj.whatsappNumber.trim()
        : undefined;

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

export function mergeImportedHotels(
  existing: HotelPortfolioItem[],
  incoming: ImportedHotelRow[]
): {
  nextHotels: HotelPortfolioItem[];
  addedCount: number;
  updatedCount: number;
  skippedCount: number;
} {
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
