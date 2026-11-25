# CUMOB Media Generation Skill

一个只负责图片和视频生成的精简 Skill，同时支持 OpenAI Codex 和 Claude Code。

## 功能

- 图片生成与编辑
- 视频生成
- 图片参考支持本地文件与 URL 混合输入；URL 直接传给上游，不下载到本地
- 视频、音频参考支持本地文件与 URL
- 大于 4 MB 的参考图自动缩小至最长边 1536 px 并压缩上传
- 图片任务首次等待 30 秒，之后每 15 秒查询；视频仍为每 30 秒查询
- 网络错误重试最多等待 10 秒
- 指定精确 `宽x高` 时自动校正最终图片尺寸
- 通过 `<输出文件>.task.json` 恢复中断任务
- MiniMax H3 使用仓库内原始官方提示词 Skill，官方目录不做修改
- 支持 MiniMax H3 和 Seedance；CLI 与 Claude Desktop MCP 共用视频模型表和校验逻辑
- 上游失败时立即返回原始 `failure_reason`，不会自动删除参考图或重新生成

## 使用

```bash
node scripts/generate-image.mjs --prompt "一只猫" --out outputs/cat.png
```

```bash
node scripts/generate-video.mjs \
  --prompt "一只猫在草地上奔跑" \
  --duration 10 \
  --aspect-ratio 16:9 \
  --out outputs/cat.mp4
```

### 指定模型

图片模型用 `--image-model`，视频模型用 `--video-model`：

```bash
node scripts/generate-image.mjs \
  --prompt "一只猫" \
  --image-model gemini-3-pro-image-preview \
  --out outputs/cat.png
```

```bash
node scripts/generate-video.mjs \
  --prompt "一只猫在草地上奔跑" \
  --video-model seedance-2.0-fast \
  --duration 10 \
  --aspect-ratio 16:9 \
  --out outputs/cat.mp4
```

CUMOB 支持多个图片模型（例如 `gemini-3-pro-image-preview`、`gemini-3.1-flash-image-preview`、`gpt-image-2.5`）；在对话中直接说“用 gemini-3.1-flash-image-preview 模型生成一张……”即可，AI 助手会传入对应的 `--image-model` 参数。

模型的选取优先级为：命令行 `--image-model` / `--video-model` > `CUMOB_IMAGE_MODEL` / `CUMOB_VIDEO_MODEL` 环境变量 > Codex provider 配置里的 `image_model` / `video_model` > Claude Code settings.json 中的环境变量 > `OPENAI_IMAGE_MODEL` / `OPENAI_VIDEO_MODEL` 环境变量 > 内置默认值（图片 `gpt-image-2.5`，视频 `minimax-h3`）。如需长期固定模型，可设置环境变量 `CUMOB_IMAGE_MODEL` / `CUMOB_VIDEO_MODEL`，或在对应平台的配置文件中设置。

### 视频模型规格

| 模型 | 分辨率 | 时长 | 参考上限（图 / 视频 / 音频） |
| --- | --- | --- | --- |
| `minimax-h3` | 固定 768p | 5–15 秒 | 9 / 0 / 3 |
| `minimax-h3-2k` | 固定 1440p | 5–15 秒 | 9 / 0 / 3 |
| `seedance-2.0-fast`、`seedance-2.0-mini`、`seedance-2.0` | 720p | 5–15 秒 | 9 / 3 / 3 |
| `seedance-2.5` | 上游决定 | 上游决定 | 上游决定 |

MiniMax H3 和三个 Seedance 2.0 模型默认 **10 秒、16:9**，都支持 `16:9`、`9:16`、`1:1`、`3:4`、`4:3`；仅 H3 另外支持 `21:9`。H3 的分辨率由模型名决定，不另发 `resolution`。对有本地规格的模型，时长会四舍五入并限制在允许范围内；不支持的画幅、分辨率或超量参考在提交前报错。旧 H3 的两个 `-ref` 别名仍映射到对应模型，不是独立模型。

参考视频要求 MP4/MOV、≤ 50 MB、≤ 15 秒；参考音频要求 MP3/WAV、≤ 15 MB、≤ 15 秒（适用于表中已知规格）。CLI 检查本地文件的扩展名和大小；如果安装了 `ffprobe` 且能读到时长，也会检查时长。参考 URL 不下载、不探测，文件属性由上游验证。

模型表不是白名单。`seedance-2.5` 暂无本地规格，其他未收录的模型也可请求；CLI 和 MCP 不填充模型默认值、不按模型限制拦截，参数和模式由上游校验。已知模型的生成模式、首尾帧和提示词能力记录在 `video-models.json`，不是独立的 CLI 或 MCP 请求字段。

### 常用参数

图片：

- `--prompt` / `--prompt-file`：提示词，或从文件读取
- `--image <path>` / `--image-url <url>`：参考图，可重复使用，本地与 URL 可混用
- `--mask <path>`：局部重绘蒙版，仅支持本地图
- `--size <宽x高>`：如 `1024x1024`、`1080x1440`
- `--quality`：`low` / `medium` / `high` / `auto`
- `--format`：`png` / `webp` / `jpeg`
- `--background`：`transparent` / `opaque` / `auto`
- `--input-fidelity`：`high` / `low`；**默认不发送该参数**，部分模型不支持，只有用户显式传入时才会被加入请求
- `--resume <id 或 task 文件>`：恢复中断的任务

视频：

- `--prompt` / `--prompt-file`
- `--duration <秒>`、`--aspect-ratio <比例>`、`--resolution <分辨率>`
- `--image/--image-url`、`--video/--video-url`、`--audio/--audio-url`：参考素材，可重复使用；上限见 `video-models.json`
- `--generate-audio <true|false>`：是否生成配音
- `--resume <id 或 task 文件>`

运行行为类参数（图片/视频通用）：

- `--out <path>`：输出文件
- `--task-file <path>`：自定义任务状态文件位置
- `--poll-interval <秒>`：覆盖默认轮询节奏
- `--timeout <秒>`：默认 1800
- `--dry-run`：只打印将要发送的请求，不提交
- `--json`、`--no-progress`

图片和视频都可用 `--archive true` 请求长效归档；MCP 对应字段为布尔值 `"archive": true`，不是字符串 `"archive": "true"`。不传则省略；也可显式传 `false`。CLI 显式设置此参数时使用 JSON，若有本地素材则作为 Base64 Data URL 放进请求，以保留布尔类型；不设置时原有上传方式不变。归档需要有效存储权益，无权益时由上游按原规则处理。归档不改变本地输出位置。

图片可以混合使用本地和 URL 参考图。URL 会原样作为 `images` 字段发送给上游：

```bash
node scripts/generate-image.mjs \
  --prompt "综合参考两张图" \
  --image reference.png \
  --image-url https://example.com/reference.png \
  --size 1080x1440 \
  --out outputs/image.png
```

视频参考输入可以重复传入：

```bash
node scripts/generate-video.mjs \
  --prompt "根据参考图生成视频" \
  --image reference.png \
  --out outputs/video.mp4
```

脚本默认从以下位置读取配置（按优先级）：`CUMOB_*` 环境变量 > Codex 当前 provider 的 `base_url`、`image_model`、`video_model`、`experimental_bearer_token` 和 `auth.json` 中的 `OPENAI_API_KEY` > Claude Code `settings.json` 中的环境变量 > `OPENAI_*` 环境变量 > 内置默认值。运行环境只需要 Node.js 18+，无需安装 npm 依赖。

密钥按以下顺序读取：`CUMOB_API_KEY` 环境变量 > 当前 Codex provider 的 `experimental_bearer_token` > `auth.json` 中的 `OPENAI_API_KEY` > Claude Code 设置中的密钥 > `--api-key-env` 指定的环境变量（默认 `OPENAI_API_KEY`）> `ANTHROPIC_API_KEY`。因此，CC Switch 将密钥写入当前 provider 的 `experimental_bearer_token` 时，无需另外配置 `CUMOB_API_KEY`，也不要求存在 `auth.json`。配置目录按 `--codex-home` > `CODEX_HOME` > `~/.codex` 选择。

查看全部参数：

```bash
node scripts/generate-image.mjs --help
node scripts/generate-video.mjs --help
```

运行测试：

```bash
node tests/test-media.mjs
```

## 失败策略

上游任务一旦返回 `failed`，脚本立即退出并显示具体 `failure_reason`。Skill 不会自动下载或探测失败的参考图 URL，不会删除参考图、切换模型或提交第二个任务。只有用户明确同意后才能改变生成方案。
