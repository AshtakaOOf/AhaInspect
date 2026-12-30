/**
 * 64-bit DCT perceptual hash (pHash), matching MooshieUI's `src-tauri/src/watermark/fingerprint.rs`.
 */

const SIDE = 32;
const LOW = 8;

const BASIS = (() => {
  const out = new Float32Array(LOW * SIDE);
  for (let k = 0; k < LOW; k++) {
    for (let n = 0; n < SIDE; n++) {
      out[k * SIDE + n] = Math.cos((Math.PI / SIDE) * (n + 0.5) * k);
    }
  }
  return out;
})();

function resizeLumaTriangle(
  luma: Float32Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Float32Array {
  const horiz = new Float32Array(dstW * srcH);
  const scaleX = srcW / dstW;
  const supportX = Math.max(1.0, scaleX);

  for (let x = 0; x < dstW; x++) {
    const center = (x + 0.5) * scaleX - 0.5;
    const left = Math.max(0, Math.ceil(center - supportX));
    const right = Math.min(srcW - 1, Math.floor(center + supportX));
    const weights: number[] = [];
    let sumW = 0;
    for (let sx = left; sx <= right; sx++) {
      const w = Math.max(0, 1 - Math.abs(sx - center) / supportX);
      weights.push(w);
      sumW += w;
    }
    const inv = sumW > 0 ? 1 / sumW : 1;
    for (let y = 0; y < srcH; y++) {
      let acc = 0;
      const rowOff = y * srcW;
      for (let i = 0; i < weights.length; i++) {
        acc += (luma[rowOff + left + i] ?? 0) * (weights[i] ?? 0);
      }
      horiz[y * dstW + x] = sumW > 0 ? acc * inv : (luma[rowOff + Math.max(0, Math.min(srcW - 1, Math.round(center)))] ?? 0);
    }
  }

  const out = new Float32Array(dstW * dstH);
  const scaleY = srcH / dstH;
  const supportY = Math.max(1.0, scaleY);

  for (let y = 0; y < dstH; y++) {
    const center = (y + 0.5) * scaleY - 0.5;
    const top = Math.max(0, Math.ceil(center - supportY));
    const bottom = Math.min(srcH - 1, Math.floor(center + supportY));
    const weights: number[] = [];
    let sumW = 0;
    for (let sy = top; sy <= bottom; sy++) {
      const w = Math.max(0, 1 - Math.abs(sy - center) / supportY);
      weights.push(w);
      sumW += w;
    }
    const inv = sumW > 0 ? 1 / sumW : 1;
    for (let x = 0; x < dstW; x++) {
      let acc = 0;
      for (let i = 0; i < weights.length; i++) {
        acc += (horiz[(top + i) * dstW + x] ?? 0) * (weights[i] ?? 0);
      }
      out[y * dstW + x] = sumW > 0 ? acc * inv : (horiz[Math.max(0, Math.min(srcH - 1, Math.round(center))) * dstW + x] ?? 0);
    }
  }

  return out;
}

function dctLow(pixels: Float32Array): Float32Array {
  const rows = new Float32Array(SIDE * LOW);
  for (let y = 0; y < SIDE; y++) {
    for (let k = 0; k < LOW; k++) {
      let sum = 0;
      for (let x = 0; x < SIDE; x++) {
        sum += (pixels[y * SIDE + x] ?? 0) * (BASIS[k * SIDE + x] ?? 0);
      }
      rows[y * LOW + k] = sum;
    }
  }
  const out = new Float32Array(LOW * LOW);
  for (let v = 0; v < LOW; v++) {
    for (let u = 0; u < LOW; u++) {
      let sum = 0;
      for (let y = 0; y < SIDE; y++) {
        sum += (rows[y * LOW + u] ?? 0) * (BASIS[v * SIDE + y] ?? 0);
      }
      out[v * LOW + u] = sum;
    }
  }
  return out;
}

export function computePerceptualHash(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): bigint {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) return 0n;

  const total = width * height;
  const luma = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    luma[i] = (0.299 * (rgba[p] ?? 0) + 0.587 * (rgba[p + 1] ?? 0) + 0.114 * (rgba[p + 2] ?? 0)) / 255;
  }

  const small =
    width > 256 || height > 256
      ? resizeLumaTriangle(luma, width, height, 256, 256)
      : luma;
  const smallW = width > 256 || height > 256 ? 256 : width;
  const smallH = width > 256 || height > 256 ? 256 : height;
  const reduced = resizeLumaTriangle(small, smallW, smallH, SIDE, SIDE);

  const coeffs = dctLow(reduced);
  const ac = Array.from(coeffs.subarray(1)).sort((a, b) => a - b);
  const mid = Math.floor(ac.length / 2);
  const median = ((ac[mid - 1] ?? 0) + (ac[mid] ?? 0)) / 2;

  let hash = 0n;
  for (let i = 1; i < coeffs.length; i++) {
    if ((coeffs[i] ?? 0) > median) {
      hash |= 1n << BigInt(i);
    }
  }
  return hash;
}

export function formatPerceptualHash(hash: bigint): string {
  return "0x" + hash.toString(16).padStart(16, "0");
}

export function hammingDistance(a: bigint, b: bigint): number {
  let diff = (a ^ b) & 0xffff_ffff_ffff_ffffn;
  let ones = 0;
  while (diff > 0n) {
    ones += Number(diff & 1n);
    diff >>= 1n;
  }
  return ones;
}

export async function computeBlobPerceptualHash(blob: Blob): Promise<string | null> {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return null;
  const bmp = await createImageBitmap(blob);
  try {
    const w = bmp.width;
    const h = bmp.height;
    if (!w || !h) return null;
    const canvas = document.createElement("canvas");
    // Pre-downscale very large images to 256x256 in the browser if needed? No — keep exact parity by drawing full or max 256?
    // Wait: drawing 256x256 via canvas vs reading full imageData: reading full imageData matches Rust resizeLumaTriangle identically.
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(bmp, 0, 0);
    const data = ctx.getImageData(0, 0, w, h).data;
    return formatPerceptualHash(computePerceptualHash(data, w, h));
  } finally {
    bmp.close();
  }
}
