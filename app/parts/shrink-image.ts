/**
 * Client-side photo shrinker for the hosted AI add-a-part flow (Phase 3).
 * Resizes each chosen photo in memory to at most 1,600 px on the long side and
 * encodes it as JPEG under ~1 MB. Nothing is stored in browser storage or DOM.
 */
import type { AiImageInput } from "../../src/ai";

export const MAX_PART_PHOTOS = 3;
export const MAX_PHOTO_LONG_EDGE_PX = 1600;
export const TARGET_PHOTO_MAX_BYTES = 1_000_000;

const QUALITY_STEPS = [0.85, 0.72, 0.58, 0.45, 0.35] as const;

/** Scales width and height proportionally so the long side is at most maxLongEdge. */
export function scaledDimensions(
  width: number,
  height: number,
  maxLongEdge: number = MAX_PHOTO_LONG_EDGE_PX,
): { width: number; height: number } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: 1, height: 1 };
  }
  const longSide = Math.max(width, height);
  if (longSide <= maxLongEdge) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const scale = maxLongEdge / longSide;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Exact decoded byte size of a base64 string. */
export function base64ByteLength(b64: string): number {
  const len = b64.length;
  if (len === 0) return 0;
  const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((len * 3) / 4) - padding);
}

/** Strips the `data:image/...;base64,` prefix from a data URL. */
export function stripDataUrlPrefix(dataUrl: string): string {
  const comma = dataUrl.indexOf(",");
  return comma === -1 ? dataUrl : dataUrl.slice(comma + 1);
}

async function decodeDrawable(
  file: File,
): Promise<{ source: CanvasImageSource; width: number; height: number; release: () => void }> {
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(file);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      release: () => bitmap.close(),
    };
  }
  const objectUrl = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        release: () => URL.revokeObjectURL(objectUrl),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Could not decode image"));
    };
    img.src = objectUrl;
  });
}

function encodeCanvasJpeg(
  source: CanvasImageSource,
  width: number,
  height: number,
  quality: number,
): string {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx === null) {
    canvas.width = 0;
    canvas.height = 0;
    throw new Error("Canvas 2D context is not available");
  }
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, width, height);
  const dataUrl = canvas.toDataURL("image/jpeg", quality);
  canvas.width = 0;
  canvas.height = 0;
  return stripDataUrlPrefix(dataUrl);
}

/**
 * Shrinks one chosen photo file to <= 1,600 px on the long side and ~1 MB JPEG.
 * Never persists the photo or attaches any <img> element to the document.
 */
export async function shrinkPhotoFile(file: File): Promise<AiImageInput> {
  const decoded = await decodeDrawable(file);
  try {
    let dims = scaledDimensions(decoded.width, decoded.height, MAX_PHOTO_LONG_EDGE_PX);
    let lastBase64 = "";

    for (const quality of QUALITY_STEPS) {
      const b64 = encodeCanvasJpeg(decoded.source, dims.width, dims.height, quality);
      lastBase64 = b64;
      if (base64ByteLength(b64) <= TARGET_PHOTO_MAX_BYTES) {
        return { mediaType: "image/jpeg", base64: b64 };
      }
    }

    // Fallback pass: step down dimensions once if still over ~1 MB.
    dims = scaledDimensions(dims.width, dims.height, Math.round(MAX_PHOTO_LONG_EDGE_PX * 0.7));
    const smaller = encodeCanvasJpeg(decoded.source, dims.width, dims.height, 0.5);
    return {
      mediaType: "image/jpeg",
      base64: base64ByteLength(smaller) < base64ByteLength(lastBase64) ? smaller : lastBase64,
    };
  } finally {
    decoded.release();
  }
}
