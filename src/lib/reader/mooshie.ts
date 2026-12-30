import { asText, isRecord, tryJson } from "./bytes.ts";
import type { GenField, GenGroup, GenItem, GenerationView, MooshieMarkerInfo } from "./types.ts";

function field(label: string, value: unknown): GenField | null {
  const text = asText(value).trim();
  if (!text || text === "null" || text === "undefined") return null;
  return { label, value: text };
}

function cleanFields(rows: (GenField | null)[]): GenField[] {
  return rows.filter((row): row is GenField => !!row);
}

function formatLabel(key: string): string {
  return key
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/^./, (c) => c.toUpperCase());
}

const UC_PRESET_LABELS: Record<string, string> = {
  "0": "Heavy (0)",
  "1": "Light (1)",
  "2": "Human Focus (2)",
  "3": "None (3)",
  "4": "Furry Focus (4)",
};

const QUALITY_PRESET_LABELS: Record<string, string> = {
  "0": "Standard (0)",
  "1": "Light (1)",
};

const VIDEO_ENGINE_LABELS: Record<string, string> = {
  ltx25: "LTX-2.5",
  wan22: "Wan 2.2",
  pan2: "PAN 2",
  h3: "H3",
};

const RECOVERED_LABELS: Record<string, string> = {
  watermark: "TrustMark watermark",
  fingerprint: "Perceptual fingerprint",
  watermark_foreign: "TrustMark watermark (foreign gallery)",
};

const ORIGIN_LABELS: Record<string, string> = {
  ui: "UI",
  mcp: "MCP",
};

export function parseMooshieMarker(raw: string): MooshieMarkerInfo | null {
  const parsed = tryJson(raw);
  if (!isRecord(parsed)) return null;
  const software = asText(parsed.software).trim();
  if (software.toLowerCase() !== "mooshieui") return null;
  const str = (key: string): string | undefined => {
    const v = asText(parsed[key]).trim();
    return v || undefined;
  };
  return {
    software: "MooshieUI",
    version: str("version"),
    backend: str("backend"),
    model: str("model"),
    generated: str("generated"),
    source: str("source"),
  };
}

export function isMooshiePayload(data: Record<string, unknown>): boolean {
  if (!isRecord(data.sui_image_params)) return false;
  if (isRecord(data.mooshie_extra)) return true;
  if (data.sui_image_params.mooshie_version != null) return true;
  if (isRecord(data.mooshie_scene) || isRecord(data.mooshie_comfy_partner)) return true;
  if (isRecord(data.sui_extra_data) && asText(data.sui_extra_data.software).toLowerCase() === "mooshieui") {
    return true;
  }
  return false;
}

const LORA_ENTRY_RE = /^(.*?)(?::([-+]?(?:\d+\.?\d*|\.\d+)))?(?::([-+]?(?:\d+\.?\d*|\.\d+)))?$/;

function formatWeightDetail(model: number | null, clip: number | null): string | undefined {
  if (model === null) return undefined;
  if (clip !== null && clip !== model) return `model ${model} · clip ${clip}`;
  return `weight ${model}`;
}

export function parseMooshieLoras(
  loras: unknown,
  weights?: unknown,
  tencWeights?: unknown,
): GenItem[] {
  if (loras == null || loras === "") return [];
  const weightList = Array.isArray(weights) ? weights : [];
  const tencList = Array.isArray(tencWeights) ? tencWeights : [];

  let arr: unknown[] | null = Array.isArray(loras) ? loras : null;
  if (!arr && typeof loras === "string" && loras.trim().startsWith("[")) {
    const parsed = tryJson(loras.trim());
    if (Array.isArray(parsed)) arr = parsed;
  }

  if (arr) {
    const out: GenItem[] = [];
    for (let i = 0; i < arr.length; i++) {
      const item = arr[i];
      if (typeof item === "string") {
        const name = item.trim();
        if (!name) continue;
        const mw = Number(weightList[i]);
        const cw = Number(tencList[i]);
        const model = weightList[i] != null && Number.isFinite(mw) ? mw : null;
        const clip = tencList[i] != null && Number.isFinite(cw) ? cw : null;
        out.push({ title: name, detail: formatWeightDetail(model, clip) });
      } else if (isRecord(item)) {
        const name = asText(item.name ?? item.lora ?? item.model ?? item.title).trim();
        if (!name) continue;
        const rawM = item.strength_model ?? item.weight ?? item.strength ?? item.model ?? weightList[i];
        const rawC = item.strength_clip ?? item.clip ?? tencList[i];
        const mNum = rawM != null ? Number(rawM) : NaN;
        const cNum = rawC != null ? Number(rawC) : NaN;
        const model = Number.isFinite(mNum) ? mNum : null;
        const clip = Number.isFinite(cNum) ? cNum : null;
        out.push({ title: name, detail: formatWeightDetail(model, clip) });
      }
    }
    return out;
  }

  if (typeof loras === "string") {
    const out: GenItem[] = [];
    for (const raw of loras.split(/,(?![^<]*>)/)) {
      let entry = raw.trim();
      if (!entry) continue;
      const tag = entry.match(/^<lora:(.*)>$/i);
      if (tag?.[1]) entry = tag[1].trim();
      const match = entry.match(LORA_ENTRY_RE);
      const name = (match?.[1] ?? entry).trim();
      if (!name) continue;
      const mNum = match?.[2] !== undefined ? Number(match[2]) : NaN;
      const cNum = match?.[3] !== undefined ? Number(match[3]) : NaN;
      const model = Number.isFinite(mNum) ? mNum : null;
      const clip = Number.isFinite(cNum) ? cNum : null;
      out.push({ title: name, detail: formatWeightDetail(model, clip) });
    }
    return out;
  }
  return [];
}

function parseSegmentSpec(spec: string): { target: string; creativity: number; threshold: number } | null {
  const cleaned = spec.replace(/\/\/.*$/, "").trim();
  const parts = cleaned.split(",").map((p) => p.trim());
  const nums: number[] = [];
  while (parts.length > 1 && nums.length < 2) {
    const last = parts[parts.length - 1] ?? "";
    if (!/^\d*\.?\d+$/.test(last)) break;
    nums.unshift(parseFloat(last));
    parts.pop();
  }
  const target = parts.join(",").trim();
  if (!target) return null;
  const isYolo = target.toLowerCase().startsWith("yolo-");
  const creativity = nums.length >= 1 ? (nums[0] ?? 0.6) : 0.6;
  const threshold = nums.length >= 2 ? (nums[1] ?? 0.1) : isYolo ? 0.25 : 0.1;
  if (!Number.isFinite(creativity) || creativity < 0 || creativity > 1) return null;
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) return null;
  return { target, creativity, threshold };
}

export function parseDetailSegments(prompt: string): GenItem[] {
  if (!prompt || !prompt.toLowerCase().includes("<segment:")) return [];
  const openRe = /(?<!\\)<segment:([^>]+)>/gi;
  const opens: { start: number; end: number; spec: string }[] = [];
  let m: RegExpExecArray | null;
  while ((m = openRe.exec(prompt)) !== null) {
    opens.push({ start: m.index, end: m.index + m[0].length, spec: m[1] ?? "" });
  }
  const items: GenItem[] = [];
  for (let i = 0; i < opens.length; i++) {
    const open = opens[i]!;
    const parsed = parseSegmentSpec(open.spec);
    if (!parsed) continue;
    const nextOpen = opens[i + 1]?.start ?? prompt.length;
    const slice = prompt.slice(open.end, nextOpen);
    const closeIdx = slice.toLowerCase().indexOf("</segment>");
    const body = (closeIdx >= 0 ? slice.slice(0, closeIdx) : slice).trim();
    items.push({
      title: parsed.target,
      detail: `creativity ${parsed.creativity} · threshold ${parsed.threshold}`,
      body: body || undefined,
    });
  }
  return items;
}

function parseNovelAiCharactersField(raw: unknown): GenItem[] {
  let list: unknown[] | null = Array.isArray(raw) ? raw : null;
  if (!list && typeof raw === "string") {
    const parsed = tryJson(raw);
    if (Array.isArray(parsed)) list = parsed;
  }
  if (!list) return [];
  const out: GenItem[] = [];
  for (const entry of list) {
    if (!isRecord(entry)) continue;
    const prompt = asText(entry.prompt).trim();
    const neg = asText(entry.negative_prompt).trim();
    const enabled = entry.enabled !== false;
    const center = isRecord(entry.center) ? `${asText(entry.center.x)}, ${asText(entry.center.y)}` : "";
    const detail = [center, !enabled ? "disabled" : ""].filter(Boolean).join(" · ") || undefined;
    out.push({
      title: prompt || "Character",
      detail,
      body: neg ? `Negative: ${neg}` : undefined,
    });
  }
  return out;
}

function formatUnixTime(value: unknown): string {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return asText(value);
  try {
    return new Date(num * 1000).toISOString();
  } catch {
    return asText(value);
  }
}

export function parseMooshieSwarm(data: Record<string, unknown>): GenerationView | null {
  if (!isMooshiePayload(data)) return null;
  const params = isRecord(data.sui_image_params) ? data.sui_image_params : {};
  const extra = isRecord(data.mooshie_extra) ? data.mooshie_extra : {};
  const suiExtra = isRecord(data.sui_extra_data) ? data.sui_extra_data : {};

  const usedParams = new Set<string>(["prompt", "negativeprompt"]);
  const usedExtra = new Set<string>(["software"]);

  const takeParam = (key: string): string => {
    const v = asText(params[key]).trim();
    if (v) usedParams.add(key);
    return v;
  };
  const takeExtra = (key: string): string => {
    const v = asText(extra[key]).trim();
    if (v) usedExtra.add(key);
    return v;
  };

  const backend = takeExtra("backend") || takeParam("mooshie_backend");
  const version = takeParam("mooshie_version") || takeExtra("version") || asText(suiExtra.version).trim();
  const originRaw = takeExtra("source");
  const origin = originRaw ? (ORIGIN_LABELS[originRaw.toLowerCase()] ?? originRaw) : "";
  const recoveredRaw = takeExtra("recovered");
  const recovered = recoveredRaw ? (RECOVERED_LABELS[recoveredRaw] ?? recoveredRaw) : "";

  const w = takeParam("width");
  const h = takeParam("height");
  const size = w && h ? `${w}×${h}` : "";

  const primary = cleanFields([
    field("Model", takeParam("model")),
    field("Architecture", takeExtra("model_architecture")),
    field("Backend", backend),
    field("Mode", takeParam("generationmode")),
    field("Size", size),
    field("Seed", takeParam("seed")),
    field("Steps", takeParam("steps")),
    field("CFG scale", takeParam("cfgscale")),
    field("Sampler", takeParam("sampler")),
    field("Scheduler", takeParam("scheduler")),
    field("Denoise", takeParam("denoise")),
    field("VAE", takeParam("vae")),
    field("Bit depth", takeParam("bit_depth")),
    field("MooshieUI version", version),
    field("Origin", origin),
    field("Recovered via", recovered),
  ]);

  const groups: GenGroup[] = [];

  const loraItems = parseMooshieLoras(params.loras, params.loraweights, params.loratencweights);
  if (loraItems.length) {
    usedParams.add("loras");
    usedParams.add("loraweights");
    usedParams.add("loratencweights");
    groups.push({ title: "LoRAs", defaultOpen: true, items: loraItems });
  }

  const upscaleFields = cleanFields([
    field("Upscale model", takeParam("upscalemodel")),
    field("Scale", takeParam("upscalescale")),
    field("Upscale denoise", takeParam("upscaledenoise")),
    field("Upscale steps", takeExtra("upscale_steps")),
    field("Tiled upscale", takeExtra("upscale_tiling")),
    field("Tile size", takeExtra("upscale_tile_size")),
    field("Soft guidance", takeExtra("soft_guidance")),
  ]);
  if (upscaleFields.length) groups.push({ title: "Upscale", fields: upscaleFields, defaultOpen: true });

  const controlnetFields = cleanFields([
    field("Preset", takeExtra("controlnet_preset")),
    field("Model", takeExtra("controlnet_model")),
    field("Strength", takeExtra("controlnet_strength")),
  ]);
  if (controlnetFields.length) groups.push({ title: "ControlNet", fields: controlnetFields, defaultOpen: true });

  const enhancementFields = cleanFields([
    field("Transparent background", takeExtra("transparent_background")),
    field("Self-correction", takeExtra("self_correction")),
    field("Smart guidance", takeExtra("smart_guidance")),
    field("Differential diffusion", takeExtra("differential_diffusion")),
    field("Prompt schedule", takeExtra("prompt_schedule")),
  ]);
  if (enhancementFields.length) {
    groups.push({ title: "Enhancements", fields: enhancementFields, defaultOpen: true });
  }

  const prompt = asText(params.prompt);
  const segments = parseDetailSegments(prompt);
  if (segments.length) {
    groups.push({ title: "Detail segments", items: segments, defaultOpen: true });
  }

  const ucPresetRaw = takeExtra("novelai_uc_preset");
  const qtPresetRaw = takeExtra("novelai_quality_preset");
  const naiFields = cleanFields([
    field("Effort", takeExtra("novelai_effort")),
    field("CFG rescale", takeExtra("novelai_cfg_rescale")),
    field("Undesired content strength", takeExtra("novelai_uncond_scale")),
    field("Variety+", takeExtra("novelai_variety_plus")),
    field("SMEA / Decrisper", takeExtra("novelai_dynamic_thresholding")),
    field("Quality tags", takeExtra("novelai_quality_toggle")),
    field("Quality preset", qtPresetRaw ? (QUALITY_PRESET_LABELS[qtPresetRaw] ?? qtPresetRaw) : ""),
    field("UC preset", ucPresetRaw ? (UC_PRESET_LABELS[ucPresetRaw] ?? ucPresetRaw) : ""),
    field("Legacy UC", takeExtra("novelai_legacy_uc")),
    field("Character coords", takeExtra("novelai_use_coords")),
    field("Transparent background", takeExtra("novelai_transparent_background")),
    field("Img2img strength", takeExtra("novelai_strength")),
    field("Img2img noise", takeExtra("novelai_noise")),
    field("Inpaint strength", takeExtra("novelai_inpaint_strength")),
    field("Focused inpainting", takeExtra("novelai_focused_inpainting")),
    field("Request type", takeExtra("novelai_request_type")),
    field("Source tag", takeExtra("novelai_source")),
    field("Generation time", takeExtra("novelai_generation_time")),
    field("Local post-processed", takeExtra("novelai_post_processed")),
    field("Add original image", takeExtra("novelai_add_original_image")),
  ]);
  if (naiFields.length) groups.push({ title: "NovelAI", fields: naiFields, defaultOpen: true });

  const characters = parseNovelAiCharactersField(extra.novelai_characters);
  if (characters.length) {
    usedExtra.add("novelai_characters");
    groups.push({ title: "Characters", items: characters, defaultOpen: true });
  }

  const localLorasRaw = takeExtra("local_loras");
  const localLoraItems = localLorasRaw ? parseMooshieLoras(localLorasRaw) : [];
  const localFields = cleanFields([
    field("Refiner checkpoint", takeExtra("local_refiner")),
    field("Face detailer", takeExtra("face_detail")),
    field("Pass order", takeExtra("local_pass_order")),
    ...(localLoraItems.length === 0 && localLorasRaw ? [field("Local LoRAs", localLorasRaw)] : []),
  ]);
  if (localFields.length || localLoraItems.length) {
    groups.push({
      title: "Local post-processing",
      fields: localFields.length ? localFields : undefined,
      items: localLoraItems.length ? localLoraItems : undefined,
      defaultOpen: true,
    });
  }

  const videoEngineRaw = takeExtra("video_engine");
  const videoFields = cleanFields([
    field("Engine", videoEngineRaw ? (VIDEO_ENGINE_LABELS[videoEngineRaw] ?? videoEngineRaw) : ""),
    field("Variant", takeExtra("video_variant")),
    field("FPS", takeExtra("video_fps")),
    field("Duration (s)", takeExtra("video_duration_seconds")),
    field("Acceleration", takeExtra("video_acceleration")),
    field("VDN checkpoint", takeExtra("video_vdn_checkpoint")),
    field("Turbo", takeExtra("video_turbo")),
    field("Turbo preset", takeExtra("video_turbo_preset")),
    field("Turbo LoRA", takeExtra("video_turbo_lora")),
    field("RIFE interpolation", takeExtra("video_rife")),
    field("Interpolation engine", takeExtra("video_interp_engine")),
    field("Two-stage upscale", takeExtra("video_two_stage_upscale")),
    field("Latent upscaler", takeExtra("video_latent_upscaler")),
    field("Wan mode", takeExtra("video_wan_mode")),
    field("Dual expert", takeExtra("video_wan_dual_expert")),
    field("Low-noise model", takeExtra("video_low_noise_model")),
    field("Refine sigma", takeExtra("video_refine_sigma")),
    field("Upscaler", takeExtra("video_upscaler")),
    field("2x upscale", takeExtra("video_2x")),
    field("Retake frames", takeExtra("video_retake_frames")),
    field("Source draft", takeExtra("video_source_draft")),
    field("Source filename", takeExtra("video_source_filename")),
  ]);
  if (videoFields.length) groups.push({ title: "Video", fields: videoFields, defaultOpen: true });

  if (isRecord(data.mooshie_comfy_partner)) {
    const partner = data.mooshie_comfy_partner;
    const seen = new Set<string>();
    const partnerFields = cleanFields([
      field("Provider", partner.provider),
      field("Model ID", partner.model_id),
      field("Variant", partner.variant),
      field("Resolution", partner.resolution),
      field("Duration", partner.duration),
      field("Generate audio", partner.generate_audio),
    ]);
    for (const k of ["provider", "model_id", "variant", "resolution", "duration", "generate_audio"]) seen.add(k);
    for (const [k, v] of Object.entries(partner)) {
      if (seen.has(k)) continue;
      const f = field(formatLabel(k), v);
      if (f) partnerFields.push(f);
    }
    if (partnerFields.length) {
      groups.push({ title: "Comfy Partner", fields: partnerFields, defaultOpen: true });
    }
  }

  if (isRecord(data.mooshie_scene)) {
    const scene = data.mooshie_scene;
    const known = new Set(["draft_id", "request_id", "provider_seed", "audio", "voice_track", "created_unix", "recipe"]);
    const sceneFields = cleanFields([
      field("Draft ID", scene.draft_id),
      field("Request ID", scene.request_id),
      field("Provider seed", scene.provider_seed),
      field("Audio", scene.audio),
      field("Voice track", scene.voice_track),
      field("Created", scene.created_unix != null ? formatUnixTime(scene.created_unix) : ""),
    ]);
    if (isRecord(scene.recipe)) {
      const recipe = scene.recipe;
      const rFields = cleanFields([
        field("Recipe duration", recipe.duration),
        field("Recipe aspect ratio", recipe.aspect_ratio),
        field("Recipe shot count", Array.isArray(recipe.shots) ? recipe.shots.length : ""),
      ]);
      sceneFields.push(...rFields);
    }
    for (const [k, v] of Object.entries(scene)) {
      if (known.has(k)) continue;
      const f = field(formatLabel(k), v);
      if (f) sceneFields.push(f);
    }
    if (sceneFields.length) {
      groups.push({ title: "Scene Director", fields: sceneFields, defaultOpen: true });
    }
  }

  const comicPanels = takeParam("comic_panels");
  if (comicPanels) {
    groups.push({ title: "Comic panels", text: comicPanels, defaultOpen: true });
  }

  if (Array.isArray(data.sui_models) && data.sui_models.length) {
    groups.push({
      title: "Models",
      defaultOpen: true,
      items: data.sui_models.filter(isRecord).map((model) => ({
        title: asText(model.name) || "Model",
        detail: [asText(model.param), asText(model.hash).slice(0, 18)].filter(Boolean).join(" · "),
      })),
    });
  }

  const suiExtraFields = Object.entries(suiExtra)
    .filter(([k, v]) => k !== "software" && k !== "version" && asText(v).trim() !== "")
    .map(([k, v]) => ({ label: formatLabel(k), value: asText(v) }));
  if (suiExtraFields.length) {
    groups.push({ title: "Extra", fields: suiExtraFields, defaultOpen: true });
  }

  const restExtra = Object.entries(extra)
    .filter(([k, v]) => !usedExtra.has(k) && asText(v).trim() !== "")
    .map(([k, v]) => ({ label: formatLabel(k), value: asText(v) }));
  if (restExtra.length) {
    groups.push({ title: "Other MooshieUI settings", fields: restExtra, defaultOpen: false });
  }

  const restParams = Object.entries(params)
    .filter(([k, v]) => !usedParams.has(k) && asText(v).trim() !== "")
    .map(([k, v]) => ({ label: formatLabel(k), value: asText(v) }));
  if (restParams.length) {
    groups.push({ title: "Other parameters", fields: restParams, defaultOpen: false });
  }

  const notes: string[] = [];
  if (recovered) {
    notes.push(`Recovered from gallery via ${recovered.toLowerCase()}.`);
  }

  return {
    source: "mooshieui",
    label: backend === "novelai" ? "MooshieUI (NovelAI)" : "MooshieUI",
    stealth: false,
    prompt,
    negative: asText(params.negativeprompt),
    fields: primary,
    groups,
    notes,
  };
}

export function decorateNovelAiWithMooshieMarker(
  view: GenerationView,
  marker: MooshieMarkerInfo,
): GenerationView {
  const fields = [...view.fields];
  if (marker.model) {
    const existing = fields.findIndex((f) => f.label === "Model");
    if (existing < 0) {
      fields.unshift({ label: "Model", value: marker.model });
    } else if (!fields[existing]?.value) {
      fields[existing] = { label: "Model", value: marker.model };
    }
  }

  const markerFields = cleanFields([
    field("Software", marker.software),
    field("Version", marker.version),
    field("Backend", marker.backend),
    field("Origin", marker.source ? (ORIGIN_LABELS[marker.source.toLowerCase()] ?? marker.source) : ""),
    field("Model ID", marker.model),
    field("Generated", marker.generated),
  ]);

  const groups = markerFields.length
    ? [{ title: "MooshieUI", fields: markerFields, defaultOpen: true }, ...view.groups]
    : view.groups;

  return {
    ...view,
    source: "mooshieui",
    label: "MooshieUI (NovelAI)",
    fields,
    groups,
  };
}
