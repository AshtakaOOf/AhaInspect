import { asText, isRecord, tryJson } from "./bytes.ts";
import type { GenField, GenGroup, GenItem, GenerationView } from "./types.ts";

export type MooshieMarkerInfo = {
  software: string;
  version?: string;
  backend?: string;
  model?: string;
  generated?: string;
  source?: string;
};

function pickFields(rows: [string, unknown][]): GenField[] {
  return rows.flatMap(([label, v]) => {
    const value = asText(v).trim();
    return value && value !== "null" && value !== "undefined" ? [{ label, value }] : [];
  });
}

export function parseMooshieMarker(raw: string): MooshieMarkerInfo | null {
  const p = tryJson(raw);
  if (!isRecord(p) || asText(p.software).trim().toLowerCase() !== "mooshieui") return null;
  const s = (k: string) => asText(p[k]).trim() || undefined;
  return { software: "MooshieUI", version: s("version"), backend: s("backend"), model: s("model"), generated: s("generated"), source: s("source") };
}

export function isMooshiePayload(data: Record<string, unknown>): boolean {
  if (!isRecord(data.sui_image_params)) return false;
  return isRecord(data.mooshie_extra) || data.sui_image_params.mooshie_version != null || isRecord(data.mooshie_scene) || isRecord(data.mooshie_comfy_partner) || (isRecord(data.sui_extra_data) && asText(data.sui_extra_data.software).toLowerCase() === "mooshieui");
}

function loraWeight(mRaw: unknown, cRaw: unknown): string | undefined {
  const m = mRaw != null ? Number(mRaw) : NaN;
  if (!Number.isFinite(m)) return undefined;
  const c = cRaw != null ? Number(cRaw) : NaN;
  return Number.isFinite(c) && c !== m ? `model ${m} · clip ${c}` : `weight ${m}`;
}

export function parseLoraItems(loras: unknown, weights?: unknown, tencWeights?: unknown): GenItem[] {
  if (loras == null || loras === "") return [];
  const wList = Array.isArray(weights) ? weights : [];
  const cList = Array.isArray(tencWeights) ? tencWeights : [];
  const arr = Array.isArray(loras)
    ? loras
    : typeof loras === "string" && loras.trim().startsWith("[")
      ? tryJson(loras.trim())
      : null;
  if (Array.isArray(arr)) {
    return arr.flatMap((entry, i): GenItem[] => {
      if (typeof entry === "string") {
        const title = entry.trim();
        return title ? [{ title, detail: loraWeight(wList[i], cList[i]) }] : [];
      }
      if (!isRecord(entry)) return [];
      const title = asText(entry.name ?? entry.lora ?? entry.model ?? entry.title).trim();
      return title
        ? [{ title, detail: loraWeight(entry.strength_model ?? entry.weight ?? entry.strength ?? wList[i], entry.strength_clip ?? entry.clip ?? cList[i]) }]
        : [];
    });
  }
  if (typeof loras !== "string") return [];
  return loras.split(/,(?![^<]*>)/).flatMap((raw): GenItem[] => {
    const entry = raw.trim().replace(/^<lora:(.*)>$/i, "$1").trim();
    const m = entry.match(/^(.*?)(?::([-+]?(?:\d+\.?\d*|\.\d+)))?(?::([-+]?(?:\d+\.?\d*|\.\d+)))?$/);
    const title = (m?.[1] ?? entry).trim();
    return title ? [{ title, detail: loraWeight(m?.[2], m?.[3]) }] : [];
  });
}

export function parseDetailSegments(prompt: string): GenItem[] {
  if (!prompt || !prompt.toLowerCase().includes("<segment:")) return [];
  const opens = [...prompt.matchAll(/(?<!\\)<segment:([^>]+)>/gi)].map((m) => ({
    end: (m.index ?? 0) + m[0].length,
    start: m.index ?? 0,
    spec: (m[1] ?? "").replace(/\/\/.*$/, "").trim(),
  }));
  return opens.flatMap((open, i): GenItem[] => {
    const parts = open.spec.split(",").map((p) => p.trim());
    const nums: number[] = [];
    while (parts.length > 1 && nums.length < 2 && /^\d*\.?\d+$/.test(parts[parts.length - 1] ?? "")) nums.unshift(parseFloat(parts.pop()!));
    const title = parts.join(",").trim();
    if (!title) return [];
    const slice = prompt.slice(open.end, opens[i + 1]?.start ?? prompt.length);
    const closeAt = slice.toLowerCase().indexOf("</segment>");
    const body = (closeAt >= 0 ? slice.slice(0, closeAt) : slice).trim();
    return [{ title, detail: `creativity ${nums[0] ?? 0.6} · threshold ${nums[1] ?? (title.toLowerCase().startsWith("yolo-") ? 0.25 : 0.1)}`, body: body || undefined }];
  });
}

const BUCKETS: [string, string][] = [["upscale_", "Upscale"], ["controlnet_", "ControlNet"], ["novelai_", "NovelAI"], ["video_", "Video"], ["local_", "Local post-processing"]];

function recordFields(obj: Record<string, unknown>, labelFor: (k: string) => string): GenField[] {
  return pickFields(
    Object.entries(obj).map(([k, v]) =>
      k === "created_unix" && Number.isFinite(Number(v)) && Number(v) > 0
        ? ["Created", new Date(Number(v) * 1000).toISOString()]
        : [labelFor(k), v],
    ),
  );
}

export function extendSwarmForMooshie(view: GenerationView, data: Record<string, unknown>, labelFor: (key: string) => string): GenerationView {
  const params = isRecord(data.sui_image_params) ? data.sui_image_params : {};
  const extra = isRecord(data.mooshie_extra) ? data.mooshie_extra : {};
  const backend = asText(extra.backend || params.mooshie_backend).trim();
  const buckets = new Map<string, GenField[]>();
  let characters: GenItem[] = [];
  let localLoras: GenItem[] = [];

  for (const [k, v] of Object.entries(extra)) {
    if (k === "software") continue;
    if (k === "novelai_characters") {
      const raw = Array.isArray(v) ? v : typeof v === "string" ? tryJson(v) : null;
      if (Array.isArray(raw)) {
        characters = raw.filter(isRecord).map((c) => ({
          title: asText(c.prompt).trim() || "Character",
          detail: [isRecord(c.center) ? `${asText(c.center.x)}, ${asText(c.center.y)}` : "", c.enabled === false ? "disabled" : ""].filter(Boolean).join(" · ") || undefined,
          body: asText(c.negative_prompt).trim() ? `Negative: ${asText(c.negative_prompt).trim()}` : undefined,
        }));
      }
      continue;
    }
    if (k === "local_loras" && (localLoras = parseLoraItems(asText(v))).length) continue;
    const val = asText(v).trim();
    if (!val || val === "null" || val === "undefined") continue;
    const match = k === "face_detail" ? (["local_", "Local post-processing"] as [string, string]) : BUCKETS.find(([p]) => k.startsWith(p));
    const title = match ? match[1] : "MooshieUI";
    const key = match && k.startsWith(match[0]) ? k.slice(match[0].length) : k;
    buckets.set(title, [...(buckets.get(title) ?? []), { label: labelFor(key), value: val }]);
  }

  const added: GenGroup[] = [];
  const segments = parseDetailSegments(view.prompt);
  if (segments.length) added.push({ title: "Detail segments", items: segments, defaultOpen: true });
  for (const [title, fields] of buckets) {
    const items = title === "Local post-processing" && localLoras.length ? localLoras : undefined;
    if (items) localLoras = [];
    added.push({ title, fields, items, defaultOpen: true });
  }
  if (localLoras.length) added.push({ title: "Local post-processing", items: localLoras, defaultOpen: true });
  if (characters.length) added.push({ title: "Characters", items: characters, defaultOpen: true });
  if (isRecord(data.mooshie_comfy_partner)) added.push({ title: "Comfy Partner", fields: recordFields(data.mooshie_comfy_partner, labelFor), defaultOpen: true });
  if (isRecord(data.mooshie_scene)) added.push({ title: "Scene Director", fields: recordFields(data.mooshie_scene, labelFor), defaultOpen: true });

  const otherIdx = view.groups.findIndex((g) => g.title === "Other parameters");
  const groups = otherIdx >= 0 ? [...view.groups.slice(0, otherIdx), ...added, ...view.groups.slice(otherIdx)] : [...view.groups, ...added];
  const recovered = asText(extra.recovered).trim();
  const notes = recovered ? [`Recovered via ${recovered.replace(/_/g, " ")}.`, ...view.notes] : view.notes;
  return {
    ...view,
    source: "mooshieui",
    label: backend === "novelai" ? "MooshieUI (NovelAI)" : "MooshieUI",
    fields: backend ? [...view.fields, { label: "Backend", value: backend }] : view.fields,
    groups,
    notes,
  };
}

export function decorateNovelAiWithMooshieMarker(view: GenerationView, marker: MooshieMarkerInfo): GenerationView {
  const fields = marker.model && !view.fields.some((f) => f.label === "Model") ? [{ label: "Model", value: marker.model }, ...view.fields] : view.fields;
  const markerFields = pickFields([["Software", marker.software], ["Version", marker.version], ["Backend", marker.backend], ["Source", marker.source], ["Model ID", marker.model], ["Generated", marker.generated]]);
  const groups = markerFields.length ? [{ title: "MooshieUI", fields: markerFields, defaultOpen: true }, ...view.groups] : view.groups;
  return { ...view, source: "mooshieui", label: "MooshieUI (NovelAI)", fields, groups };
}
