// Stealth bits run column-major, MSB first, through alpha or RGB LSBs.
// The big-endian uint32 length counts bits; compressed payloads use gzip.

const SIG_LEN = 15;
const ALPHA = ["stealth_pnginfo", "stealth_pngcomp"];
const RGB = ["stealth_rgbinfo", "stealth_rgbcomp"];
const MAX_DECOMPRESSED = 16 * 1024 * 1024;
const MAX_PIXELS = 16384 * 16384;

type Pixels = { w: number; h: number; px: Uint8Array | Uint8ClampedArray };

class BitReader {
  private x = 0;
  private y = 0;
  private ch = 0;

  constructor(
    privatePx: Uint8Array | Uint8ClampedArray,
    privateW: number,
    privateH: number,
    privateRgb: boolean,
  ) {
    this.px = privatePx;
    this.w = privateW;
    this.h = privateH;
    this.rgb = privateRgb;
  }

  private px: Uint8Array | Uint8ClampedArray;
  private w: number;
  private h: number;
  private rgb: boolean;

  private bit(): number | null {
    if (this.x >= this.w) return null;
    const i = (this.y * this.w + this.x) * 4;
    const b = this.rgb ? this.px[i + this.ch] & 1 : this.px[i + 3] & 1;
    if (!this.rgb || ++this.ch === 3) {
      this.ch = 0;
      if (++this.y === this.h) {
        this.y = 0;
        this.x++;
      }
    }
    return b;
  }

  bytes(n: number): Uint8Array | null {
    const out = new Uint8Array(n);
    for (let k = 0; k < n; k++) {
      let v = 0;
      for (let j = 0; j < 8; j++) {
        const b = this.bit();
        if (b === null) return null;
        v = (v << 1) | b;
      }
      out[k] = v;
    }
    return out;
  }
}

async function inflate(data: Uint8Array, format: "deflate" | "gzip"): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === "undefined") return null;
  try {
    const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream(format));
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_DECOMPRESSED) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  } catch {
    return null;
  }
}

async function gzip(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function bytesToBits(data: Uint8Array): number[] {
  const bits: number[] = [];
  for (const byte of data) {
    for (let i = 7; i >= 0; i--) bits.push((byte >> i) & 1);
  }
  return bits;
}

export async function decodeStealthPixels(
  px: Uint8Array | Uint8ClampedArray,
  w: number,
  h: number,
): Promise<string | null> {
  if (w * h < 64) return null;
  const latin = new TextDecoder("latin1");
  for (const rgb of [false, true]) {
    const reader = new BitReader(px, w, h, rgb);
    const sig = reader.bytes(SIG_LEN);
    const name = sig ? latin.decode(sig) : "";
    if (!name || !(rgb ? RGB : ALPHA).includes(name)) continue;
    const lenBytes = reader.bytes(4);
    const bits = lenBytes ? new DataView(lenBytes.buffer, lenBytes.byteOffset, 4).getUint32(0) : 0;
    const capacity = w * h * (rgb ? 3 : 1);
    if (!bits || bits % 8 || bits > capacity) return null;
    const payload = reader.bytes(bits / 8);
    if (!payload) return null;
    const raw = name.endsWith("comp") ? await inflate(payload, "gzip") : payload;
    if (!raw) return null;
    const text = new TextDecoder("utf-8", { fatal: false }).decode(raw);
    if (!/[\x20-\x7e]/.test(text)) return null;
    return text;
  }
  return null;
}

async function decodePng(bytes: Uint8Array): Promise<Pixels | null> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const latin = new TextDecoder("latin1");
  let w = 0;
  let h = 0;
  let channels = 0;
  let sampleBytes = 1;
  const idat: Uint8Array[] = [];
  for (let p = 8; p + 8 <= bytes.length; ) {
    const len = view.getUint32(p);
    const type = latin.decode(bytes.subarray(p + 4, p + 8));
    if (p + 12 + len > bytes.length) return null;
    if (type === "IHDR") {
      if (len < 13) return null;
      w = view.getUint32(p + 8);
      h = view.getUint32(p + 12);
      const depth = bytes[p + 16];
      const colour = bytes[p + 17];
      const interlace = bytes[p + 20];
      channels = colour === 6 ? 4 : colour === 2 ? 3 : 0;
      sampleBytes = depth === 16 ? 2 : depth === 8 ? 1 : 0;
      if (!w || !h || w * h > MAX_PIXELS || !sampleBytes || !channels || interlace !== 0) return null;
    } else if (type === "IDAT") {
      idat.push(bytes.subarray(p + 8, p + 8 + len));
    } else if (type === "IEND") {
      break;
    }
    p += 12 + len;
  }
  if (!w || !h || !idat.length) return null;
  const joined = new Uint8Array(idat.reduce((n, c) => n + c.length, 0));
  let offset = 0;
  for (const part of idat) {
    joined.set(part, offset);
    offset += part.length;
  }
  const raw = await inflate(joined, "deflate");
  const bpp = channels * sampleBytes;
  const stride = w * bpp;
  if (!raw || raw.length < h * (stride + 1)) return null;
  const px = new Uint8Array(w * h * 4);
  let prev = new Uint8Array(stride);
  let cur = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const left = i >= bpp ? cur[i - bpp] : 0;
      const up = prev[i];
      const ul = i >= bpp ? prev[i - bpp] : 0;
      let v = row[i];
      if (filter === 1) v += left;
      else if (filter === 2) v += up;
      else if (filter === 3) v += (left + up) >> 1;
      else if (filter === 4) {
        const pa = Math.abs(up - ul);
        const pb = Math.abs(left - ul);
        const pc = Math.abs(left + up - 2 * ul);
        v += pa <= pb && pa <= pc ? left : pb <= pc ? up : ul;
      }
      cur[i] = v;
    }
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const i = x * bpp;
      // 16-bit PNGs encode the alpha LSB in the high byte (byte 0 of the 16-bit sample).
      px[o] = cur[i];
      px[o + 1] = cur[i + sampleBytes];
      px[o + 2] = cur[i + 2 * sampleBytes];
      px[o + 3] = channels === 4 ? cur[i + 3 * sampleBytes] : 255;
    }
    [prev, cur] = [cur, prev];
  }
  return { w, h, px };
}

async function decodeCanvas(blob: Blob): Promise<Pixels | null> {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return null;
  const bmp = await createImageBitmap(blob, {
    premultiplyAlpha: "none",
    colorSpaceConversion: "none",
  });
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(bmp, 0, 0);
    const data = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
    return { w: bmp.width, h: bmp.height, px: data };
  } finally {
    bmp.close();
  }
}

export async function readStealthMetadata(bytes: Uint8Array, blob?: Blob): Promise<string | null> {
  const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const img = (png ? await decodePng(bytes).catch(() => null) : null) ?? (blob ? await decodeCanvas(blob).catch(() => null) : null);
  if (!img) return null;
  return decodeStealthPixels(img.px, img.w, img.h);
}

export async function embedStealth(
  px: Uint8Array,
  w: number,
  h: number,
  metadata: string,
  mode: "alpha" | "rgb",
  compressed: boolean,
): Promise<void> {
  const utf8 = new TextEncoder().encode(metadata);
  const payload = compressed ? await gzip(utf8) : utf8;
  const sig = new TextEncoder().encode(
    `stealth_${mode === "alpha" ? "png" : "rgb"}${compressed ? "comp" : "info"}`,
  );
  const payloadBits = bytesToBits(payload);
  const lenBytes = new Uint8Array(4);
  new DataView(lenBytes.buffer).setUint32(0, payloadBits.length);
  const bits = [...bytesToBits(sig), ...bytesToBits(lenBytes), ...payloadBits];
  const capacity = w * h * (mode === "rgb" ? 3 : 1);
  if (bits.length > capacity) throw new Error("Image is too small for this stealth payload");
  let index = 0;
  for (let x = 0; x < w && index < bits.length; x++) {
    for (let y = 0; y < h && index < bits.length; y++) {
      const pixel = (y * w + x) * 4;
      const channels = mode === "rgb" ? 3 : 1;
      for (let c = 0; c < channels && index < bits.length; c++) {
        const offset = mode === "rgb" ? c : 3;
        px[pixel + offset] = (px[pixel + offset] & 0xfe) | bits[index++];
      }
    }
  }
}
