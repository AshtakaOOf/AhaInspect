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
