import { isRecord, tryJson } from "./bytes.ts";
import type { DecodedPixels } from "./stealth.ts";
import type { GenerationView } from "./types.ts";

export const NOVELAI_VERIFY_KEY_BASE64 = "Y2JcQAOhLwzwSDUJPNgL04nS0Tbqm7cSRc4xk0vRMic=";
const MAX_VERIFY_PIXELS = 4096 * 4096;
const SIG_PLACEHOLDER = "Signed hash is present. This reader does not verify it.";

export type RawNovelAiCommentInput = { source: "file" | "stealth"; raw: string };
export type NovelAiSigResult = {
  status: "verified" | "invalid" | "unofficial" | "unverified";
  mode?: "rgb" | "rgba_alpha_lsb_masked";
  source?: "file" | "stealth" | "both";
  signedHash: string;
  detail: string;
};

const toBuf = (b: Uint8Array): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

function decodeB64(raw: string): Uint8Array | null {
  const s = raw.trim();
  if (!s || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) return null;
  try {
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch { return null; }
}

export const decodeSignedHash = (raw: string): Uint8Array | null => {
  const b = decodeB64(raw);
  return b && b.length === 64 ? b : null;
};

const skipWs = (t: string, p: number) => { while (p < t.length && /\s/.test(t[p] ?? "")) p++; return p; };
function scanStr(t: string, s: number): number {
  for (let i = s + 1; i < t.length; i++) {
    if (t[i] === "\\") { i++; continue; }
    if (t[i] === '"') return i + 1;
  }
  return -1;
}
function scanVal(t: string, s: number): number {
  const ch = t[s];
  if (!ch) return -1;
  if (ch === '"') return scanStr(t, s);
  if (ch === "{" || ch === "[") {
    for (let i = s, depth = 0; i < t.length; i++) {
      if (t[i] === '"') { i = scanStr(t, i) - 1; if (i < 0) return -1; continue; }
      if (t[i] === "{" || t[i] === "[") depth++;
      else if ((t[i] === "}" || t[i] === "]") && --depth === 0) return i + 1;
    }
    return -1;
  }
  let i = s;
  while (i < t.length && !/[\s,}\]]/.test(t[i] ?? "")) i++;
  return i > s ? i : -1;
}

export function stripSignedHashFromRawJson(rawJson: string): string | null {
  const t = rawJson.trim();
  if (!t.startsWith("{") || !t.endsWith("}")) return null;
  let i = skipWs(t, 1), prevComma = -1;
  if (t[i] === "}") return null;
  while (i < t.length) {
    if (t[i] !== '"') return null;
    const ks = i, ke = scanStr(t, i);
    if (ke < 0) return null;
    let keyName: unknown;
    try { keyName = JSON.parse(t.slice(ks, ke)); } catch { return null; }
    const col = skipWs(t, ke);
    if (t[col] !== ":") return null;
    const ve = scanVal(t, skipWs(t, col + 1));
    if (ve < 0) return null;
    const after = skipWs(t, ve), next = t[after];
    if (keyName === "signed_hash") {
      if (next === ",") return `${t.slice(0, ks)}${t.slice(after + 1).replace(/^[ \t]+/, "")}`;
      if (next === "}") return prevComma >= 0 ? `${t.slice(0, prevComma)}${t.slice(after)}` : "{}";
      return null;
    }
    if (next === ",") { prevComma = after; i = skipWs(t, after + 1); continue; }
    return next === "}" ? null : null;
  }
  return null;
}

function pyStr(str: string): string {
  let out = '"';
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c === 0x22) out += '\\"';
    else if (c === 0x5c) out += "\\\\";
    else if (c === 0x08) out += "\\b";
    else if (c === 0x0c) out += "\\f";
    else if (c === 0x0a) out += "\\n";
    else if (c === 0x0d) out += "\\r";
    else if (c === 0x09) out += "\\t";
    else if (c < 0x20 || c > 0x7e) out += `\\u${c.toString(16).padStart(4, "0")}`;
    else out += str[i];
  }
  return `${out}"`;
}

export function pythonJsonDumps(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return Number.isFinite(value) ? JSON.stringify(value) : "null";
  if (typeof value === "string") return pyStr(value);
  if (Array.isArray(value)) return `[${value.map((x) => (x === undefined ? "null" : pythonJsonDumps(x))).join(", ")}]`;
  if (typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined).map(([k, v]) => `${pyStr(k)}: ${pythonJsonDumps(v)}`).join(", ")}}`;
  }
  return "null";
}

function unwrapComment(input: RawNovelAiCommentInput) {
  const parsed = tryJson(input.raw);
  if (!isRecord(parsed)) return null;
  let innerRaw = input.raw.trim(), obj = parsed;
  if (parsed.Comment != null && !("signed_hash" in parsed)) {
    const sub = typeof parsed.Comment === "string" ? tryJson(parsed.Comment) : parsed.Comment;
    if (!isRecord(sub)) return null;
    obj = sub;
    innerRaw = typeof parsed.Comment === "string" ? parsed.Comment.trim() : JSON.stringify(sub);
  }
  if (typeof obj.signed_hash !== "string" || !obj.signed_hash.trim()) return null;
  const enc = new TextEncoder(), texts: string[] = [];
  const stripped = stripSignedHashFromRawJson(innerRaw);
  if (stripped) texts.push(stripped);
  const copy = Object.fromEntries(Object.entries(obj).filter(([k]) => k !== "signed_hash"));
  const py = pythonJsonDumps(copy);
  if (!texts.includes(py)) texts.push(py);
  return { source: input.source, signedHash: obj.signed_hash.trim(), candidates: texts.map((t) => enc.encode(t)) };
}

export async function verifyNovelAiSignature(opts: { rawComments: RawNovelAiCommentInput[]; pixels: DecodedPixels | null; verifyKeyBase64?: string }): Promise<NovelAiSigResult | null> {
  const items = opts.rawComments.map(unwrapComment).filter((x): x is NonNullable<typeof x> => x !== null);
  if (!items.length) return null;
  const firstHash = items[0]!.signedHash;
  const sigs = items.map((item) => ({ item, sig: decodeSignedHash(item.signedHash) })).filter((x): x is { item: NonNullable<ReturnType<typeof unwrapComment>>; sig: Uint8Array } => !!x.sig);
  if (!sigs.length) return { status: "unofficial", signedHash: firstHash, detail: "Not a 64-byte Ed25519 signature." };
  const px = opts.pixels;
  if (!px || px.bitDepth !== 8 || px.w * px.h > MAX_VERIFY_PIXELS) return { status: "unverified", signedHash: firstHash, detail: "8-bit pixel data unavailable for verification." };
  if (typeof crypto === "undefined" || !crypto.subtle) return { status: "unverified", signedHash: firstHash, detail: "WebCrypto unavailable." };
  const keyRaw = decodeB64(opts.verifyKeyBase64 ?? NOVELAI_VERIFY_KEY_BASE64);
  if (!keyRaw || keyRaw.length !== 32) return { status: "unverified", signedHash: firstHash, detail: "Invalid verification key." };
  let key: CryptoKey;
  try { key = await crypto.subtle.importKey("raw", toBuf(keyRaw), "Ed25519", false, ["verify"]); }
  catch { return { status: "unverified", signedHash: firstHash, detail: "WebCrypto Ed25519 unsupported." }; }

  const count = px.w * px.h, rgb = new Uint8Array(count * 3);
  for (let i = 0, j = 0; i < count; i++, j += 3) { rgb[j] = px.px[i * 4] ?? 0; rgb[j + 1] = px.px[i * 4 + 1] ?? 0; rgb[j + 2] = px.px[i * 4 + 2] ?? 0; }
  const pxCands: { mode: "rgb" | "rgba_alpha_lsb_masked"; bytes: Uint8Array }[] = [{ mode: "rgb", bytes: rgb }];
  if (px.hasAlpha) {
    const rgba = new Uint8Array(count * 4);
    for (let i = 0; i < count * 4; i += 4) { rgba[i] = px.px[i] ?? 0; rgba[i + 1] = px.px[i + 1] ?? 0; rgba[i + 2] = px.px[i + 2] ?? 0; rgba[i + 3] = (px.px[i + 3] ?? 255) & 0xfe; }
    pxCands.push({ mode: "rgba_alpha_lsb_masked", bytes: rgba });
  }

  const sources = new Set<"file" | "stealth">();
  let mode: "rgb" | "rgba_alpha_lsb_masked" | undefined, hash = firstHash;
  for (const { item, sig } of sigs) {
    const sigBuf = toBuf(sig);
    outer: for (const pc of pxCands) for (const cb of item.candidates) {
      const msg = new Uint8Array(pc.bytes.length + cb.length);
      msg.set(pc.bytes, 0); msg.set(cb, pc.bytes.length);
      try {
        if (await crypto.subtle.verify("Ed25519", key, sigBuf, toBuf(msg))) {
          sources.add(item.source); mode ??= pc.mode; hash = item.signedHash; break outer;
        }
      } catch { /* ignore */ }
    }
  }
  if (sources.size > 0) {
    const source = sources.size > 1 ? "both" : sources.has("stealth") ? "stealth" : "file";
    return { status: "verified", mode, source, signedHash: hash, detail: "Verified via Ed25519." };
  }
  return { status: "invalid", signedHash: firstHash, detail: "Ed25519 signature verification failed." };
}

export function applyNovelAiSignature(view: GenerationView, sig: NovelAiSigResult): GenerationView {
  const status = sig.status === "verified" ? "Verified (Ed25519)" : sig.status === "invalid" ? "Invalid (pixels or metadata modified)" : sig.status === "unofficial" ? "Unofficial / placeholder" : "Not verified";
  const extra = [
    { label: "Status", value: status },
    ...(sig.mode ? [{ label: "Verification mode", value: sig.mode === "rgba_alpha_lsb_masked" ? "RGBA (alpha LSB masked)" : "RGB pixels" }] : []),
    ...(sig.source ? [{ label: "Verified source", value: sig.source === "both" ? "File chunks + stealth alpha" : sig.source === "stealth" ? "Stealth alpha" : "File metadata" }] : []),
  ];
  let found = false;
  const groups = view.groups.map((g) => g.title !== "Signature" ? g : (found = true, { ...g, fields: [...extra, ...(g.fields ?? [])] }));
  if (!found) groups.push({ title: "Signature", fields: [...extra, { label: "Signed hash", value: sig.signedHash }], defaultOpen: false });
  const note = sig.status === "verified" ? "NovelAI Ed25519 signature verified." : sig.status === "invalid" ? "NovelAI Ed25519 signature failed verification (pixels or metadata may have been modified)." : sig.status === "unofficial" ? "Signed hash is present, but is not a valid 64-byte Ed25519 signature." : "Signed hash is present (Ed25519 verification could not be run on this file).";
  const notes = view.notes.includes(SIG_PLACEHOLDER) ? view.notes.map((n) => (n === SIG_PLACEHOLDER ? note : n)) : [...view.notes, note];
  return { ...view, groups, notes };
}
