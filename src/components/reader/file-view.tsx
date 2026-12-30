import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { formatBytes, formatParams } from "@/lib/reader/bytes";
import { computeBlobPerceptualHash } from "@/lib/reader/fingerprint";
import {
  isTrustMarkCached,
  scanTrustMark,
  type TrustMarkProgress,
  type TrustMarkScanResult,
} from "@/lib/reader/trustmark";
import type {
  ContainerFormat,
  GenField,
  GenGroup,
  GenerationView,
  MetaSection,
  ReadResult,
} from "@/lib/reader/types";
import { Icon } from "./icon";
import "./reader.css";

export type OpenFile = {
  id: string;
  name: string;
  type: string;
  size: number;
  url: string;
  thumb: string | null;
  blob: Blob;
  preview: boolean;
  phase: "reading" | "ready" | "error";
  result?: ReadResult;
  error?: string;
};

function CellValue({ value }: { value: string }) {
  const lines = value.split("\n").length;
  const block = value.includes("\n") || value.length > 180;
  const collapsible = lines > 8 || value.length > 600;
  const [open, setOpen] = useState(false);
  if (!block) return value;
  return (
    <div className={collapsible && !open ? "long" : "long open"}>
      <pre>{value}</pre>
      {collapsible ? (
        <button type="button" className="longToggle" aria-expanded={open} onClick={() => setOpen((next) => !next)}>
          <Icon name="expand_more" size={16} />
          {open ? "Collapse" : "Expand"}
        </button>
      ) : null}
    </div>
  );
}

function KvTable({ rows }: { rows: { key: string; value: string }[] }) {
  if (!rows.length) return null;
  return (
    <table className="metaTable">
      <tbody>
        {rows.map((row, index) => (
          <tr key={`${row.key}-${index}`}>
            <th scope="row">{row.key}</th>
            <td>
              <CellValue value={row.value} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function fieldsToRows(fields: GenField[]) {
  return fields.map((field) => ({ key: field.label, value: field.value }));
}

function groupRows(group: GenGroup) {
  return [
    ...(group.text ? [{ key: "text", value: group.text }] : []),
    ...fieldsToRows(group.fields ?? []),
    ...(group.items ?? []).map((item) => ({
      key: item.title,
      value: [item.detail, item.body].filter(Boolean).join("\n"),
    })),
  ];
}

type View = { scale: number; x: number; y: number };

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function ImageMagnifier({ src, name, openSignal }: { src: string; name: string; openSignal: number }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>({ scale: 1, x: 0, y: 0 });
  const [natural, setNatural] = useState({ w: 0, h: 0 });
  const [dragging, setDragging] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const viewRef = useRef(view);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ x: number; y: number; px: number; py: number; moved: boolean; onImage: boolean } | null>(null);
  const pinch = useRef<{ dist: number; scale: number; x: number; y: number } | null>(null);

  function commit(next: View) {
    viewRef.current = next;
    setView(next);
  }

  function place() {
    const stage = stageRef.current;
    const img = imgRef.current;
    if (!stage || !img?.naturalWidth || stage.clientWidth < 8) return;
    const scale = Math.min((stage.clientWidth - 64) / img.naturalWidth, (stage.clientHeight - 64) / img.naturalHeight);
    const w = img.naturalWidth * scale;
    const h = img.naturalHeight * scale;
    commit({ scale, x: (stage.clientWidth - w) / 2, y: (stage.clientHeight - h) / 2 });
  }

  function zoomBy(factor: number, origin?: { x: number; y: number }) {
    const stage = stageRef.current;
    if (!stage) return;
    const current = viewRef.current;
    const next = clamp(current.scale * factor, 0.05, 8);
    const ox = origin?.x ?? stage.clientWidth / 2;
    const oy = origin?.y ?? stage.clientHeight / 2;
    const ratio = next / current.scale;
    commit({ scale: next, x: ox - (ox - current.x) * ratio, y: oy - (oy - current.y) * ratio });
  }

  const seen = useRef(openSignal);
  useEffect(() => {
    if (seen.current === openSignal) return;
    seen.current = openSignal;
    if (openSignal > 0) setOpen(true);
  }, [openSignal]);

  useLayoutEffect(() => {
    if (!open) return;
    let frame = 0;
    let tries = 0;
    const run = () => {
      tries += 1;
      const stage = stageRef.current;
      if (!stage || stage.clientWidth < 8 || !imgRef.current?.naturalWidth) {
        if (tries < 30) frame = requestAnimationFrame(run);
        return;
      }
      place();
    };
    frame = requestAnimationFrame(run);
    return () => cancelAnimationFrame(frame);
  }, [open, src]);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    stageRef.current?.focus();
    const onWheel = (event: WheelEvent) => {
      const stage = stageRef.current;
      if (!stage) return;
      event.preventDefault();
      const rect = stage.getBoundingClientRect();
      zoomBy(event.deltaY < 0 ? 1.12 : 1 / 1.12, { x: event.clientX - rect.left, y: event.clientY - rect.top });
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest("button")) return;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Without capture, dragging still works inside the overlay.
    }
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 1) {
      const current = viewRef.current;
      drag.current = {
        x: current.x,
        y: current.y,
        px: event.clientX,
        py: event.clientY,
        moved: false,
        onImage: event.target === imgRef.current,
      };
      pinch.current = null;
    } else if (pointers.current.size >= 2) {
      drag.current = null;
      setDragging(false);
      const [a, b] = [...pointers.current.values()];
      const current = viewRef.current;
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, scale: current.scale, x: current.x, y: current.y };
    }
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const stage = stageRef.current;
    if (pointers.current.size >= 2 && pinch.current && stage) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const next = clamp(pinch.current.scale * (dist / pinch.current.dist), 0.05, 8);
      const rect = stage.getBoundingClientRect();
      const ox = (a.x + b.x) / 2 - rect.left;
      const oy = (a.y + b.y) / 2 - rect.top;
      const ratio = next / pinch.current.scale;
      commit({ scale: next, x: ox - (ox - pinch.current.x) * ratio, y: oy - (oy - pinch.current.y) * ratio });
      return;
    }
    const start = drag.current;
    if (!start) return;
    const dx = event.clientX - start.px;
    const dy = event.clientY - start.py;
    if (!start.moved && Math.hypot(dx, dy) < 4) return;
    start.moved = true;
    setDragging(true);
    commit({ scale: viewRef.current.scale, x: start.x + dx, y: start.y + dy });
  }

  function onPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const start = drag.current;
    pointers.current.delete(event.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (pointers.current.size === 1) {
      const [left] = [...pointers.current.values()];
      const current = viewRef.current;
      drag.current = { x: current.x, y: current.y, px: left.x, py: left.y, moved: true, onImage: true };
    } else {
      drag.current = null;
      setDragging(false);
      if (start && !start.moved && !start.onImage) setOpen(false);
    }
  }

  const overlay = (
    <div
      ref={stageRef}
      className={`lightbox${dragging ? " isDragging" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={name}
      tabIndex={-1}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <button type="button" className="lightboxClose" aria-label="Close image" onClick={() => setOpen(false)}>
        <Icon name="close" />
      </button>
      <img
        ref={imgRef}
        src={src}
        alt=""
        draggable={false}
        onLoad={(event) => {
          const img = event.currentTarget;
          setNatural({ w: img.naturalWidth, h: img.naturalHeight });
          requestAnimationFrame(() => place());
        }}
        style={{
          width: natural.w || undefined,
          height: natural.h || undefined,
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
        }}
      />
    </div>
  );

  return open && typeof document !== "undefined" ? createPortal(overlay, document.body) : null;
}

function TensorBlock({ result }: { result: ReadResult }) {
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const tensors = result.tensors ?? [];
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = q ? tensors.filter((row) => row.name.toLowerCase().includes(q) || row.dtype.toLowerCase().includes(q)) : tensors;
    return showAll || q ? matched : matched.slice(0, 80);
  }, [query, showAll, tensors]);

  return (
    <div>
      <input className="filter" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filter tensors" />
      <div className="tensorWrap">
        <table className="tensorTable">
          <thead>
            <tr>
              <th>Identifier</th>
              <th style={{ width: "20%" }}>Shape</th>
              <th style={{ width: "12%" }}>Precision</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={row.name}>
                <td>{row.name}</td>
                <td style={{ whiteSpace: "nowrap" }}>[{row.shape.join(", ")}]</td>
                <td>{row.dtype}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!query && tensors.length > 80 ? (
        <button type="button" className="textBtn" onClick={() => setShowAll((value) => !value)}>
          {showAll ? "Show fewer" : `Show all ${tensors.length.toLocaleString()}`}
        </button>
      ) : null}
    </div>
  );
}

function Sections({ items, defaultOpen }: { items: { title: string; content: ReactNode }[]; defaultOpen: number }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="sections">
      {items.map((item, index) => {
        const on = open === index;
        return (
          <section key={`${item.title}-${index}`}>
            <button type="button" className="sectionHead" aria-expanded={on} onClick={() => setOpen(on ? -1 : index)}>
              <Icon name="expand_more" size={18} />
              <span>{item.title ? item.title.charAt(0).toUpperCase() + item.title.slice(1) : item.title}</span>
            </button>
            {on ? <div className="sectionBody">{item.content}</div> : null}
          </section>
        );
      })}
    </div>
  );
}

const TRUSTMARK_FORMATS = new Set<ContainerFormat>(["png", "webp", "jpeg", "avif"]);

function formatProgressLabel(progress: TrustMarkProgress): string {
  if (progress.phase === "downloading") {
    const pct =
      progress.loaded && progress.total
        ? Math.min(100, Math.round((progress.loaded / progress.total) * 100))
        : 0;
    return `Downloading decoder_P.onnx (${pct}%)…`;
  }
  if (progress.phase === "verifying") return "Verifying SHA-256 checksum…";
  if (progress.phase === "loading") return "Loading ONNX Runtime…";
  return "Scanning pixels…";
}

function ProvenanceBlock({ file, result }: { file: OpenFile; result: ReadResult }) {
  const [cached, setCached] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState<TrustMarkProgress | null>(null);
  const [tmResult, setTmResult] = useState<TrustMarkScanResult | null>(null);
  const [tmError, setTmError] = useState<string | null>(null);
  const [phash, setPhash] = useState<string | null>(null);
  const activeIdRef = useRef(file.id);

  useEffect(() => {
    activeIdRef.current = file.id;
    setScanning(false);
    setProgress(null);
    setTmResult(null);
    setTmError(null);
    setPhash(null);
    let cancelled = false;
    void isTrustMarkCached().then((hit) => {
      if (!cancelled) setCached(hit);
    });
    return () => {
      cancelled = true;
    };
  }, [file.id]);

  const canScanTrustmark = !!result.format && TRUSTMARK_FORMATS.has(result.format);

  async function runScan() {
    if (scanning || !canScanTrustmark) return;
    const targetId = file.id;
    setScanning(true);
    setTmError(null);
    setProgress({ phase: "downloading", loaded: 0, total: 47_400_467 });
    try {
      const [tm, fp] = await Promise.all([
        scanTrustMark(file.blob, (next) => {
          if (activeIdRef.current === targetId) setProgress(next);
        }),
        computeBlobPerceptualHash(file.blob).catch(() => null),
      ]);
      if (activeIdRef.current !== targetId) return;
      setTmResult(tm);
      setPhash(fp);
      setCached(true);
    } catch (err: unknown) {
      if (activeIdRef.current === targetId) {
        setTmError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (activeIdRef.current === targetId) {
        setScanning(false);
        setProgress(null);
      }
    }
  }

  const p = result.provenance;
  const rows: { key: string; value: string }[] = [];
  if (p) {
    if (p.isAiDisclosed || p.xmpFound) {
      rows.push({
        key: "ai_disclosure",
        value: p.isAiDisclosed ? "Yes (IPTC)" : "XMP present (no AI disclosure tag)",
      });
    }
    if (p.sourceTypeLabel) {
      rows.push({
        key: "digital_source_type",
        value:
          p.digitalSourceType && p.digitalSourceType !== p.sourceTypeLabel
            ? `${p.sourceTypeLabel} (${p.digitalSourceType})`
            : p.sourceTypeLabel,
      });
    }
    if (p.creatorTool) rows.push({ key: "creator_tool", value: p.creatorTool });
    if (p.c2paPresent) rows.push({ key: "c2pa", value: "Present" });
    if (p.containerCarrier) rows.push({ key: "metadata_carrier", value: p.containerCarrier });
    if (p.stealthFound) {
      rows.push({
        key: "stealth_alpha",
        value: p.stealthOnly ? "Recovered (container chunks stripped)" : "Present",
      });
    }
    if (p.mooshieMarker) {
      const m = p.mooshieMarker;
      const summary = [
        m.software,
        m.version ? `v${m.version}` : "",
        m.backend,
        m.source,
        m.model,
        m.generated,
      ]
        .filter(Boolean)
        .join(" · ");
      rows.push({ key: "mooshieui_marker", value: summary });
    }
  }
  if (phash) rows.push({ key: "perceptual_hash", value: phash });
  if (tmResult) {
    rows.push({
      key: "trustmark_status",
      value:
        tmResult.status === "mooshieui"
          ? "MooshieUI TrustMark (Bch5)"
          : tmResult.status === "third_party"
            ? `Third-party TrustMark (${tmResult.version ?? "BCH"})`
            : "No readable TrustMark P watermark",
    });
    if (tmResult.mooshieIdHex) {
      rows.push({ key: "trustmark_id", value: tmResult.mooshieIdHex });
    }
  }

  return (
    <div>
      <KvTable rows={rows} />
      {canScanTrustmark ? (
        <div className="provActions">
          <button
            type="button"
            className="textBtn"
            disabled={scanning}
            onClick={() => void runScan()}
          >
            {scanning
              ? formatProgressLabel(progress ?? { phase: "scanning" })
              : tmResult
                ? "Rescan TrustMark & pHash"
                : "Scan TrustMark watermark"}
          </button>
          <span className="provHint">
            {cached
              ? "Adobe decoder_P.onnx cached locally in this browser."
              : "Downloads Adobe decoder_P.onnx (~45 MB, SHA-256 verified, cached locally). Files stay in this browser."}
          </span>
        </div>
      ) : null}
      {tmError ? (
        <p className="notice bad">
          <Icon name="error" />
          <span>{tmError}</span>
        </p>
      ) : null}
    </div>
  );
}

export function FileView({ file, magnify }: { file: OpenFile; magnify: number }) {
  const result = file.result;
  const prov = result?.provenance;
  const hasProvSignal = Boolean(
    prov &&
      (prov.xmpFound ||
        prov.isAiDisclosed ||
        prov.c2paPresent ||
        prov.stealthFound ||
        prov.mooshieMarker ||
        prov.containerCarrier),
  );
  const canScanTrustmark = Boolean(result?.format && TRUSTMARK_FORMATS.has(result.format));
  const notes = [...(result?.generation?.notes ?? [])];
  if (result && !result.generation && !hasProvSignal && file.phase === "ready" && result.kind !== "model" && !result.sections.length) {
    notes.push("No metadata found in this file.");
  }
  const general = [
    { key: "file_name", value: file.name },
    { key: "file_size", value: formatBytes(file.size) },
    { key: "mime_type", value: file.type || result?.mime || "—" },
    ...(result?.width && result.height ? [{ key: "dimensions", value: `${result.width}×${result.height}` }] : []),
    ...(result?.color ? [{ key: "color", value: result.color }] : []),
    { key: "hash_sha256", value: result?.sha256 || result?.shaNote || (file.phase === "reading" ? "Computing..." : "—") },
    ...notes.map((note, index) => ({ key: index === 0 ? "note" : `note_${index + 1}`, value: note })),
  ];

  const items: { title: string; content: ReactNode }[] = [{ title: "General", content: <KvTable rows={general} /> }];
  if (result?.generation) {
    const generation: GenerationView = result.generation;
    const rows = [
      ...(generation.stealth ? [{ key: "stealth", value: "yes" }] : []),
      ...(generation.prompt ? [{ key: "prompt", value: generation.prompt }] : []),
      ...(generation.negative ? [{ key: "negative_prompt", value: generation.negative }] : []),
      ...fieldsToRows(generation.fields),
    ];
    items.push({ title: "parameters", content: <KvTable rows={rows} /> });
    for (const group of generation.groups) items.push({ title: group.title, content: <KvTable rows={groupRows(group)} /> });
  }
  if (result && (hasProvSignal || canScanTrustmark)) {
    items.push({
      title: "Provenance & watermark",
      content: <ProvenanceBlock file={file} result={result} />,
    });
  }
  if (result?.modelSpec) {
    items.push({
      title: "metadata",
      content: (
        <>
          {result.modelSpec.thumbnail ? <img className="specThumb" src={result.modelSpec.thumbnail} alt="" /> : null}
          <KvTable rows={fieldsToRows(result.modelSpec.fields)} />
        </>
      ),
    });
  }
  if (result?.kind === "model") {
    const summary = result.tensorSummary;
    const rows = [
      ...(summary
        ? [
            { key: "parameter_count", value: formatParams(summary.params) },
            { key: "tensor_count", value: summary.count.toLocaleString() },
            { key: "tensor_dtypes", value: summary.dtypes.join(", ") || "—" },
          ]
        : []),
      ...fieldsToRows(result.modelFields ?? []),
    ];
    if (rows.length) items.push({ title: "Model", content: <KvTable rows={rows} /> });
    if (result.tensors?.length) items.push({ title: "Tensors", content: <TensorBlock result={result} /> });
  }
  for (const section of result?.sections.filter((section: MetaSection) => section.id !== "summary") ?? []) {
    items.push({ title: section.title, content: <KvTable rows={section.rows} /> });
  }

  const embedded = items.findIndex((item) => item.title.startsWith("Also embedded"));
  const paramsIdx = items.findIndex((item) => item.title === "parameters");
  const provIdx = items.findIndex((item) => item.title === "Provenance & watermark");
  const hasProvOpenSignal = Boolean(
    prov && (prov.isAiDisclosed || prov.c2paPresent || prov.stealthFound || prov.mooshieMarker),
  );
  const openIndex =
    embedded >= 0
      ? embedded
      : paramsIdx >= 0
        ? paramsIdx
        : !result?.generation && hasProvOpenSignal && provIdx >= 0
          ? provIdx
          : 0;

  return (
    <div className="view">
      {file.preview ? <ImageMagnifier src={file.url} name={file.name} openSignal={magnify} /> : null}
      {file.phase === "error" ? (
        <p className="notice bad">
          <Icon name="error" />
          <span>{file.error ?? "The file could not be read."}</span>
        </p>
      ) : null}
      {file.phase === "reading" && !result ? <p className="note">Reading metadata…</p> : null}
      {result?.generation ? <h2 className="metaType">{result.generation.label}</h2> : null}
      {result?.modelSpec ? (
        <h2 className="metaType">ModelSpec</h2>
      ) : null}
      {file.phase !== "reading" || result ? <Sections key={file.id} items={items} defaultOpen={result?.generation || hasProvOpenSignal ? openIndex : 0} /> : null}
    </div>
  );
}
