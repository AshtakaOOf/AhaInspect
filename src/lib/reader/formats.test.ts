import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseComfy } from "./comfy.ts";
import { buildExamples } from "./examples.ts";
import { parseGeneration } from "./formats.ts";
import { resolveNovelAiSource } from "./novelai.ts";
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

  it("resolves NovelAI V1-V5 Source hashes, effort levels, and family fallbacks", () => {
    const cases: [string, string | undefined, string | undefined, string | undefined][] = [
      ["NovelAI Diffusion V5 0ADF9AB7", undefined, "nai-diffusion-5-full", "high"],
      ["NovelAI Diffusion V5 657484A5", "NativeInfillingRequest", "nai-diffusion-5-full-inpainting", "high"],
      ["NovelAI Diffusion V5 70AB5786", undefined, "nai-diffusion-5-full-medium", "medium"],
      ["NovelAI Diffusion V5 93F4BD30", "NativeInfillingRequest", "nai-diffusion-5-full-medium-inpainting", "medium"],
      ["NovelAI Diffusion V5 DB276663", undefined, "nai-diffusion-5-curated", undefined],
      ["NovelAI Diffusion V4.5 4BDE2A90", undefined, "nai-diffusion-4-5-full", undefined],
      ["DiffusionModelMetaName.NAIv4next 4BDE2A90", undefined, "nai-diffusion-4-5-full", undefined],
      ["NovelAI Diffusion V4.5 C02D4F98", undefined, "nai-diffusion-4-5-curated", undefined],
      ["NovelAI Diffusion V4.5 5BB76870", undefined, "nai-diffusion-4-5-curated-inpainting", undefined],
      ["NovelAI Diffusion V4 4F49EC75", undefined, "nai-diffusion-4-full", undefined],
      ["NovelAI Diffusion V4 7ABFFA2A", undefined, "nai-diffusion-4-curated-preview", undefined],
      ["Stable Diffusion XL C1E1DE52", undefined, "nai-diffusion-3", undefined],
      ["Stable Diffusion XL 8BA2AF87", undefined, "nai-diffusion-3-inpainting", undefined],
      ["Stable Diffusion XL 4BE8C60C", undefined, "nai-diffusion-furry-3", undefined],
      ["Stable Diffusion F1022D28", undefined, "nai-diffusion-2", undefined],
      ["Stable Diffusion 81274D13", undefined, "nai-diffusion", undefined],
      ["Stable Diffusion 1D44365E", undefined, "safe-diffusion", undefined],
      ["Stable Diffusion 4CC42576", undefined, "nai-diffusion-furry", undefined],
      ["NovelAI Diffusion V5 DEADBEEF", undefined, "nai-diffusion-5-full", "high"],
      ["NovelAI Diffusion V4.5 DEADBEEF", undefined, "nai-diffusion-4-5-full", undefined],
      ["OtherApp DEADBEEF", undefined, undefined, undefined],
    ];
    for (const [src, req, id, effort] of cases) {
      const r = resolveNovelAiSource(src, undefined, req);
      assert.equal(r.id, id, src);
      assert.equal(r.effort, effort, src);
    }
  });

  it("parses NovelAI V4/V5 characters, presets, references, img2img, and base64 redaction", () => {
    const bigB64 = "A".repeat(320);
    const comment = {
      prompt: "2girls, flat", uc: "lowres, flat", steps: 28, width: 832, height: 1216, scale: 5.5, cfg_rescale: 0.35, uncond_scale: 0, seed: 4242, sampler: "k_euler_ancestral", noise_schedule: "karras", skip_cfg_above_sigma: 58, tag_hint_qt: 3, tag_hint_uc_preset: 4, request_type: "NativeInfillingRequest", inpaintImg2ImgStrength: 0.65, img2img: { strength: 0.65, color_correct: true },
      v4_prompt: { use_coords: true, use_order: true, legacy_uc: false, caption: { base_caption: "2girls, base", char_captions: [{ char_caption: "red hair", centers: [{ x: 0.1, y: 0.1 }] }, { char_caption: "blue hair", centers: [{ x: 0.42, y: 0.67 }] }] } },
      v4_negative_prompt: { caption: { base_caption: "lowres, base", char_captions: [{ char_caption: "hat", centers: [{ x: 0.1, y: 0.1 }] }, { char_caption: "", centers: [{ x: 0.42, y: 0.67 }] }, { char_caption: "wings", centers: [{ x: 0.9, y: 0.9 }] }] } },
      actual_prompts: { prompt: { base_caption: "2girls, base, masterpiece" }, negative_prompt: { base_caption: "lowres, base" } },
      reference_image_multiple: [bigB64], reference_strength_multiple: [0.6], reference_information_extracted_multiple: [0.85],
      director_reference_descriptions: [{ caption: { base_caption: "character&style" } }, "costume"], director_reference_strength_values: [0.8, 0.5], director_reference_secondary_strength_values: [0.25, 0], director_reference_images: [bigB64, bigB64],
      huge_blob: bigB64,
    };
    const view = parseGeneration([{ key: "Software", value: "NovelAI" }, { key: "Source", value: "NovelAI Diffusion V5 0ADF9AB7" }, { key: "Comment", value: JSON.stringify(comment) }], null);
    assert.equal(view?.prompt, "2girls, base");
    assert.equal(view?.fields.find((f) => f.label === "Uncond scale")?.value, "0 (unused on V5)");
    assert.equal(view?.fields.find((f) => f.label === "Variety+")?.value, "Enabled (sigma 58)");
    assert.equal(view?.fields.find((f) => f.label === "Quality toggle")?.value, "Light");
    assert.equal(view?.fields.find((f) => f.label === "UC preset")?.value, "Human Focus");
    assert.deepEqual(view?.groups.find((g) => g.title === "Characters")?.items, [{ title: "red hair", detail: "A1 (0.1, 0.1)", body: "Negative: hat" }, { title: "blue hair", detail: "0.42, 0.67", body: undefined }]);
    assert.equal(view?.groups.find((g) => g.title === "Negative characters")?.items?.[0]?.title, "wings");
    assert.equal(view?.groups.find((g) => g.title === "Actual prompts")?.fields?.[0]?.value, "2girls, base, masterpiece");
    assert.equal(view?.groups.find((g) => g.title === "Img2Img / Inpaint")?.fields?.find((f) => f.label === "Inpaint strength")?.value, "0.65");
    assert.match(view?.groups.find((g) => g.title === "Vibe Transfer")?.items?.[0]?.detail ?? "", /strength 0\.6/);
    assert.match(view?.groups.find((g) => g.title === "Precise Reference")?.items?.[0]?.detail ?? "", /fidelity 0\.75/);
    assert.match(view?.groups.find((g) => g.title === "Other NovelAI parameters")?.fields?.find((f) => f.label === "Huge blob")?.value ?? "", /^\[base64 data, ~240 B\]$/);
  });

  it("parses NovelAI Director Tools, nested stealth wrappers, and Comment-less chunk fallback", () => {
    const emotion = parseGeneration([{ key: "Software", value: "NovelAI" }, { key: "Comment", value: JSON.stringify({ req_type: "emotion", defry: 3, prompt: "happy;;silver hair", width: 832, height: 1216 }) }], null);
    assert.equal(emotion?.prompt, "silver hair");
    assert.equal(emotion?.groups.find((g) => g.title === "Director Tool")?.fields?.find((f) => f.label === "Mood")?.value, "happy");
    const stealth = parseGeneration([{ key: "Software", value: "NovelAI" }], JSON.stringify({ Software: "NovelAI", Source: "NovelAI Diffusion V4 4F49EC75", Comment: JSON.stringify({ prompt: "recovered", uc: "lowres", steps: 28, sampler: "k_euler", uncond_scale: 0 }) }));
    assert.equal(stealth?.stealth, true);
    assert.equal(stealth?.fields.find((f) => f.label === "Uncond scale")?.value, "0");
    const minimal = parseGeneration([{ key: "Software", value: "NovelAI" }, { key: "Source", value: "NovelAI Diffusion V4.5 4BDE2A90" }, { key: "Description", value: "lineart output" }], null);
    assert.equal(minimal?.fields.find((f) => f.label === "Model")?.value, "nai-diffusion-4-5-full");
    assert.equal(minimal?.prompt, "lineart output");
    const v5Txt = parseGeneration([{ key: "Software", value: "NovelAI" }, { key: "Comment", value: JSON.stringify({ prompt: "1girl", uc: "lowres", steps: 28, sampler: "k_euler", request_type: "PromptGenerateRequest", controlnet_strength: 1, controlnet_model: null, model_name: "NovelAI Diffusion V5", model_hash: "81E2A1BD" }) }], null);
    assert.equal(v5Txt?.fields.find((f) => f.label === "Model")?.value, "nai-diffusion-5-full");
    assert.equal(v5Txt?.groups.some((g) => g.title === "Img2Img / Inpaint"), false);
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
