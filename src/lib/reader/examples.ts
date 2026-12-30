import { encodeRgbaPng } from "./png.ts";
import { embedStealth } from "./stealth.ts";

function clamp(n: number): number {
  return Math.max(0, Math.min(255, n));
}

function paint(seed: number): Uint8Array {
  const w = 96;
  const h = 96;
  const px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const stripe = seed % 2 === 0 ? (x + y * seed) % 18 < 6 : (x * 2 + y) % 14 < 5;
      px[i] = clamp(stripe ? 150 + seed * 10 : 28 + seed * 6);
      px[i + 1] = clamp(stripe ? 90 + seed * 4 : 32);
      px[i + 2] = clamp(stripe ? 48 : 70 + seed * 12);
      px[i + 3] = 255;
    }
  }
  return px;
}

async function png(name: string, seed: number, texts: { keyword: string; text: string }[], stealth?: string) {
  const pixels = paint(seed);
  if (stealth) await embedStealth(pixels, 96, 96, stealth, "alpha", true);
  const bytes = await encodeRgbaPng(96, 96, pixels, texts);
  return new File([bytes as BlobPart], name, { type: "image/png" });
}

const A1111 = `a ceramic cup on a walnut table, morning light <lora:linen-texture:0.65>
Negative prompt: blurry, watermark, extra fingers
Steps: 28, Sampler: DPM++ 2M Karras, CFG scale: 6.5, Seed: 2481632, Size: 832x1216, Model: sdxl-base, Model hash: a1b2c3d4, Clip skip: 2, Version: v1.9.4
ADetailer model: face_yolov8n.pt, ADetailer prompt: "sharp eyes, natural skin", ADetailer confidence: 0.3`;

const FORGE = `a red bicycle leaning on wet cobblestone, dusk
Negative prompt: text, logo
Steps: 20, Sampler: Euler, Schedule type: Simple, CFG scale: 1, Distilled CFG Scale: 3.5, Seed: 777, Size: 1024x1024, Model: flux1-dev, Model hash: ff00aa11, Version: f2.0.1v1.10.1`;

const SDNEXT = `portrait of a lighthouse keeper, oil paint
Negative prompt: deformed, plastic skin
Steps: 32, Sampler: Euler a, CFG scale: 4.5, Seed: 9001, Size: 768x1152, Model: juggernaut-xl, VAE: sdxl-vae, Clip skip: 1, Backend: Diffusers, Parser: Full, App: SD.Next, Version: 2025.12.1, Pipeline: Stable Diffusion XL`;

const INVOKE = {
  app_version: "5.6.0",
  generation_mode: "text2img",
  positive_prompt: "glass greenhouse at night, fireflies, cinematic",
  negative_prompt: "people, text",
  width: 1024,
  height: 1024,
  seed: 4242,
  steps: 30,
  cfg_scale: 7,
  scheduler: "euler",
  model: { name: "sdxl-base.safetensors", base: "sdxl", hash: "abc123def456" },
  loras: [{ model: { name: "firefly.safetensors" }, weight: 0.45 }],
};

const NOVEL = {
  prompt: "1girl, silver hair, blue eyes, looking at viewer",
  uc: "lowres, bad hands, extra fingers",
  steps: 28,
  height: 1216,
  width: 832,
  scale: 5,
  cfg_rescale: 0.4,
  seed: 123456789,
  sampler: "k_euler_ancestral",
  noise_schedule: "karras",
  sm: false,
  sm_dyn: false,
  model: "nai-diffusion-4-5-full",
  signed_hash: "example-not-a-real-signature",
  v4_prompt: {
    caption: {
      base_caption: "1girl, silver hair, blue eyes, looking at viewer",
      char_captions: [{ char_caption: "blue ribbon, soft smile", centers: [{ x: 0.5, y: 0.4 }] }],
    },
  },
};

const SWARM = {
  sui_image_params: {
    prompt: "a small brass telescope on a map, studio light",
    negativeprompt: "blurry, text",
    model: "OfficialStableDiffusion/sdxl-base",
    seed: 11,
    steps: 24,
    cfgscale: 6,
    width: 1024,
    height: 1024,
    aspectratio: "1:1",
    sampler: "euler",
    scheduler: "normal",
    automaticvae: true,
    swarm_version: "0.9.6",
    loras: "brass-detail",
    loraweights: "0.7",
  },
  sui_extra_data: { date: "2026-04-02", generation_time: "4.2 sec" },
  sui_models: [{ name: "OfficialStableDiffusion/sdxl-base.safetensors", param: "model", hash: "0x" + "ab".repeat(32) }],
};

const COMFY_PROMPT = {
  "4": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "sdxl-base.safetensors" } },
  "10": {
    class_type: "LoraLoader",
    inputs: {
      lora_name: "detail-xl.safetensors",
      strength_model: 0.6,
      strength_clip: 0.6,
      model: ["4", 0],
      clip: ["4", 1],
    },
  },
  "6": { class_type: "CLIPTextEncode", inputs: { text: "a ceramic cup on a walnut table, morning light", clip: ["10", 1] } },
  "7": { class_type: "CLIPTextEncode", inputs: { text: "blurry, watermark", clip: ["10", 1] } },
  "5": { class_type: "EmptyLatentImage", inputs: { width: 1024, height: 1024, batch_size: 1 } },
  "3": {
    class_type: "KSampler",
    inputs: {
      seed: 42,
      steps: 30,
      cfg: 6.5,
      sampler_name: "dpmpp_2m",
      scheduler: "karras",
      denoise: 1,
      model: ["10", 0],
      positive: ["6", 0],
      negative: ["7", 0],
      latent_image: ["5", 0],
    },
  },
};

const COMFY_WORKFLOW = {
  nodes: [
    { id: 4, type: "CheckpointLoaderSimple" },
    { id: 10, type: "LoraLoader" },
    { id: 6, type: "CLIPTextEncode" },
    { id: 7, type: "CLIPTextEncode" },
    { id: 5, type: "EmptyLatentImage" },
    { id: 3, type: "KSampler" },
  ],
};

const MOOSHIE = {
  sui_image_params: {
    prompt: "a fox curled up by a lantern, soft moonlight, <segment:yolo-face_yolov8n.pt,0.5,0.25>detailed eyes</segment>",
    negativeprompt: "blurry, watermark",
    model: "illustrious-xl-v2.safetensors",
    vae: "sdxl-vae.safetensors",
    seed: "88442211",
    steps: "28",
    cfgscale: "5.5",
    sampler: "euler_ancestral",
    scheduler: "karras",
    width: 832,
    height: 1216,
    generationmode: "txt2img",
    loras: "lantern-glow.safetensors:0.75:0.65",
    upscalemodel: "4x-UltraSharp.pth",
    upscalescale: "2",
    upscaledenoise: "0.35",
    mooshie_version: "2.4.5",
  },
  sui_extra_data: {
    date: "2026-12-30",
    generation_time: "3.8 sec",
  },
  mooshie_extra: {
    software: "MooshieUI",
    model_architecture: "sdxl",
    upscale_steps: "12",
    upscale_tiling: "true",
    upscale_tile_size: "512",
    controlnet_preset: "canny",
    controlnet_strength: "0.75",
    smart_guidance: "true",
    source: "ui",
  },
};

const MOOSHIE_XMP =
  '<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:iptcExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" iptcExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>';

export async function buildExamples(): Promise<File[]> {
  const novel = JSON.stringify(NOVEL);
  const mooshie = JSON.stringify(MOOSHIE);
  return Promise.all([
    png("example-automatic1111.png", 1, [{ keyword: "parameters", text: A1111 }]),
    png("example-forge.png", 2, [{ keyword: "parameters", text: FORGE }]),
    png("example-sdnext.png", 3, [{ keyword: "parameters", text: SDNEXT }]),
    png("example-invokeai.png", 4, [{ keyword: "invokeai_metadata", text: JSON.stringify(INVOKE) }]),
    png("example-novelai-stealth.png", 5, [{ keyword: "Software", text: "NovelAI" }], novel),
    png("example-swarmui.png", 6, [{ keyword: "parameters", text: JSON.stringify(SWARM) }]),
    png(
      "example-mooshieui.png",
      7,
      [
        { keyword: "parameters", text: mooshie },
        { keyword: "XML:com.adobe.xmp", text: MOOSHIE_XMP },
      ],
      mooshie,
    ),
    png("example-comfyui.png", 8, [
      { keyword: "prompt", text: JSON.stringify(COMFY_PROMPT) },
      { keyword: "workflow", text: JSON.stringify(COMFY_WORKFLOW) },
    ]),
  ]);
}
