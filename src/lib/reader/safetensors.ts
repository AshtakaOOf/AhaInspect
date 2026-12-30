import { asText, isRecord } from "./bytes.ts";
import type { GenField, ModelSpec, TensorRow } from "./types.ts";

const HEADER_CAP = 32 * 1024 * 1024;

const PREFERRED = [
  "ss_base_model_version",
  "ss_sd_model_name",
  "ss_clip_skip",
  "ss_v2",
  "ss_output_name",
  "ss_resolution",
];

const SPEC_ORDER = [
  "sai_model_spec",
  "architecture",
  "implementation",
  "implementation_version",
  "title",
  "description",
  "author",
  "date",
  "license",
  "resolution",
  "prediction_type",
  "timestep_range",
  "encoder_layer",
  "preprocessor",
  "trigger_phrase",
  "usage_hint",
  "is_negative_embedding",
  "unet_dtype",
  "vae_dtype",
  "data_format",
  "format_type",
  "language",
  "format_template",
  "tags",
  "merged_from",
  "hash_sha256",
];

export type SafetensorRead = {
  metadata: Record<string, string>;
  fields: GenField[];
  tensors: TensorRow[];
  dtypes: string[];
  params: bigint;
  modelSpec: ModelSpec | null;
};

async function headerJson(file: Blob): Promise<unknown | null> {
  if (file.size < 10) return null;
  const prefix = new DataView(await file.slice(0, 8).arrayBuffer());
  const size = Number(prefix.getBigUint64(0, true));
  if (!Number.isSafeInteger(size) || size < 2 || size > HEADER_CAP || 8 + size > file.size) return null;
  const raw = new Uint8Array(await file.slice(8, 8 + size).arrayBuffer());
  if (raw[0] !== 0x7b) return null;
  try {
    return JSON.parse(new TextDecoder().decode(raw)) as unknown;
  } catch {
    return null;
  }
}

function tensorCount(shape: number[]): bigint {
  return shape.reduce((total, dim) => total * BigInt(Math.max(0, Math.trunc(dim))), 1n);
}

function readShape(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null;
  const shape = value.map((dim) => Number(dim));
  if (shape.some((dim) => !Number.isFinite(dim))) return null;
  return shape;
}

function readModelSpec(metadata: Record<string, string>): ModelSpec | null {
  const map = new Map<string, string>();
  for (const [key, value] of Object.entries(metadata)) {
    if (!key.startsWith("modelspec.") || !value) continue;
    map.set(key.slice("modelspec.".length), value);
  }
  if (!map.size) return null;
  const thumb = map.get("thumbnail") ?? "";
  const thumbnail = /^data:image\/[a-z0-9.+-]+;base64,/i.test(thumb) ? thumb : null;
  const fields: GenField[] = [];
  const seen = new Set<string>();
  for (const key of SPEC_ORDER) {
    const value = map.get(key);
    if (!value) continue;
    seen.add(key);
    fields.push({ label: key, value });
  }
  if (!thumbnail && map.has("thumbnail")) {
    seen.add("thumbnail");
    fields.push({ label: "thumbnail", value: map.get("thumbnail") ?? "" });
  }
  for (const key of [...map.keys()].sort()) {
    if (seen.has(key) || key === "thumbnail") continue;
    fields.push({ label: key, value: map.get(key) ?? "" });
  }
  return { version: map.get("sai_model_spec") ?? null, fields, thumbnail };
}

export async function readSafetensors(file: Blob): Promise<SafetensorRead | null> {
  const parsed = await headerJson(file);
  if (!isRecord(parsed)) return null;

  const metadata: Record<string, string> = {};
  if (isRecord(parsed.__metadata__)) {
    for (const [key, value] of Object.entries(parsed.__metadata__)) metadata[key] = asText(value);
  }

  const tensors: TensorRow[] = [];
  const dtypes = new Set<string>();
  let params = 0n;
  for (const [name, value] of Object.entries(parsed)) {
    if (name === "__metadata__" || !isRecord(value) || typeof value.dtype !== "string") continue;
    const shape = readShape(value.shape);
    if (!shape) continue;
    const count = tensorCount(shape);
    params += count;
    dtypes.add(value.dtype);
    tensors.push({ name, dtype: value.dtype, shape, params: count });
  }
  if (!tensors.length && !Object.keys(metadata).length) return null;

  const fields = PREFERRED.filter((key) => metadata[key]).map((key) => ({ label: key, value: metadata[key] }));
  return { metadata, fields, tensors, dtypes: [...dtypes], params, modelSpec: readModelSpec(metadata) };
}
