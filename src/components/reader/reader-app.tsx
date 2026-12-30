import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { readFileMetadata } from "@/lib/reader/read";
import { clearStoredFiles, deleteStoredFile, loadStoredFiles, saveStoredFile } from "@/lib/reader/session-db";
import { applyTheme, getThemeChoice, prefersDark, setThemeChoice } from "@/lib/theme";
import { FileView, type OpenFile } from "./file-view";
import { Icon } from "./icon";
import "./reader.css";

function formatFileName(name: string, length = 16) {
  if (name.length <= length) return name;
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot) : "";
  const keep = Math.max(1, length - ext.length - 1);
  return `${name.slice(0, keep)}…${ext}`;
}

function isPreviewable(name: string, type: string) {
  if (type.startsWith("image/")) return true;
  return /\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(name);
}

function makeThumb(blob: Blob): Promise<string | null> {
  if (!isPreviewable(blob instanceof File ? blob.name : "", blob.type) || typeof createImageBitmap !== "function") {
    return Promise.resolve(null);
  }
  return createImageBitmap(blob, { resizeWidth: 72, resizeQuality: "low" })
    .then(
      (bitmap) =>
        new Promise<string | null>((resolve) => {
          const canvas = document.createElement("canvas");
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            bitmap.close();
            resolve(null);
            return;
          }
          ctx.drawImage(bitmap, 0, 0);
          bitmap.close();
          canvas.toBlob(
            (out) => resolve(out ? URL.createObjectURL(out) : null),
            "image/jpeg",
            0.72,
          );
        }),
    )
    .catch(() => null);
}

function forget(file: OpenFile) {
  URL.revokeObjectURL(file.url);
  if (file.thumb) URL.revokeObjectURL(file.thumb);
}

export function ReaderApp() {
  const [files, setFiles] = useState<OpenFile[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [dark, setDark] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [magnify, setMagnify] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [restoring, setRestoring] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const tabsWheel = useRef<(() => void) | null>(null);
  const filesRef = useRef(files);
  filesRef.current = files;

  useLayoutEffect(() => {
    applyTheme();
    setDark(prefersDark());
  }, []);

  const parseOne = useCallback(async (item: OpenFile) => {
    try {
      const result = await readFileMetadata(item.blob, item.name);
      setFiles((prev) => prev.map((file) => (file.id === item.id ? { ...file, phase: "ready", result } : file)));
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Could not read this file";
      setFiles((prev) => prev.map((file) => (file.id === item.id ? { ...file, phase: "error", error: message } : file)));
    }
  }, []);

  const rememberThumb = useCallback((id: string, blob: Blob) => {
    void makeThumb(blob).then((thumb) => {
      if (!thumb) return;
      setFiles((prev) => {
        if (!prev.some((file) => file.id === id)) {
          URL.revokeObjectURL(thumb);
          return prev;
        }
        return prev.map((file) => (file.id === id ? { ...file, thumb } : file));
      });
    });
  }, []);

  const addFiles = useCallback(
    async (list: File[]) => {
      if (!list.length) return;
      const fresh: OpenFile[] = list.map((file) => ({
        id: crypto.randomUUID(),
        name: file.name || "pasted-file",
        type: file.type || "application/octet-stream",
        size: file.size,
        url: URL.createObjectURL(file),
        preview: isPreviewable(file.name || "", file.type),
        thumb: null,
        phase: "reading",
        blob: file,
      }));
      setFiles((prev) => [...prev, ...fresh]);
      setActiveId(fresh[0]?.id ?? null);
      for (const item of fresh) {
        const source = item.blob;
        const lastModified = source instanceof File ? source.lastModified : Date.now();
        try {
          await saveStoredFile({
            id: item.id,
            name: item.name,
            type: item.type,
            size: item.size,
            lastModified,
            addedAt: Date.now(),
            blob: source,
          });
        } catch {
          setNote("Couldn't keep one of these files for the next visit. It stays until you refresh.");
        }
        await parseOne(item);
        rememberThumb(item.id, source);
      }
    },
    [parseOne, rememberThumb],
  );

  useEffect(() => {
    let cancel = false;
    void loadStoredFiles()
      .then(async (stored) => {
        if (cancel) return;
        const opened: OpenFile[] = stored.map((file) => ({
          id: file.id,
          name: file.name,
          type: file.type,
          size: file.size,
          url: URL.createObjectURL(file.blob),
          blob: file.blob,
          preview: isPreviewable(file.name, file.type),
          thumb: null,
          phase: "reading",
        }));
        setFiles(opened);
        const saved = sessionStorage.getItem("mr-active");
        setActiveId(saved && opened.some((file) => file.id === saved) ? saved : (opened[0]?.id ?? null));
        if (!cancel) setRestoring(false);
        for (const item of opened) {
          if (cancel) return;
          await parseOne(item);
          rememberThumb(item.id, item.blob);
        }
      })
      .catch(() => {
        if (!cancel) setNote("Couldn't restore files saved in this browser.");
      })
      .finally(() => {
        if (!cancel) setRestoring(false);
      });
    return () => {
      cancel = true;
    };
  }, [parseOne, rememberThumb]);

  useEffect(() => {
    if (activeId) sessionStorage.setItem("mr-active", activeId);
  }, [activeId]);

  useEffect(() => {
    const row = tabsRef.current;
    const active = row?.querySelector<HTMLElement>("[data-active]");
    if (!row || !active) return;
    const rowBox = row.getBoundingClientRect();
    const tabBox = active.getBoundingClientRect();
    if (tabBox.left < rowBox.left) {
      row.scrollLeft -= rowBox.left - tabBox.left;
    } else if (tabBox.right > rowBox.right) {
      row.scrollLeft += tabBox.right - rowBox.right;
    }
  }, [activeId]);

  const bindTabs = useCallback((node: HTMLDivElement | null) => {
    tabsWheel.current?.();
    tabsWheel.current = null;
    tabsRef.current = node;
    if (!node) return;
    const onWheel = (event: WheelEvent) => {
      if (node.scrollWidth <= node.clientWidth + 1) return;
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.deltaY === 0) return;
      const line = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? node.clientWidth : 1;
      event.preventDefault();
      node.scrollLeft += event.deltaY * line;
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    tabsWheel.current = () => node.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onMedia = () => {
      if (getThemeChoice() === "system") applyTheme("system");
      setDark(document.documentElement.getAttribute("data-theme") === "dark");
    };
    media.addEventListener("change", onMedia);
    return () => media.removeEventListener("change", onMedia);
  }, []);

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const pasted = event.clipboardData?.files;
      if (!pasted?.length) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input:not([type=file]), textarea, [contenteditable='true']")) return;
      event.preventDefault();
      void addFiles(Array.from(pasted));
    };
    const onDragOver = (event: DragEvent) => {
      if (![...((event.dataTransfer?.types) ?? [])].includes("Files")) return;
      event.preventDefault();
    };
    window.addEventListener("paste", onPaste);
    window.addEventListener("dragover", onDragOver);
    return () => {
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("dragover", onDragOver);
    };
  }, [addFiles]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable || target.getAttribute("role") === "tab")) return;
      if (document.querySelector("[role='dialog']")) return;
      const list = filesRef.current;
      const index = list.findIndex((file) => file.id === activeId);
      if (index < 0) return;
      const next = event.key === "ArrowRight" ? list[index + 1] : list[index - 1];
      if (next) setActiveId(next.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeId]);

  function removeFile(id: string) {
    setFiles((prev) => {
      const index = prev.findIndex((file) => file.id === id);
      const target = prev[index];
      if (target) forget(target);
      const next = prev.filter((file) => file.id !== id);
      if (activeId === id) setActiveId(next[Math.max(0, index - 1)]?.id ?? null);
      return next;
    });
    void deleteStoredFile(id).catch(() => undefined);
  }

  function clearAll() {
    setFiles((prev) => {
      for (const file of prev) forget(file);
      return [];
    });
    setActiveId(null);
    void clearStoredFiles().catch(() => undefined);
  }

  const active = files.find((file) => file.id === activeId) ?? null;

  return (
    <main className="reader">
      <header className="head">
        <div className="titleRow">
          <h1 className="title">AhaInspect</h1>
          <button
            type="button"
            className="iconBtn"
            aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
            onClick={() => {
              const next = dark ? "light" : "dark";
              setThemeChoice(next);
              setDark(!dark);
            }}
          >
            <Icon name={dark ? "light_mode" : "dark_mode"} />
          </button>
        </div>
        <p className="lede">
          Generation settings from Automatic1111, Forge, SD.Next, InvokeAI, NovelAI, SwarmUI, MooshieUI, and ComfyUI, including stealth pixel data, IPTC/C2PA provenance, and TrustMark watermarks across PNG, JPEG, WebP, JXL, AVIF, GIF, and MP4. Camera EXIF and safetensors tensors are included. Files stay in this browser.
        </p>
      </header>

      <p className="notice attention">
        <Icon name="info" />
        <span>Nothing leaves this browser. Drop or paste a PNG, JPEG, WebP, JXL, AVIF, GIF, MP4, or safetensors file.</span>
      </p>
      {note ? (
        <p className="notice warn">
          <Icon name="warning" />
          <span>{note}</span>
        </p>
      ) : null}

      <button
        type="button"
        className={`drop${dragging ? " isOver" : ""}`}
        onClick={() => inputRef.current?.click()}
        onDragEnter={(event) => {
          if (![...event.dataTransfer.types].includes("Files")) return;
          event.preventDefault();
          setDragging(true);
        }}
        onDragOver={(event) => {
          if (![...event.dataTransfer.types].includes("Files")) return;
          event.preventDefault();
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setDragging(false);
          if (event.dataTransfer.files.length) void addFiles(Array.from(event.dataTransfer.files));
        }}
      >
        <Icon name="upload_file" size={28} />
        <strong>Drop images or models</strong>
        <span>or click to choose files</span>
      </button>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept=".png,.jpg,.jpeg,.webp,.jxl,.gif,.avif,.mp4,.bmp,.safetensors,image/*,video/mp4"
        className="fileInput"
        hidden
        suppressHydrationWarning
        onChange={(event) => {
          void addFiles(Array.from(event.target.files ?? []));
          event.target.value = "";
        }}
      />

      <section className="workspace">
        {restoring ? (
          <p className="restore" role="status">
            <svg className="spin" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="2.5" strokeDasharray="16 48" />
            </svg>
            Restoring files
          </p>
        ) : files.length && activeId ? (
          <>
            <div className="tabRow">
              <div className="tabs" role="tablist" aria-label="Opened files" ref={bindTabs}>
                {files.map((file) => (
                  <div
                    key={file.id}
                    className="tab"
                    data-active={file.id === activeId || undefined}
                    onMouseDown={(event) => {
                      if (event.button === 1) event.preventDefault();
                    }}
                    onAuxClick={(event) => {
                      if (event.button !== 1) return;
                      event.preventDefault();
                      removeFile(file.id);
                    }}
                  >
                    <button
                      type="button"
                      role="tab"
                      className="tabMain"
                      aria-selected={file.id === activeId}
                      title={file.name}
                      onClick={() => {
                        if (file.id === activeId) {
                          if (file.preview) setMagnify((value) => value + 1);
                          return;
                        }
                        setActiveId(file.id);
                      }}
                    >
                      {file.thumb ? <img src={file.thumb} alt="" className="tabThumb" /> : <Icon name="description" size={18} />}
                      <span className="tabName">{formatFileName(file.name, 18)}</span>
                    </button>
                    <button type="button" className="tabClose" aria-label={`Close ${file.name}`} onClick={() => removeFile(file.id)}>
                      <Icon name="close" size={16} />
                    </button>
                  </div>
                ))}
              </div>
              <button type="button" className="clear" aria-label="Clear files" onClick={clearAll}>
                <Icon name="delete" size={18} />
              </button>
            </div>
            {active ? <FileView file={active} magnify={magnify} /> : null}
          </>
        ) : (
          <p className="empty">No files yet</p>
        )}
      </section>
      <footer className="mt-auto pt-4 text-center text-xs">
        MIT License · <a className="underline underline-offset-2" href="https://github.com/AshtakaOOf/AhaInspect">AshtakaOOf/AhaInspect</a>
      </footer>
    </main>
  );
}
