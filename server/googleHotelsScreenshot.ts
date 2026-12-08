import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';
import type { HotelScreenshotResult } from '../src/types/parity.ts';
import { isValidIsoDate } from '../src/utils/parity.ts';
import {
  buildGoogleHotelsEvidenceUrl,
  ConcurrencyLimiter,
  resolvePropertyToken,
  syncHotelParityLive,
  TtlCache,
  type SyncHotelInput,
} from './googleHotelsLive.ts';
import { buildEvidenceSheetHtml, isGoogleBlockedPage } from './screenshotTemplate.ts';

const SCREENSHOT_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const SCREENSHOT_NAVIGATION_TIMEOUT_MS = 18000;
const BROWSER_IDLE_CLOSE_MS = 120000; // 2 minutes idle cleanup

const screenshotLimiter = new ConcurrencyLimiter(1, 150);
const screenshotCache = new TtlCache<Omit<HotelScreenshotResult, 'hotelId' | 'cached'>>(
  SCREENSHOT_CACHE_TTL_MS
);

let sharedBrowser: Browser | null = null;
let sharedBrowserLaunchPromise: Promise<Browser> | null = null;
let idleCloseTimer: NodeJS.Timeout | null = null;

export function findChromiumExecutable(): string | undefined {
  const explicit = process.env.CHROMIUM_EXECUTABLE_PATH?.trim();
  if (explicit && fs.existsSync(explicit)) {
    return explicit;
  }

  const knownCandidates = [
    '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ];

  for (const candidate of knownCandidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  // Scan /ms-playwright dynamically for chromium / headless shell binaries
  const msPlaywrightDir = '/ms-playwright';
  if (fs.existsSync(msPlaywrightDir)) {
    try {
      const entries = fs.readdirSync(msPlaywrightDir);
      for (const entry of entries) {
        if (!entry.startsWith('chromium')) continue;
        const subDir = path.join(msPlaywrightDir, entry);
        const nestedCandidates = [
          path.join(subDir, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
          path.join(subDir, 'chrome-linux', 'chrome'),
        ];
        for (const c of nestedCandidates) {
          if (fs.existsSync(c)) return c;
        }
      }
    } catch {
      // Ignore directory read errors
    }
  }

  return undefined;
}

function scheduleIdleBrowserClose() {
  if (idleCloseTimer) {
    clearTimeout(idleCloseTimer);
  }
  idleCloseTimer = setTimeout(() => {
    if (sharedBrowser) {
      const toClose = sharedBrowser;
      sharedBrowser = null;
      void toClose.close().catch(() => {});
    }
  }, BROWSER_IDLE_CLOSE_MS);
  idleCloseTimer.unref?.();
}

async function getOrLaunchBrowser(): Promise<Browser> {
  if (sharedBrowser && sharedBrowser.isConnected()) {
    scheduleIdleBrowserClose();
    return sharedBrowser;
  }

  if (sharedBrowserLaunchPromise) {
    return sharedBrowserLaunchPromise;
  }

  sharedBrowserLaunchPromise = (async () => {
    const executablePath = findChromiumExecutable();
    const browser = await chromium.launch({
      ...(executablePath ? { executablePath } : {}),
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--disable-blink-features=AutomationControlled',
      ],
    });
    browser.on('disconnected', () => {
      if (sharedBrowser === browser) {
        sharedBrowser = null;
      }
    });
    sharedBrowser = browser;
    scheduleIdleBrowserClose();
    return browser;
  })();

  try {
    return await sharedBrowserLaunchPromise;
  } finally {
    sharedBrowserLaunchPromise = null;
  }
}

async function dismissConsentIfPresent(page: Page): Promise<void> {
  const consentSelectors = [
    'button:has-text("Accept all")',
    'button:has-text("Terima semua")',
    'button:has-text("I agree")',
    'button:has-text("Saya setuju")',
    'form[action*="consent"] button[type="submit"]',
  ];

  for (const selector of consentSelectors) {
    const btn = page.locator(selector).first();
    const visible = await btn.isVisible({ timeout: 500 }).catch(() => false);
    if (visible) {
      await btn.click().catch(() => {});
      await page.waitForLoadState('domcontentloaded', { timeout: 6000 }).catch(() => {});
      break;
    }
  }
}

async function ensureIdrCurrencyIfNeeded(page: Page): Promise<void> {
  const hasRp = await page
    .evaluate(() => /Rp\s*[\d.,]+/.test(document.body?.innerText ?? ''))
    .catch(() => false);
  if (hasRp) return;

  // Attempt clicking Google Travel currency button if IP geo defaulted to non-IDR
  const currencyBtn = page
    .locator(
      'button[aria-label*="Currency"], button[aria-label*="Mata uang"], button:has-text("TWD"), button:has-text("USD")'
    )
    .first();
  const isBtnVisible = await currencyBtn.isVisible({ timeout: 600 }).catch(() => false);
  if (!isBtnVisible) return;

  await currencyBtn.click().catch(() => {});
  const idrOption = page.locator('text=/IDR|Indonesian Rupiah|Rupiah Indonesia/i').first();
  const isOptVisible = await idrOption.isVisible({ timeout: 1200 }).catch(() => false);
  if (isOptVisible) {
    await idrOption.click().catch(() => {});
    await page.waitForTimeout(1000);
  }
}

async function renderLiveRateSheetPng(
  page: Page,
  input: SyncHotelInput,
  entityId: string | undefined
): Promise<{ pngBuffer: Buffer; googleHotelsUrl: string; resolvedEntityId?: string }> {
  let syncResult = await syncHotelParityLive({
    ...input,
    entityId,
    forceRefresh: false,
  });

  if (syncResult.rates.length === 0 && input.forceRefresh) {
    syncResult = await syncHotelParityLive({
      ...input,
      entityId,
      forceRefresh: true,
    });
  }

  if (syncResult.rates.length === 0) {
    throw new Error(
      syncResult.error ||
        'Google membatasi halaman browser dan tidak ada tarif OTA live yang berhasil ditarik untuk tanggal ini.'
    );
  }

  const html = buildEvidenceSheetHtml(syncResult);
  await page.setViewportSize({ width: 1120, height: 820 });
  await page.setContent(html, { waitUntil: 'load' });
  await page.waitForTimeout(100);

  const cardLocator = page.locator('.card');
  const pngBuffer =
    (await cardLocator.isVisible().catch(() => false))
      ? await page.screenshot({ type: 'png', fullPage: true })
      : await page.screenshot({ type: 'png', fullPage: true });

  return {
    pngBuffer,
    googleHotelsUrl: syncResult.googleHotelsUrl,
    resolvedEntityId: syncResult.entityId ?? syncResult.propertyToken,
  };
}

export const JAKARTA_GEOLOCATION = {
  latitude: -6.2088,
  longitude: 106.8456,
} as const;

export const INDONESIA_SCREENSHOT_HEADERS: Record<string, string> = {
  'Accept-Language': 'id-ID,id;q=0.9',
};

export function buildIndonesiaBrowserContextOptions() {
  return {
    locale: 'id-ID',
    timezoneId: 'Asia/Jakarta',
    geolocation: { ...JAKARTA_GEOLOCATION },
    permissions: ['geolocation'] as string[],
    extraHTTPHeaders: { ...INDONESIA_SCREENSHOT_HEADERS },
    viewport: { width: 1280, height: 1020 },
    deviceScaleFactor: 1.5,
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  };
}

export function ensureIndonesiaGoogleHotelsUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.searchParams.set('hl', 'id');
    parsed.searchParams.set('gl', 'id');
    parsed.searchParams.set('curr', 'IDR');
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export async function captureGoogleHotelsScreenshot(
  input: SyncHotelInput
): Promise<HotelScreenshotResult> {
  const hotelName = input.hotelName.trim();
  const city = input.city.trim();
  const { checkIn, checkOut } = input;

  if (!hotelName || !isValidIsoDate(checkIn) || !isValidIsoDate(checkOut)) {
    throw new Error('Parameter hotel atau tanggal screenshot tidak valid.');
  }

  let entityId = (input.entityId ?? input.propertyToken)?.trim() || undefined;
  if (!entityId) {
    const resolved = await resolvePropertyToken(hotelName, city);
    if (resolved) {
      entityId = resolved;
    }
  }

  const cacheKey = `${(entityId || `${hotelName}::${city}`).toLowerCase()}::${checkIn}::${checkOut}`;
  if (!input.forceRefresh) {
    const cached = screenshotCache.get(cacheKey);
    if (cached) {
      return {
        ...cached,
        hotelId: input.hotelId,
        cached: true,
      };
    }
  }

  let googleHotelsUrl = ensureIndonesiaGoogleHotelsUrl(
    buildGoogleHotelsEvidenceUrl(hotelName, city, checkIn, checkOut, entityId)
  );

  const captureOutput = await screenshotLimiter.run(async () => {
    const browser = await getOrLaunchBrowser();
    const context = await browser.newContext(buildIndonesiaBrowserContextOptions());

    try {
      const page = await context.newPage();
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
      });
      await page.setExtraHTTPHeaders(INDONESIA_SCREENSHOT_HEADERS);

      let browserBlockedOrEmpty = false;
      try {
        await page.goto(googleHotelsUrl, {
          waitUntil: 'domcontentloaded',
          timeout: SCREENSHOT_NAVIGATION_TIMEOUT_MS,
        });

        const initialUrl = page.url();
        const initialText = await page.evaluate(() => document.body?.innerText ?? '').catch(() => '');
        if (isGoogleBlockedPage(initialUrl, initialText)) {
          browserBlockedOrEmpty = true;
        } else {
          await dismissConsentIfPresent(page);

          await page
            .waitForFunction(
              () => {
                if (window.location.href.toLowerCase().includes('/sorry')) return true;
                const text = document.body?.innerText ?? '';
                return (
                  /Rp\s*[\d.,]+/.test(text) ||
                  /Tiket\.com|Traveloka|Agoda|Booking\.com/i.test(text)
                );
              },
              { timeout: 8000 }
            )
            .catch(() => {});

          const currentUrl = page.url();
          const currentText = await page.evaluate(() => document.body?.innerText ?? '').catch(() => '');
          if (isGoogleBlockedPage(currentUrl, currentText)) {
            browserBlockedOrEmpty = true;
          } else {
            await ensureIdrCurrencyIfNeeded(page);
            await page.waitForTimeout(450);

            const finalUrl = page.url();
            const finalText = await page.evaluate(() => document.body?.innerText ?? '').catch(() => '');
            if (isGoogleBlockedPage(finalUrl, finalText) || !/Rp\s*[\d.,]+/.test(finalText)) {
              browserBlockedOrEmpty = true;
            }
          }
        }
      } catch {
        browserBlockedOrEmpty = true;
      }

      if (!browserBlockedOrEmpty) {
        // Expand "Lihat opsi lainnya" inside "Semua opsi" so Tiket.com & all OTAs appear together
        await page
          .evaluate(() => {
            const buttons = Array.from(document.querySelectorAll('button, [role="button"]'));
            const moreBtn = buttons.find(
              (el) =>
                /lihat opsi lainnya|view more options|more options/i.test(el.textContent ?? '') &&
                (el as HTMLElement).offsetParent !== null
            );
            if (moreBtn) {
              (moreBtn as HTMLElement).click();
            }
          })
          .catch(() => {});
        await page.waitForTimeout(400);

        // Keep header + check-in/out + Semua opsi clearly framed
        await page
          .evaluate(() => {
            const heading = Array.from(document.querySelectorAll('h1, h2, h3, div, span')).find((el) =>
              /^(semua opsi|all options)$/i.test((el.textContent ?? '').trim())
            );
            if (heading) {
              const rect = heading.getBoundingClientRect();
              if (rect.top > 560) {
                window.scrollTo({ top: Math.max(0, rect.top - 260), behavior: 'instant' });
              }
            }
          })
          .catch(() => {});

        await page.waitForTimeout(200);
        const pngBuffer = await page.screenshot({
          type: 'png',
          fullPage: false,
        });
        return {
          pngBuffer,
          captureMode: 'live_browser' as const,
          googleHotelsUrl,
          resolvedEntityId: entityId,
        };
      }

      // Fallback: Render crisp server-side Google Hotels rate evidence PNG using live RPC/HTML data
      const fallback = await renderLiveRateSheetPng(page, input, entityId);
      return {
        pngBuffer: fallback.pngBuffer,
        captureMode: 'live_rate_sheet' as const,
        googleHotelsUrl: fallback.googleHotelsUrl,
        resolvedEntityId: fallback.resolvedEntityId ?? entityId,
      };
    } finally {
      await context.close().catch(() => {});
      scheduleIdleBrowserClose();
    }
  });

  if (captureOutput.resolvedEntityId) {
    entityId = captureOutput.resolvedEntityId;
  }
  googleHotelsUrl = captureOutput.googleHotelsUrl;

  const imageDataUrl = `data:image/png;base64,${captureOutput.pngBuffer.toString('base64')}`;
  const resultWithoutId: Omit<HotelScreenshotResult, 'hotelId' | 'cached'> = {
    hotelName,
    city,
    checkIn,
    checkOut,
    ...(entityId ? { entityId, propertyToken: entityId } : {}),
    googleHotelsUrl,
    imageDataUrl,
    mimeType: 'image/png',
    capturedAt: new Date().toISOString(),
    captureMode: captureOutput.captureMode,
  };

  screenshotCache.set(cacheKey, resultWithoutId);

  return {
    ...resultWithoutId,
    hotelId: input.hotelId,
    cached: false,
  };
}

export function getScreenshotCacheCount(): number {
  return screenshotCache.size();
}
