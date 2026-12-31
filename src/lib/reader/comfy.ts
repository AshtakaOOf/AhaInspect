import { asText, isRecord, tryJson, unique } from "./bytes.ts";
import type { GenField, GenGroup, GenerationView } from "./types.ts";

type Node = { class_type?: string; inputs?: Record<string, unknown>; _meta?: { title?: string } };

function asLink(v: unknown): [string, number] | null {
  if (!Array.isArray(v) || v.length < 2) return null;
  const [id, slot] = v;
  if ((typeof id === "string" || typeof id === "number") && typeof slot === "number") {
    return [String(id), slot];
  }
  return null;
}

function asPrompt(data: unknown): Record<string, Node> | null {
  if (!isRecord(data)) return null;
  const nodes: Record<string, Node> = {};
  const entries = Object.entries(data);
  if (!entries.length) return null;
  for (const [id, node] of entries) {
    if (!isRecord(node) || typeof node.class_type !== "string" || !isRecord(node.inputs)) return null;
    nodes[id] = node as Node;
  }
  return nodes;
}

function skipWalk(key: string): boolean {
  return /model|clip|vae|latent|sample|image|pixel|mask|control|unet|lora|noise|seed|guider|sigma/i.test(key);
}

function collectText(id: string, nodes: Record<string, Node>, seen: Set<string>, slot = 0): string[] {
  if (seen.has(id)) return [];
  seen.add(id);
  const node = nodes[id];
  if (!node?.inputs) return [];
  const type = node.class_type ?? "";
  if (isSampler(type)) {
    const key = slot === 2 ? "negative" : "positive";
    const link = asLink(node.inputs[key]);
    return link ? collectText(link[0], nodes, seen, link[1]) : [];
  }
  if (/StringFunction/i.test(type)) {
    const text = evalStringFunction(node, nodes, seen);
    return text ? [text] : [];
  }
  if (/String\s*Literal|PrimitiveString/i.test(type)) {
    const text = asText(node.inputs.string ?? node.inputs.value ?? node.inputs.text).trim();
    return text ? [text] : [];
  }
  const textNode = /text|encode|wildcard|prompt/i.test(type);
  const out: string[] = [];
  for (const [key, value] of Object.entries(node.inputs)) {
    if (typeof value !== "string" || !value.trim()) continue;
    if (textNode && /text|prompt|caption|wildcard|string/i.test(key)) out.push(value.trim());
    else if (/text|prompt|caption|wildcard/i.test(key)) out.push(value.trim());
  }
  for (const [key, value] of Object.entries(node.inputs)) {
    const link = asLink(value);
    if (!link || skipWalk(key)) continue;
    out.push(...collectText(link[0], nodes, seen, link[1]));
  }
  return unique(out);
}

function tidyTags(text: string): string {
  return text.replace(/\s{2,}/g, " ").replace(/ ,/g, ",").replace(/,{2,}/g, ",").trim();
}

function evalStringFunction(node: Node, nodes: Record<string, Node>, seen: Set<string>): string {
  const read = (key: string) => {
    const value = node.inputs?.[key];
    if (typeof value === "string") return value;
    const link = asLink(value);
    return link ? collectText(link[0], nodes, seen, link[1]).join("\n\n") : "";
  };
  const action = asText(node.inputs?.action);
  const tidy = asText(node.inputs?.tidy_tags) === "yes";
  const textA = read("text_a");
  const textB = read("text_b");
  const textC = read("text_c");
  let out = "";
  if (action === "replace") {
    if (textB.startsWith("/") && textB.endsWith("/") && textB.length > 2) {
      try {
        out = textA.replace(new RegExp(textB.slice(1, -1), "g"), textC);
      } catch {
        out = textA.split(textB).join(textC);
      }
    } else {
      out = textB ? textA.split(textB).join(textC) : textA;
    }
  } else {
    out = [textA, textB, textC].filter(Boolean).join(tidy ? ", " : "");
  }
  return (tidy ? tidyTags(out) : out).trim();
}

type Chain = { checkpoint?: string; vae?: string; clipSkip?: string; loras: { name: string; model?: string; clip?: string }[] };

function walkModel(id: string, nodes: Record<string, Node>, seen: Set<string>, acc: Chain) {
  if (seen.has(id)) return;
  seen.add(id);
  const node = nodes[id];
  if (!node?.inputs) return;
  const type = node.class_type ?? "";
  if (/CheckpointLoader|UNETLoader|UnetLoader|DiffusionModel/i.test(type)) {
    acc.checkpoint =
      asText(node.inputs.ckpt_name) || asText(node.inputs.unet_name) || asText(node.inputs.model_name) || acc.checkpoint;
  }
  if (/LoraLoader/i.test(type)) {
    acc.loras.push({
      name: asText(node.inputs.lora_name) || "LoRA",
      model: asText(node.inputs.strength_model) || undefined,
      clip: asText(node.inputs.strength_clip) || undefined,
    });
  }
  if (/VAELoader/i.test(type) && asText(node.inputs.vae_name)) acc.vae = asText(node.inputs.vae_name);
  if (type === "CLIPSetLastLayer" && node.inputs.stop_at_clip_layer != null) {
    acc.clipSkip = asText(node.inputs.stop_at_clip_layer);
  }
  for (const [key, value] of Object.entries(node.inputs)) {
    const link = asLink(value);
    if (link && /model|clip|vae|lora|pipe|unet/i.test(key)) walkModel(link[0], nodes, seen, acc);
  }
}

function walkSize(id: string, nodes: Record<string, Node>, seen: Set<string>): { w: number; h: number } | null {
  if (seen.has(id)) return null;
  seen.add(id);
  const node = nodes[id];
  if (!node?.inputs) return null;
  const w = Number(node.inputs.width);
  const h = Number(node.inputs.height);
  if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) return { w, h };
  for (const [key, value] of Object.entries(node.inputs)) {
    const link = asLink(value);
    if (!link || !/latent|image|sample|pixel/i.test(key)) continue;
    const found = walkSize(link[0], nodes, seen);
    if (found) return found;
  }
  return null;
}

const FIELD_MAP: [string, string][] = [
  ["seed", "Seed"],
  ["noise_seed", "Seed"],
  ["steps", "Steps"],
  ["cfg", "CFG"],
  ["sampler_name", "Sampler"],
  ["scheduler", "Scheduler"],
  ["denoise", "Denoise"],
  ["guidance", "Guidance"],
  ["start_at_step", "Start step"],
  ["end_at_step", "End step"],
];

function fieldsFrom(node: Node | undefined): GenField[] {
  if (!node?.inputs) return [];
  const fields: GenField[] = [];
  for (const [key, label] of FIELD_MAP) {
    const value = node.inputs[key];
    if (value == null || typeof value === "object") continue;
    const text = asText(value);
    if (text) fields.push({ label, value: text });
  }
  return fields;
}

function enrich(node: Node, nodes: Record<string, Node>, fields: GenField[], depth = 0) {
  if (depth > 2) return;
  for (const value of Object.values(node.inputs ?? {})) {
    const link = asLink(value);
    if (!link) continue;
    const next = nodes[link[0]];
    const type = next?.class_type ?? "";
    if (!/BasicScheduler|KSamplerSelect|BasicGuider|RandomNoise|FluxGuidance|CFGGuider/i.test(type)) continue;
    fields.push(...fieldsFrom(next));
    if (next) enrich(next, nodes, fields, depth + 1);
  }
}

function dedupeFields(fields: GenField[]): GenField[] {
  const seen = new Set<string>();
  return fields.filter((field) => {
    const key = `${field.label}:${field.value}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function isSampler(type: string): boolean {
  return /KSampler|SamplerCustom|FaceDetailer|UltimateSDUpscale|FluxSampler/i.test(type);
}

function fromApi(nodes: Record<string, Node>, workflowText?: string): GenerationView | null {
  const samplers = Object.entries(nodes)
    .filter(([, node]) => isSampler(node.class_type ?? ""))
    .sort((a, b) => Number(a[0]) - Number(b[0]));

  type Pass = { title: string; positive: string; negative: string; fields: GenField[]; loras: Chain["loras"]; checkpoint?: string; vae?: string; clipSkip?: string; size?: string };
  const passes: Pass[] = [];
  for (const [id, node] of samplers) {
    const inputs = node.inputs ?? {};
    const positiveLink = asLink(inputs.positive);
    const negativeLink = asLink(inputs.negative);
    const positive = positiveLink ? collectText(positiveLink[0], nodes, new Set(), positiveLink[1]).join("\n\n") : "";
    const negative = negativeLink ? collectText(negativeLink[0], nodes, new Set(), negativeLink[1]).join("\n\n") : "";
    const chain: Chain = { loras: [] };
    const modelLink = asLink(inputs.model);
    if (modelLink) walkModel(modelLink[0], nodes, new Set(), chain);
    const latentLink = asLink(inputs.latent_image) ?? asLink(inputs.latent);
    const size = latentLink ? walkSize(latentLink[0], nodes, new Set()) : null;
    const fields = dedupeFields([...fieldsFrom(node)]);
    enrich(node, nodes, fields);
    passes.push({
      title: node._meta?.title || node.class_type || id,
      positive,
      negative,
      fields: dedupeFields(fields),
      loras: chain.loras,
      checkpoint: chain.checkpoint,
      vae: chain.vae,
      clipSkip: chain.clipSkip,
      size: size ? `${size.w}×${size.h}` : undefined,
    });
  }

  if (!passes.length && !Object.values(nodes).some((node) => /Checkpoint|UNET|Lora|CLIPText/i.test(node.class_type ?? ""))) {
    return null;
  }

  const first = passes[0];
  const fields: GenField[] = [];
  if (first?.checkpoint) fields.push({ label: "Model", value: first.checkpoint });
  if (first?.size) fields.push({ label: "Size", value: first.size });
  if (first) fields.push(...first.fields);
  if (first?.vae) fields.push({ label: "VAE", value: first.vae });
  if (first?.clipSkip) fields.push({ label: "Clip skip", value: first.clipSkip });

  const groups: GenGroup[] = [];
  if (first && first.loras.length) {
    groups.push({
      title: "LoRAs",
      defaultOpen: true,
      items: first.loras.map((lora) => ({
        title: lora.name,
        detail: [lora.model && `model ${lora.model}`, lora.clip && `clip ${lora.clip}`].filter(Boolean).join(" · "),
      })),
    });
  }
  passes.slice(1).forEach((pass, index) => {
    const passFields = [...pass.fields];
    if (pass.checkpoint) passFields.unshift({ label: "Model", value: pass.checkpoint });
    if (pass.size) passFields.unshift({ label: "Size", value: pass.size });
    groups.push({
      title: `Pass ${index + 2} · ${pass.title}`,
      text: [pass.positive && `Prompt\n${pass.positive}`, pass.negative && `Negative\n${pass.negative}`]
        .filter(Boolean)
        .join("\n\n"),
      fields: passFields,
      items: pass.loras.map((lora) => ({ title: lora.name, detail: lora.model })),
      defaultOpen: false,
    });
  });

  const counts = new Map<string, number>();
  for (const node of Object.values(nodes)) {
    const type = node.class_type ?? "node";
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  const items = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 18)
    .map(([title, count]) => ({ title, detail: `×${count}` }));
  groups.push({ title: `Graph · ${Object.keys(nodes).length} nodes`, items, defaultOpen: false });

  const notes: string[] = [];
  if (workflowText) {
    const workflow = tryJson(workflowText);
    if (isRecord(workflow) && Array.isArray(workflow.nodes)) {
      notes.push(`Editor workflow stored alongside the API graph (${workflow.nodes.length} nodes).`);
    }
  }
  if (passes.length > 1) notes.push(`${passes.length} sampler passes. The card shows the first; the rest are folded below.`);

  return {
    source: "comfyui",
    label: "ComfyUI",
    stealth: false,
    prompt: first?.positive ?? "",
    negative: first?.negative ?? "",
    fields: dedupeFields(fields),
    groups,
    notes,
  };
}

function fromWorkflow(data: Record<string, unknown>): GenerationView | null {
  if (!Array.isArray(data.nodes)) return null;
  const nodes = data.nodes.filter(isRecord);
  const interesting = nodes.filter((node) => /KSampler|CLIPText|Checkpoint|EmptyLatent|Lora/i.test(String(node.type ?? "")));
  if (!interesting.length) return null;
  let prompt = "";
  let negative = "";
  const fields: GenField[] = [];
  const loras: { title: string; detail?: string }[] = [];
  const texts: string[] = [];
  for (const node of nodes) {
    const type = String(node.type ?? "");
    const widgets = Array.isArray(node.widgets_values) ? node.widgets_values : [];
    if (/CLIPTextEncode/i.test(type) && typeof widgets[0] === "string") texts.push(widgets[0]);
    if (/CheckpointLoader/i.test(type) && typeof widgets[0] === "string") fields.push({ label: "Model", value: widgets[0] });
    if (/LoraLoader/i.test(type) && typeof widgets[0] === "string") {
      loras.push({ title: widgets[0], detail: widgets[1] != null ? `model ${asText(widgets[1])}` : undefined });
    }
    if (/EmptyLatent/i.test(type) && typeof widgets[0] === "number" && typeof widgets[1] === "number") {
      fields.push({ label: "Size", value: `${widgets[0]}×${widgets[1]}` });
    }
    if (/^KSampler/.test(type) && typeof widgets[0] === "number" && typeof widgets[2] === "number") {
      const labels = ["Seed", "After generate", "Steps", "CFG", "Sampler", "Scheduler", "Denoise"];
      labels.forEach((label, index) => {
        if (widgets[index] != null && label !== "After generate") fields.push({ label, value: asText(widgets[index]) });
      });
    }
  }
  prompt = texts[0] ?? "";
  negative = texts[1] ?? "";
  const groups: GenGroup[] = [];
  if (loras.length) groups.push({ title: "LoRAs", items: loras, defaultOpen: true });
  groups.push({
    title: `Workflow · ${nodes.length} nodes`,
    items: [],
    defaultOpen: false,
  });
  return {
    source: "comfyui",
    label: "ComfyUI",
    stealth: false,
    prompt,
    negative,
    fields: dedupeFields(fields),
    groups,
    notes: ["Read from the editor workflow. Widget order is best-effort when the API graph is missing."],
  };
}

export function parseComfy(promptText?: string, workflowText?: string): GenerationView | null {
  const promptJson = promptText ? tryJson(promptText) : null;
  const nodes = asPrompt(promptJson);
  if (nodes) {
    const view = fromApi(nodes, workflowText);
    if (view && (view.prompt || view.negative || view.fields.length)) return view;
  }
  const workflowJson = workflowText ? tryJson(workflowText) : null;
  if (isRecord(workflowJson)) {
    const fromEditor = fromWorkflow(workflowJson);
    if (fromEditor) return fromEditor;
  }
  if (isRecord(promptJson) && Array.isArray((promptJson as { nodes?: unknown }).nodes)) {
    return fromWorkflow(promptJson);
  }
  return null;
}
