---
name: cumob-media-generation
description: Generate or edit images and generate videos with the configured CUMOB provider. Use for image generation, image editing, text-to-video, and video generation from image/video/audio references.
---

# CUMOB Media Generation

Run the bundled entry point at the path of this Skill. Replace `<skill-dir>` with the directory containing this `SKILL.md`, and run from the user's workspace so local references and outputs resolve there. For an Antigravity workspace-local or nonstandard installation, insert `--antigravity` before `image` or `video`; a global Antigravity installation is detected by its path. Codex and Claude Code do not use that flag. Use the same entry point to resume tasks. Never read gateway settings yourself or print or pass an API key on the command line.

## API Key setup

Existing compatible credentials are reused automatically. When installing on the user's behalf, use the installer with the selected client flag and `--defer-setup` so no background prompt blocks. If the installer or generation reports `CUMOB_MEDIA_SETUP_REQUIRED`, tell the user to get a Key at [https://api.cumob.com/token](https://api.cumob.com/token). Give them the exact command printed by the script (an absolute path to `scripts/configure.mjs`) to run in their **own local Terminal or PowerShell**, and ask them to paste the Key **only at the hidden terminal prompt**, not into chat. Do not run the prompt in a background tool or ask the user for the Key. For assisted installation, make this request before calling the install ready; the user can defer. For generation, keep the original request and continue it only after the user confirms setup; the missing-credentials check did not submit a task. For HTTP 401, ask the user to check or replace their Key; do not automatically resubmit or switch credential sources.

## Image

```bash
node "<skill-dir>/scripts/generate.mjs" image \
  --prompt "Describe the image" \
  --out outputs/image.png
```

Add repeatable `--image <path>` and `--image-url <url>` references in any combination. URL references are sent unchanged in the upstream `images` array and are never downloaded locally. Local references larger than 4 MB are compressed before upload without changing the originals. `--mask` requires local images and cannot be combined with URL references. Common options are `--size`, `--quality`, `--format`, `--background`, and `--input-fidelity`. `--input-fidelity` is not sent upstream unless explicitly provided, because some models do not support it; only pass it when the user requests it. Exact `WIDTHxHEIGHT` output sizes are normalized by the script after download when a local image tool is available.

To pick a specific image model, pass `--image-model <model>` (examples include `gpt-image-2.5`, `gemini-3-pro-image-preview`, and `gemini-3.1-flash-image-preview`). Pass explicitly requested model IDs through unchanged. Without the flag, the script uses its configured image model or falls back to `gpt-image-2.5`. Antigravity uses `CUMOB_IMAGE_MODEL` or the fallback, not its chat model. For the full parameter list, see `generate.mjs image --help`.

## Video

```bash
node "<skill-dir>/scripts/generate.mjs" video \
  --prompt "Describe the video" \
  --out outputs/video.mp4
```

References are repeatable:

- `--image` / `--image-url`
- `--video` / `--video-url`
- `--audio` / `--audio-url`

Pass the requested model with `--video-model <model>`. Otherwise the script uses its configured video model or falls back to `minimax-h3`. Antigravity uses `CUMOB_VIDEO_MODEL` or the fallback.

`video-models.json` records known capabilities for `minimax-h3`, `minimax-h3-2k`, `seedance-2.0-fast`, `seedance-2.0-mini`, and `seedance-2.0`. These models support 5–15 seconds (default 10), with a default aspect ratio of 16:9. Neither H3 model accepts video references; the three Seedance 2.0 models do. For `seedance-2.5` or any model without a local spec, pass through user-specified options without adding defaults or rejecting the model; the API validates the request.

For MiniMax H3 structured prompts, follow the official prompt-writing guide at `vendor-skills/minimax/MiniMax-H3-main/skills/h3-prompt-writing/SKILL.md`. Read only its `references/base-en.txt` for T2VA/I2VA/FL2VA/L2VA or `references/ref-en.txt` for Ref2VA. Do not modify files under that vendor path.

## Archiving results

If the user asks to archive an image or video, add `--archive true`. For MCP, use the JSON boolean `"archive": true`, not the string `"archive": "true"`. Omit the option unless requested. Long-term storage requires active storage entitlement; without it, the API follows its usual storage behavior.

## Fast Path

When the user's request is complete:

- Read this Skill once. Do not search it again, read README/script source, or load another media-generation Skill.
- Use an already complete user prompt directly. Remove only non-visual interaction text when necessary; never add creative details or produce a longer rewrite.
- Do not run `mkdir`; the scripts create output directories themselves.
- Never download or preview URL references. Pass them with `--image-url`, `--video-url`, or `--audio-url`.
- Do not create a prompt file, run `--dry-run`, inspect files, preview results, or manually check/resize dimensions.
- Run exactly one generation command and wait for it. Do not create a duplicate task while it is queued or running.
- After the script prints `Wrote <path>`, immediately report the absolute output path.
- Only inspect or post-process when the user explicitly requests verification.

## Failure Policy

- A failed upstream task ends the current attempt. Immediately report the exact `failure_reason` and do not submit another generation request.
- Never remove a requested reference, change the prompt/model/size, switch to another Skill or provider, or fall back to text-only generation without explicit user approval.
- Never probe, download, or replace a failed URL reference on your own. For `reference_image_download_failed`, ask the user for an accessible URL or a local file.
- Retrying is allowed only for transient status-query errors while keeping the same task ID. It must never create a second task.

Image tasks poll first after 30 seconds and then every 15 seconds. Video tasks remain at 30-second intervals. Transient status errors retry the same task with a maximum 10-second error backoff. The scripts save `<output>.task.json`; after interruption, resume with `--resume <id-or-task-file>`.
