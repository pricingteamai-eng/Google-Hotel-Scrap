import { getHorizonOffset, getJakartaDateString } from './parity.ts';
import type { DisparityReportEntry } from './report.ts';

export const QUICK_HORIZON_OFFSETS = [0, 1, 2, 7, 14, 30] as const;

export interface QuickHorizonButtonState {
  offset: number;
  label: string;
  matchingKeys: string[];
  available: boolean;
  active: boolean;
}

export function getDisparityEntryKey(entry: DisparityReportEntry): string {
  return `${entry.result.checkIn}::${entry.result.checkOut}`;
}

export function formatHorizonOffsetLabel(offset: number): string {
  return offset === 0 ? 'H0' : `H+${offset}`;
}

export function getEntryHorizonOffset(
  entry: DisparityReportEntry,
  baseWibIso = getJakartaDateString()
): number {
  if (entry.horizonLabel) {
    if (entry.horizonLabel === 'H0') return 0;
    const match = entry.horizonLabel.match(/^H\+(\d+)$/);
    if (match) return Number(match[1]);
  }
  return getHorizonOffset(entry.result.checkIn, baseWibIso);
}

export function createAllDisparitySelection(entries: DisparityReportEntry[]): {
  selected: Set<string>;
  known: Set<string>;
} {
  const keys = entries.map(getDisparityEntryKey);
  return {
    selected: new Set(keys),
    known: new Set(keys),
  };
}

export function reconcileSelectedDisparityKeys(
  prevSelected: Set<string>,
  prevKnown: Set<string>,
  entries: DisparityReportEntry[]
): { selected: Set<string>; known: Set<string> } {
  const currentKeys = entries.map(getDisparityEntryKey);
  const currentSet = new Set(currentKeys);
  const nextSelected = new Set<string>();

  for (const key of currentKeys) {
    if (prevSelected.has(key) || !prevKnown.has(key)) {
      nextSelected.add(key);
    }
  }

  return {
    selected: nextSelected,
    known: currentSet,
  };
}

export function toggleSingleDisparityKey(
  selectedKeys: Set<string>,
  entryKey: string
): Set<string> {
  const next = new Set(selectedKeys);
  if (next.has(entryKey)) {
    next.delete(entryKey);
  } else {
    next.add(entryKey);
  }
  return next;
}

export function toggleHorizonOffsetSelection(
  selectedKeys: Set<string>,
  entries: DisparityReportEntry[],
  offset: number,
  baseWibIso = getJakartaDateString()
): Set<string> {
  const matchingKeys = entries
    .filter((entry) => getEntryHorizonOffset(entry, baseWibIso) === offset)
    .map(getDisparityEntryKey);

  if (matchingKeys.length === 0) {
    return new Set(selectedKeys);
  }

  const next = new Set(selectedKeys);
  const allCurrentlySelected = matchingKeys.every((key) => next.has(key));
  if (allCurrentlySelected) {
    for (const key of matchingKeys) {
      next.delete(key);
    }
  } else {
    for (const key of matchingKeys) {
      next.add(key);
    }
  }
  return next;
}

export function getQuickHorizonButtons(
  entries: DisparityReportEntry[],
  selectedKeys: Set<string>,
  baseWibIso = getJakartaDateString()
): QuickHorizonButtonState[] {
  return QUICK_HORIZON_OFFSETS.map((offset) => {
    const matchingKeys = entries
      .filter((entry) => getEntryHorizonOffset(entry, baseWibIso) === offset)
      .map(getDisparityEntryKey);

    return {
      offset,
      label: formatHorizonOffsetLabel(offset),
      matchingKeys,
      available: matchingKeys.length > 0,
      active: matchingKeys.length > 0 && matchingKeys.every((key) => selectedKeys.has(key)),
    };
  });
}

export function filterSelectedDisparityEntries(
  entries: DisparityReportEntry[],
  selectedKeys: Set<string>
): DisparityReportEntry[] {
  return entries.filter((entry) => selectedKeys.has(getDisparityEntryKey(entry)));
}
