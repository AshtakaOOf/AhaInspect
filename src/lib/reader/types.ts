export type GenField = { label: string; value: string };

export type GenItem = { title: string; detail?: string; body?: string };

export type GenGroup = {
  title: string;
  fields?: GenField[];
  text?: string;
  items?: GenItem[];
  defaultOpen?: boolean;
};

export type GenerationSource =
  | "automatic1111"
  | "forge"
  | "sdnext"
  | "invokeai"
  | "novelai"
  | "swarmui"
  | "comfyui"
  | "fooocus"
  | "mooshieui";

export type ContainerFormat =
  | "png"
  | "jpeg"
  | "webp"
  | "jxl"
  | "mp4"
  | "avif"
  | "gif"
  | "unknown";

export type MooshieMarkerInfo = {
  software: string;
  version?: string;
  backend?: string;
  model?: string;
  generated?: string;
  source?: string;
};

export type ProvenanceInfo = {
  xmpFound: boolean;
  isAiDisclosed: boolean;
  digitalSourceType: string | null;
  sourceTypeLabel: string | null;
  creatorTool: string | null;
  c2paPresent: boolean;
  stealthFound: boolean;
  stealthOnly: boolean;
  containerCarrier: string | null;
  mooshieMarker: MooshieMarkerInfo | null;
};

export type GenerationView = {
  source: GenerationSource;
  label: string;
  stealth: boolean;
  prompt: string;
  negative: string;
  fields: GenField[];
  groups: GenGroup[];
  notes: string[];
  /** Chunk or marker the raw record was read from, such as Comment or prompt. */
  sourceKey?: string;
  /** Original parameter block, kept for the Source metadata field. */
  original?: string;
};

export type MetaRow = { key: string; value: string; json?: boolean };

export type MetaSection = {
  id: string;
  title: string;
  rows: MetaRow[];
  defaultOpen?: boolean;
};

export type ModelSpec = {
  version: string | null;
  fields: GenField[];
  thumbnail: string | null;
};

export type TensorRow = {
  name: string;
  dtype: string;
  shape: number[];
  params: bigint;
};

export type ReadResult = {
  kind: "image" | "video" | "model" | "other";
  format?: ContainerFormat;
  mime: string;
  width?: number;
  height?: number;
  color?: string;
  generation: GenerationView | null;
  provenance?: ProvenanceInfo;
  sections: MetaSection[];
  tensors?: TensorRow[];
  tensorSummary?: { count: number; params: bigint; dtypes: string[] };
  modelFields?: GenField[];
  modelSpec?: ModelSpec | null;
  sha256: string | null;
  shaNote?: string;
};

export type TextEntry = { key: string; value: string };
