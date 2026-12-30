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

const BUCKETS: [string, string][] = [
  ["upscale_", "Upscale"],
  ["controlnet_", "ControlNet"],
  ["novelai_", "NovelAI"],
  ["video_", "Video"],
  ["local_", "Local post-processing"],
];

function pickFields(rows: [string, unknown][]): GenField[] {
  return rows.flatMap(([label, value]) => {
    const text = asText(value).trim();
    return text && text !== "null" && text !== "undefined" ? [{ label, value: text }] : [];
  });
}

function bucketFor(key: string): [string, string] | null {
  if (key === "face_detail") return ["", "Local post-processing"];
  return BUCKETS.find(([prefix]) => key.startsWith(prefix)) ?? null;
}

export function parseMooshieMarker(raw: string): MooshieMarkerInfo | null {
  const parsed = tryJson(raw);
  if (!isRecord(parsed) || asText(parsed.software).trim().toLowerCase() !== "mooshieui") return null;
  const text = (key: string) => asText(parsed[key]).trim() || undefined;
  return {
    software: "MooshieUI",
    version: text("version"),
    backend: text("backend"),
    model: text("model"),
    generated: text("generated"),
    source: text("source"),
  };
}

export function isMooshiePayload(data: Record<string, unknown>): boolean {
  if (!isRecord(data.sui_image_params)) return false;
  return (
    isRecord(data.mooshie_extra) ||
    data.sui_image_params.mooshie_version != null ||
    isRecord(data.mooshie_scene) ||
    isRecord(data.mooshie_comfy_partner) ||
    (isRecord(data.sui_extra_data) && asText(data.sui_extra_data.software).toLowerCase() === "mooshieui")
  );
}

export function parseDetailSegments(prompt: string): GenItem[] {
  if (!prompt.toLowerCase().includes("<segment:")) return [];
  const opens = [...prompt.matchAll(/(?<!\\)<segment:([^>]+)>/gi)].map((match) => ({
    end: (match.index ?? 0) + match[0].length,
    start: match.index ?? 0,
    spec: (match[1] ?? "").replace(/\/\/.*$/, "").trim(),
  }));
  return opens.flatMap((open, index): GenItem[] => {
    const parts = open.spec.split(",").map((part) => part.trim()).filter(Boolean);
    const nums: string[] = [];
    while (parts.length > 1 && nums.length < 2 && /^\d*\.?\d+$/.test(parts[parts.length - 1] ?? "")) {
      nums.unshift(parts.pop() ?? "");
    }
    const title = parts.join(", ").trim();
    if (!title) return [];
    const slice = prompt.slice(open.end, opens[index + 1]?.start ?? prompt.length);
    const closeAt = slice.toLowerCase().indexOf("</segment>");
    const body = (closeAt >= 0 ? slice.slice(0, closeAt) : slice).trim();
    const detail = [nums[0] ? `creativity ${nums[0]}` : "", nums[1] ? `threshold ${nums[1]}` : ""].filter(Boolean).join(" · ");
    return [{ title, detail: detail || undefined, body: body || undefined }];
  });
}

function characterItems(value: unknown): GenItem[] {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? tryJson(value) : null;
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRecord).map((character) => ({
    title: asText(character.prompt).trim() || "Character",
    detail:
      [isRecord(character.center) ? `${asText(character.center.x)}, ${asText(character.center.y)}` : "", character.enabled === false ? "disabled" : ""]
        .filter(Boolean)
        .join(" · ") || undefined,
    body: asText(character.negative_prompt).trim() ? `Negative: ${asText(character.negative_prompt).trim()}` : undefined,
  }));
}

function recordFields(obj: Record<string, unknown>, labelFor: (key: string) => string): GenField[] {
  return pickFields(
    Object.entries(obj).map(([key, value]) =>
      key === "created_unix" && Number.isFinite(Number(value)) && Number(value) > 0
        ? ["Created", new Date(Number(value) * 1000).toISOString()]
        : [labelFor(key), value],
    ),
  );
}

export function extendSwarmForMooshie(
  view: GenerationView,
  data: Record<string, unknown>,
  labelFor: (key: string) => string,
  lorasFrom: (value: unknown) => GenItem[],
): GenerationView {
  const params = isRecord(data.sui_image_params) ? data.sui_image_params : {};
  const extra = isRecord(data.mooshie_extra) ? data.mooshie_extra : {};
  const backend = asText(extra.backend || params.mooshie_backend).trim();
  const buckets = new Map<string, GenField[]>();
  const localLoras = lorasFrom(extra.local_loras);
  let characters: GenItem[] = [];

  for (const [key, value] of Object.entries(extra)) {
    if (key === "software" || key === "local_loras" || key === "recovered") continue;
    if (key === "novelai_characters") {
      characters = characterItems(value);
      continue;
    }
    const text = asText(value).trim();
    if (!text || text === "null" || text === "undefined") continue;
    const bucket = bucketFor(key);
    const title = bucket?.[1] ?? "MooshieUI";
    const labelKey = bucket && key.startsWith(bucket[0]) ? key.slice(bucket[0].length) : key;
    buckets.set(title, [...(buckets.get(title) ?? []), { label: labelFor(labelKey), value: text }]);
  }

  const added: GenGroup[] = [];
  const segments = parseDetailSegments(view.prompt);
  if (segments.length) added.push({ title: "Detail segments", items: segments, defaultOpen: true });
  let usedLocal = false;
  for (const [title, fields] of buckets) {
    const items = title === "Local post-processing" && localLoras.length ? localLoras : undefined;
    if (items) usedLocal = true;
    added.push({ title, fields, items, defaultOpen: true });
  }
  if (!usedLocal && localLoras.length) added.push({ title: "Local post-processing", items: localLoras, defaultOpen: true });
  if (characters.length) added.push({ title: "Characters", items: characters, defaultOpen: true });
  if (isRecord(data.mooshie_comfy_partner)) {
    added.push({ title: "Comfy Partner", fields: recordFields(data.mooshie_comfy_partner, labelFor), defaultOpen: true });
  }
  if (isRecord(data.mooshie_scene)) added.push({ title: "Scene Director", fields: recordFields(data.mooshie_scene, labelFor), defaultOpen: true });

  const otherIdx = view.groups.findIndex((group) => group.title === "Other parameters");
  const groups = otherIdx >= 0 ? [...view.groups.slice(0, otherIdx), ...added, ...view.groups.slice(otherIdx)] : [...view.groups, ...added];
  const recovered = asText(extra.recovered).trim();
  return {
    ...view,
    source: "mooshieui",
    label: backend === "novelai" ? "MooshieUI (NovelAI)" : "MooshieUI",
    fields: backend ? [...view.fields, { label: "Backend", value: backend }] : view.fields,
    groups,
    notes: recovered ? [`Recovered via ${recovered.replace(/_/g, " ")}.`, ...view.notes] : view.notes,
  };
}

export function decorateNovelAiWithMooshieMarker(view: GenerationView, marker: MooshieMarkerInfo): GenerationView {
  const hasModel = view.fields.some((field) => field.label === "Model");
  const fields = marker.model && !hasModel ? [{ label: "Model", value: marker.model }, ...view.fields] : view.fields;
  const markerFields = pickFields([
    ["Version", marker.version],
    ["Backend", marker.backend],
    ["Source", marker.source],
    ["Generated", marker.generated],
    ["Model", hasModel && marker.model && !view.fields.some((field) => field.label === "Model" && field.value === marker.model) ? marker.model : ""],
  ]);
  const groups = markerFields.length ? [{ title: "MooshieUI", fields: markerFields, defaultOpen: true }, ...view.groups] : view.groups;
  return { ...view, source: "mooshieui", label: "MooshieUI (NovelAI)", fields, groups };
}
