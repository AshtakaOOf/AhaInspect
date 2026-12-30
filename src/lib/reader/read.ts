import { formatBytes, isRecord, prettyIfJson, sha256Hex } from "./bytes.ts";
import {
  detectContainerFormat,
  readGifContainer,
  readIsobmffContainer,
  readJxlContainer,
  readLargeIsobmffFile,
  readWebpContainer,
} from "./containers.ts";
import { parseGeneration } from "./formats.ts";
import { parseXmpPackets } from "./iptc.ts";
import { readJpegComments, readJpegExtra } from "./jpeg.ts";
import { parseMooshieMarker } from "./mooshie.ts";
import { colorTypeName, readPng } from "./png.ts";
import { readSafetensors } from "./safetensors.ts";
import { readStealthMetadata } from "./stealth.ts";
import type {
  ContainerFormat,
  MetaRow,
  MetaSection,
  ProvenanceInfo,
  ReadResult,
  TextEntry,
} from "./types.ts";

const MAX_BYTES = 120 * 1024 * 1024;
const HASH_MAX = 64 * 1024 * 1024;

const SKIP_TAG = /thumbnail|makernote|^undefined$|^_raw$/i;

const DEFAULT_MIME: Record<ContainerFormat, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
  jxl: "image/jxl",
  avif: "image/avif",
  gif: "image/gif",
  mp4: "video/mp4",
  unknown: "application/octet-stream",
};

async function loadExif(bytes: Uint8Array) {
  try {
    const { default: ExifReader } = await import("exifreader");
    return await ExifReader.load(bytes, { expanded: true, async: true });
  } catch {
    return null;
  }
}

function pushTag(rows: MetaRow[], key: string, value: unknown) {
  if (!key || SKIP_TAG.test(key)) return;
  let text = "";
  if (isRecord(value) && "description" in value) {
    const desc = value.description;
    if (typeof desc === "string" || typeof desc === "number" || typeof desc === "boolean") text = String(desc).trim();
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

function buildSourceRows(
  entries: TextEntry[],
  stealth: string | null,
  generation: ReadResult["generation"],
): MetaRow[] {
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
  if (
    stealth &&
    !seen.has(`parameters\n${normalized(stealth)}`) &&
    !seen.has(`stealth\n${normalized(stealth)}`)
  ) {
    const key = sourceFieldKey("stealth", stealth, generation);
    const pretty = prettyIfJson(stealth);
    sourceRows.push({ key, value: pretty.text, json: pretty.json });
  }
  return sourceRows;
}

function buildProvenance(
  entries: TextEntry[],
  xmpPackets: string[],
  c2paPresent: boolean,
  stealth: string | null,
  generation: ReadResult["generation"],
  recoveredFromUuidSidecar: boolean,
): ProvenanceInfo {
  const iptc = parseXmpPackets(xmpPackets, c2paPresent);
  const mooshieRaw = entries.find((entry) => entry.key === "MooshieUI")?.value;
  const mooshieMarker = mooshieRaw ? parseMooshieMarker(mooshieRaw) : null;

  const hasContainerRecipe =
    !!generation &&
    generation.sourceKey !== "stealth" &&
    entries.some(
      (entry) =>
        entry.key !== "MooshieUI" &&
        entry.key !== "XML:com.adobe.xmp" &&
        entry.key !== "Software",
    );

  let containerCarrier: string | null = null;
  if (recoveredFromUuidSidecar) {
    containerCarrier = "Top-level XMP uuid sidecar";
  } else if (hasContainerRecipe && stealth !== null) {
    containerCarrier = "Container + Stealth Alpha";
  } else if (stealth !== null && generation?.sourceKey === "stealth") {
    containerCarrier = "Stealth Alpha only";
  } else if (hasContainerRecipe) {
    containerCarrier = "Container metadata";
  } else if (mooshieMarker) {
    containerCarrier = "MooshieUI PNG marker";
  }

  return {
    xmpFound: iptc.xmpFound,
    isAiDisclosed: iptc.isAiDisclosed,
    digitalSourceType: iptc.digitalSourceType,
    sourceTypeLabel: iptc.sourceTypeLabel,
    creatorTool: iptc.creatorTool,
    c2paPresent: iptc.c2paPresent,
    stealthFound: stealth !== null,
    stealthOnly: stealth !== null && generation?.sourceKey === "stealth",
    containerCarrier,
    mooshieMarker,
  };
}

export async function readFileMetadata(file: Blob, name: string): Promise<ReadResult> {
  const mime = file.type || "application/octet-stream";
  const lower = name.toLowerCase();
  if (lower.endsWith(".safetensors")) {
    const model = await readSafetensors(file);
    if (model) return finishModel(file, mime, model);
  }

  if (file.size > MAX_BYTES) {
    const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
    const headFormat = detectContainerFormat(head);
    if (headFormat === "mp4" || headFormat === "avif") {
      const iso = await readLargeIsobmffFile(file);
      if (iso) {
        const entries: TextEntry[] = [];
        if (iso.comment) entries.push({ key: "parameters", value: iso.comment });
        const iptc = parseXmpPackets(iso.xmpPackets, iso.c2paPresent);
        let recoveredFromUuidSidecar = false;
        if (!iso.comment && iptc.mooshieParametersRaw) {
          entries.push({ key: "parameters", value: iptc.mooshieParametersRaw });
          recoveredFromUuidSidecar = true;
        }
        for (const packet of iso.xmpPackets) {
          entries.push({ key: "XML:com.adobe.xmp", value: packet });
        }
        const generation = parseGeneration(entries, null);
        if (generation && recoveredFromUuidSidecar) {
          generation.notes = [
            "Recovered from top-level Adobe XMP uuid box (container comment was absent or scrubbed).",
            ...generation.notes,
          ];
        }
        const provenance = buildProvenance(
          entries,
          iso.xmpPackets,
          iso.c2paPresent,
          null,
          generation,
          recoveredFromUuidSidecar,
        );
        const sourceRows = buildSourceRows(entries, null, generation);
        const sections: MetaSection[] = sourceRows.length
          ? [{ id: "source", title: "Source metadata", rows: sourceRows, defaultOpen: !generation }]
          : [];
        return {
          kind: iso.format === "mp4" ? "video" : "image",
          format: iso.format,
          mime: mime === "application/octet-stream" ? DEFAULT_MIME[iso.format] : mime,
          generation,
          provenance,
          sections,
          sha256: null,
          shaNote: "SHA-256 skipped for files over 64 MB.",
        };
      }
    }

    return {
      kind: "other",
      format: headFormat,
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
  const kind = detectContainerFormat(bytes);
  if (kind === "unknown" && !lower.endsWith(".safetensors")) {
    const model = await readSafetensors(file);
    if (model) return finishModel(file, mime, model);
  }

  const entries: TextEntry[] = [];
  const xmpPackets: string[] = [];
  let c2paPresent = false;
  let width: number | undefined;
  let height: number | undefined;
  let color: string | undefined;

  const pushEntryUnique = (key: string, value: string) => {
    const norm = normalized(value);
    if (!norm) return;
    if (entries.some((entry) => entry.key === key && normalized(entry.value) === norm)) return;
    entries.push({ key, value });
  };

  if (kind === "png") {
    const png = await readPng(bytes);
    if (png) {
      width = png.width;
      height = png.height;
      color = `${colorTypeName(png.colorType)} · ${png.bitDepth}-bit`;
      if (png.c2pa) c2paPresent = true;
      for (const text of png.texts) {
        if (!text.keyword || !text.text) continue;
        const cKey = canonKey(text.keyword);
        pushEntryUnique(cKey, text.text);
        if (text.keyword === "XML:com.adobe.xmp") xmpPackets.push(text.text);
      }
    }
  } else if (kind === "jpeg") {
    for (const comment of readJpegComments(bytes)) {
      const key = /Steps:\s*\d+/.test(comment) ? "parameters" : "Comment";
      pushEntryUnique(key, comment);
    }
    const extra = readJpegExtra(bytes);
    xmpPackets.push(...extra.xmpPackets);
    if (extra.c2paPresent) c2paPresent = true;
    width ??= extra.width;
    height ??= extra.height;
    if (extra.exifUserComment) pushEntryUnique("Description", extra.exifUserComment);
    for (const packet of extra.xmpPackets) pushEntryUnique("XML:com.adobe.xmp", packet);
  } else if (kind === "webp") {
    const webp = readWebpContainer(bytes);
    width ??= webp.dimensions?.width;
    height ??= webp.dimensions?.height;
    xmpPackets.push(...webp.xmpPackets);
    if (webp.c2paPresent) c2paPresent = true;
    if (webp.exifUserComment) pushEntryUnique("Description", webp.exifUserComment);
    for (const packet of webp.xmpPackets) pushEntryUnique("XML:com.adobe.xmp", packet);
  } else if (kind === "jxl") {
    const jxl = readJxlContainer(bytes);
    xmpPackets.push(...jxl.xmpPackets);
    if (jxl.c2paPresent) c2paPresent = true;
    for (const json of jxl.jsonPayloads) pushEntryUnique("parameters", json);
    if (jxl.exifUserComment) pushEntryUnique("Description", jxl.exifUserComment);
    for (const packet of jxl.xmpPackets) pushEntryUnique("XML:com.adobe.xmp", packet);
  } else if (kind === "mp4" || kind === "avif") {
    const iso = readIsobmffContainer(bytes, kind);
    xmpPackets.push(...iso.xmpPackets);
    if (iso.c2paPresent) c2paPresent = true;
    if (iso.comment) pushEntryUnique("parameters", iso.comment);
    for (const packet of iso.xmpPackets) pushEntryUnique("XML:com.adobe.xmp", packet);
  } else if (kind === "gif") {
    const gif = readGifContainer(bytes);
    width ??= gif.dimensions?.width;
    height ??= gif.dimensions?.height;
    if (gif.comment) pushEntryUnique("Comment", gif.comment);
  }

  const tags =
    kind === "png" || kind === "jpeg" || kind === "webp" || kind === "gif" || kind === "avif"
      ? await loadExif(bytes)
      : null;
  if (tags) {
    const exif = tags.exif;
    if (isRecord(exif)) {
      const comment = tagString(exif.UserComment);
      if (comment) pushEntryUnique("Description", comment);
      const imageDescription = tagString(exif.ImageDescription);
      if (imageDescription) pushEntryUnique("Description", imageDescription);
    }
    width ??= numberTag(tags.file?.["Image Width"]) ?? numberTag(tags.exif?.ImageWidth) ?? numberTag(tags.exif?.PixelXDimension);
    height ??= numberTag(tags.file?.["Image Height"]) ?? numberTag(tags.exif?.ImageLength) ?? numberTag(tags.exif?.PixelYDimension);
    const pngText = tags.pngText;
    if (isRecord(pngText)) {
      for (const [key, value] of Object.entries(pngText)) {
        const text = tagString(value);
        if (text) pushEntryUnique(canonKey(key), text);
      }
    }
    if (isRecord(tags.xmp) && typeof tags.xmp._raw === "string") {
      if (!xmpPackets.includes(tags.xmp._raw)) xmpPackets.push(tags.xmp._raw);
    }
  }

  const stealth =
    kind === "png" || kind === "webp"
      ? await readStealthMetadata(bytes, file).catch(() => null)
      : null;

  const iptc = parseXmpPackets(xmpPackets, c2paPresent);
  let recoveredFromUuidSidecar = false;
  if (
    (kind === "mp4" || kind === "avif") &&
    !entries.some((entry) => entry.key === "parameters" || entry.key === "Comment") &&
    iptc.mooshieParametersRaw
  ) {
    pushEntryUnique("parameters", iptc.mooshieParametersRaw);
    recoveredFromUuidSidecar = true;
  }

  const generation = parseGeneration(entries, stealth);
  if (generation && recoveredFromUuidSidecar) {
    generation.notes = [
      "Recovered from top-level Adobe XMP uuid box (container comment was absent or scrubbed).",
      ...generation.notes,
    ];
  }

  const provenance = buildProvenance(
    entries,
    xmpPackets,
    c2paPresent,
    stealth,
    generation,
    recoveredFromUuidSidecar,
  );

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
  const sourceRows = buildSourceRows(entries, stealth, generation);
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
    kind: kind === "mp4" ? "video" : width || kind !== "unknown" ? "image" : "other",
    format: kind,
    mime: mime === "application/octet-stream" && kind !== "unknown" ? DEFAULT_MIME[kind] : mime,
    width,
    height,
    color,
    generation,
    provenance,
    sections,
    sha256: sha.hash,
    shaNote: sha.note,
  };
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

function tagString(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (!isRecord(value) || value.description == null) return "";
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
