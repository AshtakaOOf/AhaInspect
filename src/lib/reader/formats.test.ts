import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseComfy } from "./comfy.ts";
import { buildExamples } from "./examples.ts";
import { parseGeneration } from "./formats.ts";
import { readJpegComments } from "./jpeg.ts";
import { readPng } from "./png.ts";
import { readFileMetadata } from "./read.ts";
import { readSafetensors } from "./safetensors.ts";
import { decodeStealthPixels, embedStealth } from "./stealth.ts";
import { parseWebui } from "./webui.ts";

const A1111 = `a ceramic cup, morning light <lora:linen:0.65>
Negative prompt: blurry, bad hands
Steps: 28, Sampler: DPM++ 2M Karras, CFG scale: 6.5, Seed: 2481632, Size: 832x1216, Model: sdxl-base, Model hash: a1b2c3d4
ADetailer model: face.pt, ADetailer prompt: "sharp eyes, warm skin", ADetailer confidence: 0.3`;

describe("webui parameters", () => {
  it("splits prompt, negative, settings, loras, and quoted ADetailer text", () => {
    const view = parseWebui(A1111);
    assert.ok(view);
    assert.equal(view.source, "automatic1111");
    assert.equal(view.prompt, "a ceramic cup, morning light <lora:linen:0.65>");
    assert.equal(view.negative, "blurry, bad hands");
    assert.equal(view.fields.find((f) => f.label === "Seed")?.value, "2481632");
    assert.equal(view.fields.find((f) => f.label === "Size")?.value, "832x1216");
    assert.equal(view.groups.find((g) => g.title === "ADetailer")?.fields?.find((f) => f.label === "ADetailer prompt")?.value, "sharp eyes, warm skin");
    assert.equal(view.groups.find((g) => g.title === "LoRAs")?.items?.[0]?.title, "linen");
  });

  it("keeps brackets inside embedded JSON values", () => {
    const view = parseWebui(
      'portrait\nSteps: 20, Sampler: Euler, CFG scale: 5, Seed: 3, Size: 512x512, Hashes: {"model": "abc", "lora:detail": "ff"}, Model: "sdxl [v1]"',
    );
    assert.equal(view?.fields.find((f) => f.label === "Seed")?.value, "3");
    assert.equal(view?.fields.find((f) => f.label === "Model")?.value, "sdxl [v1]");
    assert.equal(view?.groups.find((g) => g.title === "Other settings")?.fields?.find((f) => f.label === "Hashes")?.value, '{"model": "abc", "lora:detail": "ff"}');
  });

  it("labels Forge and SD.Next", () => {
    const forge = parseWebui("cat\nSteps: 20, Sampler: Euler, CFG scale: 1, Distilled CFG Scale: 3.5, Seed: 1, Size: 1024x1024, Version: f2.0.1v1.10.1");
    assert.equal(forge?.label, "Forge");
    const next = parseWebui("cat\nSteps: 20, Sampler: Euler a, CFG scale: 4, Seed: 2, App: SD.Next, Backend: Diffusers");
    assert.equal(next?.label, "SD.Next");
  });
});

describe("structured formats", () => {
  it("reads SwarmUI JSON stored in parameters", () => {
    const view = parseGeneration(
      [{ key: "parameters", value: JSON.stringify({ sui_image_params: { prompt: "a cat", negativeprompt: "blur", seed: 1, steps: 20, cfgscale: 7, model: "sdxl", swarm_version: "0.9.6" } }) }],
      null,
    );
    assert.equal(view?.label, "SwarmUI");
    assert.equal(view?.prompt, "a cat");
    assert.equal(view?.fields.find((f) => f.label === "CFG scale")?.value, "7");
  });

  it("keeps SwarmUI LoRA arrays intact", () => {
    const view = parseGeneration(
      [
        {
          key: "parameters",
          value: JSON.stringify({
            sui_image_params: {
              prompt: "a",
              steps: 10,
              cfgscale: 4,
              loras: ["silvermoong23-16", "TelescopaLOKRV0.5-Epoch10"],
              loraweights: ["0.7", "0.3"],
            },
          }),
        },
      ],
      null,
    );
    const items = view?.groups.find((group) => group.title === "LoRAs")?.items;
    assert.deepEqual(items, [
      { title: "silvermoong23-16", detail: "weight 0.7" },
      { title: "TelescopaLOKRV0.5-Epoch10", detail: "weight 0.3" },
    ]);
  });

  it("reads InvokeAI and NovelAI", () => {
    const invoke = parseGeneration(
      [{ key: "invokeai_metadata", value: JSON.stringify({ positive_prompt: "greenhouse", negative_prompt: "people", steps: 30, cfg_scale: 7, scheduler: "euler", seed: 4, width: 1024, height: 1024, model: { name: "sdxl.safetensors", base: "sdxl" } }) }],
      null,
    );
    assert.equal(invoke?.label, "InvokeAI");
    assert.equal(invoke?.fields.find((f) => f.label === "Scheduler")?.value, "euler");
    const novel = parseGeneration(
      [{ key: "Comment", value: JSON.stringify({ prompt: "1girl", uc: "lowres", steps: 28, sampler: "k_euler", scale: 5, width: 832, height: 1216, model: "nai-diffusion-3", v4_prompt: { caption: { base_caption: "1girl", char_captions: [{ char_caption: "blue eyes", centers: [{ x: 0.2, y: 0.3 }] }] } } }) }],
      null,
    );
    assert.equal(novel?.label, "NovelAI");
    assert.equal(novel?.negative, "lowres");
    assert.equal(novel?.groups.find((g) => g.title === "Characters")?.items?.[0]?.title, "blue eyes");
  });

  it("reads a NovelAI EXIF comment wrapper", () => {
    const payload = {
      prompt: "1girl",
      uc: "lowres",
      steps: 23,
      sampler: "k_euler_ancestral",
      scale: 6,
      width: 1024,
      height: 1024,
      seed: 1525024710,
      noise_schedule: "karras",
      reference_image_multiple: ["abc"],
      reference_strength_multiple: [0.6],
      v4_prompt: { caption: { base_caption: "1girl", char_captions: [{ char_caption: "cirno", centers: [{ x: 0.3, y: 0.3 }] }] } },
    };
    const wrapped = JSON.stringify({
      Comment: JSON.stringify(payload),
      Description: "1girl",
      Software: "NovelAI",
      Source: "NovelAI",
      Generation_time: "3.1s",
    });
    const view = parseGeneration(
      [
        { key: "Comment", value: wrapped },
        { key: "Software", value: "NovelAI Diffusion V4" },
      ],
      null,
    );
    assert.equal(view?.label, "NovelAI");
    assert.equal(view?.prompt, "1girl");
    assert.equal(view?.negative, "lowres");
    assert.equal(view?.fields.find((field) => field.label === "Sampler")?.value, "k_euler_ancestral");
    assert.equal(view?.fields.find((field) => field.label === "Software")?.value, "NovelAI Diffusion V4");
    assert.equal(view?.fields.find((field) => field.label === "References")?.value, "1");
    assert.equal(view?.fields.find((field) => field.label === "Reference strength")?.value, "0.6");
    assert.equal(view?.fields.find((field) => field.label === "Generation time")?.value, "3.1s");
    assert.equal(view?.groups.find((group) => group.title === "Characters")?.items?.[0]?.title, "cirno");
  });

  it("parses JSON when a string contains brackets and a trailing comma", () => {
    const raw = 'note {"prompt":"a [cat] {dog}","uc":"lowres","steps":28,"sampler":"k_euler","scale":5,"width":832,"height":1216,"model":"nai-diffusion-3",}';
    const view = parseGeneration([{ key: "Comment", value: raw }], null);
    assert.equal(view?.label, "NovelAI");
    assert.equal(view?.prompt, "a [cat] {dog}");
    assert.match(view?.original ?? "", /\[cat\]/);
  });

  it("resolves a ComfyUI graph into prompt, model, lora, and size", () => {
    const prompt = {
      "4": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "sdxl.safetensors" } },
      "10": { class_type: "LoraLoader", inputs: { lora_name: "detail.safetensors", strength_model: 0.6, strength_clip: 0.4, model: ["4", 0], clip: ["4", 1] } },
      "6": { class_type: "CLIPTextEncode", inputs: { text: "walnut table", clip: ["10", 1] } },
      "7": { class_type: "CLIPTextEncode", inputs: { text: "watermark", clip: ["10", 1] } },
      "5": { class_type: "EmptyLatentImage", inputs: { width: 1024, height: 768, batch_size: 1 } },
      "3": { class_type: "KSampler", inputs: { seed: 42, steps: 30, cfg: 6.5, sampler_name: "dpmpp_2m", scheduler: "karras", denoise: 1, model: ["10", 0], positive: ["6", 0], negative: ["7", 0], latent_image: ["5", 0] } },
    };
    const view = parseComfy(JSON.stringify(prompt));
    assert.equal(view?.prompt, "walnut table");
    assert.equal(view?.negative, "watermark");
    assert.equal(view?.fields.find((f) => f.label === "Model")?.value, "sdxl.safetensors");
    assert.equal(view?.fields.find((f) => f.label === "Size")?.value, "1024×768");
    assert.equal(view?.fields.find((f) => f.label === "Seed")?.value, "42");
    assert.equal(view?.groups.find((g) => g.title === "LoRAs")?.items?.[0]?.title, "detail.safetensors");
  });

  it("reads MooshieUI SwarmUI metadata, dual-weight LoRAs, detail segments, extra groups, and ComfyUI fallback", () => {
    const mooshie = {
      sui_image_params: { prompt: "shrine, <segment:yolo-face_yolov8n.pt,0.5,0.25>detailed eyes</segment>", negativeprompt: "lowres", model: "xl.safetensors", seed: "123", steps: "28", cfgscale: "6", sampler: "euler_ancestral", scheduler: "karras", width: 832, height: 1216, loras: "styleA.safetensors:0.80:0.60, styleB.safetensors:0.50:0.50" },
      mooshie_extra: { software: "MooshieUI", model_architecture: "sdxl", recovered: "watermark", upscale_tiling: "true", controlnet_preset: "depth", video_engine: "ltx25" },
      mooshie_comfy_partner: { model_id: "kling" },
      mooshie_scene: { draft_id: "d-1", created_unix: 1798600000 },
    };
    const comfy = { "4": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "xl.safetensors" } }, "6": { class_type: "CLIPTextEncode", inputs: { text: "shrine", clip: ["4", 1] } }, "3": { class_type: "KSampler", inputs: { seed: 123, steps: 28, cfg: 6, sampler_name: "euler_ancestral", scheduler: "karras", denoise: 1, model: ["4", 0], positive: ["6", 0], negative: ["6", 0] } } };
    const view = parseGeneration([{ key: "parameters", value: JSON.stringify(mooshie) }, { key: "prompt", value: JSON.stringify(comfy) }], null);
    assert.equal(view?.source, "mooshieui");
    assert.equal(view?.label, "MooshieUI");
    assert.deepEqual(view?.groups.find((g) => g.title === "LoRAs")?.items, [{ title: "styleA.safetensors", detail: "model 0.8 · clip 0.6" }, { title: "styleB.safetensors", detail: "weight 0.5" }]);
    assert.equal(view?.groups.find((g) => g.title === "Detail segments")?.items?.[0]?.title, "yolo-face_yolov8n.pt");
    assert.equal(view?.groups.find((g) => g.title === "Upscale")?.fields?.find((f) => f.label === "Tiling")?.value, "true");
    assert.equal(view?.groups.find((g) => g.title === "ControlNet")?.fields?.find((f) => f.label === "Preset")?.value, "depth");
    assert.equal(view?.groups.find((g) => g.title === "Video")?.fields?.find((f) => f.label === "Engine")?.value, "ltx25");
    assert.equal(view?.groups.find((g) => g.title === "Comfy Partner")?.fields?.find((f) => f.label === "Model id")?.value, "kling");
    assert.equal(view?.groups.find((g) => g.title === "Scene Director")?.fields?.find((f) => f.label === "Draft id")?.value, "d-1");
    assert.equal(view?.groups.find((g) => g.title === "MooshieUI")?.fields?.find((f) => f.label === "Model architecture")?.value, "sdxl");
    assert.match(view?.notes[0] ?? "", /Recovered via watermark/i);
    assert.equal(view?.groups.find((g) => g.title === "Also embedded · ComfyUI")?.defaultOpen, true);
  });

  it("reads MooshieUI NovelAI post-processed JSON and verbatim NovelAI marker with nested stealth", () => {
    const post = {
      sui_image_params: { prompt: "night cafe", negativeprompt: "lowres", model: "nai-diffusion-4-5-full", seed: "4455", steps: "28", cfgscale: "5", width: 832, height: 1216 },
      mooshie_extra: { software: "MooshieUI", backend: "novelai", novelai_cfg_rescale: "0.35", novelai_characters: JSON.stringify([{ prompt: "silver hair", negative_prompt: "hat", center: { x: 0.3, y: 0.5 }, enabled: true }]), local_loras: "detailer.safetensors:0.5:0.5", face_detail: "yolo-face_yolov8n.pt" },
    };
    const postView = parseGeneration([{ key: "parameters", value: JSON.stringify(post) }], null);
    assert.equal(postView?.label, "MooshieUI (NovelAI)");
    assert.equal(postView?.groups.find((g) => g.title === "NovelAI")?.fields?.find((f) => f.label === "Cfg rescale")?.value, "0.35");
    assert.equal(postView?.groups.find((g) => g.title === "Characters")?.items?.[0]?.title, "silver hair");
    assert.equal(postView?.groups.find((g) => g.title === "Local post-processing")?.items?.[0]?.title, "detailer.safetensors");
    assert.equal(postView?.groups.find((g) => g.title === "Local post-processing")?.fields?.find((f) => f.label === "Face detail")?.value, "yolo-face_yolov8n.pt");

    const stealthWrap = JSON.stringify({ Software: "NovelAI", Source: "NovelAI Diffusion V5 93F4BD30", Comment: JSON.stringify({ prompt: "twilight", uc: "lowres", steps: 14, sampler: "k_euler_ancestral", scale: 5, width: 832, height: 1216 }) });
    const marker = JSON.stringify({ software: "MooshieUI", version: "2.4.5", backend: "novelai", model: "nai-diffusion-5-full", source: "ui" });
    const marked = parseGeneration([{ key: "Software", value: "NovelAI" }, { key: "MooshieUI", value: marker }], stealthWrap);
    assert.equal(marked?.source, "mooshieui");
    assert.equal(marked?.label, "MooshieUI (NovelAI)");
    assert.equal(marked?.prompt, "twilight");
    assert.equal(marked?.fields.find((f) => f.label === "Model")?.value, "nai-diffusion-5-full");
    assert.equal(marked?.groups.find((g) => g.title === "MooshieUI")?.fields?.find((f) => f.label === "Version")?.value, "2.4.5");
  });
});

describe("png, jpeg, and stealth", () => {
  it("roundtrips text chunks and alpha stealth inside a PNG", async () => {
    const [novel] = (await buildExamples()).filter((file) => file.name.includes("novelai"));
    assert.ok(novel);
    const bytes = new Uint8Array(await novel.arrayBuffer());
    const png = await readPng(bytes);
    assert.equal(png?.texts.find((t) => t.keyword === "Software")?.text, "NovelAI");
    assert.equal(png?.texts.some((t) => t.keyword === "Comment"), false);
    const { readStealthMetadata } = await import("./stealth.ts");
    const hidden = await readStealthMetadata(bytes);
    assert.ok(hidden);
    const view = parseGeneration([{ key: "Software", value: "NovelAI" }], hidden);
    assert.equal(view?.label, "NovelAI");
    assert.equal(view?.stealth, true);
    assert.match(view?.prompt ?? "", /silver hair|1girl/);
    assert.match(view?.notes[0] ?? "", /stealth/i);
  });

  it("roundtrips uncompressed rgb stealth on a raw buffer", async () => {
    const px = new Uint8Array(64 * 64 * 4).fill(200);
    await embedStealth(px, 64, 64, "{\"ok\":true}", "rgb", false);
    const text = await decodeStealthPixels(px, 64, 64);
    assert.equal(text, "{\"ok\":true}");
  });

  it("reads a JPEG comment", () => {
    const comment = "Steps: 5, Sampler: Euler";
    const payload = new TextEncoder().encode(comment);
    const len = payload.length + 2;
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xfe, len >> 8, len & 0xff, ...payload, 0xff, 0xd9]);
    assert.deepEqual(readJpegComments(bytes), [comment]);
  });

  it("titles the format and names the raw chunk parameters once", async () => {
    const files = await buildExamples();
    const invoke = files.find((file) => file.name.includes("invokeai"));
    const novel = files.find((file) => file.name.includes("novelai"));
    const comfy = files.find((file) => file.name.includes("comfy"));
    assert.ok(invoke && novel && comfy);

    const invokeResult = await readFileMetadata(invoke, invoke.name);
    assert.equal(invokeResult.generation?.label, "InvokeAI");
    const invokeSource = invokeResult.sections.find((section) => section.id === "source");
    assert.ok(invokeSource);
    assert.equal(invokeSource.rows.some((row) => row.key === "parameters"), true);
    assert.equal(invokeSource.rows.some((row) => row.key === "invokeai_metadata"), false);
    assert.equal(invokeResult.sections.some((section) => section.title === "Original parameters"), false);

    const novelResult = await readFileMetadata(novel, novel.name);
    assert.equal(novelResult.generation?.label, "NovelAI");
    assert.match(novelResult.generation?.notes[0] ?? "", /stealth/i);
    const novelSource = novelResult.sections.find((section) => section.id === "source");
    assert.equal(novelSource?.rows.some((row) => row.key === "parameters"), true);
    assert.equal(novelSource?.rows.some((row) => row.key === "Software"), true);
    assert.equal(novelSource?.rows.filter((row) => row.key === "parameters").length, 1);

    const comfyResult = await readFileMetadata(comfy, comfy.name);
    assert.equal(comfyResult.generation?.label, "ComfyUI");
    const comfySource = comfyResult.sections.find((section) => section.id === "source");
    assert.equal(comfySource?.rows.some((row) => row.key === "parameters"), true);
    assert.equal(comfySource?.rows.some((row) => row.key === "workflow"), true);
    assert.equal(comfySource?.rows.some((row) => row.key === "prompt"), false);
  });

  it("reads UTF-16BE EXIF UserComment from a WebP", async () => {
    const json = JSON.stringify({
      sui_image_params: { prompt: "misty lake", negativeprompt: "blur", model: "anima.safetensors", seed: "99", steps: "20", cfgscale: "4", width: 832, height: 1216 },
      mooshie_extra: { software: "MooshieUI", model_architecture: "anima" },
    });
    const uc = new Uint8Array(8 + json.length * 2);
    uc.set(new TextEncoder().encode("UNICODE\0"), 0);
    for (let i = 0; i < json.length; i++) {
      const code = json.charCodeAt(i);
      uc[8 + i * 2] = code >> 8;
      uc[8 + i * 2 + 1] = code & 0xff;
    }
    const tiff = new Uint8Array(44 + uc.length);
    const dv = new DataView(tiff.buffer);
    tiff.set([0x49, 0x49, 0x2a, 0x00], 0);
    dv.setUint32(4, 8, true);
    dv.setUint16(8, 1, true);
    dv.setUint16(10, 0x8769, true); dv.setUint16(12, 4, true); dv.setUint32(14, 1, true); dv.setUint32(18, 26, true);
    dv.setUint16(26, 1, true);
    dv.setUint16(28, 0x9286, true); dv.setUint16(30, 7, true); dv.setUint32(32, uc.length, true); dv.setUint32(36, 44, true);
    tiff.set(uc, 44);
    const chunk = (tag: string, data: Uint8Array) => {
      const out = new Uint8Array(8 + data.length + (data.length & 1));
      out.set(new TextEncoder().encode(tag), 0);
      new DataView(out.buffer).setUint32(4, data.length, true);
      out.set(data, 8);
      return out;
    };
    const vp8x = chunk("VP8X", new Uint8Array([0x08, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    const vp8l = chunk("VP8L", new Uint8Array([0x2f, 0, 0, 0, 0, 0, 0, 0]));
    const exif = chunk("EXIF", tiff);
    const webp = new Uint8Array(12 + vp8x.length + vp8l.length + exif.length);
    webp.set(new TextEncoder().encode("RIFF"), 0);
    new DataView(webp.buffer).setUint32(4, webp.length - 8, true);
    webp.set(new TextEncoder().encode("WEBP"), 8);
    webp.set(vp8x, 12);
    webp.set(vp8l, 12 + vp8x.length);
    webp.set(exif, 12 + vp8x.length + vp8l.length);

    const res = await readFileMetadata(new Blob([webp], { type: "image/webp" }), "mooshie.webp");
    assert.equal(res.generation?.source, "mooshieui");
    assert.equal(res.generation?.label, "MooshieUI");
    assert.equal(res.generation?.prompt, "misty lake");
    assert.equal(res.generation?.groups.find((g) => g.title === "MooshieUI")?.fields?.find((f) => f.label === "Model architecture")?.value, "anima");
    assert.equal(res.sections.some((s) => s.rows.some((r) => r.value.includes("[Unicode encoded text]"))), false);
  });
});

describe("safetensors modelspec", () => {
  it("reads Stability AI modelspec fields and hides the thumbnail from text", async () => {
    const header = JSON.stringify({
      __metadata__: {
        "modelspec.sai_model_spec": "1.0.0",
        "modelspec.architecture": "stable-diffusion-xl-v1-base/lora",
        "modelspec.implementation": "https://github.com/Stability-AI/generative-models",
        "modelspec.title": "Example LoRA",
        "modelspec.resolution": "1024x1024",
        "modelspec.prediction_type": "epsilon",
        "modelspec.trigger_phrase": "mypetcat",
        "modelspec.encoder_layer": "2",
        "modelspec.thumbnail": "data:image/jpeg;base64,abcd",
        "modelspec.hash_sha256": "0xabc",
        "modelspec.extra_note": "kept",
        ss_output_name: "example",
      },
      lora: { dtype: "F16", shape: [2, 2], data_offsets: [0, 8] },
    });
    const json = new TextEncoder().encode(header);
    const bytes = new Uint8Array(8 + json.length + 8);
    new DataView(bytes.buffer).setBigUint64(0, BigInt(json.length), true);
    bytes.set(json, 8);
    const model = await readSafetensors(new Blob([bytes]));
    assert.ok(model?.modelSpec);
    assert.equal(model.modelSpec.version, "1.0.0");
    assert.equal(model.modelSpec.thumbnail, "data:image/jpeg;base64,abcd");
    assert.equal(model.modelSpec.fields.find((field) => field.label === "architecture")?.value, "stable-diffusion-xl-v1-base/lora");
    assert.equal(model.modelSpec.fields.find((field) => field.label === "trigger_phrase")?.value, "mypetcat");
    assert.equal(model.modelSpec.fields.find((field) => field.label === "encoder_layer")?.value, "2");
    assert.equal(model.modelSpec.fields.find((field) => field.label === "extra_note")?.value, "kept");
    assert.equal(model.modelSpec.fields.some((field) => field.label === "thumbnail"), false);
    assert.equal(model.fields.some((field) => field.label.startsWith("modelspec.")), false);
    assert.equal(model.fields.find((field) => field.label === "ss_output_name")?.value, "example");
    const result = await readFileMetadata(new Blob([bytes], { type: "application/octet-stream" }), "example.safetensors");
    assert.equal(result.modelSpec?.version, "1.0.0");
    const headerSection = result.sections.find((section) => section.id === "header");
    assert.equal(headerSection?.rows.some((row) => row.key.startsWith("modelspec.")), false);
    assert.equal(headerSection?.rows.some((row) => row.key === "ss_output_name"), true);
  });
});
