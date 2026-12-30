import { looksLikeKey } from "./bytes.ts";
import type { GenField, GenGroup, GenerationView } from "./types.ts";

const PRIMARY = [
  "Size",
  "Seed",
  "Variation seed",
  "Variation seed strength",
  "Steps",
  "CFG scale",
  "Guidance scale",
  "Distilled CFG Scale",
  "Sampler",
  "Schedule type",
  "Scheduler",
  "Model",
  "Model hash",
  "VAE",
  "VAE hash",
  "Clip skip",
  "Denoising strength",
  "RNG",
  "ENSD",
  "Eta",
  "Eta noise seed delta",
  "Version",
  "App",
  "Backend",
  "Parser",
  "Pipeline",
  "Module",
];

function parsePairs(input: string): [string, string][] {
  const pairs: [string, string][] = [];
  for (const line of input.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const colon = trimmed.indexOf(":");
    if (colon <= 0 || !looksLikeKey(trimmed.slice(0, colon))) continue;
    pairs.push(...parseLine(trimmed));
  }
  return pairs;
}

function parseLine(s: string): [string, string][] {
  const pairs: [string, string][] = [];
  let i = 0;
  while (i < s.length) {
    while (i < s.length && (s[i] === "," || s[i] === " ")) i++;
    if (i >= s.length) break;
    const colon = s.indexOf(":", i);
    if (colon < 0) break;
    const key = s.slice(i, colon).trim();
    if (!looksLikeKey(key)) break;
    i = colon + 1;
    while (i < s.length && s[i] === " ") i++;
    let value = "";
    if (s[i] === '"') {
      i++;
      let out = "";
      while (i < s.length) {
        if (s[i] === "\\" && i + 1 < s.length) {
          out += s[i + 1];
          i += 2;
          continue;
        }
        if (s[i] === '"') {
          i++;
          break;
        }
        out += s[i++];
      }
      value = out;
    } else {
      const start = i;
      let depth = 0;
      let inStr = false;
      let esc = false;
      let quote = "";
      while (i < s.length) {
        const c = s[i] ?? "";
        if (inStr) {
          if (esc) esc = false;
          else if (c === "\\") esc = true;
          else if (c === quote) inStr = false;
          i++;
          continue;
        }
        if (c === '"' || c === "'") {
          inStr = true;
          quote = c;
          i++;
          continue;
        }
        if (c === "{" || c === "[") {
          depth++;
          i++;
          continue;
        }
        if ((c === "}" || c === "]") && depth > 0) {
          depth--;
          i++;
          continue;
        }
        if (c === "," && depth === 0) {
          const match = /^\s*([^:,\n]{1,60}):\s/.exec(s.slice(i + 1));
          if (match && looksLikeKey(match[1] ?? "")) break;
        }
        i++;
      }
      value = s.slice(start, i).trim();
    }
    pairs.push([key, value]);
  }
  return pairs;
}

function variant(map: Map<string, string>): { source: GenerationView["source"]; label: string } {
  const version = `${map.get("Version") ?? ""} ${map.get("App") ?? ""}`.toLowerCase();
  const backend = (map.get("Backend") ?? "").toLowerCase();
  const versionToken = (map.get("Version") ?? "").trim();
  if (
    version.includes("sd.next") ||
    version.includes("sdnext") ||
    version.includes("vladmandic") ||
    backend.includes("diffuser")
  ) {
    return { source: "sdnext", label: "SD.Next" };
  }
  if (version.includes("reforge")) return { source: "forge", label: "reForge" };
  if (version.includes("forge neo") || version.includes("forge-neo")) {
    return { source: "forge", label: "Forge Neo" };
  }
  if (version.includes("forge") || /^f\d/.test(versionToken) || map.has("Distilled CFG Scale")) {
    return { source: "forge", label: "Forge" };
  }
  return { source: "automatic1111", label: "Automatic1111" };
}

function lorasFromPrompt(prompt: string): { title: string; detail?: string }[] {
  const items: { title: string; detail?: string }[] = [];
  const re = /<(lora|lyco):([^:>]+):([^>]+)>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(prompt))) {
    items.push({ title: (match[2] ?? "").trim(), detail: (match[3] ?? "").trim() });
  }
  return items;
}

/** Automatic1111, Forge, reForge, and SD.Next share this parameter block. */
export function parseWebui(text: string): GenerationView | null {
  const trimmed = text.replace(/\r\n/g, "\n").trim();
  if (!trimmed || trimmed.startsWith("{")) return null;
  const lines = trimmed.split("\n");
  let settingsAt = lines.findIndex((line) => /Steps:\s*\d+/.test(line) && /Sampler:/.test(line));
  if (settingsAt < 0) settingsAt = lines.findIndex((line) => /(?:^|,\s*)Steps:\s*\d+/.test(line));
  if (settingsAt < 0) return null;

  const promptLines: string[] = [];
  const negativeLines: string[] = [];
  let inNegative = false;
  for (const line of lines.slice(0, settingsAt)) {
    if (!inNegative && line.startsWith("Negative prompt:")) {
      inNegative = true;
      const rest = line.slice("Negative prompt:".length).trim();
      if (rest) negativeLines.push(rest);
    } else if (inNegative) {
      negativeLines.push(line);
    } else {
      promptLines.push(line);
    }
  }

  const pairs = parsePairs(lines.slice(settingsAt).join("\n"));
  if (!pairs.some(([key]) => key === "Steps")) return null;
  const map = new Map(pairs);
  const kind = variant(map);
  const used = new Set<string>();
  const fields: GenField[] = [];
  for (const label of PRIMARY) {
    const value = map.get(label);
    if (value == null || value === "") continue;
    used.add(label);
    fields.push({ label, value });
  }

  const groups: GenGroup[] = [];
  const take = (title: string, pred: (key: string) => boolean, open = false) => {
    const groupFields = pairs
      .filter(([key]) => !used.has(key) && pred(key))
      .map(([label, value]) => {
        used.add(label);
        return { label, value };
      });
    if (groupFields.length) groups.push({ title, fields: groupFields, defaultOpen: open });
  };
  take("Hires", (key) => /^hires\b/i.test(key), true);
  take("ADetailer", (key) => /^adetailer\b/i.test(key));
  take("ControlNet", (key) => /^controlnet\b/i.test(key));

  const prompt = promptLines.join("\n").trim();
  const seenLoras = new Set<string>();
  const loras = lorasFromPrompt(trimmed).filter((item) => {
    const key = `${item.title}\0${item.detail ?? ""}`;
    if (seenLoras.has(key)) return false;
    seenLoras.add(key);
    return true;
  });
  const hash = map.get("Lora hashes");
  if (hash) used.add("Lora hashes");
  if (loras.length || hash) {
    groups.push({
      title: "LoRAs",
      defaultOpen: true,
      items: loras,
      fields: hash ? [{ label: "Lora hashes", value: hash }] : undefined,
    });
  }

  const rest = pairs
    .filter(([key]) => !used.has(key))
    .map(([label, value]) => ({ label, value }));
  if (rest.length) groups.push({ title: "Other settings", fields: rest, defaultOpen: false });

  return {
    source: kind.source,
    label: kind.label,
    stealth: false,
    prompt,
    negative: negativeLines.join("\n").trim(),
    fields,
    groups,
    notes: [],
    original: trimmed,
  };
}
