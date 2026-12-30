import { asText, isRecord, tryJson } from "./bytes.ts";
import { parseComfy } from "./comfy.ts";
import {
  decorateNovelAiWithMooshieMarker,
  extendSwarmForMooshie,
  isMooshiePayload,
  parseMooshieMarker,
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

function generationTime(value: string): string {
  if (!value || /e-/i.test(value)) return "";
  const n = Number(value);
  if (Number.isFinite(n) && n < 0.05) return "";
  return value;
}

function novelPayload(data: Record<string, unknown>): Record<string, unknown> {
  if ("uc" in data || "v4_prompt" in data || "steps" in data) return data;
  const comment = data.Comment;
  const inner = isRecord(comment) ? comment : typeof comment === "string" ? tryJson(comment) : null;
  if (!isRecord(inner)) return data;
  const novel = ("uc" in inner || "v4_prompt" in inner) && ("steps" in inner || "sampler" in inner || "seed" in inner);
  return novel ? inner : data;
}

function parseNovel(data: Record<string, unknown>, key: string, software?: string): GenerationView | null {
  if ("sui_image_params" in data) return null;
  const bundle = novelPayload(data);
  const hinted =
    (software ?? "").toLowerCase().includes("novel") ||
    key === "Comment" ||
    key === "Description" ||
    key === "stealth" ||
    "signed_hash" in bundle ||
    "v4_prompt" in bundle;
  const looks =
    ("uc" in bundle && ("sampler" in bundle || "noise_schedule" in bundle) && "steps" in bundle) || "v4_prompt" in bundle;
  if (!hinted || !looks) return null;
  const positive = captionBlock(bundle.v4_prompt);
  const negative = captionBlock(bundle.v4_negative_prompt);
  const prompt = asText(bundle.prompt) || positive.base;
  const groups: GenGroup[] = [];
  if (positive.items.length) groups.push({ title: "Characters", items: positive.items, defaultOpen: true });
  if (negative.items.length) groups.push({ title: "Negative characters", items: negative.items, defaultOpen: false });
  if (positive.base && asText(bundle.prompt) && positive.base !== asText(bundle.prompt)) {
    groups.push({ title: "V4 base caption", text: positive.base, defaultOpen: false });
  }
  const size = bundle.width && bundle.height ? `${asText(bundle.width)}×${asText(bundle.height)}` : "";
  const signature = fields([field("Signed hash", bundle.signed_hash), field("Reference", bundle.reference_information)]);
  if (signature.length) groups.push({ title: "Signature", fields: signature, defaultOpen: false });
  const references = Array.isArray(bundle.reference_image_multiple) ? bundle.reference_image_multiple.filter((item) => asText(item)).length : 0;
  const strength = Array.isArray(bundle.reference_strength_multiple)
    ? bundle.reference_strength_multiple.map(asText).filter(Boolean).join(", ")
    : "";
  const bundleTime = bundle === data ? "" : asText(data.Generation_time);
  const bundleSource = bundle === data ? "" : asText(data.Source);
  const sourceText = asText(bundle.Source) || bundleSource;
  const timeText = generationTime(asText(bundle.Generation_time) || bundleTime);
  return {
    source: "novelai",
    label: "NovelAI",
    stealth: false,
    prompt,
    negative: asText(bundle.uc) || negative.base,
    fields: fields([
      field("Model", bundle.model),
      field("Software", software && software !== asText(bundle.model) ? software : ""),
      field("Size", size),
      field("Seed", bundle.seed),
      field("Steps", bundle.steps),
      field("Guidance", bundle.scale),
      field("CFG rescale", bundle.cfg_rescale),
      field("Sampler", bundle.sampler),
      field("Noise schedule", bundle.noise_schedule),
      field("SMEA", bundle.sm),
      field("SMEA dyn", bundle.sm_dyn),
      field("Uncond scale", bundle.uncond_scale),
      field("Skip CFG sigma", bundle.skip_cfg_above_sigma),
      field("Quality toggle", bundle.qualityToggle),
      field("References", references ? String(references) : ""),
      field("Reference strength", strength),
      field("Source", sourceText && sourceText !== software ? sourceText : ""),
      field("Generation time", timeText),
    ]),
    groups,
    notes: bundle.signed_hash ? ["Signed hash is present. This reader does not verify it."] : [],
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

function listValues(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return [];
  const trimmed = value.trim();
  if (!trimmed) return [];
  const parsed = tryJson(trimmed) ?? tryJson(`[${trimmed}]`);
  if (Array.isArray(parsed)) return parsed;
  return trimmed
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

function unwrapToken(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  const text = asText(value).trim();
  if (!text) return "";
  const parsed = tryJson(text);
  if (typeof parsed === "string" || typeof parsed === "number") return String(parsed);
  if (/^[[{"']/.test(text) && /[\]}"']$/.test(text)) return text.replace(/^[[{"']+/, "").replace(/[\]}"']+$/g, "");
  return text;
}

function numText(value: unknown): string {
  const text = unwrapToken(value);
  if (!text) return "";
  const n = Number(text);
  return Number.isFinite(n) ? String(n) : text;
}

function weightDetail(model: unknown, clip: unknown): string | undefined {
  const modelText = numText(model);
  if (!modelText) return undefined;
  const clipText = numText(clip);
  return clipText && clipText !== modelText ? `model ${modelText} · clip ${clipText}` : `weight ${modelText}`;
}

function splitWeighted(token: string): { title: string; model?: string; clip?: string } {
  const entry = token.trim().replace(/^<lora:(.*)>$/i, "$1").trim();
  const match = entry.match(/^(.*?):([-+]?(?:\d+\.?\d*|\.\d+))(?::([-+]?(?:\d+\.?\d*|\.\d+)))?$/);
  if (!match) return { title: unwrapToken(entry) };
  return { title: unwrapToken(match[1]), model: match[2], clip: match[3] };
}

function swarmLoras(loras: unknown, weights?: unknown, clips?: unknown): { title: string; detail?: string }[] {
  const names = listValues(loras);
  const weightList = listValues(weights);
  const clipList = listValues(clips);
  const count = Math.max(names.length, weightList.length);
  const items: { title: string; detail?: string }[] = [];
  for (let i = 0; i < count; i++) {
    const entry = names[i];
    if (isRecord(entry)) {
      const title = unwrapToken(entry.name ?? entry.lora ?? entry.model ?? entry.title);
      const detail = weightDetail(entry.strength_model ?? entry.weight ?? entry.strength ?? weightList[i], entry.strength_clip ?? entry.clip ?? clipList[i]);
      if (title || detail) items.push({ title: title || "LoRA", detail });
      continue;
    }
    const split = splitWeighted(unwrapToken(entry));
    const detail = weightDetail(split.model ?? weightList[i], split.clip ?? clipList[i]);
    if (split.title || detail) items.push({ title: split.title || "LoRA", detail });
  }
  return items;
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
  const loraItems = swarmLoras(params.loras, params.loraweights, params.loratencweights);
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
  const baseView: GenerationView = {
    source: "swarmui",
    label: "SwarmUI",
    stealth: false,
    prompt: asText(params.prompt),
    negative: asText(params.negativeprompt),
    fields: primary,
    groups,
    notes: [],
  };
  return isMooshiePayload(data) ? extendSwarmForMooshie(baseView, data, swarmLabel, swarmLoras) : baseView;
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

function parseJsonRecord(data: Record<string, unknown>, key: string, software?: string): GenerationView | null {
  return parseSwarm(data) ?? (key === "prompt" || key === "workflow" ? parseComfy(key === "prompt" ? JSON.stringify(data) : undefined, key === "workflow" ? JSON.stringify(data) : undefined) : null) ?? parseFooocus(data) ?? parseInvoke(data, key) ?? parseNovel(data, key, software);
}

function scoreFor(view: GenerationView): number {
  if (view.source === "swarmui" || view.source === "mooshieui") return 100;
  if (view.source === "invokeai" || view.source === "novelai") return 90;
  if (view.source === "comfyui") return 88;
  if (view.source === "fooocus") return 80;
  if (view.source === "sdnext") return 74;
  return 70;
}

function hitFrom(view: GenerationView, raw: string, key: string, fromStealth: boolean): Hit {
  return { view, score: scoreFor(view), raw, key, fromStealth };
}

function parseBlob(text: string, key: string, software?: string): Hit | null {
  const json = tryJson(text);
  if (isRecord(json)) {
    const view = parseJsonRecord(json, key, software);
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
  const software = entries.find((entry) => entry.key.toLowerCase() === "software")?.value;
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
    if (entry.key === "prompt" || entry.key === "workflow" || entry.key === "MooshieUI") continue;
    const hit = parseBlob(entry.value, entry.key, software);
    if (hit) hits.push(hit);
  }
  if (stealth) {
    const hit = parseBlob(stealth, "stealth", software);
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
