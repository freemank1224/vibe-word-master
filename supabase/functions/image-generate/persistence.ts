export type PersistedImage = { assetId: string; publicUrl: string };

/**
 * Only new library clients opt in to a URL-only response. Older consumers
 * use inline bytes directly, including when they requested server storage.
 */
export async function resolveImagePersistence(
  dataUrl: string,
  options: { preferServerPersist?: boolean; clientPersist?: boolean },
  persist: () => Promise<PersistedImage | null>,
) {
  const preferServer = options.preferServerPersist === true;
  const useClient = options.clientPersist !== false;
  const stored = (preferServer || !useClient) ? await persist() : null;
  if (!stored && useClient) {
    return { dataUrl, publicUrl: null, assetId: null, persistMode: 'client' };
  }
  return {
    dataUrl: preferServer && stored ? null : dataUrl,
    publicUrl: stored?.publicUrl ?? null,
    assetId: stored?.assetId ?? null,
    persistMode: 'server',
    persistError: stored ? null : 'Failed to persist to shared storage',
  };
}

async function encodeWebP(original: Blob): Promise<Blob> {
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') return original;
  try {
    const bitmap = await createImageBitmap(original);
    try {
      const ratio = Math.min(1, 1024 / bitmap.width, 1024 / bitmap.height);
      const width = Math.max(1, Math.round(bitmap.width * ratio));
      const height = Math.max(1, Math.round(bitmap.height * ratio));
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext('2d');
      if (!context) return original;
      context.drawImage(bitmap, 0, 0, width, height);
      const webp = await canvas.convertToBlob({ type: 'image/webp', quality: 0.82 });
      if (webp.type === 'image/webp' && webp.size > 0 && webp.size < original.size) return webp;
    } finally {
      bitmap.close();
    }
  } catch {
    // Canvas or its WebP codec may be unavailable in this isolate.
  }
  return original;
}

// Inspect and store the same bytes. Avoid decoding a multi-megabyte base64
// payload twice and reject oversized inputs before allocating the buffer.
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

type ImageFormat = {
  mime: string;
  extension: string;
};

const getImageFormat = (bytes: Uint8Array): ImageFormat => {
  if (bytes.length > MAX_IMAGE_BYTES || bytes.length < 12) throw new Error('Invalid image size');
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return { mime: 'image/png', extension: 'png' };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: 'image/jpeg', extension: 'jpg' };
  }
  const marker = String.fromCharCode(...bytes.subarray(0, 12));
  if (marker.startsWith('RIFF') && marker.endsWith('WEBP')) {
    return { mime: 'image/webp', extension: 'webp' };
  }
  throw new Error('Unsupported image format');
};

export function decodeGeneratedImage(dataUrl: string): Uint8Array<ArrayBuffer> | null {
  const comma = dataUrl.indexOf(',');
  if (comma < 0 || dataUrl.length - comma - 1 > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 ||
      !/^data:image\/(png|jpeg|webp);base64$/i.test(dataUrl.slice(0, comma))) return null;
  try {
    const binary = atob(dataUrl.slice(comma + 1));
    if (!binary.length || binary.length > MAX_IMAGE_BYTES) return null;
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

/** Use the actual format even when a gateway labels every base64 payload as PNG. */
export async function prepareImageUpload(bytes: Uint8Array<ArrayBuffer>, language: string, normalizedWord: string) {
  if (!/^[\w-]{1,10}$/.test(language) || !normalizedWord || /[\\/?#%\0]/.test(normalizedWord)) {
    throw new Error('Invalid image storage path');
  }
  const format = getImageFormat(bytes);
  const original = new Blob([bytes], { type: format.mime });
  const blob = format.mime === 'image/webp' ? original : await encodeWebP(original);
  const extension = blob.type === 'image/webp' ? 'webp' : format.extension;
  // The Storage SDK encodes spaces. Passing an encoded phrase here double-escapes it.
  return { blob, storagePath: `images/${language}/${normalizedWord}.${extension}` };
}
