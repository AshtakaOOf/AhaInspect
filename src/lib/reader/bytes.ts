export function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function repairJson(text: string): string {
  let out = "";
  let inStr = false;
  let esc = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] ?? "";
    if (inStr) {
      out += c;
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') {
      inStr = true;
      out += c;
      continue;
    }
    const prev = i === 0 ? "" : text[i - 1] ?? "";
    const boundary = !/[A-Za-z0-9_]/.test(prev);
    if (boundary && text.startsWith("-Infinity", i)) {
      out += "null";
      i += "-Infinity".length - 1;
      continue;
    }
    if (boundary && text.startsWith("Infinity", i)) {
      out += "null";
      i += "Infinity".length - 1;
      continue;
    }
    if (boundary && text.startsWith("NaN", i)) {
      out += "null";
      i += 2;
      continue;
    }
    if (c === ",") {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j] ?? "")) j++;
      if (text[j] === "}" || text[j] === "]") continue;
    }
    out += c;
  }
  return out;
}

function parseJsonValue(text: string): unknown | undefined {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    try {
      return JSON.parse(repairJson(text)) as unknown;
    } catch {
      return undefined;
    }
  }
}

/** First balanced object or array, ignoring brackets that sit inside strings. */
function balancedFrom(text: string, start: number): string | null {
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') {
      inStr = true;
      continue;
    }
    if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
      if (depth < 0) return null;
    }
  }
  return null;
}

function extractJson(text: string): string | null {
  const limit = Math.min(text.length, 240);
  for (let i = 0; i < limit; i++) {
    const c = text[i];
    if (c !== "{" && c !== "[") continue;
    const slice = balancedFrom(text, i);
    if (!slice || parseJsonValue(slice) === undefined) continue;
    const after = text.slice(i + slice.length).trim();
    if (after.length > 240) continue;
    return slice;
  }
  return null;
}

function unwrapJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const inner = value.trim();
  if (!inner.startsWith("{") && !inner.startsWith("[")) return value;
  const parsed = parseJsonValue(inner);
  return parsed === undefined ? value : parsed;
}

export function tryJson(text: string): unknown | null {
  const trimmed = text.replace(/^\uFEFF/, "").trim();
  if (!trimmed) return null;
  const direct = parseJsonValue(trimmed);
  if (direct !== undefined) return unwrapJson(direct);
  if (!trimmed.includes("{") && !trimmed.includes("[")) return null;
  const slice = extractJson(trimmed);
  if (!slice) return null;
  const parsed = parseJsonValue(slice);
  return parsed === undefined ? null : unwrapJson(parsed);
}

export function prettyIfJson(text: string): { text: string; json: boolean } {
  const trimmed = text.replace(/^\uFEFF/, "").trim();
  const direct = parseJsonValue(trimmed);
  if (direct === undefined) return { text, json: false };
  const value = unwrapJson(direct);
  if (value === null || typeof value !== "object") return { text, json: false };
  try {
    return { text: JSON.stringify(value, null, 2), json: true };
  } catch {
    return { text, json: false };
  }
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const sign = n < 0 ? "-" : "";
  let value = Math.abs(n);
  const units = ["B", "KB", "MB", "GB", "TB"];
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit === 0 || value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${sign}${value.toFixed(digits)} ${units[unit]}`;
}

export function formatExact(n: bigint): string {
  const neg = n < 0n;
  const digits = (neg ? -n : n).toString();
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return neg ? `-${grouped}` : grouped;
}

export function formatParams(n: bigint): string {
  const neg = n < 0n;
  const v = neg ? -n : n;
  const s = v.toString();
  const units = ["", "K", "M", "B", "T"];
  if (s.length <= 3) return `${neg ? "-" : ""}${s}`;
  const unit = Math.min(Math.ceil(s.length / 3) - 1, units.length - 1);
  const cut = s.length - unit * 3;
  const whole = s.slice(0, cut);
  const frac = s.slice(cut, cut + 1);
  const num = frac && frac !== "0" ? `${whole}.${frac}` : whole;
  return `${neg ? "-" : ""}${num}${units[unit]}`;
}

const HEX = "0123456789abcdef";

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", buffer));
  let hex = "";
  for (const byte of digest) hex += HEX[byte >> 4] + HEX[byte & 0x0f];
  return hex;
}

export function looksLikeKey(key: string): boolean {
  const t = key.trim();
  return t.length > 0 && t.length <= 60 && /^[A-Za-z][A-Za-z0-9 _./+-]*$/.test(t);
}

export function unique(values: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const t = value.trim();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

export function asText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "bigint") return value.toString();
  if (value == null) return "";
  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
}
