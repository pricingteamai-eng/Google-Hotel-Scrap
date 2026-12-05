import type { HotelParityResult, HotelScreenshotResult } from '../types/parity.ts';
import {
  formatDateIndonesian,
  formatGapPercent,
  formatIDR,
  isSafeHttpUrl,
} from './parity.ts';

export interface DisparityReportEntry {
  horizonLabel?: string;
  result: HotelParityResult;
  screenshot?: HotelScreenshotResult | null;
}

export function escapeReportHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function generateMultiDateWhatsAppReport(
  hotelName: string,
  city: string,
  entries: DisparityReportEntry[]
): string {
  if (entries.length === 0) {
    return `Halo Bapak/Ibu Revenue Manager ${hotelName},\n\nSaat ini belum ditemukan tanggal disparity untuk properti ${hotelName} (${city}). Terima kasih.`;
  }

  const lines: string[] = [
    `Halo Bapak/Ibu Revenue Manager ${hotelName},`,
    '',
    `Semoga kabar baik selalu menyertai. Saya dari tim Account Management Tiket.com ingin menginformasikan temuan rate disparity pada monitoring Google Hotels untuk *${hotelName}* (${city}) pada ${entries.length} tanggal berikut:`,
    '',
  ];

  entries.forEach((entry, idx) => {
    const { result, horizonLabel, screenshot } = entry;
    const dateRange = `${formatDateIndonesian(result.checkIn)} – ${formatDateIndonesian(result.checkOut)}`;
    const horizonTag = horizonLabel ? ` (${horizonLabel})` : '';
    const tiketStr = result.tiketPrice != null ? formatIDR(result.tiketPrice) : 'Sold Out';
    const compStr = result.cheapestCompetitor
      ? `${result.cheapestCompetitor.otaName} ${formatIDR(result.cheapestCompetitor.price)}`
      : 'Kompetitor';
    const gapStr =
      result.gapAmount != null && result.gapPercent != null
        ? `+${formatIDR(result.gapAmount)} (${formatGapPercent(result.gapPercent)})`
        : 'Disparity';
    const proofUrl = isSafeHttpUrl(result.googleHotelsUrl) ? result.googleHotelsUrl : '';
    const shotNote = screenshot
      ? 'Screenshot bukti PNG terlampir'
      : 'Bukti tersedia di tautan Google Hotels';

    lines.push(`${idx + 1}. *${dateRange}*${horizonTag}`);
    lines.push(`   • Tiket.com: ${tiketStr} vs ${compStr}`);
    lines.push(`   • Gap: ${gapStr}`);
    if (proofUrl) {
      lines.push(`   • Link Google Hotels: ${proofUrl}`);
    }
    lines.push(`   • Bukti Gambar: ${shotNote}`);
    lines.push('');
  });

  const capturedCount = entries.filter((e) => Boolean(e.screenshot)).length;
  if (capturedCount > 0) {
    lines.push(
      `Terlampir ${capturedCount} gambar screenshot bukti Google Hotels untuk tanggal-tanggal di atas.`
    );
    lines.push('');
  }

  lines.push(
    'Mohon bantuannya untuk melakukan pengecekan serta penyesuaian rate atau alokasi promo agar harga di Tiket.com kembali parity dan kompetitif. Terima kasih banyak atas kerja samanya.'
  );

  return lines.join('\n');
}

export function generateMultiDateEmailPlainText(
  hotelName: string,
  city: string,
  entries: DisparityReportEntry[]
): string {
  return generateMultiDateWhatsAppReport(hotelName, city, entries).replace(/\*/g, '');
}

export function generateMultiDateEmailHtml(
  hotelName: string,
  city: string,
  entries: DisparityReportEntry[]
): string {
  const rowsHtml = entries
    .map((entry, idx) => {
      const { result, horizonLabel, screenshot } = entry;
      const dateRange = `${formatDateIndonesian(result.checkIn)} – ${formatDateIndonesian(result.checkOut)}`;
      const tiketStr = result.tiketPrice != null ? formatIDR(result.tiketPrice) : 'Sold Out';
      const compStr = result.cheapestCompetitor
        ? `${result.cheapestCompetitor.otaName} (${formatIDR(result.cheapestCompetitor.price)})`
        : '—';
      const gapStr =
        result.gapAmount != null && result.gapPercent != null
          ? `+${formatIDR(result.gapAmount)} (${formatGapPercent(result.gapPercent)})`
          : '—';
      const proofUrl = isSafeHttpUrl(result.googleHotelsUrl) ? result.googleHotelsUrl : '#';
      const shotBadge = screenshot ? 'Terlampir di bawah' : 'Belum diambil';

      return `
        <tr style="background:${idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC'};border-bottom:1px solid #E2E8F0;">
          <td style="padding:10px 12px;font-size:13px;color:#0F172A;font-weight:600;">
            ${escapeReportHtml(dateRange)}
            ${horizonLabel ? `<div style="font-size:11px;color:#64748B;font-weight:500;">${escapeReportHtml(horizonLabel)}</div>` : ''}
          </td>
          <td style="padding:10px 12px;font-size:13px;color:#0064D2;font-weight:700;text-align:right;white-space:nowrap;">${escapeReportHtml(tiketStr)}</td>
          <td style="padding:10px 12px;font-size:13px;color:#0F172A;text-align:right;">${escapeReportHtml(compStr)}</td>
          <td style="padding:10px 12px;font-size:13px;color:#DC2626;font-weight:700;text-align:right;white-space:nowrap;">${escapeReportHtml(gapStr)}</td>
          <td style="padding:10px 12px;font-size:12px;">
            ${
              proofUrl !== '#'
                ? `<a href="${escapeReportHtml(proofUrl)}" target="_blank" rel="noopener noreferrer" style="color:#0064D2;font-weight:600;text-decoration:underline;">Buka Google Hotels</a>`
                : '—'
            }
          </td>
          <td style="padding:10px 12px;font-size:12px;color:#475569;">${escapeReportHtml(shotBadge)}</td>
        </tr>
      `;
    })
    .join('');

  const screenshotsHtml = entries
    .filter((entry) => Boolean(entry.screenshot?.imageDataUrl))
    .map((entry, idx) => {
      const { result, horizonLabel, screenshot } = entry;
      const dateRange = `${formatDateIndonesian(result.checkIn)} – ${formatDateIndonesian(result.checkOut)}`;
      const proofUrl = isSafeHttpUrl(result.googleHotelsUrl) ? result.googleHotelsUrl : '';
      return `
        <div style="margin-top:16px;padding:12px;border:1px solid #CBD5E1;border-radius:8px;background:#FFFFFF;">
          <div style="font-size:13px;font-weight:700;color:#0F172A;margin-bottom:6px;">
            Lampiran ${idx + 1}: ${escapeReportHtml(hotelName)} · ${escapeReportHtml(dateRange)}${horizonLabel ? ` (${escapeReportHtml(horizonLabel)})` : ''}
          </div>
          ${
            proofUrl
              ? `<div style="font-size:12px;margin-bottom:8px;"><a href="${escapeReportHtml(proofUrl)}" target="_blank" rel="noopener noreferrer" style="color:#0064D2;">${escapeReportHtml(proofUrl)}</a></div>`
              : ''
          }
          <img src="${escapeReportHtml(screenshot!.imageDataUrl)}" alt="Bukti Google Hotels ${escapeReportHtml(hotelName)} ${escapeReportHtml(result.checkIn)}" style="display:block;max-width:680px;width:100%;height:auto;border:1px solid #E2E8F0;border-radius:6px;" />
        </div>
      `;
    })
    .join('');

  return `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0F172A;font-size:14px;line-height:1.5;">
      <p>Halo Bapak/Ibu Revenue Manager <strong>${escapeReportHtml(hotelName)}</strong>,</p>
      <p>
        Semoga kabar baik selalu menyertai. Berikut laporan temuan <em>rate disparity</em> dari monitoring Google Hotels untuk properti
        <strong>${escapeReportHtml(hotelName)} (${escapeReportHtml(city)})</strong> pada <strong>${entries.length} tanggal</strong> berikut:
      </p>
      <table style="width:100%;border-collapse:collapse;border:1px solid #CBD5E1;margin:14px 0;">
        <thead>
          <tr style="background:#EEF6FF;border-bottom:1px solid #BFDBFE;">
            <th style="padding:10px 12px;text-align:left;font-size:12px;color:#004BA0;">Tanggal Menginap</th>
            <th style="padding:10px 12px;text-align:right;font-size:12px;color:#004BA0;">Harga Tiket.com</th>
            <th style="padding:10px 12px;text-align:right;font-size:12px;color:#004BA0;">Kompetitor Termurah</th>
            <th style="padding:10px 12px;text-align:right;font-size:12px;color:#004BA0;">Selisih / Gap</th>
            <th style="padding:10px 12px;text-align:left;font-size:12px;color:#004BA0;">Link Bukti</th>
            <th style="padding:10px 12px;text-align:left;font-size:12px;color:#004BA0;">Screenshot</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
      ${
        screenshotsHtml
          ? `<div style="margin-top:18px;"><h3 style="font-size:14px;margin:0 0 8px;color:#0F172A;">Bukti Tangkapan Layar Google Hotels</h3>${screenshotsHtml}</div>`
          : ''
      }
      <p style="margin-top:16px;">
        Mohon bantuannya untuk melakukan pengecekan serta penyesuaian rate atau alokasi promo agar harga di Tiket.com kembali parity dan kompetitif. Terima kasih banyak atas kerja samanya.
      </p>
    </div>
  `.trim();
}

export async function copyRichEmailToClipboard(
  html: string,
  plainText: string
): Promise<{ ok: true; withHtml: boolean } | { ok: false; reason: string }> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
    try {
      const htmlBlob = new Blob([html], { type: 'text/html' });
      const textBlob = new Blob([plainText], { type: 'text/plain' });
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': htmlBlob,
          'text/plain': textBlob,
        }),
      ]);
      return { ok: true, withHtml: true };
    } catch {
      // Fall through to writeText
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(plainText);
      return { ok: true, withHtml: false };
    } catch {
      // Fall through
    }
  }

  if (typeof document !== 'undefined') {
    try {
      const container = document.createElement('div');
      container.setAttribute('contenteditable', 'true');
      container.style.position = 'fixed';
      container.style.left = '-9999px';
      container.style.top = '0';
      container.style.opacity = '0';
      container.innerHTML = html;
      document.body.appendChild(container);
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(container);
      selection?.removeAllRanges();
      selection?.addRange(range);
      const copied = document.execCommand('copy');
      selection?.removeAllRanges();
      document.body.removeChild(container);
      if (copied) {
        return { ok: true, withHtml: true };
      }
    } catch {
      // Fall through
    }
  }

  return {
    ok: false,
    reason: 'Akses clipboard dibatasi browser. Gunakan tombol Copy Pesan WA atau Unduh Semua PNG.',
  };
}
