#!/usr/bin/env node

import {
  appendFile,
  die,
  download,
  errorMessage,
  mediaDataUrl,
  optimizeImages,
  parseArgs,
  parseBooleanOption,
  pollTask,
  readPrompt,
  requestJson,
  resolveConfig,
  resumeId,
  taskFile,
  writeTask,
} from "./media-common.mjs";
import { canonicalVideoModel, normalizeVideoRequest, videoModelNames } from "./video-common.mjs";

const HELP = `
Usage: node scripts/generate-video.mjs --prompt "..." [options]

Core:
  --out <path>                  Default: generated.mp4
  --video-model <model>         Default: configured video model or minimax-h3
                                Local registry: ${videoModelNames.join(", ")} (other models allowed)
  --duration <seconds>          Model default; 10 for MiniMax H3 and Seedance 2.0
  --aspect-ratio <ratio>        Model default; 16:9 for MiniMax H3 and Seedance 2.0
  --resolution <value>          Model default
  --image/--image-url <value>   Repeatable image references
  --video/--video-url <value>   Repeatable video references
  --audio/--audio-url <value>   Repeatable audio references
  --generate-audio <true|false>
  --archive <true|false>        Request long-term storage (omitted by default)

Input optimization:
  --max-input-dimension <px>    Default: 1536
  --input-jpeg-quality <1-100>  Default: 85
  --input-optimize-threshold-mb <mb>  Default: 4
  --no-input-optimization

Task:
  --resume <id-or-task-file>
  --task-file <path>
  --poll-interval <seconds>     Default: 30
  --timeout <seconds>           Default: 1800
  --dry-run
  --json
  --no-progress
`;

const args = parseArgs(process.argv.slice(2), {
  repeated: ["image", "image-url", "video", "video-url", "audio", "audio-url"],
  flags: ["help", "dry-run", "json", "no-progress", "no-input-optimization"],
  valued: [
    "prompt", "prompt-file", "out", "video-model", "duration", "aspect-ratio", "resolution", "generate-audio",
    "archive",
    "codex-home", "base-url", "api-key-env", "resume", "task-file", "poll-interval", "timeout",
    "max-input-dimension", "input-jpeg-quality", "input-optimize-threshold-mb",
  ],
});

if (args.help) {
  console.log(HELP.trim());
  process.exit(0);
}
if (typeof fetch !== "function") die("Node.js 18+ is required");

const output = args.out || "generated.mp4";
const stateFile = taskFile(args, output);
const existingId = resumeId(args);
const config = resolveConfig(args, "video");
config.model = canonicalVideoModel(config.model);

function videoUrl(task) {
  return task?.video_url || task?.data?.find?.((item) => item?.video_url)?.video_url || null;
}

async function main() {
  let optimized;
  try {
    const headers = { Authorization: `Bearer ${config.apiKey}` };
    let task;

    if (existingId) {
      task = await pollTask({
        id: existingId,
        args,
        scope: "video-generation",
        statusUrl: `${config.baseUrl}/status`,
        headers,
        output,
        model: config.model,
        completed: (value) => String(value?.status).toLowerCase() === "succeeded" && Boolean(videoUrl(value)),
      });
    } else {
      let request;
      try {
        request = normalizeVideoRequest({
          model: config.model,
          prompt: await readPrompt(args),
          duration: args.duration,
          aspectRatio: args["aspect-ratio"],
          resolution: args.resolution,
          generateAudio: parseBooleanOption(args, "generate-audio"),
          archive: parseBooleanOption(args, "archive"),
          imageUrls: args["image-url"],
          videoUrls: args["video-url"],
          audioUrls: args["audio-url"],
          imageFiles: args.image,
          videoFiles: args.video,
          audioFiles: args.audio,
        });
      } catch (error) {
        die(error.message);
      }
      optimized = optimizeImages(args.image, args, "video-generation");
      const localMedia = optimized.files.length || args.video.length || args.audio.length;
      // CUMOB's multipart parser treats scalar fields as strings; archive must be JSON boolean.
      const multipart = localMedia && request.body.archive === undefined;
      if (args["dry-run"]) {
        console.log(JSON.stringify({
          endpoint: `${config.baseUrl}/videos`,
          model: config.model,
          transport: multipart ? "multipart/form-data" : "application/json",
          request: request.body,
          effective_resolution: request.resolution || null,
          references: request.counts,
          local_files: { images: optimized.files, videos: args.video, audios: args.audio },
          input_optimization: optimized.details,
          has_api_key: config.hasApiKey,
          task_file: stateFile,
        }, null, 2));
        return;
      }

      let options;
      if (multipart) {
        const form = new FormData();
        for (const [key, value] of Object.entries(request.body)) {
          if (!["images", "videos", "audios"].includes(key)) form.append(key, String(value));
        }
        args["image-url"].forEach((url) => form.append("images", url));
        args["video-url"].forEach((url) => form.append("videos", url));
        args["audio-url"].forEach((url) => form.append("audios", url));
        optimized.files.forEach((file) => appendFile(form, "images", file));
        args.video.forEach((file) => appendFile(form, "videos", file));
        args.audio.forEach((file) => appendFile(form, "audios", file));
        options = { method: "POST", headers, body: form };
      } else {
        const body = request.body;
        for (const [field, files] of [["images", optimized.files], ["videos", args.video], ["audios", args.audio]]) {
          if (files.length) body[field] = [...(body[field] || []), ...files.map(mediaDataUrl)];
        }
        options = { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body) };
      }

      try {
        task = await requestJson(`${config.baseUrl}/videos`, options);
      } catch (error) {
        die(`video create request failed: ${errorMessage(error.body || error)}`);
      }
      if (!task.id) die("video API returned no task id");
      writeTask(stateFile, { id: task.id, status: task.status, model: config.model, output, updated_at: new Date().toISOString() });
      if (!videoUrl(task)) {
        task = await pollTask({
          id: task.id,
          args,
          scope: "video-generation",
          statusUrl: `${config.baseUrl}/status`,
          headers,
          output,
          model: config.model,
          initial: task,
          completed: (value) => String(value?.status).toLowerCase() === "succeeded" && Boolean(videoUrl(value)),
        });
      }
    }

    const url = videoUrl(task);
    if (!url) die("video task completed without a video URL");
    await download(url, output, config.apiKey);
    const summary = { id: task.id || existingId, model: config.model, output };
    if (args.json) console.log(JSON.stringify(summary, null, 2));
    else console.log(`Wrote ${output}`);
  } finally {
    optimized?.cleanup();
  }
}

main().catch((error) => die(error.stack || error.message || String(error)));
