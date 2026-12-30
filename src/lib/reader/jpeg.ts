import { readExifUserComment } from "./containers.ts";

function markerLength(bytes: Uint8Array, at: number): number | null {
  if (at + 1 >= bytes.length) return null;
  const size = (bytes[at] << 8) | bytes[at + 1];
  if (size < 2 || at + size > bytes.length) return null;
  return size;
}

function textOf(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("latin1").decode(bytes);
  }
}

export type JpegExtra = {
  xmpPackets: string[];
  exifUserComment: string | null;
  c2paPresent: boolean;
  width?: number;
  height?: number;
};

const XMP_HEADER = "http://ns.adobe.com/xap/1.0/\0";

/** JPEG comment segments. Scanning stops at the start of scan data. */
export function readJpegComments(bytes: Uint8Array): string[] {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return [];
  const found: string[] = [];
  let at = 2;
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) {
      at += 1;
      continue;
    }
    while (at < bytes.length && bytes[at] === 0xff) at += 1;
    const marker = bytes[at];
    if (marker == null) break;
    at += 1;
    if (marker === 0xd8 || marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    const size = markerLength(bytes, at);
    if (size == null) break;
    if (marker === 0xfe) {
      const text = textOf(bytes.subarray(at + 2, at + size)).trim();
      if (text) found.push(text);
    }
    at += size;
  }
  return found;
}

/** Extract APP1 XMP/EXIF UserComment, APP11 C2PA/JUMBF, and SOF dimensions from a JPEG. */
export function readJpegExtra(bytes: Uint8Array): JpegExtra {
  const out: JpegExtra = { xmpPackets: [], exifUserComment: null, c2paPresent: false };
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return out;
  const utf8 = new TextDecoder("utf-8", { fatal: false });
  const latin1 = new TextDecoder("latin1");
  let at = 2;
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) {
      at += 1;
      continue;
    }
    while (at < bytes.length && bytes[at] === 0xff) at += 1;
    const marker = bytes[at];
    if (marker == null) break;
    at += 1;
    if (marker === 0xd8 || marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    const size = markerLength(bytes, at);
    if (size == null) break;
    const payload = bytes.subarray(at + 2, at + size);
    if (marker === 0xe1) {
      if (payload.length > XMP_HEADER.length && latin1.decode(payload.subarray(0, XMP_HEADER.length)) === XMP_HEADER) {
        out.xmpPackets.push(utf8.decode(payload.subarray(XMP_HEADER.length)));
      } else if (!out.exifUserComment && payload.length > 6 && latin1.decode(payload.subarray(0, 6)) === "Exif\0\0") {
        const uc = readExifUserComment(payload);
        if (uc) out.exifUserComment = uc;
      }
    } else if (marker === 0xeb) {
      const head = latin1.decode(payload.subarray(0, Math.min(payload.length, 64))).toLowerCase();
      if (head.includes("c2pa") || head.includes("jumb")) out.c2paPresent = true;
    } else if ((marker === 0xc0 || marker === 0xc2) && payload.length >= 5) {
      out.height = (payload[1] << 8) | payload[2];
      out.width = (payload[3] << 8) | payload[4];
    }
    at += size;
  }
  return out;
}
