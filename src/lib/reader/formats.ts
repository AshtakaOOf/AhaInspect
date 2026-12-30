import { asText, isRecord, tryJson } from "./bytes.ts";
import { parseComfy } from "./comfy.ts";
import {
  decorateNovelAiWithMooshieMarker,
  parseMooshieLoras,
  parseMooshieMarker,
  parseMooshieSwarm,
} from "./mooshie.ts";
import type { GenField, GenGroup, GenerationView, TextEntry } from "./types.ts";
import { parseWebui } from "./webui.ts";

type Hit = { view: GenerationView; score: number; raw: string; key: string; fromStealth: boolean };

function modelName(value: unknown): string {
  if (typeof value === "string") return value;
  if (!isRecord(value)) return "";
  const name = asText(value.name || value.model_name || value.key || "");
  const base = asText(value.base || "");
  const hash = asText(value.hash || value.model_hash || "");
  return [name, base && `(${base})`, hash && hash.slice(0, 12)].filter(Boolean).join(" ");
}

function field(label: string, value: unknown): GenField | null {
  const text = asText(value).trim();
  if (!text || text === "null" || text === "undefined") return null;
  return { label, value: text };
}

function fields(rows: (GenField | null)[]): GenField[] {
  return rows.filter((row): row is GenField => !!row);
}

function parseInvoke(data: Record<string, unknown>, key: string): GenerationView | null {
  const app = asText(data.app_id).toLowerCase();
  if (typeof data.positive_prompt === "string" && (data.scheduler != null || data.cfg_scale != null || data.steps != null)) {
    const loras = Array.isArray(data.loras)
      ? data.loras.filter(isRecord).map((lora) => ({
          title: modelName(lora.model) || asText(lora.name) || "LoRA",
          detail: lora.weight != null ? `weight ${asText(lora.weight)}` : undefined,
        }))
      : [];
    const groups: GenGroup[] = [];
    if (loras.length) groups.push({ title: "LoRAs", items: loras, defaultOpen: true });
    if (Array.isArray(data.controlnets) && data.controlnets.length) {
      groups.push({
        title: "Control",
        defaultOpen: false,
        items: data.controlnets.filter(isRecord).map((item) => ({
          title: modelName(item.model) || asText(item.type) || "Control",
          detail: item.control_weight != null ? `weight ${asText(item.control_weight)}` : undefined,
        })),
      });
    }
    const size = data.width && data.height ? `${asText(data.width)}×${asText(data.height)}` : "";
    return {
      source: "invokeai",
      label: "InvokeAI",
      stealth: false,
      prompt: data.positive_prompt,
      negative: asText(data.negative_prompt),
      fields: fields([
        field("Model", modelName(data.model)),
        field("Size", size),
        field("Seed", data.seed),
        field("Steps", data.steps),
        field("CFG", data.cfg_scale),
        field("Scheduler", data.scheduler),
        field("CFG rescale", data.cfg_rescale_multiplier),
        field("Clip skip", data.clip_skip),
        field("VAE", modelName(data.vae) || data.vae),
        field("Mode", data.generation_mode),
        field("Version", data.app_version),
        field("Style prompt", data.positive_style_prompt),
        field("Negative style", data.negative_style_prompt),
      ]),
      groups,
      notes: [],
    };
  }

  if (!isRecord(data.image)) return null;
  if (!app.includes("invoke") && key !== "sd-metadata" && !isRecord(data.image.prompt ?? null) && !Array.isArray(data.image.prompt)) {
    return null;
  }
  const image = data.image;
  let prompt = "";
  if (typeof image.prompt === "string") prompt = image.prompt;
  else if (Array.isArray(image.prompt)) {
    prompt = image.prompt
      .map((part) => (isRecord(part) ? asText(part.prompt) : asText(part)))
      .filter(Boolean)
      .join("\n");
  }
  if (!prompt && !app.includes("invoke")) return null;
  const size = image.width && image.height ? `${asText(image.width)}×${asText(image.height)}` : "";
  return {
    source: "invokeai",
    label: "InvokeAI",
    stealth: false,
    prompt,
    negative: asText(image.negative_prompt),
    fields: fields([
      field("Model", data.model_id || data.model),
      field("Model hash", data.model_hash),
      field("Size", size),
      field("Seed", image.seed),
      field("Steps", image.steps),
      field("CFG", image.cfg_scale),
      field("Sampler", image.sampler),
      field("Type", image.type),
      field("Version", data.app_version),
    ]),
    groups: [],
    notes: [],
  };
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

const MEDIUM_EFFORT_HASHES = ["93F4BD30", "70AB5786"];

function inferNovelAiModelFromSource(source: string): string | undefined {
  const upper = source.toUpperCase();
  if (upper.includes("V4.5")) return "nai-diffusion-4-5-full";
  if (upper.includes("V5")) return "nai-diffusion-5-full";
  if (upper.includes("V4")) return "nai-diffusion-4-full";
  return undefined;
}

function inferNovelAiEffort(source?: string): string | undefined {
  if (!source) return undefined;
  const upper = source.toUpperCase();
  if (!upper.includes("V5")) return undefined;
  return MEDIUM_EFFORT_HASHES.some((hash) => upper.includes(hash)) ? "medium" : "high";
}

const NAI_QT_HINT_LABELS: Record<number, string> = { 0: "Off", 1: "Standard", 3: "Light" };
const NAI_UC_HINT_LABELS: Record<number, string> = {
  0: "None",
  2: "Heavy",
  3: "Light",
  4: "Human Focus",
  5: "Furry Focus",
};

type NovelContext = {
  software?: string;
  source?: string;
  generationTime?: string;
  description?: string;
};

function parseNovel(data: Record<string, unknown>, key: string, ctx: NovelContext = {}): GenerationView | null {
  if ("sui_image_params" in data) return null;

  // NovelAI's stealth-alpha JSON wraps chunks at top level (`{Title, Description, Software, Source, Comment: "{...}"}`).
  const wrapperSw = asText(data.Software || ctx.software).toLowerCase();
  const wrapperSrc = asText(data.Source || ctx.source).toLowerCase();
  if (
    (wrapperSw.includes("novelai") || wrapperSrc.includes("novelai")) &&
    data.Comment != null &&
    !("uc" in data) &&
    !("v4_prompt" in data)
  ) {
    const inner = isRecord(data.Comment) ? data.Comment : tryJson(asText(data.Comment));
    if (isRecord(inner)) {
      return parseNovel(inner, "Comment", {
        software: asText(data.Software) || ctx.software,
        source: asText(data.Source) || ctx.source,
        generationTime: asText(data["Generation time"]) || ctx.generationTime,
        description: asText(data.Description) || ctx.description,
      });
    }
  }

  const hinted =
    (ctx.software ?? "").toLowerCase().includes("novel") ||
    (ctx.source ?? "").toLowerCase().includes("novel") ||
    key === "Comment" ||
    key === "Description" ||
    key === "stealth" ||
    "signed_hash" in data ||
    "v4_prompt" in data;
  const looks =
    ("uc" in data && ("sampler" in data || "noise_schedule" in data) && "steps" in data) || "v4_prompt" in data;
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

  const modelValue = asText(data.model).trim() || (ctx.source ? inferNovelAiModelFromSource(ctx.source) : undefined);
  const effort = inferNovelAiEffort(ctx.source);
  const qtLabel =
    typeof data.tag_hint_qt === "number"
      ? (NAI_QT_HINT_LABELS[data.tag_hint_qt] ?? String(data.tag_hint_qt))
      : data.qualityToggle;
  const ucPresetLabel =
    typeof data.tag_hint_uc_preset === "number"
      ? (NAI_UC_HINT_LABELS[data.tag_hint_uc_preset] ?? String(data.tag_hint_uc_preset))
      : data.ucPreset === 0
        ? "Heavy"
        : data.ucPreset === 1
          ? "Light"
          : undefined;
  const v4PromptObj = isRecord(data.v4_prompt) ? data.v4_prompt : null;
  const useCoords = v4PromptObj && typeof v4PromptObj.use_coords === "boolean" ? String(v4PromptObj.use_coords) : undefined;
  const isInfill =
    asText(data.request_type).toLowerCase().includes("infill") || "inpaintImg2ImgStrength" in data;
  const img2imgObj = isRecord(data.img2img) ? data.img2img : null;
  const inpaintStrength = isInfill ? (img2imgObj?.strength ?? data.inpaintImg2ImgStrength) : undefined;

  return {
    source: "novelai",
    label: "NovelAI",
    stealth: false,
    prompt,
    negative: asText(data.uc) || negative.base,
    fields: fields([
      field("Model", modelValue),
      field("Effort", effort),
      field("Size", size),
      field("Seed", data.seed),
      field("Steps", data.steps),
      field("Guidance", data.scale),
      field("CFG rescale", data.cfg_rescale),
      field("Sampler", data.sampler),
      field("Noise schedule", data.noise_schedule),
      field("SMEA", data.sm),
      field("SMEA dyn", data.sm_dyn),
      field("Dynamic thresholding", data.dynamic_thresholding),
      field("Uncond scale", data.uncond_scale),
      field("Skip CFG sigma", data.skip_cfg_above_sigma),
      field("Quality toggle", qtLabel),
      field("UC preset", ucPresetLabel),
      field("Character coords", useCoords),
      field("Request type", data.request_type),
      field("Inpaint strength", inpaintStrength),
      field("Source tag", ctx.source && ctx.source !== modelValue ? ctx.source : ""),
      field("Generation time", ctx.generationTime),
    ]),
    groups,
    notes: data.signed_hash ? ["Signed hash is present. This reader does not verify it."] : [],
  };
}

const SWARM_LABELS: Record<string, string> = {
  model: "Model",
  seed: "Seed",
  steps: "Steps",
  cfgscale: "CFG scale",
  sampler: "Sampler",
  scheduler: "Scheduler",
  width: "Width",
  height: "Height",
  aspectratio: "Aspect ratio",
  vae: "VAE",
  automaticvae: "Automatic VAE",
  swarm_version: "Swarm version",
  clipstopatlayer: "Clip stop layer",
  fluxguidance: "Flux guidance",
  timestepshift: "Timestep shift",
  variationseed: "Variation seed",
  variationstrength: "Variation strength",
  images: "Image count",
  seamless: "Seamless",
  shift: "Shift",
  refinermodel: "Refiner model",
  refinercontrol: "Refiner control",
  refinersteps: "Refiner steps",
  initimagecreativity: "Init creativity",
};

const SWARM_PRIMARY = [
  "model",
  "seed",
  "steps",
  "cfgscale",
  "sampler",
  "scheduler",
  "width",
  "height",
  "aspectratio",
  "vae",
  "automaticvae",
  "clipstopatlayer",
  "fluxguidance",
  "shift",
  "swarm_version",
];

function swarmLabel(key: string): string {
  if (SWARM_LABELS[key]) return SWARM_LABELS[key];
  return key
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/^./, (c) => c.toUpperCase());
}

function parseSwarm(data: Record<string, unknown>): GenerationView | null {
  if (!isRecord(data.sui_image_params)) return null;
  const params = data.sui_image_params;
  const used = new Set<string>(["prompt", "negativeprompt"]);
  const primary: GenField[] = [];
  for (const key of SWARM_PRIMARY) {
    if (params[key] == null || params[key] === "") continue;
    used.add(key);
    primary.push({ label: swarmLabel(key), value: asText(params[key]) });
  }
  if (params.width && params.height && !primary.some((item) => item.label === "Size")) {
    primary.splice(1, 0, { label: "Size", value: `${asText(params.width)}×${asText(params.height)}` });
  }
  const groups: GenGroup[] = [];
  const loraItems = parseMooshieLoras(params.loras, params.loraweights, params.loratencweights);
  if (loraItems.length) {
    used.add("loras");
    used.add("loraweights");
    used.add("loratencweights");
    groups.push({ title: "LoRAs", defaultOpen: true, items: loraItems });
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
  if (isRecord(data.sui_extra_data)) {
    groups.push({
      title: "Extra",
      defaultOpen: true,
      fields: Object.entries(data.sui_extra_data).map(([label, value]) => ({
        label: swarmLabel(label),
        value: asText(value),
      })),
    });
  }
  const rest = Object.entries(params)
    .filter(([key, value]) => !used.has(key) && asText(value))
    .map(([key, value]) => ({ label: swarmLabel(key), value: asText(value) }));
  if (rest.length) groups.push({ title: "Other parameters", fields: rest, defaultOpen: false });
  return {
    source: "swarmui",
    label: "SwarmUI",
    stealth: false,
    prompt: asText(params.prompt),
    negative: asText(params.negativeprompt),
    fields: primary,
    groups,
    notes: [],
  };
}

function parseFooocus(data: Record<string, unknown>): GenerationView | null {
  if (!`${asText(data.software)} ${asText(data.metadata_scheme)} ${asText(data.fooocus_scheme)}`.toLowerCase().includes("fooocus")) {
    return null;
  }
  if (typeof data.prompt !== "string") return null;
  const resolution = Array.isArray(data.resolution) ? data.resolution.join("×") : "";
  const styles = Array.isArray(data.styles) ? data.styles.map(asText).filter(Boolean) : [];
  const groups: GenGroup[] = [];
  if (styles.length) groups.push({ title: "Styles", items: styles.map((title) => ({ title })), defaultOpen: true });
  return {
    source: "fooocus",
    label: "Fooocus",
    stealth: false,
    prompt: data.prompt,
    negative: asText(data.negative_prompt),
    fields: fields([
      field("Base model", data.base_model_name || data.base_model),
      field("Refiner", data.refiner_model_name),
      field("Size", resolution),
      field("Seed", data.seed),
      field("Steps", data.steps),
      field("CFG", data.cfg_scale || data.guidance_scale),
      field("Sampler", data.sampler),
      field("Scheduler", data.scheduler),
      field("Sharpness", data.sharpness),
      field("Performance", data.performance),
    ]),
    groups,
    notes: [],
  };
}

function parseDream(text: string): GenerationView | null {
  const match = text.match(/^\s*"?([\s\S]+?)"?\s+-s\s+(\d+)\b/);
  if (!match) return null;
  if (!/-S\s+\d+/.test(text) && !/-W\s+\d+/.test(text)) return null;
  const pick = (flag: string) => text.match(new RegExp(`${flag}\\s+([^\\s]+)`))?.[1] ?? "";
  return {
    source: "invokeai",
    label: "InvokeAI",
    stealth: false,
    prompt: (match[1] ?? "").replace(/^"|"$/g, "").trim(),
    negative: "",
    fields: fields([
      field("Steps", match[2]),
      field("Seed", pick("-S")),
      field("Size", pick("-W") && pick("-H") ? `${pick("-W")}×${pick("-H")}` : ""),
      field("CFG", pick("-C")),
      field("Sampler", pick("-A")),
      field("Model", pick("-M")),
    ]),
    groups: [],
    notes: ["Parsed from an older InvokeAI Dream string."],
  };
}

function parseJsonRecord(data: Record<string, unknown>, key: string, ctx: NovelContext): GenerationView | null {
  return (
    parseMooshieSwarm(data) ??
    parseSwarm(data) ??
    (key === "prompt" || key === "workflow"
      ? parseComfy(
          key === "prompt" ? JSON.stringify(data) : undefined,
          key === "workflow" ? JSON.stringify(data) : undefined,
        )
      : null) ??
    parseFooocus(data) ??
    parseInvoke(data, key) ??
    parseNovel(data, key, ctx)
  );
}

function scoreFor(view: GenerationView): number {
  if (view.source === "mooshieui") return 105;
  if (view.source === "swarmui") return 100;
  if (view.source === "invokeai" || view.source === "novelai") return 90;
  if (view.source === "comfyui") return 88;
  if (view.source === "fooocus") return 80;
  if (view.source === "sdnext") return 74;
  return 70;
}

function hitFrom(view: GenerationView, raw: string, key: string, fromStealth: boolean): Hit {
  return { view, score: scoreFor(view), raw, key, fromStealth };
}

function parseBlob(text: string, key: string, ctx: NovelContext): Hit | null {
  const json = tryJson(text);
  if (isRecord(json)) {
    const view = parseJsonRecord(json, key, ctx);
    if (view) return hitFrom(view, text, key, key === "stealth");
    if (key === "prompt" || key === "workflow") {
      const comfy = parseComfy(key === "prompt" ? text : undefined, key === "workflow" ? text : undefined);
      if (comfy) return hitFrom(comfy, text, key, false);
    }
  }
  if (key !== "prompt" && key !== "workflow") {
    const dream = parseDream(text);
    if (dream) return hitFrom(dream, text, key, key === "stealth");
    const webui = parseWebui(text);
    if (webui) return hitFrom(webui, text, key, key === "stealth");
  }
  return null;
}

export function parseGeneration(entries: TextEntry[], stealth: string | null): GenerationView | null {
  const findEntry = (name: string) =>
    entries.find((entry) => entry.key.toLowerCase() === name.toLowerCase())?.value;
  const ctx: NovelContext = {
    software: findEntry("Software"),
    source: findEntry("Source"),
    generationTime: findEntry("Generation time"),
    description: findEntry("Description"),
  };
  const mooshieRaw = entries.find((entry) => entry.key === "MooshieUI")?.value;
  const mooshieMarker = mooshieRaw ? parseMooshieMarker(mooshieRaw) : null;

  const hits: Hit[] = [];
  const prompt = entries.find((entry) => entry.key === "prompt")?.value;
  const workflow = entries.find((entry) => entry.key === "workflow")?.value;
  if (prompt || workflow) {
    const comfy = parseComfy(prompt, workflow);
    if (comfy) hits.push(hitFrom(comfy, prompt || workflow || "", prompt ? "prompt" : "workflow", false));
  }
  for (const entry of entries) {
    if (
      entry.key === "prompt" ||
      entry.key === "workflow" ||
      entry.key === "MooshieUI" ||
      entry.key === "XML:com.adobe.xmp"
    ) {
      continue;
    }
    const hit = parseBlob(entry.value, entry.key, ctx);
    if (hit) hits.push(hit);
  }
  if (stealth) {
    const hit = parseBlob(stealth, "stealth", ctx);
    if (hit) hits.push({ ...hit, fromStealth: true });
  }
  if (!hits.length) return null;
  hits.sort((a, b) => b.score - a.score || Number(a.fromStealth) - Number(b.fromStealth));
  const winner = hits[0];
  if (!winner) return null;
  const stealthHit = hits.some((hit) => hit.fromStealth);
  if (winner.view.source === "novelai" && mooshieMarker) {
    winner.view = decorateNovelAiWithMooshieMarker(winner.view, mooshieMarker);
  }
  winner.view.stealth = stealthHit;
  winner.view.sourceKey = winner.key;
  winner.view.original = (winner.view.original || winner.raw).replace(/\r\n/g, "\n").trim();
  if (winner.fromStealth) {
    winner.view.notes = ["Recovered from stealth pixel data. Text chunks did not include this record.", ...winner.view.notes];
  } else if (stealthHit) {
    winner.view.notes = ["Stealth pixel data is present as well as normal metadata.", ...winner.view.notes];
  }
  const alt = hits.find((hit) => hit.view.source !== winner.view.source && !hit.fromStealth);
  if (alt) {
    winner.view.groups = [
      ...winner.view.groups,
      {
        title: `Also embedded · ${alt.view.label}`,
        text: alt.view.prompt || undefined,
        fields: alt.view.fields.slice(0, 10),
        defaultOpen: true,
      },
    ];
  }
  return winner.view;
}
