export function buildScreenshotFilename(hotelName: string, checkIn: string): string {
  const slug = hotelName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const safeDate = checkIn.replace(/[^0-9-]/g, '');
  return `bukti-disparity-${slug || 'hotel'}-${safeDate || 'tanggal'}.png`;
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(',');
  if (parts.length < 2) {
    throw new Error('Format gambar tidak valid');
  }
  const header = parts[0];
  const base64 = parts[1];
  const mimeMatch = header.match(/data:([^;]+);base64/i);
  const mimeType = mimeMatch?.[1] ?? 'image/png';

  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export async function copyImageDataUrlToClipboard(
  dataUrl: string
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard?.write ||
    typeof ClipboardItem === 'undefined'
  ) {
    return {
      ok: false,
      reason: 'Browser tidak mendukung salin gambar langsung ke clipboard. Gunakan tombol Unduh PNG.',
    };
  }

  try {
    const blob = dataUrlToBlob(dataUrl);
    await navigator.clipboard.write([new ClipboardItem({ [blob.type || 'image/png']: blob })]);
    return { ok: true };
  } catch {
    return {
      ok: false,
      reason:
        'Akses clipboard gambar dibatasi oleh browser/iframe. Gunakan tombol Unduh PNG untuk menyimpan bukti.',
    };
  }
}

export function downloadImageDataUrl(dataUrl: string, filename: string): void {
  const blob = dataUrlToBlob(dataUrl);
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
}
