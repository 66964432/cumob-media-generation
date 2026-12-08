# CUMOB Media Generation Skill

一个只负责图片和视频生成的精简 Skill，支持 OpenAI Codex、Claude Code 和 Google Antigravity。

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

## 安装

需要 Node.js 18+。解压后在项目目录运行下列命令，即可打开同一套菜单：

- macOS：`bash install.sh`
- Windows PowerShell：`.\install.ps1`（若 PowerShell 策略阻止脚本，可用 `node scripts/install.mjs`，无需 Git Bash）

| 菜单 | 客户端 | 命令行选项 | 独立安装的内容 |
| --- | --- | --- | --- |
| `1` | Codex | `--codex` | 安装媒体 Skill，保留现有网关和模型目录 |
| `2` | Claude Code | `--claude-code` | 安装媒体 Skill 和 `/cumob-media`，不改聊天路由 |
| `3` | Claude Desktop | `--claude-desktop` | 注册 `cumob-media` MCP，不改聊天或登录 |
| `4` | Antigravity | `--antigravity` | 安装媒体 Skill，保留 Gemini 网关和默认对话模型 |
| `5` | 全部安装 | `--all` | 按顺序安装上面四项；跳过未检测到的客户端，最后分别报告结果 |
| `Q` | 退出 | — | 不修改配置 |

例如：macOS 用 `bash install.sh --all`，Windows 用 `.\install.ps1 --all`。Claude Desktop 首次注册可能需要 npm 下载 MCP 依赖；注册后重启 Claude Desktop，并保留解压后的项目目录（MCP 配置引用该目录）。

**手动安装 Skill**：也可以复制同一份解压目录，确保 `SKILL.md` 直接位于目标目录第一层，保留 `scripts/`、`video-models.json` 和 `vendor-skills/`。以下路径的 `~` 指用户主目录（Windows 对应 `%USERPROFILE%`）：

- Codex：`~/.codex/skills/cumob-media-generation/`（若设置了 `CODEX_HOME`，以它为准）
- Claude Code：`~/.claude/skills/cumob-media-generation/`（手动复制不创建快捷命令）
- Antigravity：`~/.gemini/config/skills/cumob-media-generation/`

**没有可用的媒体凭证时**，安装器会提示到 [CUMOB API Key 页面](https://api.cumob.com/token) 获取 Key。交互式安装可选「现在配置」或「稍后配置」，选「全部安装」也只问一次。助手代装用客户端参数加 `--defer-setup`：安装器打印本机配置命令和「待配置」状态，不在后台等待密钥。手动复制或选择「稍后」的用户，首次生成缺少凭证时会收到同样的提示，检查本身不会提交任务。

在自己的本机终端或 PowerShell 运行提示中的命令（在项目目录可运行 `node scripts/configure.mjs`），**只在隐藏输入提示中**粘贴 Key。默认地址为 `https://api.cumob.com/v1`，无需填写；自定义端点才加 `--base-url <url>`。凭证保存在用户目录的 `~/.config/cumob-media-generation/config.json`，Codex、Claude Code、Antigravity 和安装器注册的 Claude Desktop MCP 都可以读取，不改聊天网关和登录配置。已有兼容凭证时不会提示重复配置。若只在安装进程环境检测到 Key，桌面客户端还需要能继承相同环境。

在对应的安装命令后添加 `--uninstall` 可移除安装器管理的 Skill、快捷命令和 MCP 注册；`--uninstall-antigravity` 只移除受管的 Antigravity Skill。手动副本、备份和网关设置不受影响。

## 使用

### Antigravity

Antigravity 可以直接使用独立媒体凭证，不需要配置 CUMOB 聊天网关。如果没有独立凭证，也可以复用 `~/.gemini/config/config.json` 中已启用的 CUMOB 网关。

从输出所在的工作目录手动运行：

```bash
node ~/.gemini/config/skills/cumob-media-generation/scripts/generate.mjs image --prompt "一只猫" --out outputs/cat.png
node ~/.gemini/config/skills/cumob-media-generation/scripts/generate.mjs video --prompt "一只猫在草地上奔跑" --out outputs/cat.mp4
```

统一入口根据 Skill 的调用路径进入 Antigravity 模式，不会因为机器上恰好有 Antigravity 配置文件就切换模式。如果从工作区级 Skill 或源码运行，在 `image` 或 `video` 前加 `--antigravity`。启动器只把匹配的 Key 和 URL 传给本次生成进程，不使用 Antigravity 的聊天模型或 `wireProtocol`，也不会回退到其他客户端的密钥。

### Codex / Claude Code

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

媒体地址和密钥按组读取：显式 `CUMOB_API_KEY`（与 `CUMOB_BASE_URL` 或默认端点配对）优先，其次是项目独立配置，最后才是入口支持的现有客户端配置。Codex 兼容 CUMOB provider 内的 `experimental_bearer_token`，Claude Code 兼容明确配置的 CUMOB 环境变量，Antigravity 兼容已启用的网关。安装器注册的 Claude Desktop MCP 可使用其服务环境中的 `CUMOB_*` 或项目独立配置。客户端聊天登录本身不能替代媒体 Key。

查看全部参数：

```bash
node scripts/generate-image.mjs --help
node scripts/generate-video.mjs --help
```

运行测试：

```bash
node tests/test-media.mjs
node tests/test-antigravity.mjs
```

## 失败策略

上游任务一旦返回 `failed`，脚本立即退出并显示具体 `failure_reason`。Skill 不会自动下载或探测失败的参考图 URL，不会删除参考图、切换模型或提交第二个任务。只有用户明确同意后才能改变生成方案。
