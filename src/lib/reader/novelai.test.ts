import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseGeneration } from "./formats.ts";
import { resolveNovelAiSource } from "./novelai.ts";
import { stripSignedHashFromRawJson } from "./novelai-sig.ts";
import { encodeRgbaPng } from "./png.ts";
import { readFileMetadata } from "./read.ts";
import { embedStealth } from "./stealth.ts";

function buildTiffExif(fields: {
  documentName?: string;
  imageDescription?: string;
  software?: string;
  userComment?: string;
}): Uint8Array {
  const entries: { tag: number; type: number; buf: Uint8Array }[] = [];
  const z = (s: string) => new TextEncoder().encode(`${s}\0`);
  if (fields.documentName) entries.push({ tag: 0x010d, type: 2, buf: z(fields.documentName) });
  if (fields.imageDescription) entries.push({ tag: 0x010e, type: 2, buf: z(fields.imageDescription) });
  if (fields.software) entries.push({ tag: 0x0131, type: 2, buf: z(fields.software) });

  const ucBytes = fields.userComment
    ? new Uint8Array([...new TextEncoder().encode("ASCII\0\0\0"), ...new TextEncoder().encode(fields.userComment)])
    : null;
  const ifd0Count = entries.length + (ucBytes ? 1 : 0);
  let cursor = 8 + 2 + ifd0Count * 12 + 4;
  const dataParts: { offset: number; buf: Uint8Array }[] = [];
  for (const e of entries) {
    dataParts.push({ offset: cursor, buf: e.buf });
    cursor += e.buf.length;
  }
  const subIfdOff = cursor;
  if (ucBytes) cursor += 2 + 12 + 4;
  const ucOff = cursor;
  if (ucBytes) cursor += ucBytes.length;

  const out = new Uint8Array(cursor);
  const view = new DataView(out.buffer);
  out[0] = 0x49;
  out[1] = 0x49;
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true);
  view.setUint16(8, ifd0Count, true);
  entries.forEach((e, idx) => {
    const p = 10 + idx * 12;
    view.setUint16(p, e.tag, true);
    view.setUint16(p + 2, e.type, true);
    view.setUint32(p + 4, e.buf.length, true);
    view.setUint32(p + 8, dataParts[idx]!.offset, true);
  });
  for (const d of dataParts) out.set(d.buf, d.offset);
  if (ucBytes) {
    const p = 10 + entries.length * 12;
    view.setUint16(p, 0x8769, true);
    view.setUint16(p + 2, 4, true);
    view.setUint32(p + 4, 1, true);
    view.setUint32(p + 8, subIfdOff, true);
    view.setUint16(subIfdOff, 1, true);
    view.setUint16(subIfdOff + 2, 0x9286, true);
    view.setUint16(subIfdOff + 4, 7, true);
    view.setUint32(subIfdOff + 6, ucBytes.length, true);
    view.setUint32(subIfdOff + 10, ucOff, true);
    out.set(ucBytes, ucOff);
  }
  return out;
}

function riffChunk(id: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.length + (payload.length & 1));
  for (let i = 0; i < 4; i++) out[i] = id.charCodeAt(i);
  new DataView(out.buffer).setUint32(4, payload.length, true);
  out.set(payload, 8);
  return out;
}

describe("NovelAI model resolution and metadata parsing", () => {
  it("resolves V1-V5 Source fingerprints, effort levels, and family fallbacks", () => {
    const cases: [string, string | undefined, string | undefined, string | undefined][] = [
      ["NovelAI Diffusion V5 0ADF9AB7", undefined, "nai-diffusion-5-full", "high"],
      ["NovelAI Diffusion V5 657484A5", "NativeInfillingRequest", "nai-diffusion-5-full-inpainting", "high"],
      ["NovelAI Diffusion V5 81E2A1BD", undefined, "nai-diffusion-5-full", "high"],
      ["NovelAI Diffusion V5 70AB5786", undefined, "nai-diffusion-5-full-medium", "medium"],
      ["NovelAI Diffusion V5 93F4BD30", "NativeInfillingRequest", "nai-diffusion-5-full-medium-inpainting", "medium"],
      ["NovelAI Diffusion V5 DB276663", undefined, "nai-diffusion-5-curated", undefined],
      ["NovelAI Diffusion V5 AD5A716B", undefined, "nai-diffusion-5-curated", undefined],
      ["NovelAI Diffusion V4.5 4BDE2A90", undefined, "nai-diffusion-4-5-full", undefined],
      ["DiffusionModelMetaName.NAIv4next 4BDE2A90", undefined, "nai-diffusion-4-5-full", undefined],
      ["NovelAI Diffusion V4.5 1229B44F", undefined, "nai-diffusion-4-5-full-inpainting", undefined],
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
      ["NovelAI Diffusion V4 DEADBEEF", undefined, "nai-diffusion-4-full", undefined],
      ["OtherApp DEADBEEF", undefined, undefined, undefined],
    ];
    for (const [src, req, expectedId, expectedEffort] of cases) {
      const r = resolveNovelAiSource(src, undefined, req);
      assert.equal(r.id, expectedId, `source=${src}`);
      assert.equal(r.effort, expectedEffort, `effort for ${src}`);
    }
  });

  it("parses V4.5/V5 prompts, paired grid+freeform characters, actual_prompts, presets, references, img2img, and unknown fields", () => {
    const bigB64 = "A".repeat(400);
    const comment = {
      prompt: "2girls, flattened",
      uc: "lowres, flattened_uc",
      steps: 28,
      width: 832,
      height: 1216,
      scale: 5.5,
      cfg_rescale: 0.35,
      uncond_scale: 0,
      seed: 424242,
      extra_noise_seed: 999,
      sampler: "k_euler_ancestral",
      noise_schedule: "karras",
      sm: false,
      sm_dyn: false,
      autoSmea: true,
      dynamic_thresholding: true,
      skip_cfg_above_sigma: 58,
      tag_hint_qt: 3,
      tag_hint_uc_preset: 4,
      params_version: 4,
      request_type: "NativeInfillingRequest",
      inpaintImg2ImgStrength: 0.65,
      img2img: { strength: 0.65, color_correct: true },
      add_original_image: false,
      v4_prompt: {
        use_coords: true,
        use_order: true,
        legacy_uc: false,
        caption: {
          base_caption: "2girls, base",
          char_captions: [
            { char_caption: "red hair", centers: [{ x: 0.1, y: 0.1 }] },
            { char_caption: "blue hair", centers: [{ x: 0.42, y: 0.67 }] },
          ],
        },
      },
      v4_negative_prompt: {
        legacy_uc: false,
        caption: {
          base_caption: "lowres, base_uc",
          char_captions: [
            { char_caption: "hat", centers: [{ x: 0.1, y: 0.1 }] },
            { char_caption: "", centers: [{ x: 0.42, y: 0.67 }] },
            { char_caption: "extra wings", centers: [{ x: 0.9, y: 0.9 }] },
          ],
        },
      },
      actual_prompts: {
        prompt: { base_caption: "2girls, base, very aesthetic, amazing quality" },
        negative_prompt: { base_caption: "lowres, base_uc" },
      },
      reference_image_multiple: [bigB64],
      reference_strength_multiple: [0.6],
      reference_information_extracted_multiple: [0.85],
      normalize_reference_strength_multiple: true,
      director_reference_descriptions: [{ caption: { base_caption: "character&style" } }, "costume"],
      director_reference_strength_values: [0.8, 0.5],
      director_reference_secondary_strength_values: [0.25, 0],
      director_reference_information_extracted: [1, 1],
      director_reference_images: [bigB64, bigB64],
      prefer_brownian: true,
      custom_new_flag: "hello",
      huge_blob: bigB64,
    };

    const view = parseGeneration(
      [
        { key: "Software", value: "NovelAI" },
        { key: "Source", value: "NovelAI Diffusion V5 0ADF9AB7" },
        { key: "Generation time", value: "2.4s" },
        { key: "Comment", value: JSON.stringify(comment) },
      ],
      null,
    );
    assert.ok(view);
    assert.equal(view.prompt, "2girls, base");
    assert.equal(view.negative, "lowres, base_uc");
    assert.equal(view.fields.find((f) => f.label === "Model")?.value, "nai-diffusion-5-full");
    assert.equal(view.fields.find((f) => f.label === "Model hash")?.value, "0ADF9AB7");
    assert.equal(view.fields.find((f) => f.label === "Effort")?.value, "high");
    assert.equal(view.fields.find((f) => f.label === "Uncond scale")?.value, "0 (unused on V5)");
    assert.equal(view.fields.find((f) => f.label === "Variety+")?.value, "Enabled (sigma 58)");
    assert.equal(view.fields.find((f) => f.label === "Quality toggle")?.value, "Light");
    assert.equal(view.fields.find((f) => f.label === "UC preset")?.value, "Human Focus");

    const chars = view.groups.find((g) => g.title === "Characters")?.items;
    assert.deepEqual(chars, [
      { title: "red hair", detail: "A1 (0.1, 0.1)", body: "Negative: hat" },
      { title: "blue hair", detail: "0.42, 0.67", body: undefined },
    ]);
    assert.equal(view.groups.find((g) => g.title === "Negative characters")?.items?.[0]?.title, "extra wings");
    assert.equal(view.groups.find((g) => g.title === "Actual prompts")?.fields?.[0]?.value, "2girls, base, very aesthetic, amazing quality");
    assert.equal(view.groups.find((g) => g.title === "Img2Img / Inpaint")?.fields?.find((f) => f.label === "Inpaint strength")?.value, "0.65");
    assert.equal(view.groups.find((g) => g.title === "Vibe Transfer")?.items?.[0]?.detail, "strength 0.6 · info extracted 0.85 · embedded image/token");
    const refs = view.groups.find((g) => g.title === "Precise Reference")?.items;
    assert.equal(refs?.[0]?.title, "Reference 1 · Character & Style");
    assert.match(refs?.[0]?.detail ?? "", /fidelity 0\.75/);
    assert.equal(refs?.[1]?.title, "Reference 2 · Outfit");
    const other = view.groups.find((g) => g.title === "Other NovelAI parameters")?.fields;
    assert.equal(other?.find((f) => f.label === "Custom new flag")?.value, "hello");
    assert.match(other?.find((f) => f.label === "Huge blob")?.value ?? "", /^\[base64 data, ~300 B\]$/);
  });

  it("handles Director Tools, nested stealth wrappers, and minimal Comment-less chunks without shadowing stealth", () => {
    const emotion = parseGeneration(
      [
        { key: "Software", value: "NovelAI" },
        { key: "Comment", value: JSON.stringify({ req_type: "emotion", defry: 3, prompt: "happy;;silver hair", width: 832, height: 1216 }) },
      ],
      null,
    );
    assert.equal(emotion?.prompt, "silver hair");
    assert.equal(emotion?.groups.find((g) => g.title === "Director Tool")?.fields?.find((f) => f.label === "Tool")?.value, "Emotion");
    assert.equal(emotion?.groups.find((g) => g.title === "Director Tool")?.fields?.find((f) => f.label === "Mood")?.value, "happy");

    const stealthOnly = parseGeneration(
      [{ key: "Software", value: "NovelAI" }, { key: "Source", value: "NovelAI Diffusion V4 4F49EC75" }],
      JSON.stringify({
        Software: "NovelAI",
        Source: "NovelAI Diffusion V4 4F49EC75",
        Comment: JSON.stringify({ prompt: "recovered prompt", uc: "lowres", steps: 28, sampler: "k_euler", uncond_scale: 0 }),
      }),
    );
    assert.equal(stealthOnly?.stealth, true);
    assert.equal(stealthOnly?.prompt, "recovered prompt");
    assert.equal(stealthOnly?.fields.find((f) => f.label === "Uncond scale")?.value, "0");

    const minimal = parseGeneration(
      [{ key: "Software", value: "NovelAI" }, { key: "Source", value: "NovelAI Diffusion V4.5 4BDE2A90" }, { key: "Description", value: "lineart output" }],
      null,
    );
    assert.equal(minimal?.source, "novelai");
    assert.equal(minimal?.prompt, "lineart output");
    assert.equal(minimal?.fields.find((f) => f.label === "Model")?.value, "nai-diffusion-4-5-full");
  });

  it("reads NovelAI WebP EXIF metadata end-to-end", async () => {
    const comment = JSON.stringify({ prompt: "1girl, twilight", uc: "lowres", steps: 28, sampler: "k_euler", scale: 5, width: 64, height: 64, seed: 777 });
    const tiff = buildTiffExif({
      documentName: "AI generated image",
      imageDescription: "1girl, twilight",
      software: "NovelAI Diffusion V4.5 4BDE2A90",
      userComment: comment,
    });
    const vp8x = new Uint8Array(10);
    vp8x[0] = 0x08;
    vp8x[4] = 63;
    vp8x[7] = 63;
    const webp = riffChunk("RIFF", new Uint8Array([...new TextEncoder().encode("WEBP"), ...riffChunk("VP8X", vp8x), ...riffChunk("EXIF", tiff)]));
    const res = await readFileMetadata(new Blob([webp as BlobPart], { type: "image/webp" }), "nai.webp");
    assert.equal(res.generation?.source, "novelai");
    assert.equal(res.generation?.prompt, "1girl, twilight");
    assert.equal(res.generation?.fields.find((f) => f.label === "Model")?.value, "nai-diffusion-4-5-full");
    assert.equal(res.generation?.fields.find((f) => f.label === "Model hash")?.value, "4BDE2A90");
    assert.equal(res.generation?.fields.find((f) => f.label === "Steps")?.value, "28");
  });

  it("verifies Ed25519 signed_hash on RGB, RGBA stealth, tampered bytes, and strips raw JSON keys", async () => {
    const kp = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
    const pubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
    const pubB64 = Buffer.from(pubRaw).toString("base64");

    assert.equal(stripSignedHashFromRawJson('{"signed_hash":"abc","scale":5.0}'), '{"scale":5.0}');
    assert.equal(stripSignedHashFromRawJson('{"scale":5.0,"signed_hash":"abc","steps":28}'), '{"scale":5.0,"steps":28}');
    assert.equal(stripSignedHashFromRawJson('{"scale":5.0,"signed_hash":"abc"}'), '{"scale":5.0}');

    const unsignedRaw = '{"prompt": "1girl, \\u3042", "scale": 5.0, "cfg_rescale": 0.0, "steps": 28, "sampler": "k_euler", "uc": "lowres", "seed": 123}';
    const rgba = new Uint8Array(96 * 96 * 4).fill(180);
    for (let i = 0; i < 96 * 96; i++) rgba[i * 4 + 3] = 254;
    const msgRgba = new Uint8Array(rgba.length + Buffer.byteLength(unsignedRaw));
    msgRgba.set(rgba, 0);
    msgRgba.set(Buffer.from(unsignedRaw, "utf8"), rgba.length);
    const sigRgba = Buffer.from(await crypto.subtle.sign("Ed25519", kp.privateKey, msgRgba)).toString("base64");
    const signedComment = `${unsignedRaw.slice(0, -1)}, "signed_hash": "${sigRgba}"}`;

    await embedStealth(rgba, 96, 96, JSON.stringify({ Software: "NovelAI", Comment: signedComment }), "alpha", true);
    const pngSigned = await encodeRgbaPng(96, 96, rgba, [
      { keyword: "Software", text: "NovelAI" },
      { keyword: "Comment", text: signedComment },
    ]);

    const { verifyNovelAiSignature } = await import("./novelai-sig.ts");
    const { decodeImagePixels } = await import("./stealth.ts");
    const px = await decodeImagePixels(pngSigned);
    const verified = await verifyNovelAiSignature({
      rawComments: [{ source: "file", raw: signedComment }],
      pixels: px,
      verifyKeyBase64: pubB64,
    });
    assert.equal(verified?.status, "verified");
    assert.equal(verified?.mode, "rgba_alpha_lsb_masked");

    const rgbBuf = new Uint8Array(96 * 96 * 3).fill(120);
    const msgRgb = new Uint8Array(rgbBuf.length + Buffer.byteLength(unsignedRaw));
    msgRgb.set(rgbBuf, 0);
    msgRgb.set(Buffer.from(unsignedRaw, "utf8"), rgbBuf.length);
    const sigRgb = Buffer.from(await crypto.subtle.sign("Ed25519", kp.privateKey, msgRgb)).toString("base64");
    const rgbSignedComment = `${unsignedRaw.slice(0, -1)}, "signed_hash": "${sigRgb}"}`;
    const rgbRgbaPx = new Uint8Array(96 * 96 * 4);
    for (let i = 0; i < 96 * 96; i++) {
      rgbRgbaPx[i * 4] = 120; rgbRgbaPx[i * 4 + 1] = 120; rgbRgbaPx[i * 4 + 2] = 120; rgbRgbaPx[i * 4 + 3] = 255;
    }
    const rgbVerified = await verifyNovelAiSignature({
      rawComments: [{ source: "file", raw: rgbSignedComment }],
      pixels: { w: 96, h: 96, px: rgbRgbaPx, hasAlpha: false, bitDepth: 8 },
      verifyKeyBase64: pubB64,
    });
    assert.equal(rgbVerified?.status, "verified");
    assert.equal(rgbVerified?.mode, "rgb");

    rgbRgbaPx[0] = 121;
    const tamperedPx = await verifyNovelAiSignature({
      rawComments: [{ source: "file", raw: rgbSignedComment }],
      pixels: { w: 96, h: 96, px: rgbRgbaPx, hasAlpha: false, bitDepth: 8 },
      verifyKeyBase64: pubB64,
    });
    assert.equal(tamperedPx?.status, "invalid");

    const tamperedMeta = await verifyNovelAiSignature({
      rawComments: [{ source: "file", raw: rgbSignedComment.replace('"seed": 123', '"seed": 124') }],
      pixels: px,
      verifyKeyBase64: pubB64,
    });
    assert.equal(tamperedMeta?.status, "invalid");

    const placeholder = await verifyNovelAiSignature({
      rawComments: [{ source: "file", raw: `${unsignedRaw.slice(0, -1)}, "signed_hash": "example-not-real"}` }],
      pixels: px,
      verifyKeyBase64: pubB64,
    });
    assert.equal(placeholder?.status, "unofficial");
  });
});
