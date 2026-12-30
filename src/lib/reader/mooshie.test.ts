import assert from "node:assert/strict";
import { describe, it } from "node:test";
import zlib from "node:zlib";
import { readLargeIsobmffFile } from "./containers.ts";
import { buildExamples } from "./examples.ts";
import { computePerceptualHash, formatPerceptualHash, hammingDistance } from "./fingerprint.ts";
import { parseGeneration } from "./formats.ts";
import { parseXmpPackets } from "./iptc.ts";
import { encodeRgbaPng } from "./png.ts";
import { readFileMetadata } from "./read.ts";
import { embedStealth, readStealthMetadata } from "./stealth.ts";
import { bchEncode, bchInit, decodeTrustMarkBits, decodeTrustMarkLogits } from "./trustmark-bch.ts";

const IPTC_AI_XMP =
  '<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:iptcExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" iptcExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>';

const CRC = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set([type.charCodeAt(0), type.charCodeAt(1), type.charCodeAt(2), type.charCodeAt(3)], 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function joinBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function buildPng16BitWithStealth(width: number, height: number, payloadText: string): Uint8Array {
  const bpp = 8;
  const rgba16 = new Uint8Array(width * height * bpp);
  for (let i = 0; i < width * height; i++) {
    rgba16[i * bpp] = 0x80;
    rgba16[i * bpp + 2] = 0x40;
    rgba16[i * bpp + 4] = 0xc0;
    rgba16[i * bpp + 6] = 0xff;
    rgba16[i * bpp + 7] = 0xff;
  }
  const magic = Buffer.from("stealth_pngcomp", "ascii");
  const gz = zlib.gzipSync(Buffer.from(payloadText, "utf8"));
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(gz.length * 8, 0);
  const stream = Buffer.concat([magic, lenBuf, gz]);
  let bitIdx = 0;
  for (const byte of stream) {
    for (let bitPos = 7; bitPos >= 0; bitPos--) {
      const bit = (byte >> bitPos) & 1;
      const x = Math.floor(bitIdx / height);
      const y = bitIdx % height;
      const off = (y * width + x) * bpp + 6;
      rgba16[off] = (rgba16[off]! & 0xfe) | bit;
      bitIdx++;
    }
  }

  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, width);
  iv.setUint32(4, height);
  ihdr[8] = 16;
  ihdr[9] = 6;
  const stride = width * bpp;
  const raw = new Uint8Array(height * (1 + stride));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + stride)] = 0;
    raw.set(rgba16.subarray(y * stride, (y + 1) * stride), y * (1 + stride) + 1);
  }
  const idat = zlib.deflateSync(raw);
  return joinBytes([
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", new Uint8Array(0)),
  ]);
}

function isoBox(kind: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.length);
  new DataView(out.buffer).setUint32(0, out.length);
  for (let i = 0; i < 4; i++) out[4 + i] = kind.charCodeAt(i);
  out.set(payload, 8);
  return out;
}

function ftypBox(brand: string): Uint8Array {
  const body = new Uint8Array(12);
  for (let i = 0; i < 4; i++) {
    body[i] = brand.charCodeAt(i);
    body[8 + i] = brand.charCodeAt(i);
  }
  return isoBox("ftyp", body);
}

function buildExifUserCommentTiff(text: string): Uint8Array {
  const units = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    units[i * 2] = code >> 8;
    units[i * 2 + 1] = code & 0xff;
  }
  const prefix = new TextEncoder().encode("UNICODE\0");
  const payload = joinBytes([prefix, units]);
  const out = new Uint8Array(44 + payload.length);
  const view = new DataView(out.buffer);
  out[0] = 0x49;
  out[1] = 0x49;
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true);
  view.setUint16(8, 1, true);
  view.setUint16(10, 0x8769, true);
  view.setUint16(12, 4, true);
  view.setUint32(14, 1, true);
  view.setUint32(18, 26, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 0x9286, true);
  view.setUint16(30, 7, true);
  view.setUint32(32, payload.length, true);
  view.setUint32(36, 44, true);
  out.set(payload, 44);
  return out;
}

function riffChunk(id: string, payload: Uint8Array): Uint8Array {
  const pad = payload.length & 1;
  const out = new Uint8Array(8 + payload.length + pad);
  for (let i = 0; i < 4; i++) out[i] = id.charCodeAt(i);
  new DataView(out.buffer).setUint32(4, payload.length, true);
  out.set(payload, 8);
  return out;
}

function buildMp4MdtaComment(commentJson: string): Uint8Array {
  const enc = new TextEncoder();
  const keyName = enc.encode("comment");
  const keyEntry = new Uint8Array(8 + keyName.length);
  new DataView(keyEntry.buffer).setUint32(0, keyEntry.length);
  keyEntry.set(enc.encode("mdta"), 4);
  keyEntry.set(keyName, 8);

  const keysBody = new Uint8Array(8 + keyEntry.length);
  new DataView(keysBody.buffer).setUint32(4, 1);
  keysBody.set(keyEntry, 8);

  const valBytes = enc.encode(commentJson);
  const dataBody = new Uint8Array(8 + valBytes.length);
  new DataView(dataBody.buffer).setUint32(0, 1);
  dataBody.set(valBytes, 8);

  const idxKey = String.fromCharCode(0, 0, 0, 1);
  const ilst = isoBox("ilst", isoBox(idxKey, isoBox("data", dataBody)));
  const metaBody = joinBytes([new Uint8Array(4), isoBox("keys", keysBody), ilst]);
  const moov = isoBox("moov", isoBox("udta", isoBox("meta", metaBody)));
  return joinBytes([ftypBox("isom"), isoBox("mdat", new Uint8Array(64)), moov]);
}

function buildMooshieUuidBox(json: string): Uint8Array {
  const uuid = new Uint8Array([
    0xbe, 0x7a, 0xcf, 0xcb, 0x97, 0xa9, 0x42, 0xe8, 0x9c, 0x71, 0x99, 0x94, 0x91, 0xe3, 0xaf, 0xac,
  ]);
  const escaped = json.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const xmp = `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:mooshie="http://mooshieui.local/ns/1.0/" xmlns:iptcExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" iptcExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"><mooshie:parameters>${escaped}</mooshie:parameters></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
  return isoBox("uuid", joinBytes([uuid, new TextEncoder().encode(xmp)]));
}

describe("MooshieUI image metadata, provenance, and stealth", () => {
  it("parses full MooshieUI PNG with upscale, ControlNet, enhancements, segments, LoRAs, ComfyUI fallback, IPTC, and Stealth Alpha", async () => {
    const payload = {
      sui_image_params: {
        prompt: "forest shrine, <segment:yolo-face_yolov8n.pt,0.5,0.25>detailed eyes</segment>",
        negativeprompt: "lowres",
        model: "illustrious-xl.safetensors",
        vae: "sdxl-vae.safetensors",
        seed: "123456",
        steps: "30",
        cfgscale: "6",
        sampler: "euler_ancestral",
        scheduler: "karras",
        denoise: "0.85",
        generationmode: "img2img",
        bit_depth: "16bit",
        width: 832,
        height: 1216,
        loras: "styleA.safetensors:0.80:0.60, styleB.safetensors:0.50:0.50",
        upscalemodel: "4x-UltraSharp.pth",
        upscalescale: "2",
        upscaledenoise: "0.35",
        mooshie_version: "2.4.5",
      },
      sui_extra_data: { date: "2026-12-30", generation_time: "4.1 sec" },
      mooshie_extra: {
        software: "MooshieUI",
        model_architecture: "sdxl",
        source: "mcp",
        recovered: "watermark",
        upscale_steps: "14",
        upscale_tiling: "true",
        upscale_tile_size: "512",
        soft_guidance: "0.4",
        controlnet_preset: "depth",
        controlnet_model: "control-depth.safetensors",
        controlnet_strength: "0.7",
        transparent_background: "true",
        self_correction: "true",
        smart_guidance: "true",
        differential_diffusion: "true",
        prompt_schedule: "+sunlight [0%-50%], -fog [50%-100%]",
      },
    };
    const json = JSON.stringify(payload);
    const px = new Uint8Array(96 * 96 * 4).fill(220);
    await embedStealth(px, 96, 96, json, "alpha", true);
    const comfyPrompt = JSON.stringify({
      "4": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "illustrious-xl.safetensors" } },
      "6": { class_type: "CLIPTextEncode", inputs: { text: "forest shrine", clip: ["4", 1] } },
      "3": {
        class_type: "KSampler",
        inputs: {
          seed: 123456,
          steps: 30,
          cfg: 6,
          sampler_name: "euler_ancestral",
          scheduler: "karras",
          denoise: 0.85,
          model: ["4", 0],
          positive: ["6", 0],
          negative: ["6", 0],
        },
      },
    });
    const pngBytes = await encodeRgbaPng(96, 96, px, [
      { keyword: "parameters", text: json },
      { keyword: "XML:com.adobe.xmp", text: IPTC_AI_XMP },
      { keyword: "prompt", text: comfyPrompt },
    ]);

    const res = await readFileMetadata(new Blob([pngBytes as BlobPart], { type: "image/png" }), "mooshie.png");
    assert.equal(res.format, "png");
    assert.equal(res.generation?.source, "mooshieui");
    assert.equal(res.generation?.label, "MooshieUI");
    assert.equal(res.generation?.stealth, true);
    assert.equal(res.generation?.fields.find((f) => f.label === "Architecture")?.value, "sdxl");
    assert.equal(res.generation?.fields.find((f) => f.label === "Origin")?.value, "MCP");
    assert.equal(res.generation?.fields.find((f) => f.label === "Recovered via")?.value, "TrustMark watermark");
    assert.deepEqual(res.generation?.groups.find((g) => g.title === "LoRAs")?.items, [
      { title: "styleA.safetensors", detail: "model 0.8 · clip 0.6" },
      { title: "styleB.safetensors", detail: "weight 0.5" },
    ]);
    assert.equal(res.generation?.groups.find((g) => g.title === "Upscale")?.fields?.find((f) => f.label === "Tiled upscale")?.value, "true");
    assert.equal(res.generation?.groups.find((g) => g.title === "ControlNet")?.fields?.find((f) => f.label === "Preset")?.value, "depth");
    assert.equal(res.generation?.groups.find((g) => g.title === "Enhancements")?.fields?.find((f) => f.label === "Smart guidance")?.value, "true");
    assert.equal(res.generation?.groups.find((g) => g.title === "Detail segments")?.items?.[0]?.title, "yolo-face_yolov8n.pt");
    assert.equal(res.generation?.groups.find((g) => g.title === "Also embedded · ComfyUI")?.defaultOpen, true);
    assert.equal(res.provenance?.isAiDisclosed, true);
    assert.equal(res.provenance?.stealthFound, true);
    assert.equal(res.provenance?.stealthOnly, false);
    assert.equal(res.provenance?.containerCarrier, "Container + Stealth Alpha");

    const sourceRows = res.sections.find((s) => s.id === "source")?.rows ?? [];
    assert.equal(sourceRows.filter((r) => r.key === "parameters").length, 1);
  });

  it("includes built-in example-mooshieui.png with both container and stealth metadata", async () => {
    const files = await buildExamples();
    const mooshie = files.find((f) => f.name === "example-mooshieui.png");
    assert.ok(mooshie);
    const res = await readFileMetadata(mooshie, mooshie.name);
    assert.equal(res.generation?.source, "mooshieui");
    assert.equal(res.generation?.label, "MooshieUI");
    assert.equal(res.provenance?.isAiDisclosed, true);
    assert.equal(res.provenance?.stealthFound, true);
  });

  it("recovers chunk-stripped 8-bit and 16-bit PNGs via Stealth Alpha", async () => {
    const json = JSON.stringify({
      sui_image_params: { prompt: "16bit mountain", seed: "77", steps: "20", cfgscale: "5" },
      mooshie_extra: { software: "MooshieUI", model_architecture: "flux" },
    });

    const px8 = new Uint8Array(96 * 96 * 4).fill(200);
    await embedStealth(px8, 96, 96, json, "alpha", true);
    const stripped8 = await encodeRgbaPng(96, 96, px8, []);
    const res8 = await readFileMetadata(new Blob([stripped8 as BlobPart], { type: "image/png" }), "stripped.png");
    assert.equal(res8.generation?.source, "mooshieui");
    assert.equal(res8.generation?.prompt, "16bit mountain");
    assert.equal(res8.provenance?.stealthOnly, true);
    assert.equal(res8.provenance?.containerCarrier, "Stealth Alpha only");

    const png16 = buildPng16BitWithStealth(96, 96, json);
    const raw16 = await readStealthMetadata(png16);
    assert.equal(raw16, json);
    const res16 = await readFileMetadata(new Blob([png16 as BlobPart], { type: "image/png" }), "img16.png");
    assert.equal(res16.generation?.source, "mooshieui");
    assert.equal(res16.color, "RGBA · 16-bit");
  });

  it("recognizes verbatim NovelAI PNG with post-IDAT MooshieUI marker, V5 effort hash, tag hints, and nested stealth payload", async () => {
    const naiComment = {
      prompt: "1girl, twilight",
      uc: "lowres",
      steps: 14,
      width: 832,
      height: 1216,
      scale: 5,
      cfg_rescale: 0.25,
      seed: 987654321,
      sampler: "k_euler_ancestral",
      noise_schedule: "karras",
      tag_hint_qt: 3,
      tag_hint_uc_preset: 4,
      v4_prompt: {
        use_coords: true,
        caption: { base_caption: "1girl, twilight", char_captions: [] },
      },
    };
    const stealthWrapper = JSON.stringify({
      Title: "AI generated image",
      Description: "1girl, twilight",
      Software: "NovelAI",
      Source: "NovelAI Diffusion V5 93F4BD30",
      Comment: JSON.stringify(naiComment),
    });
    const marker = JSON.stringify({
      software: "MooshieUI",
      version: "2.4.5",
      backend: "novelai",
      model: "nai-diffusion-5-full",
      generated: "2026-12-30T12:00:00+08:00",
      source: "ui",
    });

    const px = new Uint8Array(96 * 96 * 4).fill(210);
    await embedStealth(px, 96, 96, stealthWrapper, "alpha", true);
    const basePng = await encodeRgbaPng(96, 96, px, [
      { keyword: "Software", text: "NovelAI" },
      { keyword: "Source", text: "NovelAI Diffusion V5 93F4BD30" },
      { keyword: "Comment", text: JSON.stringify(naiComment) },
    ]);
    // Insert MooshieUI marker and IPTC XMP after IDAT (just before IEND), matching MooshieUI's mark_novelai_png.
    const iendOffset = basePng.length - 12;
    const itxtData = joinBytes([
      new TextEncoder().encode("XML:com.adobe.xmp\0\0\0\0\0"),
      new TextEncoder().encode(IPTC_AI_XMP),
    ]);
    const markedPng = joinBytes([
      basePng.subarray(0, iendOffset),
      pngChunk("tEXt", new TextEncoder().encode(`MooshieUI\0${marker}`)),
      pngChunk("iTXt", itxtData),
      basePng.subarray(iendOffset),
    ]);

    const res = await readFileMetadata(new Blob([markedPng as BlobPart], { type: "image/png" }), "nai-marked.png");
    assert.equal(res.generation?.source, "mooshieui");
    assert.equal(res.generation?.label, "MooshieUI (NovelAI)");
    assert.equal(res.generation?.fields.find((f) => f.label === "Effort")?.value, "medium");
    assert.equal(res.generation?.fields.find((f) => f.label === "Quality toggle")?.value, "Light");
    assert.equal(res.generation?.fields.find((f) => f.label === "UC preset")?.value, "Human Focus");
    assert.equal(res.generation?.groups.find((g) => g.title === "MooshieUI")?.fields?.find((f) => f.label === "Version")?.value, "2.4.5");
    assert.equal(res.provenance?.isAiDisclosed, true);
    assert.equal(res.provenance?.mooshieMarker?.model, "nai-diffusion-5-full");

    // Verify nested-Comment NovelAI stealth wrapper also parses directly if chunks are stripped.
    const stealthOnly = parseGeneration([], stealthWrapper);
    assert.equal(stealthOnly?.source, "novelai");
    assert.equal(stealthOnly?.prompt, "1girl, twilight");
    assert.equal(stealthOnly?.fields.find((f) => f.label === "Effort")?.value, "medium");
  });

  it("parses post-processed MooshieUI NovelAI JSON with characters and local refiner", async () => {
    const json = JSON.stringify({
      sui_image_params: {
        prompt: "1girl, night cafe",
        negativeprompt: "lowres",
        model: "nai-diffusion-4-5-full",
        seed: "445566",
        steps: "28",
        cfgscale: "5",
        sampler: "k_euler_ancestral",
        scheduler: "karras",
        width: 832,
        height: 1216,
      },
      mooshie_extra: {
        software: "MooshieUI",
        backend: "novelai",
        novelai_effort: "high",
        novelai_cfg_rescale: "0.35",
        novelai_variety_plus: "true",
        novelai_uc_preset: "0",
        novelai_quality_preset: "1",
        novelai_characters: JSON.stringify([
          { prompt: "silver hair", negative_prompt: "hat", center: { x: 0.3, y: 0.5 }, enabled: true },
        ]),
        novelai_post_processed: "true",
        local_refiner: "illustrious-refiner.safetensors",
        local_loras: "detailer.safetensors:0.50:0.50",
        face_detail: "yolo-face_yolov8n.pt",
        local_pass_order: "refine_first",
      },
    });
    const view = parseGeneration([{ key: "parameters", value: json }], null);
    assert.equal(view?.source, "mooshieui");
    assert.equal(view?.label, "MooshieUI (NovelAI)");
    assert.equal(view?.groups.find((g) => g.title === "NovelAI")?.fields?.find((f) => f.label === "UC preset")?.value, "Heavy (0)");
    assert.equal(view?.groups.find((g) => g.title === "Characters")?.items?.[0]?.title, "silver hair");
    assert.equal(view?.groups.find((g) => g.title === "Local post-processing")?.fields?.find((f) => f.label === "Face detailer")?.value, "yolo-face_yolov8n.pt");
    assert.equal(view?.groups.find((g) => g.title === "Local post-processing")?.items?.[0]?.title, "detailer.safetensors");
  });
});

describe("WebP, JXL, MP4, AVIF, GIF containers and C2PA", () => {
  it("reads WebP EXIF UTF-16BE UserComment and IPTC XMP", async () => {
    const json = JSON.stringify({
      sui_image_params: { prompt: "sakura テスト", seed: "55" },
      mooshie_extra: { software: "MooshieUI" },
    });
    const vp8x = new Uint8Array(10);
    vp8x[0] = 0x0c;
    // width - 1 = 63, height - 1 = 47
    vp8x[4] = 63;
    vp8x[7] = 47;
    const body = joinBytes([
      new TextEncoder().encode("WEBP"),
      riffChunk("VP8X", vp8x),
      riffChunk("EXIF", buildExifUserCommentTiff(json)),
      riffChunk("XMP ", new TextEncoder().encode(IPTC_AI_XMP)),
    ]);
    const webp = riffChunk("RIFF", body);
    const res = await readFileMetadata(new Blob([webp as BlobPart], { type: "image/webp" }), "img.webp");
    assert.equal(res.format, "webp");
    assert.deepEqual({ w: res.width, h: res.height }, { w: 64, h: 48 });
    assert.equal(res.generation?.source, "mooshieui");
    assert.equal(res.generation?.prompt, "sakura テスト");
    assert.equal(res.provenance?.isAiDisclosed, true);
  });

  it("reads JXL dual xml boxes and jumb C2PA flag", async () => {
    const json = JSON.stringify({
      sui_image_params: { prompt: "jxl scene", seed: "99" },
      mooshie_extra: { software: "MooshieUI" },
    });
    const sig = new Uint8Array([0x00, 0x00, 0x00, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a]);
    const enc = new TextEncoder();
    const jxl = joinBytes([
      sig,
      ftypBox("jxl "),
      isoBox("xml ", enc.encode(json)),
      isoBox("xml ", enc.encode(IPTC_AI_XMP)),
      isoBox("jumb", new Uint8Array(12)),
      isoBox("jxlc", new Uint8Array(16)),
    ]);
    const res = await readFileMetadata(new Blob([jxl as BlobPart]), "photo.jxl");
    assert.equal(res.format, "jxl");
    assert.equal(res.mime, "image/jxl");
    assert.equal(res.generation?.source, "mooshieui");
    assert.equal(res.generation?.prompt, "jxl scene");
    assert.equal(res.provenance?.isAiDisclosed, true);
    assert.equal(res.provenance?.c2paPresent, true);
  });

  it("reads MP4 mdta video metadata, Discord-scrubbed uuid recovery, Comfy Partner, and Scene Director", async () => {
    const videoJson = JSON.stringify({
      sui_image_params: {
        prompt: "waves crashing",
        model: "ltx-2.5.safetensors",
        seed: "42",
        steps: "8",
        width: 1280,
        height: 720,
        generationmode: "video",
      },
      mooshie_extra: {
        software: "MooshieUI",
        video_engine: "ltx25",
        video_fps: "48",
        video_duration_seconds: "5",
        video_rife: "true",
        video_two_stage_upscale: "true",
      },
    });
    const mp4 = buildMp4MdtaComment(videoJson);
    const res = await readFileMetadata(new Blob([mp4 as BlobPart], { type: "video/mp4" }), "clip.mp4");
    assert.equal(res.kind, "video");
    assert.equal(res.format, "mp4");
    assert.equal(res.generation?.source, "mooshieui");
    assert.equal(res.generation?.groups.find((g) => g.title === "Video")?.fields?.find((f) => f.label === "Engine")?.value, "LTX-2.5");

    // Scrubbed moov/udta with Adobe XMP uuid box + Comfy Partner + Scene Director
    const partnerSceneJson = JSON.stringify({
      sui_image_params: { prompt: "anime opening", seed: "7", width: 1280, height: 720, generationmode: "anime_scene" },
      mooshie_comfy_partner: { provider: "comfy", model_id: "kling", duration: 5, generate_audio: true },
      mooshie_scene: { draft_id: "d-1", request_id: "r-9", audio: "exact_voice", created_unix: 1798600000 },
    });
    const scrubbedMp4 = joinBytes([
      ftypBox("isom"),
      isoBox("moov", isoBox("udta", isoBox("skip", new Uint8Array(24)))),
      buildMooshieUuidBox(partnerSceneJson),
    ]);
    const recovered = await readFileMetadata(new Blob([scrubbedMp4 as BlobPart]), "discord.mp4");
    assert.equal(recovered.generation?.source, "mooshieui");
    assert.equal(recovered.provenance?.containerCarrier, "Top-level XMP uuid sidecar");
    assert.equal(recovered.provenance?.isAiDisclosed, true);
    assert.equal(recovered.generation?.groups.find((g) => g.title === "Comfy Partner")?.fields?.find((f) => f.label === "Model ID")?.value, "kling");
    assert.equal(recovered.generation?.groups.find((g) => g.title === "Scene Director")?.fields?.find((f) => f.label === "Draft ID")?.value, "d-1");

    const largeProbe = await readLargeIsobmffFile(new Blob([scrubbedMp4 as BlobPart]));
    assert.equal(largeProbe?.format, "mp4");
    assert.equal(largeProbe?.comment, null);
    assert.equal(largeProbe?.xmpPackets.length, 1);
  });

  it("reads AVIF HEIF Exif item and animated AVIF uuid sidecar", async () => {
    const json = JSON.stringify({
      sui_image_params: { prompt: "avif still", seed: "31" },
      mooshie_extra: { software: "MooshieUI" },
    });
    const tiff = buildExifUserCommentTiff(json);
    const itemPayload = joinBytes([new Uint8Array(4), tiff]);

    const infeBody = new Uint8Array(13);
    infeBody[0] = 2;
    new DataView(infeBody.buffer).setUint16(4, 1);
    infeBody.set(new TextEncoder().encode("Exif"), 8);
    const iinfBody = joinBytes([new Uint8Array([0, 0, 0, 0, 0, 1]), isoBox("infe", infeBody)]);

    const ilocBody = new Uint8Array(24);
    ilocBody[0] = 1;
    ilocBody[4] = 0x44;
    const iv = new DataView(ilocBody.buffer);
    iv.setUint16(6, 1);
    iv.setUint16(8, 1);
    iv.setUint16(14, 1);

    const ftyp = ftypBox("avif");
    const metaBodyPrefix = joinBytes([new Uint8Array(4), isoBox("iinf", iinfBody)]);
    const ilocFull = isoBox("iloc", ilocBody);
    const meta = isoBox("meta", joinBytes([metaBodyPrefix, ilocFull]));
    const extentOffset = ftyp.length + meta.length + 8;
    const ilocOffsetInAvif = ftyp.length + 8 + metaBodyPrefix.length + 8;
    const avif = joinBytes([ftyp, meta, isoBox("mdat", itemPayload)]);
    const view = new DataView(avif.buffer);
    view.setUint32(ilocOffsetInAvif + 16, extentOffset);
    view.setUint32(ilocOffsetInAvif + 20, itemPayload.length);

    const res = await readFileMetadata(new Blob([avif as BlobPart]), "still.avif");
    assert.equal(res.format, "avif");
    assert.equal(res.generation?.source, "mooshieui");
    assert.equal(res.generation?.prompt, "avif still");

    const avisUuid = joinBytes([ftypBox("avis"), buildMooshieUuidBox(json)]);
    const animRes = await readFileMetadata(new Blob([avisUuid as BlobPart]), "loop.avif");
    assert.equal(animRes.format, "avif");
    assert.equal(animRes.provenance?.containerCarrier, "Top-level XMP uuid sidecar");
    assert.equal(animRes.generation?.prompt, "avif still");
  });

  it("reads multi-sub-block GIF Comment Extension after image data and detects caBX/APP11 C2PA", async () => {
    const json = JSON.stringify({
      sui_image_params: { prompt: "gif animation ".repeat(30).trim(), seed: "88" },
      mooshie_extra: { software: "MooshieUI" },
    });
    const commentBytes = new TextEncoder().encode(json);
    const subBlocks: number[] = [0x21, 0xfe];
    for (let i = 0; i < commentBytes.length; i += 255) {
      const slice = commentBytes.subarray(i, i + 255);
      subBlocks.push(slice.length, ...slice);
    }
    subBlocks.push(0);

    const gif = new Uint8Array([
      0x47, 0x49, 0x46, 0x38, 0x39, 0x61, // GIF89a
      0x20, 0x00, 0x18, 0x00, // 32x24
      0x00, 0x00, 0x00,
      0x2c, 0, 0, 0, 0, 32, 0, 24, 0, 0, // Image Descriptor
      2, 1, 0, 0, // LZW + terminator
      ...subBlocks,
      0x3b,
    ]);
    const gifRes = await readFileMetadata(new Blob([gif as BlobPart], { type: "image/gif" }), "anim.gif");
    assert.equal(gifRes.format, "gif");
    assert.deepEqual({ w: gifRes.width, h: gifRes.height }, { w: 32, h: 24 });
    assert.equal(gifRes.generation?.source, "mooshieui");
    assert.equal(gifRes.generation?.fields.find((f) => f.label === "Seed")?.value, "88");

    // PNG caBX + JPEG APP11 c2pa
    const basePng = await encodeRgbaPng(16, 16, new Uint8Array(16 * 16 * 4).fill(200), []);
    const iendAt = basePng.length - 12;
    const cabxPng = joinBytes([basePng.subarray(0, iendAt), pngChunk("caBX", new Uint8Array(8)), basePng.subarray(iendAt)]);
    const cabxRes = await readFileMetadata(new Blob([cabxPng as BlobPart]), "c2pa.png");
    assert.equal(cabxRes.provenance?.c2paPresent, true);

    const app11Body = new TextEncoder().encode("c2pa_manifest");
    const app11Len = app11Body.length + 2;
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xeb, app11Len >> 8, app11Len & 0xff, ...app11Body, 0xff, 0xd9]);
    const jpegRes = await readFileMetadata(new Blob([jpeg as BlobPart]), "c2pa.jpg");
    assert.equal(jpegRes.provenance?.c2paPresent, true);

    const iptc = parseXmpPackets([
      '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:CreatorTool="MooshieUI"><iptcExt:DigitalSourceType rdf:resource="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"/></rdf:Description></rdf:RDF>',
    ]);
    assert.equal(iptc.isAiDisclosed, true);
    assert.equal(iptc.creatorTool, "MooshieUI");
  });
});

describe("TrustMark BCH and perceptual hash", () => {
  it("matches Adobe TrustMark BCH vectors, recovers 5 bitflips, and distinguishes MooshieUI 0xB2 payloads", () => {
    const eccZeros = bchEncode(bchInit(8, 137), new Uint8Array(8));
    assert.deepEqual(Array.from(eccZeros), [0, 0, 0, 0, 0, 0, 0]);

    const encoded =
      "1011011110011000111111000000011111011111011100000110110110111000110010101101111010011011000010000001";
    const expectedData = "1011011110011000111111000000011111011111011100000110110110111";

    const clean = decodeTrustMarkBits(encoded);
    assert.equal(clean?.dataBits, expectedData);
    assert.equal(clean?.version, "Bch5");
    assert.equal(clean?.isMooshieUi, false);

    const flipped = encoded.split("");
    for (const idx of [0, 13, 27, 44, 60]) flipped[idx] = flipped[idx] === "1" ? "0" : "1";
    assert.equal(decodeTrustMarkBits(flipped.join(""))?.dataBits, expectedData);

    const badVer = "0" + encoded.slice(1, 98) + "11";
    assert.equal(decodeTrustMarkBits(badVer)?.dataBits, expectedData);

    const encodeMooshie = (id: bigint) => {
      const data = "10110010" + id.toString(2).padStart(53, "0");
      const padded = data.padEnd(64, "0");
      const packed = new Uint8Array(8);
      for (let i = 0; i < 8; i++) packed[i] = parseInt(padded.slice(i * 8, i * 8 + 8), 2);
      const ecc = bchEncode(bchInit(5, 137), packed);
      let eccBits = "";
      for (const b of ecc) eccBits += b.toString(2).padStart(8, "0");
      return Array.from(data + eccBits.slice(0, 35) + "0001", (c) => (c === "1" ? 5.0 : -5.0));
    };

    const mooshie = decodeTrustMarkLogits(encodeMooshie(0x123456789abcdn));
    assert.equal(mooshie?.isMooshieUi, true);
    assert.equal(mooshie?.mooshieIdHex, "0x0123456789abcd");

    const zeroId = decodeTrustMarkLogits(encodeMooshie(0n));
    assert.equal(zeroId?.isMooshieUi, false);
    assert.equal(zeroId?.mooshieIdHex, null);
  });

  it("computes deterministic 64-bit perceptual hashes", () => {
    const paintScene = (w: number, h: number, seed: number, delta = 0) => {
      const out = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const u = x / w;
          const v = y / h;
          const i = (y * w + x) * 4;
          out[i] = Math.max(0, Math.min(255, Math.floor((Math.sin(u * 7 + seed) * Math.cos(v * 5 - seed) * 0.5 + 0.5) * 255) + delta));
          out[i + 1] = Math.floor((Math.hypot(u - 0.3, v - 0.6) * 400 + seed * 40) % 255);
          out[i + 2] = Math.floor(u * 4 + seed) % 2 === Math.floor(v * 3) % 2 ? 200 : 40;
          out[i + 3] = 255;
        }
      }
      return out;
    };

    const imgA = paintScene(300, 200, 0.4);
    const imgAShifted = paintScene(300, 200, 0.4, 3);
    const imgB = paintScene(300, 200, 2.9);

    const hashA1 = computePerceptualHash(imgA, 300, 200);
    const hashA2 = computePerceptualHash(imgA, 300, 200);
    const hashAShift = computePerceptualHash(imgAShifted, 300, 200);
    const hashB = computePerceptualHash(imgB, 300, 200);

    assert.equal(hammingDistance(hashA1, hashA2), 0);
    assert.ok(hammingDistance(hashA1, hashAShift) <= 4);
    assert.ok(hammingDistance(hashA1, hashB) > 10);
    assert.match(formatPerceptualHash(hashA1), /^0x[0-9a-f]{16}$/);
  });
});
