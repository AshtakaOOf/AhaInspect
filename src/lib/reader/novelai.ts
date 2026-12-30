import { asText, formatBytes, isRecord, tryJson } from "./bytes.ts";
import type { GenField, GenGroup, GenItem, GenerationView } from "./types.ts";

export type NovelContext = {
  software?: string;
  source?: string;
  generationTime?: string;
  description?: string;
  title?: string;
  artist?: string;
  copyright?: string;
};

export type NovelAiModelInfo = {
  id?: string;
  name?: string;
  hash?: string;
  effort?: string;
  variant?: string;
};

type FingerprintEntry = {
  id: string;
  name: string;
  effort?: string;
  variant?: string;
  inpaintId?: string;
  inpaintName?: string;
};

const SOURCE_FINGERPRINTS: Record<string, FingerprintEntry> = {
  // V5
  "NOVELAI DIFFUSION V5 0ADF9AB7": { id: "nai-diffusion-5-full", name: "NovelAI Diffusion V5 Full", effort: "high" },
  "NOVELAI DIFFUSION V5 657484A5": {
    id: "nai-diffusion-5-full",
    name: "NovelAI Diffusion V5 Full",
    effort: "high",
    inpaintId: "nai-diffusion-5-full-inpainting",
    inpaintName: "NovelAI Diffusion V5 Full Inpainting",
  },
  "NOVELAI DIFFUSION V5 81E2A1BD": {
    id: "nai-diffusion-5-full",
    name: "NovelAI Diffusion V5 Full",
    effort: "high",
    variant: "Precise Reference",
  },
  "NOVELAI DIFFUSION V5 70AB5786": {
    id: "nai-diffusion-5-full-medium",
    name: "NovelAI Diffusion V5 Full (Medium)",
    effort: "medium",
  },
  "NOVELAI DIFFUSION V5 93F4BD30": {
    id: "nai-diffusion-5-full-medium",
    name: "NovelAI Diffusion V5 Full (Medium)",
    effort: "medium",
    inpaintId: "nai-diffusion-5-full-medium-inpainting",
    inpaintName: "NovelAI Diffusion V5 Full (Medium) Inpainting",
  },
  "NOVELAI DIFFUSION V5 DB276663": { id: "nai-diffusion-5-curated", name: "NovelAI Diffusion V5 Curated" },
  "NOVELAI DIFFUSION V5 AD5A716B": {
    id: "nai-diffusion-5-curated",
    name: "NovelAI Diffusion V5 Curated",
    variant: "Precise Reference",
  },

  // V4.5
  "NOVELAI DIFFUSION V4.5 4BDE2A90": { id: "nai-diffusion-4-5-full", name: "NovelAI Diffusion V4.5 Full" },
  "DIFFUSIONMODELMETANAME.NAIV4NEXT 4BDE2A90": { id: "nai-diffusion-4-5-full", name: "NovelAI Diffusion V4.5 Full" },
  "NOVELAI DIFFUSION V4.5 B9F340FD": { id: "nai-diffusion-4-5-full", name: "NovelAI Diffusion V4.5 Full" },
  "NOVELAI DIFFUSION V4.5 F3D95188": { id: "nai-diffusion-4-5-full", name: "NovelAI Diffusion V4.5 Full" },
  "NOVELAI DIFFUSION V4.5 1229B44F": {
    id: "nai-diffusion-4-5-full-inpainting",
    name: "NovelAI Diffusion V4.5 Full Inpainting",
    variant: "Inpainting",
  },
  "NOVELAI DIFFUSION V4.5 C02D4F98": { id: "nai-diffusion-4-5-curated", name: "NovelAI Diffusion V4.5 Curated" },
  "DIFFUSIONMODELMETANAME.NAIV4NEXT C02D4F98": {
    id: "nai-diffusion-4-5-curated",
    name: "NovelAI Diffusion V4.5 Curated",
  },
  "NOVELAI DIFFUSION V4.5 5AB81C7C": { id: "nai-diffusion-4-5-curated", name: "NovelAI Diffusion V4.5 Curated" },
  "NOVELAI DIFFUSION V4.5 B5A2A797": { id: "nai-diffusion-4-5-curated", name: "NovelAI Diffusion V4.5 Curated" },
  "NOVELAI DIFFUSION V4 5AB81C7C": { id: "nai-diffusion-4-5-curated", name: "NovelAI Diffusion V4.5 Curated" },
  "NOVELAI DIFFUSION V4 B5A2A797": { id: "nai-diffusion-4-5-curated", name: "NovelAI Diffusion V4.5 Curated" },
  "NOVELAI DIFFUSION V4.5 5BB76870": {
    id: "nai-diffusion-4-5-curated-inpainting",
    name: "NovelAI Diffusion V4.5 Curated Inpainting",
    variant: "Inpainting",
  },

  // V4
  "NOVELAI DIFFUSION V4 37442FCA": { id: "nai-diffusion-4-full", name: "NovelAI Diffusion V4 Full" },
  "NOVELAI DIFFUSION V4 4F49EC75": { id: "nai-diffusion-4-full", name: "NovelAI Diffusion V4 Full" },
  "NOVELAI DIFFUSION V4 CA4B7203": { id: "nai-diffusion-4-full", name: "NovelAI Diffusion V4 Full" },
  "NOVELAI DIFFUSION V4 79F47848": { id: "nai-diffusion-4-full", name: "NovelAI Diffusion V4 Full" },
  "NOVELAI DIFFUSION V4 F6302A9D": { id: "nai-diffusion-4-full", name: "NovelAI Diffusion V4 Full" },
  "NOVELAI DIFFUSION V4 7ABFFA2A": { id: "nai-diffusion-4-curated-preview", name: "NovelAI Diffusion V4 Curated" },
  "NOVELAI DIFFUSION V4 C1CCBA86": { id: "nai-diffusion-4-curated-preview", name: "NovelAI Diffusion V4 Curated" },
  "NOVELAI DIFFUSION V4 770A9E12": { id: "nai-diffusion-4-curated-preview", name: "NovelAI Diffusion V4 Curated" },

  // V3 (SDXL)
  "STABLE DIFFUSION XL B0BDF6C1": { id: "nai-diffusion-3", name: "NovelAI Diffusion V3" },
  "STABLE DIFFUSION XL C1E1DE52": { id: "nai-diffusion-3", name: "NovelAI Diffusion V3" },
  "STABLE DIFFUSION XL 7BCCAA2C": { id: "nai-diffusion-3", name: "NovelAI Diffusion V3" },
  "STABLE DIFFUSION XL 1120E6A9": { id: "nai-diffusion-3", name: "NovelAI Diffusion V3" },
  "STABLE DIFFUSION XL 8BA2AF87": {
    id: "nai-diffusion-3-inpainting",
    name: "NovelAI Diffusion V3 Inpainting",
    variant: "Inpainting",
  },
  "STABLE DIFFUSION XL 4BE8C60C": { id: "nai-diffusion-furry-3", name: "NovelAI Diffusion Furry V3" },
  "STABLE DIFFUSION XL C8704949": { id: "nai-diffusion-furry-3", name: "NovelAI Diffusion Furry V3" },
  "STABLE DIFFUSION XL 37C2B166": { id: "nai-diffusion-furry-3", name: "NovelAI Diffusion Furry V3" },
  "STABLE DIFFUSION XL F306816B": { id: "nai-diffusion-furry-3", name: "NovelAI Diffusion Furry V3" },
  "STABLE DIFFUSION XL 9CC2F394": { id: "nai-diffusion-furry-3", name: "NovelAI Diffusion Furry V3" },

  // V2 & V1
  "STABLE DIFFUSION 49BFAF6A": { id: "nai-diffusion-2", name: "NovelAI Diffusion V2" },
  "STABLE DIFFUSION F1022D28": { id: "nai-diffusion-2", name: "NovelAI Diffusion V2" },
  "STABLE DIFFUSION 81274D13": { id: "nai-diffusion", name: "NovelAI Diffusion Anime Full (V1)" },
  "STABLE DIFFUSION 3B3287AF": { id: "nai-diffusion", name: "NovelAI Diffusion Anime Full (V1)" },
  "STABLE DIFFUSION 1D44365E": { id: "safe-diffusion", name: "NovelAI Diffusion Anime Curated (V1)" },
  "STABLE DIFFUSION F4D50568": { id: "safe-diffusion", name: "NovelAI Diffusion Anime Curated (V1)" },
  "STABLE DIFFUSION 4CC42576": { id: "nai-diffusion-furry", name: "NovelAI Diffusion Furry (V1)" },
  "STABLE DIFFUSION 1D09C008": { id: "nai-diffusion-furry", name: "NovelAI Diffusion Furry (V1)" },
  "STABLE DIFFUSION 1D09D794": { id: "nai-diffusion-furry", name: "NovelAI Diffusion Furry (V1)" },
  "STABLE DIFFUSION F64BA557": { id: "nai-diffusion-furry", name: "NovelAI Diffusion Furry (V1)" },
};

const MODEL_NAMES_BY_ID: Record<string, string> = {
  "nai-diffusion-5-full": "NovelAI Diffusion V5 Full",
  "nai-diffusion-5-full-inpainting": "NovelAI Diffusion V5 Full Inpainting",
  "nai-diffusion-5-full-medium": "NovelAI Diffusion V5 Full (Medium)",
  "nai-diffusion-5-full-medium-inpainting": "NovelAI Diffusion V5 Full (Medium) Inpainting",
  "nai-diffusion-5-curated": "NovelAI Diffusion V5 Curated",
  "nai-diffusion-5-curated-inpainting": "NovelAI Diffusion V5 Curated Inpainting",
  "nai-diffusion-4-5-full": "NovelAI Diffusion V4.5 Full",
  "nai-diffusion-4-5-full-inpainting": "NovelAI Diffusion V4.5 Full Inpainting",
  "nai-diffusion-4-5-curated": "NovelAI Diffusion V4.5 Curated",
  "nai-diffusion-4-5-curated-inpainting": "NovelAI Diffusion V4.5 Curated Inpainting",
  "nai-diffusion-4-full": "NovelAI Diffusion V4 Full",
  "nai-diffusion-4-full-inpainting": "NovelAI Diffusion V4 Full Inpainting",
  "nai-diffusion-4-curated-preview": "NovelAI Diffusion V4 Curated",
  "nai-diffusion-4-curated-inpainting": "NovelAI Diffusion V4 Curated Inpainting",
  "nai-diffusion-3": "NovelAI Diffusion V3",
  "nai-diffusion-3-inpainting": "NovelAI Diffusion V3 Inpainting",
  "nai-diffusion-furry-3": "NovelAI Diffusion Furry V3",
  "nai-diffusion-furry-3-inpainting": "NovelAI Diffusion Furry V3 Inpainting",
  "nai-diffusion-2": "NovelAI Diffusion V2",
  "nai-diffusion": "NovelAI Diffusion Anime Full (V1)",
  "safe-diffusion": "NovelAI Diffusion Anime Curated (V1)",
  "nai-diffusion-furry": "NovelAI Diffusion Furry (V1)",
};

const MEDIUM_EFFORT_HASHES = ["93F4BD30", "70AB5786"];

const NAI_QT_HINT_LABELS: Record<number, string> = { 0: "Off", 1: "Standard", 3: "Light" };
const NAI_UC_HINT_LABELS: Record<number, string> = {
  0: "None",
  2: "Heavy",
  3: "Light",
  4: "Human Focus",
  5: "Furry Focus",
};

const QUALITY_ID_LABELS: Record<string, string> = {
  none: "Off",
  off: "Off",
  standard: "Standard",
  light: "Light",
};

const UC_ID_LABELS: Record<string, string> = {
  none: "None",
  heavy: "Heavy",
  light: "Light",
  human: "Human Focus",
  humanfocus: "Human Focus",
  human_focus: "Human Focus",
  furry: "Furry Focus",
  furryfocus: "Furry Focus",
  furry_focus: "Furry Focus",
};

const DIRECTOR_TOOL_LABELS: Record<string, string> = {
  "bg-removal": "Background Removal",
  lineart: "Line Art",
  sketch: "Sketch",
  colorize: "Colorize",
  emotion: "Emotion",
  declutter: "Declutter",
};

const DIRECTOR_REF_TYPE_LABELS: Record<string, string> = {
  character: "Character",
  character_mainoutfit: "Character (prefer same outfit)",
  costume: "Outfit",
  style: "Style",
  "character&style": "Character & Style",
  "character&style_anyoutfit": "Character & Style (any outfit)",
};

const GRID_AXIS = [0.1, 0.3, 0.5, 0.7, 0.9];
const GRID_COLS = ["A", "B", "C", "D", "E"];

function field(label: string, value: unknown): GenField | null {
  const text = asText(value).trim();
  if (!text || text === "null" || text === "undefined") return null;
  return { label, value: text };
}

function fields(rows: (GenField | null)[]): GenField[] {
  return rows.filter((row): row is GenField => !!row);
}

function formatLabel(key: string): string {
  return key
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/^./, (c) => c.toUpperCase());
}

function roundNum(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function normalizeSourceKey(source: string): string {
  return source.trim().replace(/\s+/g, " ").toUpperCase();
}

export function isKnownNovelAiSource(source?: string): boolean {
  if (!source) return false;
  const upper = normalizeSourceKey(source);
  if (upper in SOURCE_FINGERPRINTS) return true;
  return /^(?:NOVELAI DIFFUSION|DIFFUSIONMODELMETANAME\.NAIV4NEXT)/i.test(upper);
}

export function resolveNovelAiSource(
  source?: string,
  explicitModel?: string,
  requestType?: string,
): NovelAiModelInfo {
  const cleanSource = source?.trim() ?? "";
  const upper = cleanSource ? normalizeSourceKey(cleanSource) : "";
  const hashMatch = cleanSource.match(/([0-9A-Fa-f]{8})$/);
  const hash = hashMatch ? hashMatch[1]!.toUpperCase() : undefined;
  const isInfill = (requestType ?? "").toLowerCase().includes("infill");
  const cleanExplicit = explicitModel?.trim() || undefined;

  const exact = upper ? SOURCE_FINGERPRINTS[upper] : undefined;
  if (exact) {
    const resolvedId = isInfill && exact.inpaintId ? exact.inpaintId : exact.id;
    const resolvedName = isInfill && exact.inpaintName ? exact.inpaintName : exact.name;
    const variant =
      exact.variant ?? (isInfill && exact.inpaintId ? "Inpainting" : undefined);
    const id = cleanExplicit || resolvedId;
    const name =
      (cleanExplicit && cleanExplicit !== resolvedId ? MODEL_NAMES_BY_ID[cleanExplicit] : undefined) ??
      resolvedName;
    return { id, name, hash, effort: exact.effort, variant };
  }

  let familyId: string | undefined;
  let effort: string | undefined;
  if (upper) {
    if (upper.includes("V4.5") || upper.includes("NAIV4NEXT")) {
      familyId = isInfill ? "nai-diffusion-4-5-full-inpainting" : "nai-diffusion-4-5-full";
    } else if (upper.includes("V5")) {
      const medium = MEDIUM_EFFORT_HASHES.some((h) => upper.includes(h));
      effort = medium ? "medium" : "high";
      if (medium) {
        familyId = isInfill ? "nai-diffusion-5-full-medium-inpainting" : "nai-diffusion-5-full-medium";
      } else {
        familyId = isInfill ? "nai-diffusion-5-full-inpainting" : "nai-diffusion-5-full";
      }
    } else if (upper.includes("V4")) {
      familyId = isInfill ? "nai-diffusion-4-full-inpainting" : "nai-diffusion-4-full";
    }
  }

  const id = cleanExplicit || familyId;
  const name = (id ? MODEL_NAMES_BY_ID[id] : undefined) ?? (familyId ? MODEL_NAMES_BY_ID[familyId] : undefined);
  if (!effort && id && id.startsWith("nai-diffusion-5-full")) {
    effort = id.includes("-medium") ? "medium" : "high";
  }

  return {
    id,
    name,
    hash,
    effort,
    variant: isInfill && (id?.includes("inpainting") || familyId?.includes("inpainting")) ? "Inpainting" : undefined,
  };
}

function effectiveSourceFromContext(ctx: NovelContext): string | undefined {
  if (ctx.source?.trim()) return ctx.source.trim();
  if (ctx.software?.trim() && isKnownNovelAiSource(ctx.software)) return ctx.software.trim();
  return undefined;
}

function gridCoordLabel(x: number, y: number): string | null {
  let colIdx = -1;
  let rowIdx = -1;
  for (let i = 0; i < GRID_AXIS.length; i++) {
    if (Math.abs(x - GRID_AXIS[i]!) <= 0.02) colIdx = i;
    if (Math.abs(y - GRID_AXIS[i]!) <= 0.02) rowIdx = i;
  }
  if (colIdx < 0 || rowIdx < 0) return null;
  return `${GRID_COLS[colIdx]}${rowIdx + 1}`;
}

function formatCenter(center: unknown, useCoords: boolean | undefined): string {
  if (isRecord(center) && typeof center.x === "number" && typeof center.y === "number") {
    const x = roundNum(center.x);
    const y = roundNum(center.y);
    const cell = gridCoordLabel(x, y);
    const base = cell ? `${cell} (${x}, ${y})` : `${x}, ${y}`;
    return useCoords === false ? `AI's choice · ${base}` : base;
  }
  return useCoords === false ? "AI's choice" : "";
}

type ParsedCaptionBlock = {
  base: string;
  entries: { caption: string; detail: string }[];
};

function parseCaptionBlock(value: unknown, useCoords: boolean | undefined): ParsedCaptionBlock {
  if (!isRecord(value)) return { base: "", entries: [] };
  const caption = isRecord(value.caption) ? value.caption : value;
  const base = asText(caption.base_caption);
  const rawChars = Array.isArray(caption.char_captions) ? caption.char_captions.filter(isRecord) : [];
  const entries = rawChars.map((char) => {
    const centers = Array.isArray(char.centers)
      ? char.centers
          .filter(isRecord)
          .map((c) => formatCenter(c, useCoords))
          .filter(Boolean)
          .join(" · ")
      : "";
    return {
      caption: asText(char.char_caption).trim(),
      detail: centers || (useCoords === false ? "AI's choice" : ""),
    };
  });
  return { base, entries };
}

function looksLikeBase64Payload(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed.length < 256 || /\s/.test(trimmed)) return false;
  return /^(?:data:image\/[a-z0-9.+-]+;base64,)?[A-Za-z0-9+/_-]+=*$/.test(trimmed);
}

function summarizeBase64(value: string): string {
  const b64 = value.includes("base64,") ? value.slice(value.indexOf("base64,") + 7).trim() : value.trim();
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  const approxBytes = Math.max(0, Math.floor((b64.length * 3) / 4) - pad);
  return `~${formatBytes(approxBytes)}`;
}

function formatRestValue(value: unknown): string {
  if (looksLikeBase64Payload(value)) {
    return `[base64 data, ${summarizeBase64(value)}]`;
  }
  if (Array.isArray(value) && value.length > 0 && value.every((item) => looksLikeBase64Payload(item))) {
    return `[${value.length} base64 payload(s)]`;
  }
  return asText(value).trim();
}

function decodeUcPreset(data: Record<string, unknown>, modelId?: string): string | number | boolean | undefined {
  if (typeof data.tag_hint_uc_preset === "number") {
    return NAI_UC_HINT_LABELS[data.tag_hint_uc_preset] ?? `Legacy (${data.tag_hint_uc_preset})`;
  }
  if (typeof data.ucPresetId === "string" && data.ucPresetId.trim()) {
    const key = data.ucPresetId.trim().toLowerCase();
    return UC_ID_LABELS[key] ?? data.ucPresetId.trim();
  }
  if (typeof data.ucPreset === "number") {
    if (data.ucPreset === 0) return "Heavy";
    if (data.ucPreset === 1) return "Light";
    if (modelId === "nai-diffusion-3" || modelId === "nai-diffusion-4-curated-preview") {
      if (data.ucPreset === 2) return "Human Focus";
      if (data.ucPreset === 3) return "None";
    }
    if (modelId === "nai-diffusion-4-full" && data.ucPreset === 2) {
      return "None";
    }
    return `Preset ${data.ucPreset}`;
  }
  return undefined;
}

function decodeQualityPreset(data: Record<string, unknown>): string | number | boolean | undefined {
  if (typeof data.tag_hint_qt === "number") {
    return NAI_QT_HINT_LABELS[data.tag_hint_qt] ?? String(data.tag_hint_qt);
  }
  if (typeof data.qualityPresetId === "string" && data.qualityPresetId.trim()) {
    const key = data.qualityPresetId.trim().toLowerCase();
    return QUALITY_ID_LABELS[key] ?? data.qualityPresetId.trim();
  }
  if (typeof data.qualityToggle === "boolean") return data.qualityToggle;
  if (typeof data.quality_toggle === "boolean") return data.quality_toggle;
  return undefined;
}

function parseVibeTransferGroup(data: Record<string, unknown>, used: Set<string>): GenGroup | null {
  const strengths = Array.isArray(data.reference_strength_multiple) ? data.reference_strength_multiple : null;
  const infoMulti = Array.isArray(data.reference_information_extracted_multiple)
    ? data.reference_information_extracted_multiple
    : null;
  const imgsMulti = Array.isArray(data.reference_image_multiple) ? data.reference_image_multiple : null;
  const hasMulti = Boolean(strengths?.length || infoMulti?.length || imgsMulti?.length);
  const hasSingular =
    data.reference_strength != null ||
    data.reference_information_extracted != null ||
    data.reference_image != null;

  if (!hasMulti && !hasSingular && data.normalize_reference_strength_multiple == null) {
    return null;
  }

  for (const k of [
    "reference_strength_multiple",
    "reference_information_extracted_multiple",
    "reference_image_multiple",
    "normalize_reference_strength_multiple",
    "reference_strength",
    "reference_information_extracted",
    "reference_image",
  ]) {
    if (k in data) used.add(k);
  }

  const count = hasMulti
    ? Math.max(strengths?.length ?? 0, infoMulti?.length ?? 0, imgsMulti?.length ?? 0)
    : hasSingular
      ? 1
      : 0;

  const items: GenItem[] = [];
  for (let i = 0; i < count; i++) {
    const s = hasMulti ? strengths?.[i] : data.reference_strength;
    const info = hasMulti ? infoMulti?.[i] : data.reference_information_extracted;
    const img = hasMulti ? imgsMulti?.[i] : data.reference_image;
    const parts: string[] = [];
    if (typeof s === "number" && Number.isFinite(s)) parts.push(`strength ${roundNum(s)}`);
    if (typeof info === "number" && Number.isFinite(info)) parts.push(`info extracted ${roundNum(info)}`);
    if (typeof img === "string" && img.length > 0) parts.push("encoded token / image");
    items.push({
      title: `Vibe ${i + 1}`,
      detail: parts.join(" · ") || undefined,
    });
  }

  const groupFields = fields([
    field("Count", count > 0 ? count : undefined),
    field("Normalize strengths", data.normalize_reference_strength_multiple),
  ]);

  if (!items.length && !groupFields.length) return null;
  return {
    title: "Vibe Transfer",
    fields: groupFields.length ? groupFields : undefined,
    items: items.length ? items : undefined,
    defaultOpen: true,
  };
}

function humanizeRefType(raw: string): string {
  const clean = raw.trim().toLowerCase();
  if (!clean) return "Reference";
  return DIRECTOR_REF_TYPE_LABELS[clean] ?? raw.trim();
}

function parsePreciseReferenceGroup(data: Record<string, unknown>, used: Set<string>): GenGroup | null {
  const nested = isRecord(data.director_reference) ? data.director_reference : null;
  const pick = (key: string): unknown => {
    if (key in data) {
      used.add(key);
      return data[key];
    }
    return nested?.[key];
  };

  const descriptions = pick("director_reference_descriptions");
  const strengths = pick("director_reference_strength_values") ?? pick("director_reference_strengths");
  const secondaries =
    pick("director_reference_secondary_strength_values") ?? pick("director_reference_secondary_strengths");
  const infoExtracted = pick("director_reference_information_extracted");
  const images = pick("director_reference_images");
  if (nested) used.add("director_reference");

  const descList = Array.isArray(descriptions) ? descriptions : [];
  const strList = Array.isArray(strengths) ? strengths : [];
  const secList = Array.isArray(secondaries) ? secondaries : [];
  const infoList = Array.isArray(infoExtracted) ? infoExtracted : [];
  const imgList = Array.isArray(images) ? images : [];

  const count = Math.max(descList.length, strList.length, secList.length, infoList.length, imgList.length);
  if (count === 0) return null;

  const items: GenItem[] = [];
  for (let i = 0; i < count; i++) {
    const d = descList[i];
    let rawType = "";
    if (typeof d === "string") rawType = d;
    else if (isRecord(d)) {
      const caption = isRecord(d.caption) ? d.caption : d;
      rawType = asText(caption.base_caption);
    }

    const parts: string[] = [];
    const s = strList[i];
    if (typeof s === "number" && Number.isFinite(s)) parts.push(`strength ${roundNum(s)}`);
    const sec = secList[i];
    if (typeof sec === "number" && Number.isFinite(sec)) {
      const fidelity = roundNum(Math.max(0, Math.min(1, 1 - sec)));
      parts.push(`fidelity ${fidelity} (secondary ${roundNum(sec)})`);
    }
    const info = infoList[i];
    if (typeof info === "number" && Number.isFinite(info)) parts.push(`info ${roundNum(info)}`);

    items.push({
      title: `Reference ${i + 1} · ${humanizeRefType(rawType)}`,
      detail: parts.join(" · ") || undefined,
    });
  }

  const groupFields = fields([
    field("Reference images", imgList.length ? `${imgList.length} embedded` : undefined),
  ]);

  return {
    title: "Precise Reference",
    fields: groupFields.length ? groupFields : undefined,
    items,
    defaultOpen: true,
  };
}

function readActualCaptionEntry(entry: unknown): { base: string; chars: string[] } | null {
  if (typeof entry === "string") {
    const trimmed = entry.trim();
    return trimmed ? { base: trimmed, chars: [] } : null;
  }
  if (!isRecord(entry)) return null;
  const caption = isRecord(entry.caption) ? entry.caption : entry;
  const base = asText(caption.base_caption).trim();
  const chars = Array.isArray(caption.char_captions)
    ? caption.char_captions.map((c) => (isRecord(c) ? asText(c.char_caption).trim() : asText(c).trim()))
    : [];
  if (!base && !chars.some(Boolean)) return null;
  return { base, chars };
}

function parseActualPromptsGroup(
  rawActual: unknown,
  primaryPrompt: string,
  primaryNegative: string,
  charPositives: string[],
  charNegatives: string[],
): GenGroup | null {
  if (!isRecord(rawActual)) return null;
  const pos = readActualCaptionEntry(rawActual.prompt);
  const neg = readActualCaptionEntry(rawActual.negative_prompt ?? rawActual.uc);
  if (!pos && !neg) return null;

  const differsFromPrimary =
    (pos && (pos.base !== primaryPrompt || pos.chars.some((c, i) => c !== (charPositives[i] ?? "")))) ||
    (neg && (neg.base !== primaryNegative || neg.chars.some((c, i) => c !== (charNegatives[i] ?? ""))));

  if (!differsFromPrimary && (primaryPrompt || primaryNegative)) return null;

  const groupFields = fields([
    field("Prompt", pos?.base),
    field("Negative prompt", neg?.base),
  ]);
  const items: GenItem[] = [];
  const charCount = Math.max(pos?.chars.length ?? 0, neg?.chars.length ?? 0);
  for (let i = 0; i < charCount; i++) {
    const p = pos?.chars[i] ?? "";
    const n = neg?.chars[i] ?? "";
    if (!p && !n) continue;
    items.push({
      title: `Character ${i + 1}`,
      detail: p || undefined,
      body: n ? `Negative: ${n}` : undefined,
    });
  }

  if (!groupFields.length && !items.length) return null;
  return {
    title: "Actual prompts (expanded)",
    fields: groupFields.length ? groupFields : undefined,
    items: items.length ? items : undefined,
    defaultOpen: false,
  };
}

export function parseNovelAi(
  data: Record<string, unknown>,
  key: string,
  ctx: NovelContext = {},
): GenerationView | null {
  if ("sui_image_params" in data) return null;

  // NovelAI's stealth-alpha JSON wraps chunks at top level (`{Title, Description, Software, Source, Comment: "{...}"}`).
  const wrapperSw = asText(data.Software || ctx.software).toLowerCase();
  const wrapperSrc = asText(data.Source || ctx.source);
  if (
    (wrapperSw.includes("novelai") || wrapperSrc.toLowerCase().includes("novelai") || isKnownNovelAiSource(wrapperSrc)) &&
    data.Comment != null &&
    !("uc" in data) &&
    !("v4_prompt" in data) &&
    !("actual_prompts" in data)
  ) {
    const inner = isRecord(data.Comment) ? data.Comment : tryJson(asText(data.Comment));
    if (isRecord(inner)) {
      return parseNovelAi(inner, "Comment", {
        software: asText(data.Software) || ctx.software,
        source: asText(data.Source) || ctx.source,
        generationTime: asText(data["Generation time"]) || ctx.generationTime,
        description: asText(data.Description) || ctx.description,
        title: asText(data.Title) || ctx.title,
        artist: asText(data.Artist) || ctx.artist,
        copyright: asText(data.Copyright) || ctx.copyright,
      });
    }
  }

  const effSource = effectiveSourceFromContext(ctx);
  const reqTool = typeof data.req_type === "string" ? data.req_type.trim().toLowerCase() : "";
  const isDirectorTool = reqTool in DIRECTOR_TOOL_LABELS;

  const hinted =
    (ctx.software ?? "").toLowerCase().includes("novel") ||
    (ctx.source ?? "").toLowerCase().includes("novel") ||
    isKnownNovelAiSource(effSource) ||
    key === "Comment" ||
    key === "Description" ||
    key === "stealth" ||
    "signed_hash" in data ||
    "v4_prompt" in data ||
    "actual_prompts" in data ||
    "params_version" in data ||
    "tag_hint_qt" in data ||
    "tag_hint_uc_preset" in data ||
    "director_reference_descriptions" in data ||
    "director_reference" in data ||
    "reference_strength_multiple" in data;

  const looks =
    ("uc" in data &&
      ("sampler" in data || "noise_schedule" in data || "steps" in data || "scale" in data || "seed" in data)) ||
    "v4_prompt" in data ||
    "actual_prompts" in data ||
    ("request_type" in data &&
      ("steps" in data || "seed" in data || "signed_hash" in data || "prompt" in data)) ||
    isDirectorTool ||
    ("signed_hash" in data && ("prompt" in data || "steps" in data || "width" in data));

  if (!hinted || !looks) return null;

  const used = new Set<string>([
    "prompt",
    "uc",
    "negative_prompt",
    "v4_prompt",
    "v4_negative_prompt",
    "characterPrompts",
    "actual_prompts",
  ]);

  const v4PromptObj = isRecord(data.v4_prompt) ? data.v4_prompt : null;
  const v4NegObj = isRecord(data.v4_negative_prompt) ? data.v4_negative_prompt : null;
  const useCoordsRaw =
    v4PromptObj && typeof v4PromptObj.use_coords === "boolean"
      ? v4PromptObj.use_coords
      : typeof data.use_coords === "boolean"
        ? data.use_coords
        : undefined;
  const useOrder = v4PromptObj && typeof v4PromptObj.use_order === "boolean" ? v4PromptObj.use_order : undefined;
  const legacyUc =
    v4PromptObj && typeof v4PromptObj.legacy_uc === "boolean"
      ? v4PromptObj.legacy_uc
      : v4NegObj && typeof v4NegObj.legacy_uc === "boolean"
        ? v4NegObj.legacy_uc
        : typeof data.legacy_uc === "boolean"
          ? data.legacy_uc
          : undefined;

  const positive = parseCaptionBlock(data.v4_prompt, useCoordsRaw);
  const negative = parseCaptionBlock(data.v4_negative_prompt, useCoordsRaw);

  const flatPrompt = asText(data.prompt);
  let prompt = positive.base || flatPrompt || ctx.description || "";
  const flatNegative = asText(data.uc) || asText(data.negative_prompt);
  const negativePrompt = negative.base || flatNegative;

  let emotionMood: string | undefined;
  if (reqTool === "emotion" && prompt.includes(";;")) {
    const idx = prompt.indexOf(";;");
    emotionMood = prompt.slice(0, idx).trim();
    prompt = prompt.slice(idx + 2).trim();
  }

  const groups: GenGroup[] = [];

  const charPosCaptions: string[] = [];
  const charNegCaptions: string[] = [];
  const charItems: GenItem[] = [];

  if (positive.entries.length || negative.entries.length) {
    const maxLen = Math.max(positive.entries.length, negative.entries.length);
    for (let i = 0; i < maxLen; i++) {
      const pEntry = positive.entries[i];
      const nEntry = negative.entries[i];
      charPosCaptions.push(pEntry?.caption ?? "");
      charNegCaptions.push(nEntry?.caption ?? "");
      if (pEntry) {
        charItems.push({
          title: pEntry.caption || "Character",
          detail: pEntry.detail || nEntry?.detail || undefined,
          body: nEntry?.caption ? `Negative: ${nEntry.caption}` : undefined,
        });
      }
    }
    if (charItems.length) groups.push({ title: "Characters", items: charItems, defaultOpen: true });

    const orphanNegItems = negative.entries.slice(positive.entries.length).map((entry) => ({
      title: entry.caption || "Character",
      detail: entry.detail || undefined,
    }));
    if (orphanNegItems.length) {
      groups.push({ title: "Negative characters", items: orphanNegItems, defaultOpen: false });
    }
  } else if (Array.isArray(data.characterPrompts) && data.characterPrompts.length) {
    for (const c of data.characterPrompts) {
      if (!isRecord(c)) continue;
      const cp = asText(c.prompt).trim();
      const cn = asText(c.uc).trim();
      const enabled = c.enabled !== false;
      charPosCaptions.push(cp);
      charNegCaptions.push(cn);
      const posDetail = formatCenter(c.center, useCoordsRaw);
      charItems.push({
        title: cp || "Character",
        detail: [posDetail, !enabled ? "disabled" : ""].filter(Boolean).join(" · ") || undefined,
        body: cn ? `Negative: ${cn}` : undefined,
      });
    }
    if (charItems.length) groups.push({ title: "Characters", items: charItems, defaultOpen: true });
  }

  if (positive.base && flatPrompt && positive.base !== flatPrompt) {
    groups.push({ title: "V4 base caption", text: positive.base, defaultOpen: false });
  }
  if (negative.base && flatNegative && negative.base !== flatNegative) {
    groups.push({ title: "V4 negative base caption", text: negative.base, defaultOpen: false });
  }

  const actualGroup = parseActualPromptsGroup(
    data.actual_prompts,
    prompt,
    negativePrompt,
    charPosCaptions,
    charNegCaptions,
  );
  if (actualGroup) groups.push(actualGroup);

  const rawRequestType = asText(data.request_type).trim() || undefined;
  const resolved = resolveNovelAiSource(effSource, asText(data.model).trim() || undefined, rawRequestType);

  for (const k of [
    "model",
    "width",
    "height",
    "seed",
    "steps",
    "scale",
    "cfg_rescale",
    "sampler",
    "noise_schedule",
    "sm",
    "sm_dyn",
    "autoSmea",
    "dynamic_thresholding",
    "uncond_scale",
    "skip_cfg_above_sigma",
    "tag_hint_qt",
    "qualityPresetId",
    "qualityToggle",
    "quality_toggle",
    "tag_hint_uc_preset",
    "ucPresetId",
    "ucPreset",
    "use_coords",
    "legacy_uc",
    "tag_hint_transparent_background",
    "straight_alpha",
    "request_type",
    "params_version",
    "version",
  ]) {
    used.add(k);
  }

  const isV5Model = Boolean(resolved.id?.startsWith("nai-diffusion-5-")) || (effSource ?? "").toUpperCase().includes("V5");
  const uncondVal = data.uncond_scale;
  const uncondDisplay =
    typeof uncondVal === "number" && uncondVal === 0 && isV5Model ? "0 (unused on V5)" : uncondVal;

  const varietyVal =
    "skip_cfg_above_sigma" in data
      ? typeof data.skip_cfg_above_sigma === "number" && Number.isFinite(data.skip_cfg_above_sigma)
        ? `Enabled (sigma ${data.skip_cfg_above_sigma})`
        : data.skip_cfg_above_sigma === null
          ? "Off"
          : asText(data.skip_cfg_above_sigma)
      : undefined;

  let transparentVal: string | boolean | undefined;
  if (typeof data.tag_hint_transparent_background === "boolean") {
    transparentVal = data.tag_hint_transparent_background;
  } else if (isV5Model && prompt.toLowerCase().includes("transparent background")) {
    transparentVal = "Yes (prompt tag)";
  }

  const cleanTitle = ctx.title?.trim();
  const titleField = cleanTitle && cleanTitle !== "AI generated image" ? cleanTitle : undefined;
  const size = data.width && data.height ? `${asText(data.width)}×${asText(data.height)}` : "";

  const isInfill =
    (rawRequestType ?? "").toLowerCase().includes("infill") ||
    "inpaintImg2ImgStrength" in data ||
    "mask" in data;
  const img2imgObj = isRecord(data.img2img) ? data.img2img : null;
  const isImg2Img =
    (rawRequestType ?? "").toLowerCase().includes("img2img") ||
    img2imgObj != null ||
    data.strength != null ||
    "image" in data;

  if (
    isInfill ||
    isImg2Img ||
    data.noise != null ||
    data.extra_noise_seed != null ||
    data.add_original_image != null ||
    data.controlnet_strength != null
  ) {
    for (const k of [
      "strength",
      "noise",
      "img2img",
      "inpaintImg2ImgStrength",
      "add_original_image",
      "extra_noise_seed",
      "controlnet_strength",
      "image",
      "mask",
    ]) {
      used.add(k);
    }
    const inpaintStrength = isInfill ? (img2imgObj?.strength ?? data.inpaintImg2ImgStrength) : undefined;
    const imgStrength = !isInfill ? (img2imgObj?.strength ?? data.strength) : undefined;
    const imgNoise = img2imgObj?.noise ?? data.noise;
    const extraSeed = img2imgObj?.extra_noise_seed ?? data.extra_noise_seed;
    const cnStrength =
      typeof data.controlnet_strength === "number" && data.controlnet_strength !== 1
        ? data.controlnet_strength
        : typeof data.controlnet_strength === "string"
          ? data.controlnet_strength
          : undefined;
    const img2imgFields = fields([
      field("Strength", imgStrength),
      field("Noise", imgNoise),
      field("Inpaint strength", inpaintStrength),
      field("Color correct", img2imgObj?.color_correct),
      field("Extra noise seed", extraSeed),
      field("Add original image", data.add_original_image),
      field("ControlNet strength", cnStrength),
      field("Input image", looksLikeBase64Payload(data.image) ? `embedded (${summarizeBase64(data.image)})` : undefined),
      field("Inpaint mask", looksLikeBase64Payload(data.mask) ? `embedded (${summarizeBase64(data.mask)})` : undefined),
    ]);
    if (img2imgFields.length) {
      groups.push({ title: "Img2Img / Inpaint", fields: img2imgFields, defaultOpen: true });
    }
  }

  if (isDirectorTool || (rawRequestType ?? "").toLowerCase().includes("augment")) {
    for (const k of ["req_type", "defry"]) used.add(k);
    const dirFields = fields([
      field("Tool", DIRECTOR_TOOL_LABELS[reqTool] ?? (data.req_type || undefined)),
      field("Mood", emotionMood),
      field("Defry", data.defry),
    ]);
    if (dirFields.length) {
      groups.push({ title: "Director Tool", fields: dirFields, defaultOpen: true });
    }
  }

  const vibeGroup = parseVibeTransferGroup(data, used);
  if (vibeGroup) groups.push(vibeGroup);

  const preciseGroup = parsePreciseReferenceGroup(data, used);
  if (preciseGroup) groups.push(preciseGroup);

  for (const k of [
    "prefer_brownian",
    "deliberate_euler_ancestral_bug",
    "legacy",
    "legacy_v3_extend",
    "n_samples",
    "dynamic_thresholding_percentile",
    "dynamic_thresholding_mimic_scale",
    "cfg_type",
    "smea_version",
  ]) {
    used.add(k);
  }
  const advancedFields = fields([
    field("Prefer Brownian", data.prefer_brownian),
    field("Deliberate Euler a bug", data.deliberate_euler_ancestral_bug),
    field("Legacy mode", data.legacy),
    field("Legacy V3 extend", data.legacy_v3_extend),
    field("Samples", typeof data.n_samples === "number" && data.n_samples > 1 ? data.n_samples : undefined),
    field("Dynamic threshold percentile", data.dynamic_thresholding_percentile),
    field("Mimic scale", data.dynamic_thresholding_mimic_scale),
    field("CFG mode", data.cfg_type),
    field("SMEA version", data.smea_version),
  ]);
  if (advancedFields.length) {
    groups.push({ title: "Sampling & advanced", fields: advancedFields, defaultOpen: false });
  }

  used.add("signed_hash");
  used.add("reference_information");
  const signatureFields = fields([
    field("Signed hash", data.signed_hash),
    field("Reference info", data.reference_information),
  ]);
  if (signatureFields.length) {
    groups.push({ title: "Signature", fields: signatureFields, defaultOpen: false });
  }

  const otherFields = Object.entries(data)
    .filter(([k]) => !used.has(k))
    .map(([k, v]) => field(formatLabel(k), formatRestValue(v)))
    .filter((f): f is GenField => !!f);
  if (otherFields.length) {
    groups.push({ title: "Other NovelAI parameters", fields: otherFields, defaultOpen: false });
  }

  const primary = fields([
    field("Model", resolved.id),
    field("Model name", resolved.name && resolved.name !== resolved.id ? resolved.name : undefined),
    field("Model hash", resolved.hash),
    field(
      "Model variant",
      resolved.variant && !resolved.name?.includes(resolved.variant) ? resolved.variant : undefined,
    ),
    field("Effort", resolved.effort),
    field("Size", size),
    field("Seed", data.seed),
    field("Steps", data.steps),
    field("Guidance", data.scale),
    field("CFG rescale", data.cfg_rescale),
    field("Sampler", data.sampler),
    field("Noise schedule", data.noise_schedule),
    field("Variety+", varietyVal),
    field("SMEA", data.sm),
    field("SMEA dyn", data.sm_dyn),
    field("Auto SMEA", data.autoSmea),
    field("Dynamic thresholding", data.dynamic_thresholding),
    field("Uncond scale", uncondDisplay),
    field("Quality toggle", decodeQualityPreset(data)),
    field("UC preset", decodeUcPreset(data, resolved.id)),
    field("Character coords", useCoordsRaw),
    field("Character order", useOrder),
    field("Legacy UC", legacyUc),
    field("Transparent background", transparentVal),
    field("Straight alpha", data.straight_alpha),
    field("Request type", rawRequestType),
    field("Params version", data.params_version ?? data.version),
    field("Source tag", effSource && effSource !== resolved.id ? effSource : undefined),
    field("Title", titleField),
    field("Generation time", ctx.generationTime),
    field("Artist", ctx.artist),
    field("Copyright", ctx.copyright),
  ]);

  return {
    source: "novelai",
    label: "NovelAI",
    stealth: false,
    prompt,
    negative: negativePrompt,
    fields: primary,
    groups,
    notes: data.signed_hash ? ["Signed hash is present. This reader does not verify it."] : [],
  };
}

export function parseNovelAiMinimal(ctx: NovelContext): GenerationView | null {
  const effSource = effectiveSourceFromContext(ctx);
  const swLower = (ctx.software ?? "").trim().toLowerCase();
  const isNai = swLower.includes("novelai") || isKnownNovelAiSource(effSource);
  if (!isNai) return null;

  const hasContent = Boolean(
    effSource || ctx.description?.trim() || ctx.title?.trim() || ctx.generationTime?.trim(),
  );
  if (!hasContent) return null;

  const resolved = resolveNovelAiSource(effSource);
  const cleanTitle = ctx.title?.trim();
  const titleField = cleanTitle && cleanTitle !== "AI generated image" ? cleanTitle : undefined;
  const sourceKey = ctx.source ? "Source" : ctx.description ? "Description" : "Software";

  return {
    source: "novelai",
    label: "NovelAI",
    stealth: false,
    prompt: ctx.description?.trim() ?? "",
    negative: "",
    fields: fields([
      field("Model", resolved.id),
      field("Model name", resolved.name && resolved.name !== resolved.id ? resolved.name : undefined),
      field("Model hash", resolved.hash),
      field("Effort", resolved.effort),
      field("Source tag", effSource && effSource !== resolved.id ? effSource : undefined),
      field("Title", titleField),
      field("Generation time", ctx.generationTime),
      field("Artist", ctx.artist),
      field("Copyright", ctx.copyright),
    ]),
    groups: [],
    notes: ["Parsed from NovelAI PNG chunks (no Comment JSON payload)."],
    sourceKey,
  };
}
