import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const registry = JSON.parse(fs.readFileSync(new URL("../video-models.json", import.meta.url), "utf8"));
export const videoModelNames = Object.keys(registry.models);

export function canonicalVideoModel(model) {
  return Object.hasOwn(registry.model_aliases, model) ? registry.model_aliases[model] : model;
}

function validateLocalMedia(model, kind, files, limits) {
  if (!limits) return;
  for (const file of files) {
    const format = path.extname(file).slice(1).toLowerCase();
    if (!limits.allowedFormats.includes(format)) {
      throw new Error(`${model} ${kind} references must use ${limits.allowedFormats.join(" or ")}: ${file}`);
    }
    if (fs.statSync(file).size > limits.maxSizeMB * 1024 * 1024) {
      throw new Error(`${model} ${kind} references must be at most ${limits.maxSizeMB} MB: ${file}`);
    }
    // Optional local-only check. Unavailable or inconclusive probes leave duration validation to the API.
    const probe = spawnSync("ffprobe", [
      "-v", "error", "-protocol_whitelist", "file", "-f", format === "mp4" ? "mov" : format,
      "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", path.resolve(file),
    ], { encoding: "utf8", timeout: 5000 });
    const seconds = probe.status === 0 ? Number.parseFloat(probe.stdout.trim()) : NaN;
    if (Number.isFinite(seconds) && seconds > limits.maxDurationSeconds) {
      throw new Error(`${model} ${kind} references must be at most ${limits.maxDurationSeconds} seconds: ${file}`);
    }
  }
}

export function normalizeVideoRequest({
  model, prompt, duration, aspectRatio, resolution, generateAudio, archive,
  imageUrls = [], videoUrls = [], audioUrls = [],
  imageFiles = [], videoFiles = [], audioFiles = [],
}) {
  model = canonicalVideoModel(model);
  const limits = Object.hasOwn(registry.models, model) ? registry.models[model] : {};
  const defaults = limits.defaults || {};
  if (aspectRatio === undefined) aspectRatio = defaults.aspectRatio;
  if (resolution === undefined) resolution = defaults.resolution;
  if (limits.aspectRatios && !limits.aspectRatios.includes(aspectRatio)) {
    throw new Error(`unsupported aspect ratio for ${model}: ${aspectRatio}. Supported: ${limits.aspectRatios.join(", ")}`);
  }
  if (limits.resolutions && !limits.resolutions.includes(resolution)) {
    throw new Error(`unsupported resolution for ${model}: ${resolution}. Supported: ${limits.resolutions.join(", ")}`);
  }
  if (duration === undefined) duration = defaults.duration;
  // Convert numeric CLI arguments to JSON numbers without rejecting values
  // that only the API can interpret for models with no local duration spec.
  if (typeof duration === "string" && duration.trim() && Number.isFinite(Number(duration))) {
    duration = Number(duration);
  }
  const allowedDurations = limits.durationsByResolution?.[resolution] || limits.durations;
  if (allowedDurations) {
    if (!Number.isFinite(duration)) throw new Error("duration must be a number");
    duration = Math.min(Math.max(Math.round(duration), Math.min(...allowedDurations)), Math.max(...allowedDurations));
    if (!allowedDurations.includes(duration)) throw new Error(`unsupported duration for ${model}: ${duration}`);
  }

  const counts = {};
  for (const [kind, urls, files, max] of [
    ["image", imageUrls, imageFiles, limits.maxReferenceImages],
    ["video", videoUrls, videoFiles, limits.maxReferenceVideos],
    ["audio", audioUrls, audioFiles, limits.maxReferenceAudios],
  ]) {
    if (!Array.isArray(urls) || urls.some((url) => typeof url !== "string")) {
      throw new Error(`${kind} reference URLs must be an array of strings`);
    }
    const count = urls.length + files.length;
    counts[`${kind}s`] = count;
    if (max === 0 && count > 0) throw new Error(`${model} does not support ${kind} references`);
    if (max !== undefined && count > max) throw new Error(`${model} accepts at most ${max} ${kind} references`);
  }
  validateLocalMedia(model, "video", videoFiles, limits.videoConstraints);
  validateLocalMedia(model, "audio", audioFiles, limits.audioConstraints);

  const body = { model, prompt, async: true };
  if (duration !== undefined) body.duration = duration;
  if (aspectRatio !== undefined) body.aspect_ratio = aspectRatio;
  if (resolution !== undefined && !limits.omitResolutionInRequest) body.resolution = resolution;
  if (imageUrls.length) body.images = imageUrls;
  if (videoUrls.length) body.videos = videoUrls;
  if (audioUrls.length) body.audios = audioUrls;
  if (generateAudio !== undefined) {
    if (typeof generateAudio !== "boolean") throw new Error("generate_audio must be true or false");
    body.generate_audio = generateAudio;
  }
  if (archive !== undefined) body.archive = archive;
  return { body, resolution, counts };
}
