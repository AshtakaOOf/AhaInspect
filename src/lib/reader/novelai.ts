import { asText, isRecord, tryJson } from "./bytes.ts";
import type { GenField, GenGroup, GenerationView } from "./types.ts";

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

const KNOWN_DIRECTOR_TOOLS = new Set(["bg-removal", "lineart", "sketch", "colorize", "emotion", "declutter"]);

function field(label: string, value: unknown): GenField | null {
  const text = asText(value).trim();
  if (!text || text === "null" || text === "undefined") return null;
  return { label, value: text };
}

function fields(rows: (GenField | null)[]): GenField[] {
  return rows.filter((row): row is GenField => !!row);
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

function captionBlock(value: unknown): { base: string; items: { title: string; detail?: string }[] } {
  if (!isRecord(value)) return { base: "", items: [] };
  const caption = isRecord(value.caption) ? value.caption : value;
  const base = asText(caption.base_caption);
  const items = Array.isArray(caption.char_captions)
    ? caption.char_captions.filter(isRecord).map((char) => {
        const centers = Array.isArray(char.centers)
          ? char.centers
              .filter(isRecord)
              .map((center) => `${asText(center.x)}, ${asText(center.y)}`)
              .join(" · ")
          : "";
        return { title: asText(char.char_caption) || "Character", detail: centers || undefined };
      })
    : [];
  return { base, items };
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
  const isDirectorTool = KNOWN_DIRECTOR_TOOLS.has(reqTool);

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

  const positive = captionBlock(data.v4_prompt);
  const negative = captionBlock(data.v4_negative_prompt);
  const prompt = asText(data.prompt) || positive.base || ctx.description || "";
  const groups: GenGroup[] = [];
  if (positive.items.length) groups.push({ title: "Characters", items: positive.items, defaultOpen: true });
  if (negative.items.length) groups.push({ title: "Negative characters", items: negative.items, defaultOpen: false });
  if (positive.base && asText(data.prompt) && positive.base !== asText(data.prompt)) {
    groups.push({ title: "V4 base caption", text: positive.base, defaultOpen: false });
  }
  const size = data.width && data.height ? `${asText(data.width)}×${asText(data.height)}` : "";
  const signature = fields([field("Signed hash", data.signed_hash), field("Reference", data.reference_information)]);
  if (signature.length) groups.push({ title: "Signature", fields: signature, defaultOpen: false });

  const rawRequestType = asText(data.request_type).trim() || undefined;
  const resolved = resolveNovelAiSource(effSource, asText(data.model).trim() || undefined, rawRequestType);

  return {
    source: "novelai",
    label: "NovelAI",
    stealth: false,
    prompt,
    negative: asText(data.uc) || negative.base,
    fields: fields([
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
      field("SMEA", data.sm),
      field("SMEA dyn", data.sm_dyn),
      field("Uncond scale", data.uncond_scale),
      field("Skip CFG sigma", data.skip_cfg_above_sigma),
      field("Quality toggle", data.qualityToggle),
      field("Source tag", effSource && effSource !== resolved.id ? effSource : undefined),
      field("Generation time", ctx.generationTime),
    ]),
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
