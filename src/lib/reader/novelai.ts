import { asText, formatBytes, isRecord, tryJson } from "./bytes.ts";
import type { GenField, GenGroup, GenItem, GenerationView, TextEntry } from "./types.ts";

export type NovelContext = {
  software?: string;
  source?: string;
  generationTime?: string;
  description?: string;
  title?: string;
  artist?: string;
  copyright?: string;
};

type HashEntry = [id: string, name: string, effort?: "high" | "medium", variant?: string, inpaintId?: string];

const HASH_MODELS: Record<string, HashEntry> = {
  "0ADF9AB7": ["nai-diffusion-5-full", "NovelAI Diffusion V5 Full", "high"],
  "657484A5": ["nai-diffusion-5-full", "NovelAI Diffusion V5 Full", "high", undefined, "nai-diffusion-5-full-inpainting"],
  "81E2A1BD": ["nai-diffusion-5-full", "NovelAI Diffusion V5 Full", "high", "Precise Reference"],
  "70AB5786": ["nai-diffusion-5-full-medium", "NovelAI Diffusion V5 Full (Medium)", "medium"],
  "93F4BD30": ["nai-diffusion-5-full-medium", "NovelAI Diffusion V5 Full (Medium)", "medium", undefined, "nai-diffusion-5-full-medium-inpainting"],
  DB276663: ["nai-diffusion-5-curated", "NovelAI Diffusion V5 Curated"],
  AD5A716B: ["nai-diffusion-5-curated", "NovelAI Diffusion V5 Curated", undefined, "Precise Reference"],
  "4BDE2A90": ["nai-diffusion-4-5-full", "NovelAI Diffusion V4.5 Full"],
  B9F340FD: ["nai-diffusion-4-5-full", "NovelAI Diffusion V4.5 Full"],
  F3D95188: ["nai-diffusion-4-5-full", "NovelAI Diffusion V4.5 Full"],
  "1229B44F": ["nai-diffusion-4-5-full-inpainting", "NovelAI Diffusion V4.5 Full Inpainting", undefined, "Inpainting"],
  C02D4F98: ["nai-diffusion-4-5-curated", "NovelAI Diffusion V4.5 Curated"],
  "5AB81C7C": ["nai-diffusion-4-5-curated", "NovelAI Diffusion V4.5 Curated"],
  B5A2A797: ["nai-diffusion-4-5-curated", "NovelAI Diffusion V4.5 Curated"],
  "5BB76870": ["nai-diffusion-4-5-curated-inpainting", "NovelAI Diffusion V4.5 Curated Inpainting", undefined, "Inpainting"],
  "37442FCA": ["nai-diffusion-4-full", "NovelAI Diffusion V4 Full"],
  "4F49EC75": ["nai-diffusion-4-full", "NovelAI Diffusion V4 Full"],
  CA4B7203: ["nai-diffusion-4-full", "NovelAI Diffusion V4 Full"],
  "79F47848": ["nai-diffusion-4-full", "NovelAI Diffusion V4 Full"],
  F6302A9D: ["nai-diffusion-4-full", "NovelAI Diffusion V4 Full"],
  "7ABFFA2A": ["nai-diffusion-4-curated-preview", "NovelAI Diffusion V4 Curated"],
  C1CCBA86: ["nai-diffusion-4-curated-preview", "NovelAI Diffusion V4 Curated"],
  "770A9E12": ["nai-diffusion-4-curated-preview", "NovelAI Diffusion V4 Curated"],
  B0BDF6C1: ["nai-diffusion-3", "NovelAI Diffusion V3"],
  C1E1DE52: ["nai-diffusion-3", "NovelAI Diffusion V3"],
  "7BCCAA2C": ["nai-diffusion-3", "NovelAI Diffusion V3"],
  "1120E6A9": ["nai-diffusion-3", "NovelAI Diffusion V3"],
  "8BA2AF87": ["nai-diffusion-3-inpainting", "NovelAI Diffusion V3 Inpainting", undefined, "Inpainting"],
  "4BE8C60C": ["nai-diffusion-furry-3", "NovelAI Diffusion Furry V3"],
  C8704949: ["nai-diffusion-furry-3", "NovelAI Diffusion Furry V3"],
  "37C2B166": ["nai-diffusion-furry-3", "NovelAI Diffusion Furry V3"],
  F306816B: ["nai-diffusion-furry-3", "NovelAI Diffusion Furry V3"],
  "9CC2F394": ["nai-diffusion-furry-3", "NovelAI Diffusion Furry V3"],
  "49BFAF6A": ["nai-diffusion-2", "NovelAI Diffusion V2"],
  F1022D28: ["nai-diffusion-2", "NovelAI Diffusion V2"],
  "81274D13": ["nai-diffusion", "NovelAI Diffusion Anime Full (V1)"],
  "3B3287AF": ["nai-diffusion", "NovelAI Diffusion Anime Full (V1)"],
  "1D44365E": ["safe-diffusion", "NovelAI Diffusion Anime Curated (V1)"],
  F4D50568: ["safe-diffusion", "NovelAI Diffusion Anime Curated (V1)"],
  "4CC42576": ["nai-diffusion-furry", "NovelAI Diffusion Furry (V1)"],
  "1D09C008": ["nai-diffusion-furry", "NovelAI Diffusion Furry (V1)"],
  "1D09D794": ["nai-diffusion-furry", "NovelAI Diffusion Furry (V1)"],
  F64BA557: ["nai-diffusion-furry", "NovelAI Diffusion Furry (V1)"],
};

const NAMES: Record<string, string> = Object.fromEntries(Object.values(HASH_MODELS).map(([id, name]) => [id, name]));
const QT_HINTS: Record<number, string> = { 0: "Off", 1: "Standard", 3: "Light" };
const UC_HINTS: Record<number, string> = { 0: "None", 2: "Heavy", 3: "Light", 4: "Human Focus", 5: "Furry Focus" };
const TOOLS: Record<string, string> = { "bg-removal": "Background Removal", lineart: "Line Art", sketch: "Sketch", colorize: "Colorize", emotion: "Emotion", declutter: "Declutter" };
const REF_TYPES: Record<string, string> = { character: "Character", character_mainoutfit: "Character (prefer same outfit)", costume: "Outfit", style: "Style", "character&style": "Character & Style", "character&style_anyoutfit": "Character & Style (any outfit)" };
const SOURCE_PREFIX = /^(?:NovelAI Diffusion|DiffusionModelMetaName\.NAIv4next|Stable Diffusion(?:\s+XL)?)\s+/i;
const AXIS = [0.1, 0.3, 0.5, 0.7, 0.9];
const rnd = (n: number) => Math.round(n * 1000) / 1000;
const fld = (label: string, v: unknown): GenField | null => { const t = asText(v).trim(); return t && t !== "null" && t !== "undefined" ? { label, value: t } : null; };
const clean = (rows: (GenField | null)[]): GenField[] => rows.filter((r): r is GenField => !!r);
const isB64 = (v: unknown): v is string => typeof v === "string" && v.trim().length >= 256 && !/\s/.test(v.trim()) && /^(?:data:image\/[a-z0-9.+-]+;base64,)?[A-Za-z0-9+/_-]+=*$/.test(v.trim());
const b64Size = (v: string) => { const s = (v.includes("base64,") ? v.slice(v.indexOf("base64,") + 7) : v).trim(); const pad = s.endsWith("==") ? 2 : s.endsWith("=") ? 1 : 0; return `~${formatBytes(Math.max(0, Math.floor((s.length * 3) / 4) - pad))}`; };

export function resolveNovelAiSource(source?: string, explicit?: string, requestType?: string) {
  const s = source?.trim() ?? "";
  const infill = (requestType ?? "").toLowerCase().includes("infill");
  const hash = SOURCE_PREFIX.test(s) ? s.match(/([0-9A-Fa-f]{8})$/)?.[1]?.toUpperCase() : undefined;
  const hit = hash ? HASH_MODELS[hash] : undefined;
  if (hit) {
    const [baseId, baseName, effort, variant, inpId] = hit;
    const resolvedId = infill && inpId ? inpId : baseId;
    const id = explicit?.trim() || resolvedId;
    return { id, name: (id !== resolvedId ? NAMES[id] : undefined) ?? baseName, hash, effort, variant: variant ?? (infill && inpId ? "Inpainting" : undefined) };
  }
  const u = s.toUpperCase();
  const med = u.includes("V5") && (u.includes("93F4BD30") || u.includes("70AB5786"));
  const famId = u.includes("V4.5") || u.includes("NAIV4NEXT")
    ? (infill ? "nai-diffusion-4-5-full-inpainting" : "nai-diffusion-4-5-full")
    : u.includes("V5")
      ? (med ? (infill ? "nai-diffusion-5-full-medium-inpainting" : "nai-diffusion-5-full-medium") : (infill ? "nai-diffusion-5-full-inpainting" : "nai-diffusion-5-full"))
      : u.includes("V4") ? (infill ? "nai-diffusion-4-full-inpainting" : "nai-diffusion-4-full") : undefined;
  const id = explicit?.trim() || famId;
  const effort = u.includes("V5") ? (med ? "medium" : "high") : id?.startsWith("nai-diffusion-5-full") ? (id.includes("-medium") ? "medium" : "high") : undefined;
  return { id, name: (id ? NAMES[id] : undefined) ?? (u.includes("V5") ? "NovelAI Diffusion V5" : u.includes("V4.5") || u.includes("NAIV4NEXT") ? "NovelAI Diffusion V4.5" : u.includes("V4") ? "NovelAI Diffusion V4" : undefined), hash, effort, variant: infill && id?.includes("inpainting") ? "Inpainting" : undefined };
}

function fmtCenter(c: unknown, useCoords?: boolean): string {
  if (!isRecord(c) || typeof c.x !== "number" || typeof c.y !== "number") return useCoords === false ? "AI's choice" : "";
  const [x, y] = [rnd(c.x), rnd(c.y)];
  const col = AXIS.findIndex((v) => Math.abs(x - v) <= 0.02);
  const row = AXIS.findIndex((v) => Math.abs(y - v) <= 0.02);
  const txt = col >= 0 && row >= 0 ? `${"ABCDE"[col]}${row + 1} (${x}, ${y})` : `${x}, ${y}`;
  return useCoords === false ? `AI's choice · ${txt}` : txt;
}

function captionData(val: unknown, useCoords?: boolean) {
  if (!isRecord(val)) return { base: "", list: [] as { cap: string; detail: string }[] };
  const cap = isRecord(val.caption) ? val.caption : val;
  const chars = Array.isArray(cap.char_captions) ? cap.char_captions.filter(isRecord) : [];
  return {
    base: asText(cap.base_caption),
    list: chars.map((c) => ({
      cap: asText(c.char_caption).trim(),
      detail: (Array.isArray(c.centers) ? c.centers.map((pt) => fmtCenter(pt, useCoords)).filter(Boolean).join(" · ") : "") || (useCoords === false ? "AI's choice" : ""),
    })),
  };
}

function refGroups(data: Record<string, unknown>, used: Set<string>): GenGroup[] {
  const out: GenGroup[] = [];
  for (const k of ["reference_strength_multiple", "reference_information_extracted_multiple", "reference_image_multiple", "normalize_reference_strength_multiple", "reference_strength", "reference_information_extracted", "reference_image"]) {
    if (k in data) used.add(k);
  }
  const sM = Array.isArray(data.reference_strength_multiple) ? data.reference_strength_multiple : null;
  const iM = Array.isArray(data.reference_information_extracted_multiple) ? data.reference_information_extracted_multiple : null;
  const rM = Array.isArray(data.reference_image_multiple) ? data.reference_image_multiple : null;
  const vCount = sM || iM || rM ? Math.max(sM?.length ?? 0, iM?.length ?? 0, rM?.length ?? 0) : data.reference_strength != null || data.reference_information_extracted != null || data.reference_image != null ? 1 : 0;
  if (vCount > 0 || data.normalize_reference_strength_multiple != null) {
    const items: GenItem[] = Array.from({ length: vCount }, (_, i) => {
      const s = sM ? sM[i] : data.reference_strength;
      const inf = iM ? iM[i] : data.reference_information_extracted;
      const img = rM ? rM[i] : data.reference_image;
      const detail = [typeof s === "number" ? `strength ${rnd(s)}` : "", typeof inf === "number" ? `info extracted ${rnd(inf)}` : "", typeof img === "string" && img ? "embedded image/token" : ""].filter(Boolean).join(" · ") || undefined;
      return { title: `Vibe ${i + 1}`, detail };
    });
    const f = clean([fld("Count", vCount || undefined), fld("Normalize strengths", data.normalize_reference_strength_multiple)]);
    out.push({ title: "Vibe Transfer", fields: f.length ? f : undefined, items: items.length ? items : undefined, defaultOpen: true });
  }
  const nested = isRecord(data.director_reference) ? data.director_reference : null;
  if (nested) used.add("director_reference");
  const take = (k: string) => (k in data ? (used.add(k), data[k]) : nested?.[k]);
  const [descs, strs, secs, infos, imgs] = [take("director_reference_descriptions"), take("director_reference_strength_values") ?? take("director_reference_strengths"), take("director_reference_secondary_strength_values") ?? take("director_reference_secondary_strengths"), take("director_reference_information_extracted"), take("director_reference_images")].map((x) => (Array.isArray(x) ? x : []));
  const dCount = Math.max(descs.length, strs.length, secs.length, infos.length, imgs.length);
  if (dCount > 0) {
    const items: GenItem[] = Array.from({ length: dCount }, (_, i) => {
      const d = descs[i];
      const rawT = typeof d === "string" ? d : isRecord(d) ? asText((isRecord(d.caption) ? d.caption : d).base_caption) : "";
      const typeLabel = REF_TYPES[rawT.trim().toLowerCase()] ?? (rawT.trim() || "Reference");
      const [s, sec, inf] = [strs[i], secs[i], infos[i]];
      const detail = [typeof s === "number" ? `strength ${rnd(s)}` : "", typeof sec === "number" ? `fidelity ${rnd(Math.max(0, Math.min(1, 1 - sec)))} (secondary ${rnd(sec)})` : "", typeof inf === "number" ? `info ${rnd(inf)}` : ""].filter(Boolean).join(" · ") || undefined;
      return { title: `Reference ${i + 1} · ${typeLabel}`, detail };
    });
    const f = clean([fld("Reference images", imgs.length ? `${imgs.length} embedded` : undefined)]);
    out.push({ title: "Precise Reference", fields: f.length ? f : undefined, items, defaultOpen: true });
  }
  return out;
}

export function extractNovelAiRawComments(entries: TextEntry[], stealth: string | null): { source: "file" | "stealth"; raw: string }[] {
  const out: { source: "file" | "stealth"; raw: string }[] = [];
  for (const e of entries) if ((e.key === "Comment" || e.key === "Description") && e.value.trim().startsWith("{")) out.push({ source: "file", raw: e.value });
  if (stealth?.trim().startsWith("{")) out.push({ source: "stealth", raw: stealth });
  return out;
}

export function parseNovelAi(data: Record<string, unknown>, key: string, ctx: NovelContext = {}): GenerationView | null {
  if ("sui_image_params" in data) return null;
  const sw = asText(data.Software || ctx.software).toLowerCase();
  const srcRaw = asText(data.Source || ctx.source);
  if ((sw.includes("novelai") || srcRaw.toLowerCase().includes("novelai") || SOURCE_PREFIX.test(srcRaw)) && data.Comment != null && !("uc" in data) && !("v4_prompt" in data) && !("actual_prompts" in data)) {
    const inner = isRecord(data.Comment) ? data.Comment : tryJson(asText(data.Comment));
    if (isRecord(inner)) return parseNovelAi(inner, "Comment", { software: asText(data.Software) || ctx.software, source: asText(data.Source) || ctx.source, generationTime: asText(data["Generation time"]) || ctx.generationTime, description: asText(data.Description) || ctx.description, title: asText(data.Title) || ctx.title, artist: asText(data.Artist) || ctx.artist, copyright: asText(data.Copyright) || ctx.copyright });
  }
  const effSrc = ctx.source?.trim() || (ctx.software && SOURCE_PREFIX.test(ctx.software.trim()) ? ctx.software.trim() : undefined);
  const reqTool = typeof data.req_type === "string" ? data.req_type.trim().toLowerCase() : "";
  const isTool = reqTool in TOOLS;
  const hinted = (ctx.software ?? "").toLowerCase().includes("novel") || (effSrc ?? "").toLowerCase().includes("novel") || (effSrc ? SOURCE_PREFIX.test(effSrc) : false) || key === "Comment" || key === "Description" || key === "stealth" || ["signed_hash", "v4_prompt", "actual_prompts", "params_version", "tag_hint_qt", "tag_hint_uc_preset", "director_reference_descriptions", "director_reference", "reference_strength_multiple"].some((k) => k in data);
  const looks = ("uc" in data && ["sampler", "noise_schedule", "steps", "scale", "seed"].some((k) => k in data)) || "v4_prompt" in data || "actual_prompts" in data || isTool || (("request_type" in data || "signed_hash" in data) && ["steps", "seed", "prompt", "signed_hash", "width"].some((k) => k in data));
  if (!hinted || !looks) return null;

  const used = new Set(["prompt", "uc", "negative_prompt", "v4_prompt", "v4_negative_prompt", "characterPrompts", "actual_prompts", "model", "width", "height", "seed", "steps", "scale", "cfg_rescale", "sampler", "noise_schedule", "sm", "sm_dyn", "autoSmea", "dynamic_thresholding", "uncond_scale", "skip_cfg_above_sigma", "tag_hint_qt", "qualityPresetId", "qualityToggle", "quality_toggle", "tag_hint_uc_preset", "ucPresetId", "ucPreset", "use_coords", "legacy_uc", "tag_hint_transparent_background", "straight_alpha", "request_type", "params_version", "version", "signed_hash", "reference_information"]);
  const v4p = isRecord(data.v4_prompt) ? data.v4_prompt : null;
  const v4n = isRecord(data.v4_negative_prompt) ? data.v4_negative_prompt : null;
  const useCoords = typeof v4p?.use_coords === "boolean" ? v4p.use_coords : typeof data.use_coords === "boolean" ? data.use_coords : undefined;
  const pos = captionData(data.v4_prompt, useCoords);
  const neg = captionData(data.v4_negative_prompt, useCoords);
  const flatPrompt = asText(data.prompt);
  let prompt = pos.base || flatPrompt || ctx.description || "";
  const negative = neg.base || asText(data.uc) || asText(data.negative_prompt);
  let mood: string | undefined;
  if (reqTool === "emotion" && prompt.includes(";;")) {
    const cut = prompt.indexOf(";;");
    mood = prompt.slice(0, cut).trim();
    prompt = prompt.slice(cut + 2).trim();
  }

  const groups: GenGroup[] = [];
  if (pos.list.length || neg.list.length) {
    const items = pos.list.map((p, i) => ({ title: p.cap || "Character", detail: p.detail || neg.list[i]?.detail || undefined, body: neg.list[i]?.cap ? `Negative: ${neg.list[i]!.cap}` : undefined }));
    if (items.length) groups.push({ title: "Characters", items, defaultOpen: true });
    if (neg.list.length > pos.list.length) groups.push({ title: "Negative characters", items: neg.list.slice(pos.list.length).map((n) => ({ title: n.cap || "Character", detail: n.detail || undefined })), defaultOpen: false });
  } else if (Array.isArray(data.characterPrompts) && data.characterPrompts.length) {
    const items = data.characterPrompts.filter(isRecord).map((c) => ({ title: asText(c.prompt).trim() || "Character", detail: [fmtCenter(c.center, useCoords), c.enabled === false ? "disabled" : ""].filter(Boolean).join(" · ") || undefined, body: asText(c.uc).trim() ? `Negative: ${asText(c.uc).trim()}` : undefined }));
    if (items.length) groups.push({ title: "Characters", items, defaultOpen: true });
  }
  if (pos.base && flatPrompt && pos.base !== flatPrompt) groups.push({ title: "V4 base caption", text: pos.base, defaultOpen: false });
  if (isRecord(data.actual_prompts)) {
    const aPos = captionData(data.actual_prompts.prompt, useCoords);
    const aNeg = captionData(data.actual_prompts.negative_prompt ?? data.actual_prompts.uc, useCoords);
    if ((aPos.base && aPos.base !== prompt) || (aNeg.base && aNeg.base !== negative)) {
      groups.push({ title: "Actual prompts", fields: clean([fld("Prompt", aPos.base), fld("Negative prompt", aNeg.base)]), defaultOpen: false });
    }
  }

  const reqType = asText(data.request_type).trim() || undefined;
  const mod = resolveNovelAiSource(effSrc, asText(data.model).trim() || undefined, reqType);
  const isV5 = Boolean(mod.id?.startsWith("nai-diffusion-5-")) || (effSrc ?? "").toUpperCase().includes("V5");
  const isInfill = (reqType ?? "").toLowerCase().includes("infill") || "inpaintImg2ImgStrength" in data || "mask" in data;
  const i2i = isRecord(data.img2img) ? data.img2img : null;
  if (isInfill || i2i || (reqType ?? "").toLowerCase().includes("img2img") || data.strength != null || data.noise != null || data.extra_noise_seed != null || data.add_original_image != null || "image" in data || data.controlnet_strength != null) {
    ["strength", "noise", "img2img", "inpaintImg2ImgStrength", "add_original_image", "extra_noise_seed", "controlnet_strength", "image", "mask"].forEach((k) => used.add(k));
    const f = clean([fld("Request type", reqType), fld("Strength", isInfill ? undefined : (i2i?.strength ?? data.strength)), fld("Noise", i2i?.noise ?? data.noise), fld("Inpaint strength", isInfill ? (i2i?.strength ?? data.inpaintImg2ImgStrength) : undefined), fld("Color correct", i2i?.color_correct), fld("Extra noise seed", i2i?.extra_noise_seed ?? data.extra_noise_seed), fld("Add original image", data.add_original_image), fld("ControlNet strength", data.controlnet_strength !== 1 ? data.controlnet_strength : undefined), fld("Input image", isB64(data.image) ? `embedded (${b64Size(data.image)})` : undefined), fld("Inpaint mask", isB64(data.mask) ? `embedded (${b64Size(data.mask)})` : undefined)]);
    if (f.length) groups.push({ title: "Img2Img / Inpaint", fields: f, defaultOpen: true });
  }
  if (isTool || (reqType ?? "").toLowerCase().includes("augment")) {
    used.add("req_type");
    used.add("defry");
    const f = clean([fld("Tool", TOOLS[reqTool] ?? data.req_type), fld("Mood", mood), fld("Defry", data.defry)]);
    if (f.length) groups.push({ title: "Director Tool", fields: f, defaultOpen: true });
  }
  groups.push(...refGroups(data, used));

  const advKeys = ["prefer_brownian", "deliberate_euler_ancestral_bug", "legacy", "legacy_v3_extend", "n_samples", "dynamic_thresholding_percentile", "dynamic_thresholding_mimic_scale", "cfg_type", "smea_version"];
  advKeys.forEach((k) => used.add(k));
  const adv = clean([fld("Prefer Brownian", data.prefer_brownian), fld("Deliberate Euler a bug", data.deliberate_euler_ancestral_bug), fld("Legacy mode", data.legacy), fld("Legacy V3 extend", data.legacy_v3_extend), fld("Samples", typeof data.n_samples === "number" && data.n_samples > 1 ? data.n_samples : undefined), fld("Dynamic threshold percentile", data.dynamic_thresholding_percentile), fld("Mimic scale", data.dynamic_thresholding_mimic_scale), fld("CFG mode", data.cfg_type), fld("SMEA version", data.smea_version)]);
  if (adv.length) groups.push({ title: "Sampling & advanced", fields: adv, defaultOpen: false });

  const sig = clean([fld("Signed hash", data.signed_hash), fld("Reference info", data.reference_information)]);
  if (sig.length) groups.push({ title: "Signature", fields: sig, defaultOpen: false });
  const rest = Object.entries(data).filter(([k]) => !used.has(k)).map(([k, v]) => fld(k.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase()), isB64(v) ? `[base64 data, ${b64Size(v)}]` : v)).filter((x): x is GenField => !!x);
  if (rest.length) groups.push({ title: "Other NovelAI parameters", fields: rest, defaultOpen: false });

  const qt = typeof data.tag_hint_qt === "number" ? (QT_HINTS[data.tag_hint_qt] ?? String(data.tag_hint_qt)) : typeof data.qualityPresetId === "string" ? data.qualityPresetId : data.qualityToggle ?? data.quality_toggle;
  const ucP = typeof data.tag_hint_uc_preset === "number" ? (UC_HINTS[data.tag_hint_uc_preset] ?? `Legacy (${data.tag_hint_uc_preset})`) : typeof data.ucPresetId === "string" ? data.ucPresetId : typeof data.ucPreset === "number" ? (({ 0: "Heavy", 1: "Light", 2: mod.id === "nai-diffusion-3" || mod.id === "nai-diffusion-4-curated-preview" ? "Human Focus" : "None", 3: "None" } as Record<number, string>)[data.ucPreset] ?? `Preset ${data.ucPreset}`) : undefined;
  const variety = "skip_cfg_above_sigma" in data ? (typeof data.skip_cfg_above_sigma === "number" ? `Enabled (sigma ${data.skip_cfg_above_sigma})` : data.skip_cfg_above_sigma === null ? "Off" : data.skip_cfg_above_sigma) : undefined;
  return {
    source: "novelai", label: "NovelAI", stealth: false, prompt, negative,
    fields: clean([
      fld("Model", mod.id), fld("Model name", mod.name && mod.name !== mod.id ? mod.name : undefined), fld("Model hash", mod.hash), fld("Model variant", mod.variant && !mod.name?.includes(mod.variant) ? mod.variant : undefined), fld("Effort", mod.effort),
      fld("Size", data.width && data.height ? `${asText(data.width)}×${asText(data.height)}` : ""), fld("Seed", data.seed), fld("Steps", data.steps), fld("Guidance", data.scale), fld("CFG rescale", data.cfg_rescale), fld("Sampler", data.sampler), fld("Noise schedule", data.noise_schedule),
      fld("Variety+", variety), fld("SMEA", data.sm), fld("SMEA dyn", data.sm_dyn), fld("Auto SMEA", data.autoSmea), fld("Dynamic thresholding", data.dynamic_thresholding), fld("Uncond scale", data.uncond_scale === 0 && isV5 ? "0 (unused on V5)" : data.uncond_scale),
      fld("Quality toggle", qt), fld("UC preset", ucP), fld("Character coords", useCoords), fld("Character order", typeof v4p?.use_order === "boolean" ? v4p.use_order : undefined), fld("Legacy UC", typeof v4p?.legacy_uc === "boolean" ? v4p.legacy_uc : typeof v4n?.legacy_uc === "boolean" ? v4n.legacy_uc : typeof data.legacy_uc === "boolean" ? data.legacy_uc : undefined),
      fld("Transparent background", typeof data.tag_hint_transparent_background === "boolean" ? data.tag_hint_transparent_background : isV5 && prompt.toLowerCase().includes("transparent background") ? "Yes (prompt tag)" : undefined),
      fld("Straight alpha", data.straight_alpha), fld("Request type", reqType), fld("Params version", data.params_version ?? data.version),
      fld("Source tag", effSrc && effSrc !== mod.id ? effSrc : undefined), fld("Title", ctx.title?.trim() && ctx.title.trim() !== "AI generated image" ? ctx.title.trim() : undefined), fld("Generation time", ctx.generationTime), fld("Artist", ctx.artist), fld("Copyright", ctx.copyright),
    ]),
    groups,
    notes: data.signed_hash ? ["Signed hash is present. This reader does not verify it."] : [],
  };
}

export function parseNovelAiMinimal(ctx: NovelContext): GenerationView | null {
  const effSrc = ctx.source?.trim() || (ctx.software && SOURCE_PREFIX.test(ctx.software.trim()) ? ctx.software.trim() : undefined);
  if (!(ctx.software ?? "").toLowerCase().includes("novelai") && !effSrc) return null;
  if (!effSrc && !ctx.description?.trim() && !ctx.title?.trim() && !ctx.generationTime?.trim()) return null;
  const mod = resolveNovelAiSource(effSrc);
  return {
    source: "novelai", label: "NovelAI", stealth: false, prompt: ctx.description?.trim() ?? "", negative: "",
    fields: clean([fld("Model", mod.id), fld("Model name", mod.name && mod.name !== mod.id ? mod.name : undefined), fld("Model hash", mod.hash), fld("Effort", mod.effort), fld("Source tag", effSrc && effSrc !== mod.id ? effSrc : undefined), fld("Title", ctx.title?.trim() && ctx.title.trim() !== "AI generated image" ? ctx.title.trim() : undefined), fld("Generation time", ctx.generationTime), fld("Artist", ctx.artist), fld("Copyright", ctx.copyright)]),
    groups: [], notes: ["Parsed from NovelAI PNG chunks (no Comment JSON payload)."],
    sourceKey: ctx.source ? "Source" : ctx.description ? "Description" : "Software",
  };
}
