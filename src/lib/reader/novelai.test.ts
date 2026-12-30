import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseGeneration } from "./formats.ts";
import { parseNovelAi, parseNovelAiMinimal, resolveNovelAiSource } from "./novelai.ts";

describe("NovelAI Source fingerprint resolution", () => {
  it("resolves V1, V2, V3, V4, V4.5, V5, and future hashes accurately", () => {
    const cases: {
      source: string;
      req?: string;
      id?: string;
      name?: string;
      hash?: string;
      effort?: string;
      variant?: string;
    }[] = [
      {
        source: "NovelAI Diffusion V5 0ADF9AB7",
        id: "nai-diffusion-5-full",
        name: "NovelAI Diffusion V5 Full",
        hash: "0ADF9AB7",
        effort: "high",
      },
      {
        source: "NovelAI Diffusion V5 657484A5",
        req: "NativeInfillingRequest",
        id: "nai-diffusion-5-full-inpainting",
        name: "NovelAI Diffusion V5 Full Inpainting",
        hash: "657484A5",
        effort: "high",
        variant: "Inpainting",
      },
      {
        source: "NovelAI Diffusion V5 81E2A1BD",
        id: "nai-diffusion-5-full",
        name: "NovelAI Diffusion V5 Full",
        hash: "81E2A1BD",
        effort: "high",
        variant: "Precise Reference",
      },
      {
        source: "NovelAI Diffusion V5 70AB5786",
        id: "nai-diffusion-5-full-medium",
        name: "NovelAI Diffusion V5 Full (Medium)",
        hash: "70AB5786",
        effort: "medium",
      },
      {
        source: "NovelAI Diffusion V5 93F4BD30",
        req: "NativeInfillingRequest",
        id: "nai-diffusion-5-full-medium-inpainting",
        name: "NovelAI Diffusion V5 Full (Medium) Inpainting",
        hash: "93F4BD30",
        effort: "medium",
        variant: "Inpainting",
      },
      {
        source: "NovelAI Diffusion V5 DB276663",
        id: "nai-diffusion-5-curated",
        name: "NovelAI Diffusion V5 Curated",
        hash: "DB276663",
      },
      {
        source: "NovelAI Diffusion V5 AD5A716B",
        id: "nai-diffusion-5-curated",
        name: "NovelAI Diffusion V5 Curated",
        hash: "AD5A716B",
        variant: "Precise Reference",
      },
      {
        source: "NovelAI Diffusion V4.5 4BDE2A90",
        id: "nai-diffusion-4-5-full",
        name: "NovelAI Diffusion V4.5 Full",
        hash: "4BDE2A90",
      },
      {
        source: "DiffusionModelMetaName.NAIv4next 4BDE2A90",
        id: "nai-diffusion-4-5-full",
        name: "NovelAI Diffusion V4.5 Full",
        hash: "4BDE2A90",
      },
      {
        source: "NovelAI Diffusion V4.5 1229B44F",
        id: "nai-diffusion-4-5-full-inpainting",
        name: "NovelAI Diffusion V4.5 Full Inpainting",
        hash: "1229B44F",
        variant: "Inpainting",
      },
      {
        source: "NovelAI Diffusion V4.5 C02D4F98",
        id: "nai-diffusion-4-5-curated",
        name: "NovelAI Diffusion V4.5 Curated",
        hash: "C02D4F98",
      },
      {
        source: "NovelAI Diffusion V4 5AB81C7C",
        id: "nai-diffusion-4-5-curated",
        name: "NovelAI Diffusion V4.5 Curated",
        hash: "5AB81C7C",
      },
      {
        source: "NovelAI Diffusion V4 4F49EC75",
        id: "nai-diffusion-4-full",
        name: "NovelAI Diffusion V4 Full",
        hash: "4F49EC75",
      },
      {
        source: "NovelAI Diffusion V4 7ABFFA2A",
        id: "nai-diffusion-4-curated-preview",
        name: "NovelAI Diffusion V4 Curated",
        hash: "7ABFFA2A",
      },
      {
        source: "Stable Diffusion XL C1E1DE52",
        id: "nai-diffusion-3",
        name: "NovelAI Diffusion V3",
        hash: "C1E1DE52",
      },
      {
        source: "Stable Diffusion XL 8BA2AF87",
        id: "nai-diffusion-3-inpainting",
        name: "NovelAI Diffusion V3 Inpainting",
        hash: "8BA2AF87",
        variant: "Inpainting",
      },
      {
        source: "Stable Diffusion XL 4BE8C60C",
        id: "nai-diffusion-furry-3",
        name: "NovelAI Diffusion Furry V3",
        hash: "4BE8C60C",
      },
      {
        source: "Stable Diffusion F1022D28",
        id: "nai-diffusion-2",
        name: "NovelAI Diffusion V2",
        hash: "F1022D28",
      },
      {
        source: "Stable Diffusion 81274D13",
        id: "nai-diffusion",
        name: "NovelAI Diffusion Anime Full (V1)",
        hash: "81274D13",
      },
      {
        source: "Stable Diffusion 1D44365E",
        id: "safe-diffusion",
        name: "NovelAI Diffusion Anime Curated (V1)",
        hash: "1D44365E",
      },
      {
        source: "Stable Diffusion 4CC42576",
        id: "nai-diffusion-furry",
        name: "NovelAI Diffusion Furry (V1)",
        hash: "4CC42576",
      },
      {
        source: "NovelAI Diffusion V5 DECAF001",
        id: "nai-diffusion-5-full",
        name: "NovelAI Diffusion V5 Full",
        hash: "DECAF001",
        effort: "high",
      },
    ];

    for (const c of cases) {
      const got = resolveNovelAiSource(c.source, undefined, c.req);
      assert.equal(got.id, c.id, c.source);
      assert.equal(got.name, c.name, c.source);
      assert.equal(got.hash, c.hash, c.source);
      assert.equal(got.effort, c.effort, c.source);
      assert.equal(got.variant, c.variant, c.source);
    }
  });
});

describe("NovelAI structured prompts, presets, and wrappers", () => {
  it("unwraps nested stealth wrappers and preserves V5 fields, grid labels, and actual_prompts", () => {
    const comment = {
      prompt: "2girls, outdoors, flattened",
      uc: "lowres",
      steps: 14,
      width: 832,
      height: 1216,
      scale: 5.5,
      cfg_rescale: 0.25,
      seed: 11223344,
      sampler: "k_euler_ancestral",
      noise_schedule: "karras",
      sm: false,
      sm_dyn: false,
      autoSmea: true,
      dynamic_thresholding: true,
      dynamic_thresholding_percentile: 0.999,
      dynamic_thresholding_mimic_scale: 10,
      uncond_scale: 0,
      prefer_brownian: true,
      deliberate_euler_ancestral_bug: false,
      legacy: false,
      legacy_v3_extend: false,
      n_samples: 2,
      skip_cfg_above_sigma: null,
      tag_hint_qt: 3,
      tag_hint_uc_preset: 4,
      tag_hint_transparent_background: true,
      straight_alpha: true,
      params_version: 4,
      request_type: "PromptGenerateRequest",
      v4_prompt: {
        use_coords: true,
        use_order: true,
        legacy_uc: false,
        caption: {
          base_caption: "2girls, outdoors, transparent background",
          char_captions: [
            { char_caption: "red hair, smile", centers: [{ x: 0.1, y: 0.3 }] },
            { char_caption: "blue hair", centers: [{ x: 0.22, y: 0.77 }] },
          ],
        },
      },
      v4_negative_prompt: {
        use_coords: false,
        use_order: false,
        legacy_uc: false,
        caption: {
          base_caption: "lowres",
          char_captions: [
            { char_caption: "hat", centers: [{ x: 0.1, y: 0.3 }] },
            { char_caption: "glasses", centers: [{ x: 0.22, y: 0.77 }] },
            { char_caption: "orphan negative only", centers: [{ x: 0.9, y: 0.9 }] },
          ],
        },
      },
      actual_prompts: {
        prompt: {
          base_caption: "2girls, outdoors, very aesthetic, amazing quality, no text",
          char_captions: [{ char_caption: "red hair, smile, detailed" }],
        },
        negative_prompt: {
          base_caption: "nsfw, lowres, artistic error",
          char_captions: [{ char_caption: "hat" }],
        },
      },
    };

    const stealthWrapper = JSON.stringify({
      Title: "Custom artwork title",
      Description: "2girls, outdoors, transparent background",
      Software: "NovelAI",
      Source: "NovelAI Diffusion V5 93F4BD30",
      "Generation time": "2026-12-30T14:00:00Z",
      Comment: JSON.stringify(comment),
    });

    const view = parseGeneration([], stealthWrapper);
    assert.ok(view);
    assert.equal(view.source, "novelai");
    assert.equal(view.stealth, true);
    assert.equal(view.prompt, "2girls, outdoors, transparent background");
    assert.equal(view.negative, "lowres");

    const f = (label: string) => view.fields.find((r) => r.label === label)?.value;
    assert.equal(f("Model"), "nai-diffusion-5-full-medium");
    assert.equal(f("Model name"), "NovelAI Diffusion V5 Full (Medium)");
    assert.equal(f("Model hash"), "93F4BD30");
    assert.equal(f("Effort"), "medium");
    assert.equal(f("Quality toggle"), "Light");
    assert.equal(f("UC preset"), "Human Focus");
    assert.equal(f("Variety+"), "Off");
    assert.equal(f("Auto SMEA"), "true");
    assert.equal(f("Dynamic thresholding"), "true");
    assert.equal(f("Uncond scale"), "0 (unused on V5)");
    assert.equal(f("Character coords"), "true");
    assert.equal(f("Character order"), "true");
    assert.equal(f("Legacy UC"), "false");
    assert.equal(f("Transparent background"), "true");
    assert.equal(f("Straight alpha"), "true");
    assert.equal(f("Params version"), "4");
    assert.equal(f("Title"), "Custom artwork title");
    assert.equal(f("Generation time"), "2026-12-30T14:00:00Z");

    const chars = view.groups.find((g) => g.title === "Characters")?.items;
    assert.deepEqual(chars, [
      { title: "red hair, smile", detail: "A2 (0.1, 0.3)", body: "Negative: hat" },
      { title: "blue hair", detail: "0.22, 0.77", body: "Negative: glasses" },
    ]);

    const orphanNeg = view.groups.find((g) => g.title === "Negative characters")?.items;
    assert.deepEqual(orphanNeg, [{ title: "orphan negative only", detail: "E5 (0.9, 0.9)" }]);

    const actual = view.groups.find((g) => g.title === "Actual prompts (expanded)");
    assert.ok(actual);
    assert.equal(actual.defaultOpen, false);
    assert.equal(actual.fields?.find((r) => r.label === "Prompt")?.value, "2girls, outdoors, very aesthetic, amazing quality, no text");
    assert.equal(actual.fields?.find((r) => r.label === "Negative prompt")?.value, "nsfw, lowres, artistic error");
    assert.equal(actual.items?.[0]?.detail, "red hair, smile, detailed");

    const adv = view.groups.find((g) => g.title === "Sampling & advanced");
    assert.equal(adv?.fields?.find((r) => r.label === "Prefer Brownian")?.value, "true");
    assert.equal(adv?.fields?.find((r) => r.label === "Samples")?.value, "2");
  });

  it("handles use_coords=false AI choice, characterPrompts fallback, qualityPresetId/ucPresetId, and V4 Variety+", () => {
    const view = parseNovelAi(
      {
        prompt: "portrait",
        uc: "lowres",
        steps: 28,
        scale: 5,
        sampler: "k_euler",
        qualityPresetId: "standard",
        ucPresetId: "furry",
        uncond_scale: 0,
        skip_cfg_above_sigma: 58.2,
        use_coords: false,
        characterPrompts: [
          { prompt: "fox ears", uc: "dog ears", center: { x: 0.5, y: 0.5 }, enabled: false },
        ],
      },
      "Comment",
      { software: "NovelAI", source: "NovelAI Diffusion V4.5 4BDE2A90" },
    );

    assert.ok(view);
    const f = (label: string) => view.fields.find((r) => r.label === label)?.value;
    assert.equal(f("Model"), "nai-diffusion-4-5-full");
    assert.equal(f("Quality toggle"), "Standard");
    assert.equal(f("UC preset"), "Furry Focus");
    assert.equal(f("Uncond scale"), "0");
    assert.equal(f("Variety+"), "Enabled (sigma 58.2)");
    assert.equal(f("Character coords"), "false");
    assert.deepEqual(view.groups.find((g) => g.title === "Characters")?.items, [
      { title: "fox ears", detail: "AI's choice · C3 (0.5, 0.5) · disabled", body: "Negative: dog ears" },
    ]);
  });

  it("supports legacy qualityToggle/quality_toggle/ucPreset and string actual_prompts", () => {
    const v3 = parseNovelAi(
      {
        prompt: "forest",
        uc: "blurry",
        steps: 28,
        sampler: "k_euler",
        quality_toggle: true,
        ucPreset: 2,
        actual_prompts: { prompt: "forest, best quality", negative_prompt: "nsfw, blurry" },
      },
      "Comment",
      { software: "NovelAI", source: "Stable Diffusion XL C1E1DE52" },
    );
    assert.ok(v3);
    assert.equal(v3.fields.find((r) => r.label === "Quality toggle")?.value, "true");
    assert.equal(v3.fields.find((r) => r.label === "UC preset")?.value, "Human Focus");
    assert.equal(
      v3.groups.find((g) => g.title === "Actual prompts (expanded)")?.fields?.[0]?.value,
      "forest, best quality",
    );
  });
});

describe("NovelAI Img2Img, Inpaint, Director Tools, References, and Unknown Keys", () => {
  it("parses Img2Img and Inpainting without dumping base64 image payloads", () => {
    const bigB64 = "A".repeat(400) + "==";
    const infill = parseNovelAi(
      {
        prompt: "blue ribbon",
        uc: "lowres",
        steps: 28,
        width: 832,
        height: 1216,
        sampler: "k_euler_ancestral",
        request_type: "NativeInfillingRequest",
        inpaintImg2ImgStrength: 0.65,
        add_original_image: false,
        extra_noise_seed: 99,
        controlnet_strength: 0.85,
        img2img: { strength: 0.65, noise: 0.1, color_correct: true },
        image: `data:image/png;base64,${bigB64}`,
        mask: bigB64,
      },
      "Comment",
      { software: "NovelAI", source: "NovelAI Diffusion V4.5 1229B44F" },
    );

    assert.ok(infill);
    assert.equal(infill.fields.find((r) => r.label === "Model")?.value, "nai-diffusion-4-5-full-inpainting");
    const grp = infill.groups.find((g) => g.title === "Img2Img / Inpaint");
    assert.ok(grp);
    const gf = (label: string) => grp.fields?.find((r) => r.label === label)?.value;
    assert.equal(gf("Inpaint strength"), "0.65");
    assert.equal(gf("Noise"), "0.1");
    assert.equal(gf("Color correct"), "true");
    assert.equal(gf("Extra noise seed"), "99");
    assert.equal(gf("Add original image"), "false");
    assert.equal(gf("ControlNet strength"), "0.85");
    assert.match(gf("Input image") ?? "", /^embedded \(~\d+ B\)$/);
    assert.match(gf("Inpaint mask") ?? "", /^embedded \(~\d+ B\)$/);

    const i2i = parseNovelAi(
      {
        prompt: "sunset",
        uc: "lowres",
        steps: 20,
        sampler: "k_euler",
        request_type: "Img2ImgRequest",
        strength: 0.55,
        noise: 0.05,
      },
      "Comment",
      { software: "NovelAI" },
    );
    const i2iGrp = i2i?.groups.find((g) => g.title === "Img2Img / Inpaint");
    assert.equal(i2iGrp?.fields?.find((r) => r.label === "Strength")?.value, "0.55");
    assert.equal(i2iGrp?.fields?.find((r) => r.label === "Noise")?.value, "0.05");
  });

  it("parses Director Tools (Emotion mood;;prompt split, defry) and minimal chunks without Comment", () => {
    const toolView = parseNovelAi(
      {
        req_type: "emotion",
        prompt: "happy;;silver hair",
        defry: 3,
        width: 832,
        height: 1216,
      },
      "Comment",
      { software: "NovelAI", source: "NovelAI Diffusion V4.5 4BDE2A90" },
    );
    assert.ok(toolView);
    assert.equal(toolView.prompt, "silver hair");
    const toolGrp = toolView.groups.find((g) => g.title === "Director Tool");
    assert.equal(toolGrp?.fields?.find((r) => r.label === "Tool")?.value, "Emotion");
    assert.equal(toolGrp?.fields?.find((r) => r.label === "Mood")?.value, "happy");
    assert.equal(toolGrp?.fields?.find((r) => r.label === "Defry")?.value, "3");

    const minimal = parseGeneration(
      [
        { key: "Software", value: "NovelAI" },
        { key: "Source", value: "NovelAI Diffusion V4.5 4BDE2A90" },
        { key: "Description", value: "lineart output" },
        { key: "Title", value: "My sketch" },
      ],
      null,
    );
    assert.ok(minimal);
    assert.equal(minimal.source, "novelai");
    assert.equal(minimal.prompt, "lineart output");
    assert.equal(minimal.fields.find((r) => r.label === "Model")?.value, "nai-diffusion-4-5-full");
    assert.equal(minimal.fields.find((r) => r.label === "Title")?.value, "My sketch");
    assert.equal(parseNovelAiMinimal({ software: "Photoshop" }), null);
  });

  it("parses Vibe Transfer (V4 array + V3 singular) and Precise/Outfit Reference without raw base64", () => {
    const hugeToken = "B".repeat(300);
    const vibeV4 = parseNovelAi(
      {
        prompt: "city",
        uc: "lowres",
        steps: 28,
        sampler: "k_euler",
        reference_image_multiple: [hugeToken, hugeToken],
        reference_information_extracted_multiple: [1.0, 0.85],
        reference_strength_multiple: [0.6, 0.4],
        normalize_reference_strength_multiple: true,
      },
      "Comment",
      { software: "NovelAI" },
    );
    const vibeGrp = vibeV4?.groups.find((g) => g.title === "Vibe Transfer");
    assert.ok(vibeGrp);
    assert.equal(vibeGrp.fields?.find((r) => r.label === "Count")?.value, "2");
    assert.equal(vibeGrp.fields?.find((r) => r.label === "Normalize strengths")?.value, "true");
    assert.deepEqual(vibeGrp.items, [
      { title: "Vibe 1", detail: "strength 0.6 · info extracted 1 · encoded token / image" },
      { title: "Vibe 2", detail: "strength 0.4 · info extracted 0.85 · encoded token / image" },
    ]);

    const vibeV3 = parseNovelAi(
      {
        prompt: "lake",
        uc: "lowres",
        steps: 28,
        sampler: "k_euler",
        reference_image: hugeToken,
        reference_information_extracted: 0.9,
        reference_strength: 0.55,
      },
      "Comment",
      { software: "NovelAI" },
    );
    assert.deepEqual(vibeV3?.groups.find((g) => g.title === "Vibe Transfer")?.items, [
      { title: "Vibe 1", detail: "strength 0.55 · info extracted 0.9 · encoded token / image" },
    ]);

    const preciseFlat = parseNovelAi(
      {
        prompt: "portrait",
        uc: "lowres",
        steps: 28,
        sampler: "k_euler",
        director_reference_images: [hugeToken, hugeToken, hugeToken],
        director_reference_descriptions: [
          { caption: { base_caption: "character_mainoutfit", char_captions: [] } },
          { caption: { base_caption: "costume", char_captions: [] } },
          { caption: { base_caption: "character&style_anyoutfit", char_captions: [] } },
        ],
        director_reference_strength_values: [1.0, 2.5, 0.8],
        director_reference_secondary_strength_values: [0.0, 0.2, 0.4],
        director_reference_information_extracted: [1.0, 1.0, 1.0],
      },
      "Comment",
      { software: "NovelAI", source: "NovelAI Diffusion V5 81E2A1BD" },
    );
    const prGrp = preciseFlat?.groups.find((g) => g.title === "Precise Reference");
    assert.ok(prGrp);
    assert.equal(prGrp.fields?.[0]?.value, "3 embedded");
    assert.deepEqual(prGrp.items, [
      {
        title: "Reference 1 · Character (prefer same outfit)",
        detail: "strength 1 · fidelity 1 (secondary 0) · info 1",
      },
      {
        title: "Reference 2 · Outfit",
        detail: "strength 2.5 · fidelity 0.8 (secondary 0.2) · info 1",
      },
      {
        title: "Reference 3 · Character & Style (any outfit)",
        detail: "strength 0.8 · fidelity 0.6 (secondary 0.4) · info 1",
      },
    ]);

    const preciseNested = parseNovelAi(
      {
        prompt: "castle",
        uc: "lowres",
        steps: 28,
        sampler: "k_euler",
        director_reference: {
          director_reference_images: [hugeToken],
          director_reference_descriptions: ["style"],
          director_reference_strengths: [0.75],
          director_reference_secondary_strengths: [0.25],
        },
      },
      "Comment",
      { software: "NovelAI" },
    );
    assert.deepEqual(preciseNested?.groups.find((g) => g.title === "Precise Reference")?.items, [
      { title: "Reference 1 · Style", detail: "strength 0.75 · fidelity 0.75 (secondary 0.25)" },
    ]);
  });

  it("preserves unknown keys in Other NovelAI parameters while summarizing large base64 blobs", () => {
    const view = parseNovelAi(
      {
        prompt: "1girl",
        uc: "lowres",
        steps: 28,
        sampler: "k_euler",
        custom_experimental_flag: true,
        custom_score: 0.42,
        opaque_blob: "C".repeat(320),
        opaque_blob_list: ["D".repeat(300), "E".repeat(300)],
      },
      "Comment",
      { software: "NovelAI" },
    );

    const other = view?.groups.find((g) => g.title === "Other NovelAI parameters")?.fields;
    assert.ok(other);
    assert.equal(other.find((r) => r.label === "Custom experimental flag")?.value, "true");
    assert.equal(other.find((r) => r.label === "Custom score")?.value, "0.42");
    assert.match(other.find((r) => r.label === "Opaque blob")?.value ?? "", /^\[base64 data, ~\d+ B\]$/);
    assert.equal(other.find((r) => r.label === "Opaque blob list")?.value, "[2 base64 payload(s)]");
  });
});
