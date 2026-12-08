#!/usr/bin/env node

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { errorMessage, pollIntervals } from "../scripts/media-common.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "cumob-media-test-"));
fs.writeFileSync(path.join(temp, "config.toml"), [
  'model_provider = "test"',
  '[model_providers.test]',
  'base_url = "https://example.test/v1"',
  'image_model = "gpt-image-test"',
  'video_model = "minimax-h3"',
].join("\n"));
fs.writeFileSync(path.join(temp, "reference.png"), Buffer.from("local-reference"));

// ── Claude Code style settings.json for testing ──
const claudeTemp = fs.mkdtempSync(path.join(os.tmpdir(), "cumob-claude-test-"));
const claudeHome = path.join(claudeTemp, ".claude");
fs.mkdirSync(claudeHome, { recursive: true });
fs.writeFileSync(path.join(claudeHome, "settings.json"), JSON.stringify({
  env: {
    CUMOB_API_KEY: "claude-test-key",
    CUMOB_BASE_URL: "https://claude-example.test/v1",
    CUMOB_IMAGE_MODEL: "claude-image-model",
    CUMOB_VIDEO_MODEL: "claude-video-model",
  }
}, null, 2));

// Resolve credentials in a child process with synthetic config and no host keys.
function checkCredentials(codexHome, expectedKey, extraEnv = {}, expectedBase = "https://provider.test/v1") {
  const childEnv = { ...process.env, HOME: claudeTemp, USERPROFILE: claudeTemp, CODEX_HOME: codexHome };
  for (const name of Object.keys(childEnv)) {
    if (/^(CUMOB_|OPENAI_|ANTHROPIC_)/i.test(name)) delete childEnv[name];
  }
  Object.assign(childEnv, extraEnv);
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import { resolveConfig } from ${JSON.stringify(new URL("../scripts/media-common.mjs", import.meta.url).href)};
    for (const kind of ["image", "video"]) {
      const config = resolveConfig({ "codex-home": process.env.CODEX_HOME }, kind);
      assert.equal(config.apiKey, ${JSON.stringify(expectedKey)});
      assert.equal(config.hasApiKey, true);
      assert.equal(config.baseUrl, ${JSON.stringify(expectedBase)});
    }
  `], { encoding: "utf8", env: childEnv });
  if (expectedKey === null) {
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /CUMOB_MEDIA_SETUP_REQUIRED/);
    assert.match(result.stderr, /https:\/\/api\.cumob\.com\/token/);
    assert.match(result.stderr, /configure\.mjs/);
  } else {
    assert.equal(result.status, 0, result.stderr);
    for (const kind of ["image", "video"]) {
      const dry = spawnSync(process.execPath, [
        path.join(root, "scripts", `generate-${kind}.mjs`),
        "--codex-home", codexHome, "--dry-run", "--no-progress", "--prompt", "auth-test",
      ], { encoding: "utf8", env: childEnv });
      assert.equal(dry.status, 0, dry.stderr);
      assert.equal(JSON.parse(dry.stdout).has_api_key, true);
      assert.equal(dry.stdout.includes(expectedKey), false, "dry runs must not expose keys");
    }
  }
  assert.equal(result.stdout, "", "credential resolution must not print keys");
}

function dryRun(script, args) {
  const result = spawnSync(process.execPath, [path.join(root, "scripts", script), "--codex-home", temp, "--dry-run", "--no-progress", ...args], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function dryRunWithEnv(script, args, env) {
  const result = spawnSync(process.execPath, [path.join(root, "scripts", script), "--dry-run", "--no-progress", ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env, HOME: claudeTemp },
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function rejectVideo(args, error) {
  const result = spawnSync(process.execPath, [
    path.join(root, "scripts/generate-video.mjs"), "--codex-home", temp, "--dry-run", "--prompt", "test", ...args,
  ], { encoding: "utf8" });
  assert.notEqual(result.status, 0, result.stdout);
  assert.match(result.stderr, error);
  assert.equal(result.stdout, "");
}

try {
  // CC Switch may put the key in the active provider, without auth.json.
  const providerHome = path.join(temp, "provider-auth");
  fs.mkdirSync(providerHome);
  const providerConfig = [
    'model_provider = "active"',
    '[model_providers.inactive]',
    'experimental_bearer_token = "inactive-test-key"',
    '[model_providers.active]',
    'base_url = "https://provider.test/v1"',
  ].join("\n");
  fs.writeFileSync(path.join(providerHome, "config.toml"),
    `${providerConfig}\nexperimental_bearer_token = "provider-test-key"\n`);
  checkCredentials(providerHome, "provider-test-key");

  // The key must follow the active provider even if auth.json is stale.
  fs.writeFileSync(path.join(providerHome, "auth.json"), JSON.stringify({ OPENAI_API_KEY: "auth-test-key" }));
  checkCredentials(providerHome, "provider-test-key");
  checkCredentials(providerHome, "explicit-cumob-test-key", { CUMOB_API_KEY: "explicit-cumob-test-key" }, "https://api.cumob.com/v1");

  // Existing auth.json and environment fallbacks still work; inactive keys are ignored.
  fs.writeFileSync(path.join(providerHome, "config.toml"), `${providerConfig}\nexperimental_bearer_token = ""\n`);
  checkCredentials(providerHome, "auth-test-key");
  fs.rmSync(path.join(providerHome, "auth.json"));
  checkCredentials(providerHome, null, { OPENAI_API_KEY: "openai-chat-key" });
  checkCredentials(providerHome, "openai-env-test-key", {
    OPENAI_API_KEY: "openai-env-test-key", OPENAI_BASE_URL: "https://api.cumob.com/v1",
  }, "https://api.cumob.com/v1");
  checkCredentials(providerHome, null);

  // A 401 advises the user without logging a response that might echo a Key,
  // creating a task file, or attempting a second request.
  const authMock = path.join(temp, "auth-rejection.cjs");
  const countFile = path.join(temp, "requests.txt");
  fs.writeFileSync(authMock, String.raw`
    const fs = require("node:fs");
    globalThis.fetch = async (_url, { headers }) => {
      fs.appendFileSync(process.env.CALL_COUNT, "request\n");
      return Response.json({ error: headers.Authorization }, { status: 401 });
    };
  `);
  for (const [kind, ext] of [["image", "png"], ["video", "mp4"]]) {
    const out = path.join(temp, `rejected.${ext}`);
    fs.writeFileSync(countFile, "");
    const result = spawnSync(process.execPath, [
      "--require", authMock, path.join(root, "scripts", `generate-${kind}.mjs`),
      "--prompt", "test", "--out", out,
    ], { encoding: "utf8", env: {
      ...process.env, CUMOB_API_KEY: "secret-rejected-test-key", CUMOB_BASE_URL: "https://api.cumob.com/v1",
      CALL_COUNT: countFile,
    } });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /HTTP 401.*https:\/\/api\.cumob\.com\/token/);
    assert.doesNotMatch(result.stderr, /secret-rejected-test-key/);
    assert.equal(fs.readFileSync(countFile, "utf8"), "request\n");
    assert.equal(fs.existsSync(out + ".task.json"), false);
  }

  assert.equal(
    errorMessage({ error: "error", failure_reason: "reference_image_download_failed", status: "failed" }),
    "reference_image_download_failed",
  );
  assert.equal(
    errorMessage({ error: { message: "remote returned 403" }, failure_reason: "reference_image_download_failed" }),
    "reference_image_download_failed: remote returned 403",
  );
  assert.deepEqual(pollIntervals({}, 15), { first: 30000, subsequent: 15000 });
  assert.deepEqual(pollIntervals({}, 30), { first: 30000, subsequent: 30000 });
  assert.deepEqual(pollIntervals({ "poll-interval": "1" }, 15), { first: 1000, subsequent: 1000 });

  const image = dryRun("generate-image.mjs", ["--prompt", "test", "--out", "test.png", "--size", "1024x1024"]);
  assert.equal(image.endpoint, "https://example.test/v1/images/generations");
  assert.equal(image.model, "gpt-image-test");
  assert.equal(image.fields.async, true);
  assert.equal(image.fields.size, "1024x1024");

  const imageUrl = dryRun("generate-image.mjs", [
    "--prompt", "use reference", "--image-url", "https://example.test/reference.png", "--out", "reference.png",
  ]);
  assert.equal(imageUrl.endpoint, "https://example.test/v1/images/generations");
  assert.deepEqual(imageUrl.fields.images, ["https://example.test/reference.png"]);
  assert.deepEqual(imageUrl.images, []);
  assert.deepEqual(imageUrl.input_optimization, []);

  const mixedImage = dryRun("generate-image.mjs", [
    "--prompt", "use references",
    "--image", path.join(temp, "reference.png"),
    "--image-url", "https://example.test/reference.png",
    "--out", "mixed.png",
  ]);
  assert.equal(mixedImage.endpoint, "https://example.test/v1/images/generations");
  assert.equal(mixedImage.transport, "multipart/form-data");
  assert.deepEqual(mixedImage.fields.images, ["https://example.test/reference.png"]);
  assert.deepEqual(mixedImage.images, [path.join(temp, "reference.png")]);

  const video = dryRun("generate-video.mjs", [
    "--prompt", "test", "--video-model", "minimax-h3-2k", "--duration", "20",
    "--image-url", "https://example.test/reference.png", "--audio-url", "https://example.test/audio.mp3",
  ]);
  assert.equal(video.endpoint, "https://example.test/v1/videos");
  assert.equal(video.request.model, "minimax-h3-2k");
  assert.equal(video.request.duration, 15);
  assert.equal(video.request.aspect_ratio, "16:9");
  assert.equal(video.effective_resolution, "1440p");
  assert.equal("resolution" in video.request, false);
  assert.deepEqual(video.references, { images: 1, videos: 0, audios: 1 });

  const h3 = dryRun("generate-video.mjs", [
    "--prompt", "test", "--video-model", "minimax-h3-ref", "--duration", "3",
    "--aspect-ratio", "4:3", "--resolution", "768p",
  ]);
  assert.equal(h3.request.model, "minimax-h3");
  assert.equal(h3.request.duration, 5);
  assert.equal(h3.request.aspect_ratio, "4:3");
  assert.equal(h3.effective_resolution, "768p");
  assert.equal("resolution" in h3.request, false);

  for (const model of ["minimax-h3", "minimax-h3-2k"]) {
    rejectVideo(["--video-model", model, "--video-url", "https://example.test/video.mp4"], /does not support video references/);
  }
  rejectVideo(["--video-model", "minimax-h3", "--aspect-ratio", "3:2"], /unsupported aspect ratio/);
  rejectVideo(["--video-model", "minimax-h3-2k", "--resolution", "768p"], /unsupported resolution/);
  for (const model of ["minimax-h3-fhd", "agnes-video-v2.0", "agnes-video-v2.0-ref", "seedance-2.0-enterprise", "toString"]) {
    assert.deepEqual(dryRun("generate-video.mjs", ["--prompt", "test", "--video-model", model]).request, {
      model, prompt: "test", async: true,
    });
  }

  const refArgs = (kind, count) => Array.from({ length: count }, (_, index) =>
    [`--${kind}-url`, `https://example.test/${kind}/${index + 1}?token=example`]).flat();
  for (const model of ["seedance-2.0-fast", "seedance-2.0-mini", "seedance-2.0"]) {
    const seedance = dryRun("generate-video.mjs", [
      "--prompt", "test", "--video-model", model, "--generate-audio", "false",
      ...refArgs("image", 9), ...refArgs("video", 3), ...refArgs("audio", 3),
    ]);
    assert.deepEqual(seedance.references, { images: 9, videos: 3, audios: 3 });
    assert.deepEqual(seedance.request, {
      prompt: "test", model, async: true, duration: 10, aspect_ratio: "16:9", resolution: "720p",
      generate_audio: false,
      images: refArgs("image", 9).filter((_, index) => index % 2 === 1),
      videos: refArgs("video", 3).filter((_, index) => index % 2 === 1),
      audios: refArgs("audio", 3).filter((_, index) => index % 2 === 1),
    });
  }

  const seedanceArgs = ["--video-model", "seedance-2.0"];
  rejectVideo([...seedanceArgs, "--resolution", "1080p"], /unsupported resolution/);
  rejectVideo([...seedanceArgs, "--aspect-ratio", "21:9"], /unsupported aspect ratio/);
  rejectVideo([...seedanceArgs, ...refArgs("video", 4)], /at most 3 video references/);
  rejectVideo([...seedanceArgs, ...refArgs("audio", 4)], /at most 3 audio references/);
  rejectVideo([...seedanceArgs, ...refArgs("image", 9), "--image", path.join(temp, "reference.png")], /at most 9 image references/);
  rejectVideo([...seedanceArgs, "--video", path.join(temp, "clip.webm")], /video references must use mp4 or mov/);
  rejectVideo([...seedanceArgs, "--audio", path.join(temp, "speech.m4a")], /audio references must use mp3 or wav/);
  for (const [kind, name, mb] of [["video", "large.mp4", 50], ["audio", "large.mp3", 15]]) {
    const oversized = path.join(temp, name);
    fs.writeFileSync(oversized, "");
    fs.truncateSync(oversized, mb * 1024 * 1024 + 1);
    rejectVideo([...seedanceArgs, `--${kind}`, oversized], new RegExp(`at most ${mb} MB`));
  }

  if (spawnSync("ffprobe", ["-version"], { stdio: "ignore" }).status === 0) {
    // A valid 16-second, mono, 8 kHz PCM WAV with silence as its samples.
    const wav = Buffer.alloc(44 + 16 * 8000 * 2);
    wav.write("RIFF", 0);
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24);
    wav.writeUInt32LE(16000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(wav.length - 44, 40);
    const audio = path.join(temp, "long.wav");
    fs.writeFileSync(audio, wav);
    rejectVideo([...seedanceArgs, "--audio", audio], /audio references must be at most 15 seconds/);
  }

  const seedance25 = ["--prompt", "test", "--video-model", "seedance-2.5"];
  assert.deepEqual(dryRun("generate-video.mjs", seedance25).request, {
    model: "seedance-2.5", prompt: "test", async: true,
  });
  assert.deepEqual(dryRun("generate-video.mjs", [
    ...seedance25, "--duration", "18", "--aspect-ratio", "2:3", "--resolution", "1080p",
  ]).request, {
    model: "seedance-2.5", prompt: "test", async: true, duration: 18, aspect_ratio: "2:3", resolution: "1080p",
  });
  const externalVideo = dryRunWithEnv("generate-video.mjs", [
    "--prompt", "test", "--duration", "api-specific", "--aspect-ratio", "auto",
    "--resolution", "2160p", ...refArgs("video", 4), "--archive", "true",
  ], { CUMOB_VIDEO_MODEL: "external-model", CODEX_HOME: temp });
  assert.deepEqual(externalVideo.request, {
    model: "external-model", prompt: "test", async: true, duration: "api-specific",
    aspect_ratio: "auto", resolution: "2160p", archive: true,
    videos: refArgs("video", 4).filter((_, index) => index % 2 === 1),
  });
  rejectVideo(["--video-model", "minimax-h3", "--duration", "api-specific"], /duration must be a number/);
  rejectVideo(["--archive", '"true"'], /--archive must be true or false/);
  assert.equal(dryRun("generate-video.mjs", [...seedance25, "--archive", "false"]).request.archive, false);

  const localImage = path.join(temp, "reference.png");
  const imageDataUrl = `data:image/png;base64,${fs.readFileSync(localImage).toString("base64")}`;
  for (const [script, args, field] of [
    ["generate-image.mjs", ["--image", localImage, "--archive", "true"], "fields"],
    ["generate-video.mjs", ["--image", localImage, "--archive", "true"], "request"],
  ]) {
    const dry = dryRun(script, ["--prompt", "test", ...args]);
    assert.equal(dry[field].archive, true);
    assert.equal(dry.transport, "application/json");
    assert.equal(JSON.stringify(dry).includes(imageDataUrl), false);
  }
  const localVideo = dryRun("generate-video.mjs", [...seedance25, "--image", localImage]);
  assert.equal(localVideo.transport, "multipart/form-data");
  assert.equal("archive" in localVideo.request, false);

  // Intercept fetch in the CLI process to check actual wire JSON without a network request.
  const mockFetch = path.join(temp, "archive-fetch.cjs");
  fs.writeFileSync(mockFetch, `
    const assert = require("node:assert/strict");
    globalThis.fetch = async (url, options) => {
      if (url === "https://example.test/result.mp4") return new Response("mock video");
      assert.equal(url, process.env.EXPECTED_URL);
      assert.equal(options.headers["Content-Type"], "application/json");
      const body = JSON.parse(options.body);
      const expected = JSON.parse(process.env.EXPECTED_FIELDS);
      for (const [key, value] of Object.entries(expected)) assert.deepEqual(body[key], value, key);
      return Response.json(url.endsWith("/videos")
        ? { id: "mock-video", video_url: "https://example.test/result.mp4" }
        : { data: [{ b64_json: "dGVzdA==" }] });
    };
  `);
  const localMotion = path.join(temp, "mock.mp4");
  const localAudio = path.join(temp, "mock.mp3");
  fs.writeFileSync(localMotion, "test");
  fs.writeFileSync(localAudio, "test");
  const remoteImage = "https://example.test/reference.png";
  for (const [script, endpoint, args, expected] of [
    ["generate-image.mjs", "images/generations", ["--image", localImage, "--image-url", remoteImage],
      { archive: true, images: [remoteImage, imageDataUrl] }],
    ["generate-image.mjs", "images/edits", ["--image", localImage, "--mask", localImage],
      { archive: true, image: [imageDataUrl], mask: imageDataUrl }],
    ["generate-video.mjs", "videos", ["--video-model", "external-model", "--video", localMotion, "--audio", localAudio],
      { archive: true, videos: ["data:video/mp4;base64,dGVzdA=="], audios: ["data:audio/mpeg;base64,dGVzdA=="] }],
  ]) {
    const result = spawnSync(process.execPath, [
      "--require", mockFetch, path.join(root, "scripts", script), "--codex-home", temp,
      "--base-url", "https://example.test/v1", "--out", path.join(temp, endpoint === "videos" ? "mock.mp4" : "mock.png"),
      "--prompt", "test", "--archive", "true", ...args,
    ], {
      encoding: "utf8",
      env: { ...process.env, CUMOB_API_KEY: "test-key", EXPECTED_URL: `https://example.test/v1/${endpoint}`, EXPECTED_FIELDS: JSON.stringify(expected) },
    });
    assert.equal(result.status, 0, result.stderr);
  }

  const vendorRegistry = JSON.parse(fs.readFileSync(path.join(root, "vendor-skills/registry.json"), "utf8"));
  const vendor = vendorRegistry.vendors["minimax-h3"];
  for (const [relative, expected] of Object.entries(vendor.files)) {
    const actual = crypto.createHash("sha256").update(fs.readFileSync(path.join(root, vendor.source_root, relative))).digest("hex");
    assert.equal(actual, expected, `official vendor file changed: ${relative}`);
  }

  // ── CUMOB_* environment variable priority tests ──
  const cumobEnvImage = dryRunWithEnv("generate-image.mjs", [
    "--prompt", "env-test", "--out", "env-test.png",
  ], {
    CUMOB_API_KEY: "cumob-key-from-env",
    CUMOB_BASE_URL: "https://cumob-env.test/v1",
    CUMOB_IMAGE_MODEL: "cumob-env-image-model",
    CODEX_HOME: temp,
  });
  assert.equal(cumobEnvImage.endpoint, "https://cumob-env.test/v1/images/generations", "CUMOB_BASE_URL should override Codex config");
  assert.equal(cumobEnvImage.model, "cumob-env-image-model", "CUMOB_IMAGE_MODEL should override Codex config");
  assert.equal(cumobEnvImage.has_api_key, true, "CUMOB_API_KEY should provide API key");

  const cumobEnvVideo = dryRunWithEnv("generate-video.mjs", [
    "--prompt", "env-test", "--out", "env-test.mp4",
  ], {
    CUMOB_API_KEY: "cumob-key-from-env",
    CUMOB_BASE_URL: "https://cumob-env.test/v1",
    CUMOB_VIDEO_MODEL: "minimax-h3",
    CODEX_HOME: temp,
  });
  assert.equal(cumobEnvVideo.endpoint, "https://cumob-env.test/v1/videos", "CUMOB_BASE_URL should override Codex config for video");
  assert.equal(cumobEnvVideo.request.model, "minimax-h3", "CUMOB_VIDEO_MODEL should be used");

  // ── Claude Code settings.json fallback test ──
  // When no --codex-home and no CODEX_HOME, and HOME points to claudeTemp,
  // the script should fall back to reading Claude Code settings.json
  const claudeImage = dryRunWithEnv("generate-image.mjs", [
    "--prompt", "claude-test", "--out", "claude-test.png",
  ], {
    // No CUMOB_* env, no CODEX_HOME, no OPENAI_* — force Claude Code fallback
    HOME: claudeTemp,
  });
  assert.equal(claudeImage.endpoint, "https://claude-example.test/v1/images/generations", "Should read base URL from Claude Code settings.json");
  assert.equal(claudeImage.model, "claude-image-model", "Should read image model from Claude Code settings.json");
  assert.equal(claudeImage.has_api_key, true, "Should read API key from Claude Code settings.json");

  console.log("media tests passed");
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
  fs.rmSync(claudeTemp, { recursive: true, force: true });
}
