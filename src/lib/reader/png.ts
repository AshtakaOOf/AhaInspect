export type PngText = { keyword: string; text: string };

export type PngInfo = {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  c2pa: boolean;
  texts: PngText[];
};

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const MAX_DECOMPRESSED = 16 * 1024 * 1024;

const CRC = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let crc = n;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    table[n] = crc >>> 0;
  }
  return table;
})();

type Slice = { type: string; data: Uint8Array };

function checksum(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function latin1(bytes: Uint8Array): string {
  return new TextDecoder("latin1").decode(bytes);
}

function zeroString(data: Uint8Array, from: number): { text: string; after: number } {
  let end = from;
  while (end < data.length && data[end] !== 0) end += 1;
  return { text: latin1(data.subarray(from, end)), after: Math.min(data.length, end + 1) };
}

async function inflate(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === "undefined") return null;
  try {
    const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate"));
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

function eachChunk(bytes: Uint8Array): Slice[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const slices: Slice[] = [];
  let at = 8;
  while (at + 12 <= bytes.length) {
    const size = view.getUint32(at);
    const type = latin1(bytes.subarray(at + 4, at + 8));
    const start = at + 8;
    const end = start + size;
    if (end + 4 > bytes.length) break;
    slices.push({ type, data: bytes.subarray(start, end) });
    at = end + 4;
    if (type === "IEND") break;
  }
  return slices;
}

async function textFrom(slice: Slice): Promise<PngText | null> {
  const { type, data } = slice;
  if (type === "tEXt") {
    const key = zeroString(data, 0);
    return { keyword: key.text, text: latin1(data.subarray(key.after)) };
  }
  if (type === "zTXt") {
    const key = zeroString(data, 0);
    if (data[key.after] !== 0) return null;
    const raw = await inflate(data.subarray(key.after + 1));
    return raw ? { keyword: key.text, text: latin1(raw) } : null;
  }
  if (type !== "iTXt") return null;
  const key = zeroString(data, 0);
  const compressed = data[key.after] === 1 && data[key.after + 1] === 0;
  const language = zeroString(data, key.after + 2);
  const translated = zeroString(data, language.after);
  let body = data.subarray(translated.after);
  if (compressed) {
    const raw = await inflate(body);
    if (!raw) return null;
    body = raw;
  }
  return { keyword: key.text, text: new TextDecoder("utf-8").decode(body) };
}

export function isPng(bytes: Uint8Array): boolean {
  return SIGNATURE.every((byte, index) => bytes[index] === byte);
}

export async function readPng(bytes: Uint8Array): Promise<PngInfo | null> {
  if (!isPng(bytes) || bytes.length < 24) return null;
  const info: PngInfo = { width: 0, height: 0, bitDepth: 0, colorType: 0, c2pa: false, texts: [] };
  for (const slice of eachChunk(bytes)) {
    if (slice.type === "IHDR" && slice.data.length >= 13) {
      const view = new DataView(slice.data.buffer, slice.data.byteOffset, slice.data.byteLength);
      info.width = view.getUint32(0);
      info.height = view.getUint32(4);
      info.bitDepth = slice.data[8];
      info.colorType = slice.data[9];
      continue;
    }
    if (slice.type === "caBX") {
      info.c2pa = true;
      continue;
    }
    const text = await textFrom(slice);
    if (text?.keyword) info.texts.push(text);
  }
  return info.width && info.height ? info : null;
}

const COLOR_NAMES: Record<number, string> = {
  0: "Grayscale",
  2: "RGB",
  3: "Indexed",
  4: "Grayscale + alpha",
  6: "RGBA",
};

export function colorTypeName(colorType: number): string {
  return COLOR_NAMES[colorType] ?? `Color type ${colorType}`;
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function packChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set([type.charCodeAt(0), type.charCodeAt(1), type.charCodeAt(2), type.charCodeAt(3)], 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, checksum(out.subarray(4, 8 + data.length)));
  return out;
}

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export type PngEncodeText = { keyword: string; text: string };

/** 8-bit non-interlaced RGBA PNG. Used for built-in examples. */
export async function encodeRgbaPng(width: number, height: number, rgba: Uint8Array, texts: PngEncodeText[] = []): Promise<Uint8Array> {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8;
  header[9] = 6;
  const stride = width * 4;
  const raw = new Uint8Array(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const encoder = new TextEncoder();
  const textChunks = texts.map((entry) => {
    const key = encoder.encode(entry.keyword);
    const body = encoder.encode(entry.text);
    const ascii = [...entry.keyword, ...entry.text].every((char) => char.charCodeAt(0) < 128);
    if (ascii) {
      const data = new Uint8Array(key.length + 1 + body.length);
      data.set(key, 0);
      data.set(body, key.length + 1);
      return packChunk("tEXt", data);
    }
    const data = new Uint8Array(key.length + 5 + body.length);
    data.set(key, 0);
    data.set(body, key.length + 5);
    return packChunk("iTXt", data);
  });
  return join([new Uint8Array(SIGNATURE), packChunk("IHDR", header), ...textChunks, packChunk("IDAT", await deflate(raw)), packChunk("IEND", new Uint8Array())]);
}
