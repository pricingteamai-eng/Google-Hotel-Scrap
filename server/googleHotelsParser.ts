import type { OtaRate } from '../src/types/parity.ts';

/**
 * Normalizes known OTA names for consistent matching and display.
 */
export function normalizeOtaName(rawName: string, isOfficialSite = false): string {
  const trimmed = rawName.trim();
  const lower = trimmed.toLowerCase();

  if (lower.includes('tiket.com') || lower === 'tiket') return 'Tiket.com';
  if (lower.includes('traveloka')) return 'Traveloka';
  if (lower.includes('agoda')) return 'Agoda';
  if (lower.includes('booking.com')) return 'Booking.com';
  if (lower.includes('trip.com') || lower === 'ctrip') return 'Trip.com';
  if (lower.includes('expedia')) return 'Expedia';
  if (lower.includes('hotels.com')) return 'Hotels.com';
  if (lower.includes('pegipegi')) return 'Pegipegi';
  if (lower.includes('nusatrip')) return 'NusaTrip';
  if (lower.includes('mister aladin')) return 'Mister Aladin';
  if (lower.includes('klook')) return 'Klook';
  if (lower.includes('wego')) return 'Wego.com';
  if (lower.includes('hometogo')) return 'HomeToGo';
  if (lower.includes('airbnb')) return 'Airbnb';
  if (
    isOfficialSite ||
    lower.includes('official site') ||
    lower.includes('official website') ||
    lower.includes('situs resmi') ||
    lower.includes('situs web resmi') ||
    lower.includes('hotel website')
  ) {
    return trimmed && !/official site|official website|situs resmi|situs web resmi|hotel website/i.test(trimmed)
      ? `Official Site (${trimmed})`
      : 'Official Site';
  }
  return trimmed;
}

export function isKnownOtaOrSite(name: string): boolean {
  const lower = name.trim().toLowerCase();
  const known = [
    'tiket',
    'traveloka',
    'agoda',
    'booking.com',
    'trip.com',
    'expedia',
    'hotels.com',
    'pegipegi',
    'nusatrip',
    'mister aladin',
    'official site',
    'official website',
    'situs resmi',
    'situs web resmi',
    'hotel website',
    'rakuten',
    'zenhotels',
    'vio.com',
    'stayforlong',
    'destinia',
    'priceline',
    'makemytrip',
    'klook',
    'wego',
    'hometogo',
    'hutchgo',
    'mg bedbank',
    'reddoorz',
    'oyo',
  ];
  return known.some((k) => lower.includes(k));
}

/**
 * Extracts Google Travel hotel propertyToken (starts with "Ch...") from search HTML or redirect URL.
 */
export function extractPropertyToken(htmlOrUrl: string): string | null {
  if (!htmlOrUrl) return null;

  const patterns = [
    /\/travel\/hotels\/entity\/(Ch[A-Za-z0-9_-]{8,80})/,
    /\/hotels\/entity\/(Ch[A-Za-z0-9_-]{8,80})/,
    /entity\/(Ch[A-Za-z0-9_-]{8,80})/,
    /"(Ch[gwIYckoab][A-Za-z0-9_-]{10,80})"/,
    /entity_id["']?\s*[:=]\s*["'](Ch[A-Za-z0-9_-]{8,80})["']/,
    /\b(Ch[gwIYckoab][A-Za-z0-9_-]{14,80})\b/,
  ];

  for (const regex of patterns) {
    const match = htmlOrUrl.match(regex);
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

/**
 * Parses an IDR price value from a number or formatted string like "Rp 1.250.000" or "IDR 950,000".
 */
export function parseIdrPrice(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) {
    if (val >= 50000 && val <= 500000000) {
      return Math.round(val);
    }
    return null;
  }

  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!/(?:Rp|IDR)/i.test(trimmed) && !/^\d{1,3}([.,]\d{3})+$/.test(trimmed)) {
      return null;
    }
    const digits = trimmed.replace(/[^\d]/g, '');
    if (!digits) return null;
    const parsed = Number.parseInt(digits, 10);
    if (Number.isFinite(parsed) && parsed >= 50000 && parsed <= 500000000) {
      return parsed;
    }
  }

  return null;
}

/**
 * Validates that a booking URL is safe http/https.
 */
export function sanitizeExternalUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  let candidate = raw.trim();
  if (candidate.startsWith('/travel/')) {
    candidate = `https://www.google.com${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Parses a canonical Google Travel offer tuple:
 * [ [providerName, id, clkUrl, ... , isOfficialFlag], ..., [null,null,null,null, ["Rp 1.222.720", null, 1222720, ...], ..., [[...], cancelArr, ..., flagsArr]] ]
 */
function tryParseCanonicalGoogleOffer(node: unknown): OtaRate | null {
  if (!Array.isArray(node) || node.length < 13) return null;
  const header = node[0];
  const pricing = node[12];
  if (!Array.isArray(header) || !Array.isArray(pricing)) return null;

  const rawName = header[0];
  if (typeof rawName !== 'string' || rawName.trim().length < 2) return null;

  const isOfficial = header[5] === true || header[5] === 1;
  const bookingUrl = sanitizeExternalUrl(header[2]);

  // pricing[4] is nightly display price tuple: ["Rp 1.222.720", null, 1222720, null, 1222720]
  // pricing[5] is total stay price tuple
  const priceTuple = Array.isArray(pricing[4])
    ? pricing[4]
    : Array.isArray(pricing[5])
    ? pricing[5]
    : null;
  if (!priceTuple) return null;

  const formattedPrice = typeof priceTuple[0] === 'string' ? priceTuple[0] : '';
  // Guard against non-IDR currency tuples (e.g., NT$, $, EUR) when IP geolocated outside ID
  if (formattedPrice && !/(?:Rp|IDR)/i.test(formattedPrice)) {
    return null;
  }

  const numericCandidate = priceTuple[2] ?? priceTuple[4] ?? priceTuple[0];
  const price = parseIdrPrice(numericCandidate) ?? parseIdrPrice(formattedPrice);
  if (price === null) return null;

  const details = Array.isArray(pricing[12]) ? pricing[12] : null;
  const cancelArr = details && Array.isArray(details[1]) ? details[1] : null;
  const freeCancellation = Boolean(cancelArr && (cancelArr[0] === true || cancelArr[0] === 1));

  const flagsArr = details && Array.isArray(details[8]) ? details[8] : null;
  const breakfastFlag =
    flagsArr && Array.isArray(flagsArr[0]) ? flagsArr[0][0] === true || flagsArr[0][0] === 1 : false;

  const otaName = normalizeOtaName(rawName, isOfficial);

  return {
    otaName,
    price,
    currency: 'IDR',
    isOfficialSite: isOfficial,
    freeCancellation,
    breakfastIncluded: breakfastFlag,
    bookingUrl,
  };
}

/**
 * Recursively traverses nested Google Travel arrays (from lvkpBc RPC or AF_initDataCallback ds:1)
 * to extract OTA rate entries.
 */
export function extractOtaRatesFromNestedData(root: unknown): OtaRate[] {
  const bestByOta = new Map<string, OtaRate>();
  const visited = new Set<unknown>();

  function upsertRate(rate: OtaRate) {
    const existing = bestByOta.get(rate.otaName);
    if (!existing || rate.price < existing.price) {
      bestByOta.set(rate.otaName, {
        ...existing,
        ...rate,
        bookingUrl: rate.bookingUrl ?? existing?.bookingUrl,
        freeCancellation: Boolean(rate.freeCancellation || existing?.freeCancellation),
        breakfastIncluded: Boolean(rate.breakfastIncluded || existing?.breakfastIncluded),
      });
    }
  }

  // Pass 1: Extract directly from Google Travel's primary hotel offer lists ([0][6][2][21] & [22])
  const rootsToCheck = Array.isArray(root) ? root : [root];
  for (const candidateRoot of rootsToCheck) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = candidateRoot as any;
    const primaryLists = [r?.[0]?.[6]?.[2]?.[21], r?.[0]?.[6]?.[2]?.[22]];
    for (const list of primaryLists) {
      if (Array.isArray(list)) {
        for (const item of list) {
          const offer = tryParseCanonicalGoogleOffer(item);
          if (offer) upsertRate(offer);
        }
      }
    }
  }

  if (bestByOta.size > 0) {
    return Array.from(bestByOta.values()).sort((a, b) => a.price - b.price);
  }

  // Pass 2: Walk tree for canonical Google Travel offers (without nearby-hotel heuristic noise)
  function walkCanonical(node: unknown, depth: number): void {
    if (depth > 26 || node == null || typeof node !== 'object') return;
    if (visited.has(node)) return;
    visited.add(node);

    if (Array.isArray(node)) {
      const canonical = tryParseCanonicalGoogleOffer(node);
      if (canonical) {
        upsertRate(canonical);
        return;
      }
      for (const child of node) {
        walkCanonical(child, depth + 1);
      }
    } else {
      for (const val of Object.values(node as Record<string, unknown>)) {
        walkCanonical(val, depth + 1);
      }
    }
  }

  walkCanonical(root, 0);
  if (bestByOta.size > 0) {
    return Array.from(bestByOta.values()).sort((a, b) => a.price - b.price);
  }

  visited.clear();

  function inspectTextFlags(node: unknown): {
    freeCancellation: boolean;
    breakfastIncluded: boolean;
    isOfficialSite: boolean;
  } {
    const textParts: string[] = [];
    const stack: unknown[] = [node];
    let steps = 0;

    while (stack.length > 0 && steps < 120) {
      const cur = stack.pop();
      steps++;
      if (typeof cur === 'string') {
        textParts.push(cur.toLowerCase());
      } else if (Array.isArray(cur)) {
        for (let i = 0; i < cur.length; i++) {
          stack.push(cur[i]);
        }
      }
    }

    const combined = textParts.join(' | ');
    return {
      freeCancellation:
        combined.includes('free cancellation') ||
        combined.includes('pembatalan gratis') ||
        combined.includes('batal gratis'),
      breakfastIncluded:
        combined.includes('free breakfast') ||
        combined.includes('breakfast included') ||
        combined.includes('sarapan gratis') ||
        combined.includes('termasuk sarapan') ||
        combined.includes('gratis sarapan'),
      isOfficialSite:
        combined.includes('official site') ||
        combined.includes('situs resmi') ||
        combined.includes('hotel website'),
    };
  }

  function findFirstPrice(node: unknown): number | null {
    if (typeof node === 'string') {
      return parseIdrPrice(node);
    }
    if (typeof node === 'number' && Number.isFinite(node)) {
      // Unformatted integers in heuristic walk above 20M IDR are almost always Google partner/entity IDs
      if (node >= 50000 && node <= 20000000) {
        return Math.round(node);
      }
      return null;
    }
    if (Array.isArray(node)) {
      for (const item of node) {
        const p = findFirstPrice(item);
        if (p !== null) return p;
      }
    }
    return null;
  }

  function findFirstUrl(node: unknown): string | undefined {
    if (typeof node === 'string') {
      if (
        (node.startsWith('http://') ||
          node.startsWith('https://') ||
          node.startsWith('/travel/')) &&
        !node.includes('encrypted-tbn') &&
        !node.includes('gstatic.com')
      ) {
        return sanitizeExternalUrl(node);
      }
      return undefined;
    }
    if (Array.isArray(node)) {
      for (const item of node) {
        const u = findFirstUrl(item);
        if (u) return u;
      }
    }
    return undefined;
  }

  function walkHeuristic(node: unknown, depth: number): void {
    if (depth > 26 || node == null) return;
    if (typeof node !== 'object') return;
    if (visited.has(node)) return;
    visited.add(node);

    if (Array.isArray(node)) {
      const stringCandidates = node.filter(
        (el): el is string => typeof el === 'string' && el.trim().length >= 3 && el.trim().length <= 60
      );

      for (const candidate of stringCandidates) {
        const trimmed = candidate.trim();
        if (
          trimmed.startsWith('http') ||
          trimmed.startsWith('/') ||
          /^(?:Rp|IDR|\d)/i.test(trimmed) ||
          /\b(?:hotel|resort|villa|dekat|exit|tol)\b/i.test(trimmed)
        ) {
          continue;
        }

        if (isKnownOtaOrSite(trimmed)) {
          let price: number | null = null;
          let bookingUrl: string | undefined;

          for (const sibling of node) {
            if (sibling === candidate) continue;
            if (price === null) {
              const p = findFirstPrice(sibling);
              if (p !== null) price = p;
            }
            if (!bookingUrl) {
              const u = findFirstUrl(sibling);
              if (u) bookingUrl = u;
            }
          }

          if (price !== null) {
            const flags = inspectTextFlags(node);
            const otaName = normalizeOtaName(trimmed, flags.isOfficialSite);
            upsertRate({
              otaName,
              price,
              currency: 'IDR',
              isOfficialSite: flags.isOfficialSite || otaName.startsWith('Official Site'),
              freeCancellation: flags.freeCancellation,
              breakfastIncluded: flags.breakfastIncluded,
              bookingUrl,
            });
          }
        }
      }

      for (const child of node) {
        walkHeuristic(child, depth + 1);
      }
    } else {
      for (const val of Object.values(node as Record<string, unknown>)) {
        walkHeuristic(val, depth + 1);
      }
    }
  }

  walkHeuristic(root, 0);

  return Array.from(bestByOta.values()).sort((a, b) => a.price - b.price);
}

/**
 * Parses Google Travel batchexecute response body for rpcid `lvkpBc`.
 */
export function parseBatchExecuteResponse(rawBody: string): OtaRate[] {
  if (!rawBody) return [];

  const cleaned = rawBody.replace(/^\)\]\}'\s*/, '');
  const lines = cleaned.split(/\r?\n/);
  const extractedRoots: unknown[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('[')) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        for (const chunk of parsed) {
          if (
            Array.isArray(chunk) &&
            chunk[0] === 'wrb.fr' &&
            chunk[1] === 'lvkpBc' &&
            typeof chunk[2] === 'string'
          ) {
            try {
              extractedRoots.push(JSON.parse(chunk[2]));
            } catch {
              // Ignore malformed inner JSON chunk
            }
          } else if (Array.isArray(chunk)) {
            extractedRoots.push(chunk);
          }
        }
      }
    } catch {
      // Ignore numeric length prefixes
    }
  }

  if (extractedRoots.length === 0) return [];
  return extractOtaRatesFromNestedData(extractedRoots);
}

/**
 * Extracts and parses AF_initDataCallback({key: 'ds:1', ... data: ...}) from Google Travel prices HTML.
 */
export function parseAfInitDataCallbackHtml(html: string): OtaRate[] {
  if (!html) return [];

  const callbackRegex = /AF_initDataCallback\s*\(\s*\{([\s\S]*?)\}\s*\)\s*;?/g;
  const ds1DataCandidates: unknown[] = [];
  const otherDataCandidates: unknown[] = [];

  let match: RegExpExecArray | null;
  while ((match = callbackRegex.exec(html)) !== null) {
    const block = match[1];
    const isDs1 = /key\s*:\s*['"]ds:1['"]/.test(block);
    const dataIndex = block.search(/\bdata\s*:/);
    if (dataIndex === -1) continue;

    const afterData = block.slice(dataIndex + 5).trimStart();
    const startChar = afterData[0];
    if (startChar !== '[' && startChar !== '{') continue;

    const jsonSlice = extractBalancedJson(afterData);
    if (!jsonSlice) continue;

    try {
      const parsed = JSON.parse(jsonSlice);
      if (isDs1) {
        ds1DataCandidates.push(parsed);
      } else {
        otherDataCandidates.push(parsed);
      }
    } catch {
      // Ignore unparseable JS literal blocks
    }
  }

  const target = ds1DataCandidates.length > 0 ? ds1DataCandidates : otherDataCandidates;
  if (target.length === 0) return [];

  return extractOtaRatesFromNestedData(target);
}

function extractBalancedJson(input: string): string | null {
  const openChar = input[0];
  const closeChar = openChar === '[' ? ']' : openChar === '{' ? '}' : null;
  if (!closeChar) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;

    if (ch === openChar) depth++;
    else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        return input.slice(0, i + 1);
      }
    }
  }

  return null;
}
