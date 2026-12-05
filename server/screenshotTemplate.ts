import type { HotelParityResult } from '../src/types/parity.ts';
import {
  formatDateIndonesian,
  formatGapPercent,
  formatIDR,
  isOfficialWebsiteRate,
} from '../src/utils/parity.ts';

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isGoogleBlockedPage(url: string, bodyText: string): boolean {
  const lowerUrl = (url || '').toLowerCase();
  if (lowerUrl.includes('/sorry')) {
    return true;
  }

  const hasIdrPrice = /Rp\s*[\d.,]+/.test(bodyText || '');
  if (hasIdrPrice) {
    return false;
  }

  return /unusual traffic|lalu lintas yang tidak wajar|tidak biasa|bukan robot|recaptcha|sorry\/index/i.test(
    bodyText || ''
  );
}

export function buildEvidenceSheetHtml(result: HotelParityResult): string {
  const statusConfig: Record<
    HotelParityResult['status'],
    { label: string; bg: string; border: string; text: string }
  > = {
    DISPARITY: {
      label: 'DISPARITY / LOSE',
      bg: '#FEF2F2',
      border: '#FECACA',
      text: '#B91C1C',
    },
    WIN: {
      label: 'WIN',
      bg: '#ECFDF5',
      border: '#A7F3D0',
      text: '#047857',
    },
    PARITY: {
      label: 'PARITY',
      bg: '#EEF6FF',
      border: '#BFDBFE',
      text: '#0064D2',
    },
    SOLD_OUT: {
      label: 'SOLD OUT / UNLISTED',
      bg: '#F1F5F9',
      border: '#CBD5E1',
      text: '#475569',
    },
  };

  const badge = statusConfig[result.status];
  const checkInLabel = formatDateIndonesian(result.checkIn);
  const checkOutLabel = formatDateIndonesian(result.checkOut);
  const tiketPriceLabel = result.tiketPrice != null ? formatIDR(result.tiketPrice) : 'Sold Out';
  const compPriceLabel = result.cheapestCompetitor
    ? formatIDR(result.cheapestCompetitor.price)
    : '—';
  const compOtaLabel = result.cheapestCompetitor?.otaName ?? 'Tidak ada kompetitor OTA';

  const gapPercentLabel =
    result.gapPercent != null ? formatGapPercent(result.gapPercent) : '—';
  const gapAmountLabel =
    result.gapAmount != null
      ? `${result.gapAmount > 0 ? '+' : ''}${formatIDR(result.gapAmount)}`
      : '—';
  const gapColor =
    result.status === 'DISPARITY'
      ? '#DC2626'
      : result.status === 'WIN'
      ? '#059669'
      : '#0064D2';

  const capturedTime = (() => {
    try {
      return `${new Intl.DateTimeFormat('id-ID', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Jakarta',
      }).format(new Date(result.fetchedAt))} WIB`;
    } catch {
      return result.fetchedAt;
    }
  })();

  const sortedRates = [...result.rates].sort((a, b) => a.price - b.price);

  const rowsHtml = sortedRates
    .map((rate) => {
      const isTiket = rate.otaName === 'Tiket.com';
      const isOfficial = isOfficialWebsiteRate(rate);
      const isCheapestComp =
        !isTiket &&
        !isOfficial &&
        result.cheapestCompetitor?.otaName === rate.otaName &&
        result.cheapestCompetitor?.price === rate.price;

      const rowBg = isTiket ? '#EEF6FF' : isCheapestComp ? '#FFF7F7' : isOfficial ? '#F8FAFC' : '#FFFFFF';
      const tags: string[] = [];
      if (isTiket) {
        tags.push(
          '<span style="display:inline-block;padding:2px 7px;border-radius:4px;background:#DBEAFE;color:#0052B4;font-size:11px;font-weight:700;">Kanal Anda</span>'
        );
      }
      if (isCheapestComp) {
        tags.push(
          '<span style="display:inline-block;padding:2px 7px;border-radius:4px;background:#FEE2E2;color:#B91C1C;font-size:11px;font-weight:700;">Kompetitor Termurah</span>'
        );
      }
      if (isOfficial) {
        tags.push(
          '<span style="display:inline-block;padding:2px 7px;border-radius:4px;background:#E2E8F0;color:#475569;font-size:11px;font-weight:600;">Situs Resmi (Non-Kompetitor)</span>'
        );
      }

      const perks: string[] = [];
      if (rate.freeCancellation) perks.push('Pembatalan gratis');
      if (rate.breakfastIncluded) perks.push('Sarapan termasuk');

      return `
        <tr style="background:${rowBg};border-bottom:1px solid #E2E8F0;">
          <td style="padding:12px 16px;vertical-align:middle;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span style="font-size:14px;font-weight:700;color:#0F172A;">${escapeHtml(rate.otaName)}</span>
              ${tags.join(' ')}
            </div>
            ${
              perks.length > 0
                ? `<div style="margin-top:3px;font-size:12px;color:#475569;">${escapeHtml(perks.join(' · '))}</div>`
                : ''
            }
          </td>
          <td style="padding:12px 16px;text-align:right;vertical-align:middle;font-family:'JetBrains Mono','Fira Code',monospace;font-size:15px;font-weight:700;color:${
            isTiket ? '#0064D2' : isCheapestComp ? '#B91C1C' : '#0F172A'
          };">
            ${escapeHtml(formatIDR(rate.price))}
          </td>
        </tr>
      `;
    })
    .join('');

  return `<!doctype html>
<html lang="id">
  <head>
    <meta charset="UTF-8" />
    <style>
      * { box-sizing: border-box; }
      body {
        margin: 0;
        padding: 28px;
        background: #F1F5F9;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
        color: #0F172A;
      }
      .card {
        width: 100%;
        max-width: 1060px;
        margin: 0 auto;
        background: #FFFFFF;
        border: 1px solid #CBD5E1;
        border-radius: 14px;
        overflow: hidden;
        box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08);
      }
    </style>
  </head>
  <body>
    <div class="card">
      <div style="background:#0064D2;color:#FFFFFF;padding:14px 24px;display:flex;align-items:center;justify-content:space-between;gap:16px;">
        <div style="display:flex;align-items:center;gap:10px;">
          <span style="font-weight:800;font-size:15px;letter-spacing:-0.01em;">Google Hotels · Bukti Rate Parity</span>
          <span style="opacity:0.75;">|</span>
          <span style="font-size:13px;opacity:0.95;">Pasar Indonesia (gl=id · hl=id · IDR)</span>
        </div>
        <span style="font-size:12px;opacity:0.9;font-variant-numeric:tabular-nums;">${escapeHtml(capturedTime)}</span>
      </div>

      <div style="padding:22px 24px 18px;border-bottom:1px solid #E2E8F0;display:flex;align-items:flex-start;justify-content:space-between;gap:16px;">
        <div>
          <h1 style="margin:0;font-size:22px;font-weight:800;color:#0F172A;line-height:1.25;">${escapeHtml(result.hotelName)}</h1>
          <p style="margin:6px 0 0;font-size:13.5px;color:#475569;">
            ${escapeHtml(result.city)} · Check-in <strong>${escapeHtml(checkInLabel)}</strong> – Check-out <strong>${escapeHtml(checkOutLabel)}</strong> · 1 Malam (2 Dewasa)
          </p>
        </div>
        <div style="padding:6px 12px;border-radius:8px;background:${badge.bg};border:1px solid ${badge.border};color:${badge.text};font-size:12px;font-weight:800;white-space:nowrap;">
          ${escapeHtml(badge.label)}
        </div>
      </div>

      <div style="padding:16px 24px;background:#F8FAFC;border-bottom:1px solid #E2E8F0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;">
        <div style="background:#FFFFFF;border:1px solid #E2E8F0;border-radius:10px;padding:12px 14px;">
          <div style="font-size:11.5px;font-weight:600;color:#64748B;">Harga Tiket.com</div>
          <div style="margin-top:4px;font-family:'JetBrains Mono','Fira Code',monospace;font-size:19px;font-weight:800;color:#0064D2;">${escapeHtml(tiketPriceLabel)}</div>
        </div>
        <div style="background:#FFFFFF;border:1px solid #E2E8F0;border-radius:10px;padding:12px 14px;">
          <div style="font-size:11.5px;font-weight:600;color:#64748B;">OTA Kompetitor Termurah</div>
          <div style="margin-top:4px;font-family:'JetBrains Mono','Fira Code',monospace;font-size:19px;font-weight:800;color:#0F172A;">${escapeHtml(compPriceLabel)}</div>
          <div style="margin-top:2px;font-size:12px;font-weight:600;color:#475569;">${escapeHtml(compOtaLabel)}</div>
        </div>
        <div style="background:#FFFFFF;border:1px solid #E2E8F0;border-radius:10px;padding:12px 14px;">
          <div style="font-size:11.5px;font-weight:600;color:#64748B;">Selisih / Gap Parity</div>
          <div style="margin-top:4px;font-family:'JetBrains Mono','Fira Code',monospace;font-size:19px;font-weight:800;color:${gapColor};">${escapeHtml(gapPercentLabel)}</div>
          <div style="margin-top:2px;font-family:'JetBrains Mono','Fira Code',monospace;font-size:12px;font-weight:600;color:#475569;">${escapeHtml(gapAmountLabel)}</div>
        </div>
      </div>

      <div style="padding:18px 24px 10px;">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
          <h2 style="margin:0;font-size:14px;font-weight:800;color:#0F172A;">Daftar Tarif OTA di Google Hotels</h2>
          <span style="font-size:12px;color:#64748B;">${sortedRates.length} kanal ditemukan</span>
        </div>
        <table style="width:100%;border-collapse:collapse;border:1px solid #E2E8F0;border-radius:10px;overflow:hidden;">
          <thead>
            <tr style="background:#F8FAFC;border-bottom:1px solid #E2E8F0;">
              <th style="padding:10px 16px;text-align:left;font-size:12px;font-weight:700;color:#475569;">OTA / Kanal</th>
              <th style="padding:10px 16px;text-align:right;font-size:12px;font-weight:700;color:#475569;">Harga per Malam (IDR)</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
      </div>

      <div style="padding:14px 24px 18px;font-size:11.5px;color:#64748B;display:flex;flex-direction:column;gap:4px;">
        <div><strong>Catatan Sumber:</strong> Tarif diambil langsung dari data live Google Travel (${escapeHtml(result.source === 'html_fallback' ? 'HTML ds:1' : 'RPC lvkpBc')}); halaman browser langsung dibatasi verifikasi Google di server sehingga dirender menjadi lembar bukti tarif resmi.</div>
        <div style="word-break:break-all;"><strong>Tautan Google Hotels:</strong> ${escapeHtml(result.googleHotelsUrl)}</div>
      </div>
    </div>
  </body>
</html>`;
}
