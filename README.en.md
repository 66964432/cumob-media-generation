# CUMOB Media Generation Skill

A minimal Skill for image and video generation, supporting both OpenAI Codex and Claude Code.

## Features

- Image generation and editing
- Video generation
- Mixed local and URL image references; URLs are forwarded upstream without local downloads
- Local and URL video/audio references
- Automatic compression of reference images larger than 4 MB to a maximum 1536 px edge
- Image polling after 30 seconds and every 15 seconds thereafter; video polling remains every 30 seconds
- Transient-error backoff capped at 10 seconds
- Automatic final image normalization for exact `WIDTHxHEIGHT` sizes
- Interrupted-task recovery through `<output>.task.json`
- Unmodified vendored MiniMax H3 prompt-writing Skill
- Supports MiniMax H3 and Seedance; the CLI and Claude Desktop MCP share a video model registry and validation
- Immediate upstream `failure_reason` reporting with no automatic reference removal or resubmission

## Usage

```bash
node scripts/generate-image.mjs --prompt "A cat" --out outputs/cat.png
```

```bash
node scripts/generate-video.mjs \
  --prompt "A cat running through grass" \
  --duration 10 \
  --aspect-ratio 16:9 \
  --out outputs/cat.mp4
```

### Choosing a model

Use `--image-model` for images and `--video-model` for videos:

```bash
node scripts/generate-image.mjs \
  --prompt "A cat" \
  --image-model gemini-3-pro-image-preview \
  --out outputs/cat.png
```

```bash
node scripts/generate-video.mjs \
  --prompt "A cat running through grass" \
  --video-model seedance-2.0-fast \
  --duration 10 \
  --aspect-ratio 16:9 \
  --out outputs/cat.mp4
```

CUMOB exposes multiple image models (for example `gemini-3-pro-image-preview`, `gemini-3.1-flash-image-preview`, `gpt-image-2.5`). Simply say "use the gemini-3.1-flash-image-preview model to generate ..." and the AI agent will pass the matching `--image-model` flag.

Model resolution precedence: command-line `--image-model` / `--video-model` > `CUMOB_IMAGE_MODEL` / `CUMOB_VIDEO_MODEL` environment variables > `image_model` / `video_model` in the active Codex provider config > Claude Code `settings.json` environment overrides > `OPENAI_IMAGE_MODEL` / `OPENAI_VIDEO_MODEL` environment variables > built-in defaults (`gpt-image-2.5` for images, `minimax-h3` for videos). To pin a model long-term, set `CUMOB_IMAGE_MODEL` / `CUMOB_VIDEO_MODEL` environment variables or configure in your platform's settings.

### Video model capabilities

| Model | Resolution | Duration | Reference limits (image / video / audio) |
| --- | --- | --- | --- |
| `minimax-h3` | Fixed 768p | 5–15 s | 9 / 0 / 3 |
| `minimax-h3-2k` | Fixed 1440p | 5–15 s | 9 / 0 / 3 |
| `seedance-2.0-fast`, `seedance-2.0-mini`, `seedance-2.0` | 720p | 5–15 s | 9 / 3 / 3 |
| `seedance-2.5` | Upstream-defined | Upstream-defined | Upstream-defined |

MiniMax H3 and all three Seedance 2.0 models default to **10 s and 16:9** and support `16:9`, `9:16`, `1:1`, `3:4`, and `4:3`. Only H3 also supports `21:9`. H3 resolution is selected by model name and not sent as a separate request field. For models with local specs, durations are rounded and clamped; unsupported aspect ratios, resolutions, and excessive reference counts are rejected before submission. The two legacy H3 `-ref` aliases still resolve to the corresponding models.

Where defined by the registry, reference videos must be MP4/MOV, ≤ 50 MB, and ≤ 15 s; reference audio must be MP3/WAV, ≤ 15 MB, and ≤ 15 s. The CLI checks local file extensions and sizes, and uses `ffprobe` to check duration when installed and able to read it. Reference URLs are not downloaded or probed; the API validates their media properties.

The registry is not an allowlist. `seedance-2.5` has no local spec, and unlisted models are also accepted. The CLI and MCP do not apply model defaults or limits to these requests; the API validates their options and modes. Known generation modes, keyframe capabilities, and prompt capabilities are recorded in `video-models.json`; they are not separate CLI or MCP request fields.

### Common options

Image:

- `--prompt` / `--prompt-file`: prompt text or file
- `--image <path>` / `--image-url <url>`: repeatable references; local and URL can be mixed
- `--mask <path>`: inpainting mask, local file only
- `--size <WxH>`: e.g. `1024x1024`, `1080x1440`
- `--quality`: `low` / `medium` / `high` / `auto`
- `--format`: `png` / `webp` / `jpeg`
- `--background`: `transparent` / `opaque` / `auto`
- `--input-fidelity`: `high` / `low`; **not sent by default**, only included in the request when explicitly set, because some models do not support it
- `--resume <id or task file>`: resume an interrupted task

Video:

- `--prompt` / `--prompt-file`
- `--duration <seconds>`, `--aspect-ratio <ratio>`, `--resolution <value>`
- `--image/--image-url`, `--video/--video-url`, `--audio/--audio-url`: repeatable references; limits come from `video-models.json`
- `--generate-audio <true|false>`
- `--resume <id or task file>`

Runtime options (shared):

- `--out <path>`
- `--task-file <path>`
- `--poll-interval <seconds>`
- `--timeout <seconds>` (default 1800)
- `--dry-run`: print the request without submitting
- `--json`, `--no-progress`

Use `--archive true` to request long-term storage for an image or video. MCP takes the JSON boolean `"archive": true`, not the string `"archive": "true"`. The field is omitted by default; explicitly passing `false` is also supported. With the flag set, the CLI uses JSON and includes any local files as Base64 data URLs to preserve the boolean type; without it, the existing upload behavior is unchanged. Archiving requires an active storage entitlement and does not change local output paths.

Local files and URLs can be mixed as image references. URLs are passed unchanged in the upstream `images` field:

```bash
node scripts/generate-image.mjs \
  --prompt "Use both references" \
  --image reference.png \
  --image-url https://example.com/reference.png \
  --size 1080x1440 \
  --out outputs/image.png
```

Video reference options may be repeated:

```bash
node scripts/generate-video.mjs \
  --prompt "Animate the reference image" \
  --image reference.png \
  --out outputs/video.mp4
```

The scripts read configuration from multiple sources in priority order: `CUMOB_*` environment variables > Codex provider config (`base_url`, `image_model`, `video_model`, `experimental_bearer_token`, `auth.json`) > Claude Code `settings.json` environment overrides > `OPENAI_*` environment variables > built-in defaults. Node.js 18+ is the only runtime dependency.

API keys are resolved in this order: `CUMOB_API_KEY` environment variable > active Codex provider `experimental_bearer_token` > `OPENAI_API_KEY` in `auth.json` > Claude Code settings keys > the environment variable named by `--api-key-env` (default `OPENAI_API_KEY`) > `ANTHROPIC_API_KEY`. When CC Switch writes the key to the active provider's `experimental_bearer_token`, neither a separate `CUMOB_API_KEY` nor an `auth.json` file is required. The Codex configuration directory is selected from `--codex-home`, then `CODEX_HOME`, then `~/.codex`.

```bash
node scripts/generate-image.mjs --help
node scripts/generate-video.mjs --help
node tests/test-media.mjs
```

## Failure policy

When an upstream task returns `failed`, the script exits immediately with the exact `failure_reason`. The Skill does not probe or download a failed reference URL, remove references, switch models, or submit a second task without explicit user approval.
