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

  it("evaluates string functions instead of showing replace dashes", () => {
    const prompt = {
      "78": { class_type: "String Literal", inputs: { string: "1girl, red_hairbow, black dress," } },
      "80": { class_type: "String Literal", inputs: { string: "amazing quality, best quality," } },
      "81": { class_type: "StringFunction|pysssss", inputs: { action: "replace", tidy_tags: "yes", text_a: ["78", 0], text_b: "_", text_c: "-" } },
      "79": { class_type: "StringFunction|pysssss", inputs: { action: "append", tidy_tags: "yes", text_a: ["80", 0], text_b: ["81", 0], text_c: "" } },
      "30": { class_type: "CLIPTextEncodeSDXL", inputs: { text_g: ["79", 0], text_l: ["79", 0], clip: ["4", 1] } },
      "33": { class_type: "CLIPTextEncodeSDXL", inputs: { text_g: "nsfw, lowres", text_l: "nsfw, lowres", clip: ["4", 1] } },
      "4": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "anime.safetensors" } },
      "130": { class_type: "KSampler (Efficient)", inputs: { seed: 1, steps: 35, cfg: 7.5, sampler_name: "dpmpp_2m", scheduler: "karras", denoise: 1, model: ["4", 0], positive: ["30", 0], negative: ["33", 0], latent_image: ["43", 0] } },
      "90": { class_type: "FaceDetailer", inputs: { seed: 2, steps: 20, cfg: 8, sampler_name: "euler", scheduler: "normal", denoise: 0.5, positive: ["130", 1], negative: ["130", 2], model: ["130", 0] } },
      "43": { class_type: "EmptyLatentImage", inputs: { width: 832, height: 1248, batch_size: 1 } },
    };
    const view = parseComfy(JSON.stringify(prompt));
    assert.equal(view?.prompt, "amazing quality, best quality, 1girl, red-hairbow, black dress,");
    assert.equal(view?.negative, "nsfw, lowres");
    assert.equal(view?.prompt?.includes("\n-"), false);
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

  it("reads UTF-16 JPEG comments and piexif user comments in JPEG and WebP", async () => {
    const params = "a cup\nSteps: 20, Sampler: Euler, CFG scale: 7, Seed: 1, Size: 512x512";
    const utf16le = new Uint8Array(params.length * 2);
    for (let i = 0; i < params.length; i++) utf16le[i * 2] = params.charCodeAt(i);
    const comLen = utf16le.length + 2;
    const com = new Uint8Array([0xff, 0xd8, 0xff, 0xfe, comLen >> 8, comLen & 0xff, ...utf16le, 0xff, 0xd9]);
    assert.deepEqual(readJpegComments(com), [params]);

    const utf16be = new Uint8Array(8 + params.length * 2);
    utf16be.set([0x55, 0x4e, 0x49, 0x43, 0x4f, 0x44, 0x45, 0x00]);
    for (let i = 0; i < params.length; i++) utf16be[9 + i * 2] = params.charCodeAt(i);
    const tiff = exifUserComment(utf16be);
    const jpeg = app1Jpeg(tiff);
    const webp = exifWebp(tiff);
    const jpegResult = await readFileMetadata(new File([jpeg], "utf16.jpg", { type: "image/jpeg" }), "utf16.jpg");
    const webpResult = await readFileMetadata(new File([webp], "utf16.webp", { type: "image/webp" }), "utf16.webp");
    assert.equal(jpegResult.generation?.label, "Automatic1111");
    assert.equal(jpegResult.generation?.prompt, "a cup");
    assert.equal(webpResult.generation?.label, "Automatic1111");
    assert.equal(webpResult.generation?.prompt, "a cup");
    assert.equal(jpegResult.sections.some((section) => section.rows.some((row) => row.value === "[Unicode encoded text]")), false);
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

function le16(n: number): number[] {
  return [n & 255, (n >> 8) & 255];
}

function le32(n: number): number[] {
  return [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
}

function be16(n: number): number[] {
  return [(n >> 8) & 255, n & 255];
}

function exifUserComment(payload: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(26 + payload.length);
  bytes.set([0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0]);
  bytes.set([...le16(0x9286), ...le16(7), ...le32(payload.length), ...le32(26)], 10);
  bytes.set(payload, 26);
  return bytes;
}

function app1Jpeg(tiff: Uint8Array): Uint8Array {
  const header = [0x45, 0x78, 0x69, 0x66, 0, 0];
  const body = header.length + tiff.length;
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, ...be16(body + 2), ...header, ...tiff, 0xff, 0xd9]);
}

function exifWebp(tiff: Uint8Array): Uint8Array {
  const chunk = (id: string, data: Uint8Array) => {
    const pad = data.length % 2 ? [0] : [];
    return new Uint8Array([...new TextEncoder().encode(id), ...le32(data.length), ...data, ...pad]);
  };
  const vp8x = new Uint8Array([0x04, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const body = new Uint8Array([...chunk("VP8X", vp8x), ...chunk("VP8L", new Uint8Array([0x2f, 0, 0, 0, 0])), ...chunk("EXIF", tiff)]);
  return new Uint8Array([...new TextEncoder().encode("RIFF"), ...le32(body.length + 4), ...new TextEncoder().encode("WEBP"), ...body]);
}
