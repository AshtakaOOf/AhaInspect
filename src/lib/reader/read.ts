import { formatBytes, isRecord, prettyIfJson, sha256Hex, tryJson } from "./bytes.ts";
import { parseGeneration } from "./formats.ts";
import { readJpegComments } from "./jpeg.ts";
import { colorTypeName, isPng, readPng } from "./png.ts";
import { readSafetensors } from "./safetensors.ts";
import { readStealthMetadata } from "./stealth.ts";
import type { MetaRow, MetaSection, ReadResult, TextEntry } from "./types.ts";

const MAX_BYTES = 120 * 1024 * 1024;
const HASH_MAX = 64 * 1024 * 1024;

const SKIP_TAG = /thumbnail|makernote|^undefined$|^_raw$/i;

async function loadExif(bytes: Uint8Array) {
  try {
    const { default: ExifReader } = await import("exifreader");
    return await ExifReader.load(bytes, { expanded: true, async: true });
  } catch {
    return null;
  }
}
function sniff(bytes: Uint8Array): "png" | "jpeg" | "webp" | "gif" | "unknown" {
  if (isPng(bytes)) return "png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8) return "jpeg";
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) {
    const kind = String.fromCharCode(bytes[8] ?? 0, bytes[9] ?? 0, bytes[10] ?? 0, bytes[11] ?? 0);
    if (kind === "WEBP") return "webp";
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return "gif";
  return "unknown";
}

function pushTag(rows: MetaRow[], key: string, value: unknown) {
  if (!key || SKIP_TAG.test(key)) return;
  let text = "";
  if (isRecord(value) && "description" in value) {
    const decoded = decodeUserComment(value);
    if (decoded) text = decoded;
    else {
      const desc = value.description;
      if (typeof desc === "string" || typeof desc === "number" || typeof desc === "boolean") text = String(desc).trim();
    }
  } else if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    text = String(value).trim();
  }
  if (!text || text === "[object Object]") return;
  rows.push({ key, value: text });
}

function walkGroup(rows: MetaRow[], group: unknown) {
  if (!isRecord(group)) return;
  for (const [key, value] of Object.entries(group)) pushTag(rows, key, value);
}

function canonKey(key: string): string {
  const lower = key.toLowerCase();
  if (lower === "usercomment" || lower === "imagedescription" || lower === "xpcomment") return "Description";
  if (lower === "comment") return "Comment";
  if (lower === "software") return "Software";
  return key;
}

export async function readFileMetadata(file: Blob, name: string): Promise<ReadResult> {
  const mime = file.type || "application/octet-stream";
  const lower = name.toLowerCase();
  if (lower.endsWith(".safetensors")) {
    const model = await readSafetensors(file);
    if (model) return finishModel(file, mime, model);
  }

  if (file.size > MAX_BYTES) {
    return {
      kind: "other",
      mime,
      generation: null,
      sections: [
        {
          id: "note",
          title: "File",
          defaultOpen: true,
          rows: [{ key: "Note", value: "This file is too large to scan in the browser (limit 120 MB)." }],
        },
      ],
      sha256: null,
      shaNote: "SHA-256 skipped for files over 64 MB.",
    };
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = sniff(bytes);
  if (kind === "unknown" && !lower.endsWith(".safetensors")) {
    const model = await readSafetensors(file);
    if (model) return finishModel(file, mime, model);
  }

  const entries: TextEntry[] = [];
  let width: number | undefined;
  let height: number | undefined;
  let color: string | undefined;

  if (kind === "png") {
    const png = await readPng(bytes);
    if (png) {
      width = png.width;
      height = png.height;
      color = `${colorTypeName(png.colorType)} · ${png.bitDepth}-bit`;
      for (const text of png.texts) {
        if (text.keyword && text.text) entries.push({ key: canonKey(text.keyword), value: text.text });
      }
    }
  }
  if (kind === "jpeg") {
    for (const comment of readJpegComments(bytes)) {
      const key = /Steps:\s*\d+/.test(comment) ? "parameters" : "Comment";
      entries.push({ key, value: comment });
    }
  }

  const tags = await loadExif(bytes);
  if (tags) {
    const exif = tags.exif;
    if (isRecord(exif)) {
      const software = tagString(exif.Software);
      if (software && !entries.some((entry) => entry.key === "Software")) entries.push({ key: "Software", value: software });
      const comment = tagString(exif.UserComment);
      if (comment) {
        const novel = novelComment(comment);
        if (novel) entries.push({ key: "Comment", value: novel });
        else entries.push({ key: "Description", value: comment });
      }
      const imageDescription = tagString(exif.ImageDescription);
      if (imageDescription && !entries.some((entry) => entry.value === imageDescription)) {
        entries.push({ key: "Description", value: imageDescription });
      }
    }
    width ??= numberTag(tags.file?.["Image Width"]) ?? numberTag(tags.exif?.ImageWidth) ?? numberTag(tags.exif?.PixelXDimension);
    height ??= numberTag(tags.file?.["Image Height"]) ?? numberTag(tags.exif?.ImageLength) ?? numberTag(tags.exif?.PixelYDimension);
    const pngText = tags.pngText;
    if (isRecord(pngText)) {
      for (const [key, value] of Object.entries(pngText)) {
        const text = tagString(value);
        if (text && !entries.some((entry) => entry.key === canonKey(key) && entry.value === text)) {
          entries.push({ key: canonKey(key), value: text });
        }
      }
    }
  }

  const stealth = hasEmbeddedSettings(entries)
    ? null
    : kind === "png" || kind === "webp"
      ? await readStealthMetadata(bytes, file).catch(() => null)
      : null;
  const generation = parseGeneration(entries, stealth);

  const consumed = new Set(
    entries
      .filter((entry) => /parameters|prompt|workflow|comment|description|invokeai|sd-metadata/i.test(entry.key))
      .map((entry) => entry.value.trim()),
  );
  if (stealth) consumed.add(stealth.trim());

  const camera: MetaRow[] = [];
  if (tags) {
    walkGroup(camera, tags.exif);
    walkGroup(camera, tags.iptc);
    walkGroup(camera, tags.gps);
    walkGroup(camera, tags.photoshop);
    walkGroup(camera, tags.jfif);
    if (isRecord(tags.xmp)) {
      const { _raw: _ignored, ...rest } = tags.xmp;
      void _ignored;
      walkGroup(camera, rest);
    }
  }

  const cameraRows = camera.filter((row) => !consumed.has(row.value.trim()) && row.value.length < 5000);
  const sections: MetaSection[] = [];
  const sourceRows: MetaRow[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const key = sourceFieldKey(entry.key, entry.value, generation);
    const stamp = `${key}\n${normalized(entry.value)}`;
    if (seen.has(stamp)) continue;
    seen.add(stamp);
    const pretty = prettyIfJson(entry.value);
    sourceRows.push({
      key,
      value: pretty.text.length > 100_000 ? `${pretty.text.slice(0, 100_000)}\n…` : pretty.text,
      json: pretty.json,
    });
  }
  if (stealth && !seen.has(`parameters\n${normalized(stealth)}`) && !seen.has(`stealth\n${normalized(stealth)}`)) {
    const key = sourceFieldKey("stealth", stealth, generation);
    const pretty = prettyIfJson(stealth);
    sourceRows.push({ key, value: pretty.text, json: pretty.json });
  }
  if (sourceRows.length) {
    sections.push({
      id: "source",
      title: "Source metadata",
      rows: sourceRows,
      defaultOpen: !generation,
    });
  }
  if (cameraRows.length) {
    sections.push({
      id: "camera",
      title: "Camera and other tags",
      rows: dedupeRows(cameraRows),
      defaultOpen: !generation,
    });
  }

  const sha = await hashFile(file, bytes);
  return {
    kind: width || kind !== "unknown" ? "image" : "other",
    mime: mime === "application/octet-stream" && kind !== "unknown" ? `image/${kind === "jpeg" ? "jpeg" : kind}` : mime,
    width,
    height,
    color,
    generation,
    sections,
    sha256: sha.hash,
    shaNote: sha.note,
  };
}

function hasEmbeddedSettings(entries: TextEntry[]): boolean {
  return entries.some((entry) => entry.value.length > 24 && /parameters|prompt|workflow|comment|description|invokeai|sd-metadata/i.test(entry.key));
}

function normalized(value: string): string {
  return value.replace(/\r\n/g, "\n").trim();
}

function sourceFieldKey(key: string, value: string, generation: ReadResult["generation"]): string {
  if (!generation) return key;
  if (generation.sourceKey && key === generation.sourceKey) return "parameters";
  if (key !== "Software" && generation.original && normalized(value) === normalized(generation.original)) return "parameters";
  return key;
}

function novelComment(text: string): string | null {
  const outer = tryJson(text);
  if (!isRecord(outer) || typeof outer.Comment !== "string") return null;
  if ("uc" in outer || "v4_prompt" in outer || "steps" in outer) return null;
  const inner = tryJson(outer.Comment);
  if (!isRecord(inner)) return null;
  const novel = ("uc" in inner || "v4_prompt" in inner) && ("steps" in inner || "sampler" in inner || "seed" in inner);
  if (!novel) return null;
  if (typeof outer.Generation_time === "string" && inner.Generation_time == null) inner.Generation_time = outer.Generation_time;
  if (typeof outer.Source === "string" && inner.Source == null) inner.Source = outer.Source;
  return JSON.stringify(inner);
}

function decodeUserComment(value: unknown): string {
  if (!isRecord(value)) return "";
  const raw = value.value;
  const bytes = raw instanceof Uint8Array
    ? raw
    : Array.isArray(raw) && raw.every((n) => typeof n === "number")
      ? Uint8Array.from(raw)
      : null;
  if (!bytes || bytes.length < 10) return "";
  const prefix = new TextDecoder("latin1").decode(bytes.subarray(0, 8));
  if (prefix !== "UNICODE\0") return "";
  const body = bytes.subarray(8, 8 + ((bytes.length - 8) & ~1));
  let enc: "utf-16be" | "utf-16le" = "utf-16be";
  if (body[0] === 0xff && body[1] === 0xfe) enc = "utf-16le";
  else if (!(body[0] === 0xfe && body[1] === 0xff)) {
    let evenZero = 0;
    let oddZero = 0;
    for (let i = 0; i + 1 < Math.min(body.length, 64); i += 2) {
      if (body[i] === 0) evenZero++;
      if (body[i + 1] === 0) oddZero++;
    }
    if (oddZero > evenZero) enc = "utf-16le";
  }
  return new TextDecoder(enc).decode(body).replace(/\0+$/g, "").trim();
}

function tagString(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (!isRecord(value)) return "";
  const decoded = decodeUserComment(value);
  if (decoded) return decoded;
  if (value.description == null) return "";
  return String(value.description).trim();
}

function numberTag(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (isRecord(value)) {
    const raw = value.value ?? value.description;
    const n = typeof raw === "number" ? raw : Number(String(raw).replace(/[^\d.]/g, ""));
    if (Number.isFinite(n) && n > 0) return n;
  }
  return undefined;
}

function dedupeRows(rows: MetaRow[]): MetaRow[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = `${row.key}\n${row.value}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function hashFile(file: Blob, bytes?: Uint8Array): Promise<{ hash: string | null; note?: string }> {
  if (file.size > HASH_MAX) return { hash: null, note: "SHA-256 skipped for files over 64 MB." };
  const data = bytes ?? new Uint8Array(await file.arrayBuffer());
  return { hash: await sha256Hex(data) };
}

async function finishModel(
  file: Blob,
  mime: string,
  model: Awaited<ReturnType<typeof readSafetensors>> & object,
): Promise<ReadResult> {
  const rows: MetaRow[] = Object.entries(model.metadata)
    .filter(([key]) => !key.startsWith("modelspec."))
    .map(([key, value]) => {
      const pretty = prettyIfJson(value);
      return { key, value: pretty.text, json: pretty.json };
    });
  const sections: MetaSection[] = [];
  if (rows.length) sections.push({ id: "header", title: "Header metadata", rows, defaultOpen: false });
  sections.unshift({
    id: "summary",
    title: "Tensors",
    defaultOpen: true,
    rows: [
      { key: "Tensors", value: String(model.tensors.length) },
      { key: "Parameters", value: model.params.toString() },
      { key: "Dtypes", value: model.dtypes.join(", ") || "—" },
      { key: "Header size", value: formatBytes(file.size) },
    ],
  });
  const sha = await hashFile(file);
  return {
    kind: "model",
    mime,
    generation: null,
    sections,
    tensors: model.tensors,
    tensorSummary: { count: model.tensors.length, params: model.params, dtypes: model.dtypes },
    modelFields: model.fields,
    modelSpec: model.modelSpec,
    sha256: sha.hash,
    shaNote: sha.note,
  };
}
