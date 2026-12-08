import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { clientLocations } from "../scripts/install.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const home = fs.mkdtempSync(path.join(os.tmpdir(), "cumob-antigravity-test-"));
const gemini = path.join(home, ".gemini", "config");
const claude = path.join(home, ".claude");
const codex = path.join(home, ".codex");
const config = path.join(gemini, "config.json");
const installed = path.join(gemini, "skills", "cumob-media-generation");
const destinations = {
  codex: path.join(codex, "skills", "cumob-media-generation"),
  "claude-code": path.join(claude, "skills", "cumob-media-generation"),
  antigravity: installed,
};
const workspace = path.join(home, "test workspace");
const launcher = path.join(root, "scripts", "generate-antigravity.mjs");
const antigravityKey = "antigravity-test-key";
const codexBaseUrl = "https://api.cumob.com/v1";
const gateway = {
  enabled: true,
  apiKey: antigravityKey,
  url: "https://api.cumob.cn",
  wireProtocol: "genai",
};
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^(CUMOB_|OPENAI_|ANTHROPIC_|NODE_OPTIONS$)/i.test(key),
));
Object.assign(env, {
  HOME: home, USERPROFILE: home, CODEX_HOME: codex,
  APPDATA: path.join(home, "Roaming"), LOCALAPPDATA: path.join(home, "Local"),
  XDG_CONFIG_HOME: path.join(home, "xdg"),
});

const installerRoot = path.join(home, "installer source");
const desktopConfig = path.join(env.APPDATA, "Claude", "claude_desktop_config.json");

function writeGateway(value = gateway) {
  const text = JSON.stringify({ gateway: value, models: { defaultModelId: "chat-only" } });
  fs.writeFileSync(config, text);
  return text;
}

function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: "utf8", env, cwd: workspace, timeout: 15000, ...options });
}

const cleanOutput = (result) => {
  assert.ok(!`${result.stdout}${result.stderr}`.includes(antigravityKey), "must not print gateway credentials");
};
const success = (result) => {
  cleanOutput(result);
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  return result.stdout;
};
const failure = (result, message) => {
  cleanOutput(result);
  assert.equal(result.status, 1, result.error?.message);
  assert.match(result.stderr, message);
};
const endpoints = { image: "images/generations", video: "videos" };
const dry = ["--dry-run", "--prompt", "regression test"];

try {
  for (const dir of [gemini, codex, claude, workspace]) fs.mkdirSync(dir, { recursive: true });
  // Portable fixture: exercise Windows config discovery on every host with
  // real file operations and no dependency downloads or client processes.
  fs.mkdirSync(installerRoot);
  for (const part of ["SKILL.md", "scripts", "video-models.json", "vendor-skills", "LICENSE", "README.md", "README.en.md"]) {
    fs.cpSync(path.join(root, part), path.join(installerRoot, part), { recursive: true });
  }
  const sdk = path.join(installerRoot, "mcp-server", "node_modules", "@modelcontextprotocol", "sdk");
  fs.mkdirSync(sdk, { recursive: true });
  fs.writeFileSync(path.join(sdk, "package.json"), "{}");
  fs.copyFileSync(path.join(root, "mcp-server", "index.mjs"), path.join(installerRoot, "mcp-server", "index.mjs"));
  const installScript = path.join(installerRoot, "scripts", "install.mjs");
  const install = (args = [], options = {}) => run(process.execPath, [
    "--input-type=module", "-e",
    `import { main } from ${JSON.stringify(pathToFileURL(installScript).href)}; await main(process.argv.slice(1), { platform: 'win32' });`,
    "--", ...args,
  ], options);
  const codexConfig = path.join(codex, "config.toml");
  const codexText = [
    'model_provider = "test"',
    '[model_providers.test]',
    `base_url = "${codexBaseUrl}"`,
    'experimental_bearer_token = "codex-test-key"',
    'image_model = "codex-image"',
    'video_model = "codex-video"',
  ].join("\n");
  fs.writeFileSync(codexConfig, codexText);
  const claudeConfig = path.join(claude, "settings.json");
  const claudeText = JSON.stringify({
    env: {
      CUMOB_BASE_URL: "https://claude.test/v1",
      CUMOB_API_KEY: "claude-test-key",
      CUMOB_IMAGE_MODEL: "claude-image",
      CUMOB_VIDEO_MODEL: "claude-video",
    },
  });
  fs.writeFileSync(claudeConfig, claudeText);
  const geminiText = writeGateway();

  for (const [kind, endpoint] of Object.entries(endpoints)) {
    const script = path.join(root, "scripts", `generate-${kind}.mjs`);
    // Antigravity and Claude configs coexist without changing the original entry points.
    for (const provider of ["codex", "claude"]) {
      const providerEnv = provider === "codex" ? env : { ...env, CODEX_HOME: path.join(home, "missing") };
      const result = JSON.parse(success(run(process.execPath, [script, ...dry], { env: providerEnv })));
      const baseUrl = provider === "codex" ? codexBaseUrl : "https://claude.test/v1";
      assert.equal(result.endpoint, `${baseUrl}/${endpoint}`);
      assert.equal(result.model, `${provider}-${kind}`);
      assert.equal(result.has_api_key, true);
    }

    const result = JSON.parse(success(run(process.execPath, [launcher, kind, ...dry], {
      env: {
        ...env,
        OPENAI_IMAGE_MODEL: "stale-image", OPENAI_VIDEO_MODEL: "stale-video",
      },
    })));
    assert.equal(result.endpoint, `https://api.cumob.cn/v1/${endpoint}`);
    assert.equal(result.model, kind === "image" ? "gpt-image-2.5" : "minimax-h3");
    assert.equal(result.has_api_key, true);
  }

  writeGateway({ ...gateway, url: "https://api.cumob.cn/custom/v1///" });
  const normalized = JSON.parse(success(run(process.execPath, [launcher, "image", ...dry])));
  assert.equal(normalized.endpoint, "https://api.cumob.cn/custom/v1/images/generations");
  const explicitEnv = JSON.parse(success(run(process.execPath, [launcher, "image", ...dry], {
    env: { ...env, CUMOB_API_KEY: "env-test-key", CUMOB_BASE_URL: "https://explicit.example/v1" },
  })));
  assert.equal(explicitEnv.endpoint, "https://explicit.example/v1/images/generations");
  failure(run(process.execPath, [launcher, "image", ...dry, "--base-url", "https://other.test/v1"]), /gateway settings/);
  for (const [value, message] of [
    [{ ...gateway, enabled: false }, /CUMOB_MEDIA_SETUP_REQUIRED/],
    [{ ...gateway, apiKey: " " }, /valid CUMOB API key/],
    [{ ...gateway, url: "http://antigravity.test" }, /must use HTTPS/],
    [{ ...gateway, url: "https://other-provider.test" }, /CUMOB_MEDIA_SETUP_REQUIRED/],
    [{ ...gateway, url: "https://api.cumob.cn?key=secret" }, /no credentials, query, or fragment/],
  ]) {
    writeGateway(value);
    failure(run(process.execPath, [launcher, "image", ...dry]), message);
  }
  fs.writeFileSync(config, antigravityKey);
  failure(run(process.execPath, [launcher, "image", ...dry]), /Failed to read client configuration/);
  fs.unlinkSync(config);
  success(run(process.execPath, [launcher, "video", "--help"]));
  failure(run(process.execPath, [launcher, "video", ...dry]), /CUMOB_MEDIA_SETUP_REQUIRED/);
  // Automated installation finishes but tells its caller to guide the user.
  const pendingInstall = success(install(["--antigravity", "--defer-setup"]));
  assert.match(pendingInstall, /CUMOB_MEDIA_SETUP_REQUIRED/);
  assert.match(pendingInstall, /https:\/\/api\.cumob\.com\/token/);
  assert.match(pendingInstall, /Media setup pending/);
  const installedEntry = path.join(installed, "scripts", "generate.mjs");
  assert.equal(fs.existsSync(config), false);
  const emptyFetch = path.join(home, "no-fetch.cjs");
  fs.writeFileSync(emptyFetch, 'globalThis.fetch = () => { throw new Error("unexpected network request"); };');
  const blocked = run(process.execPath, [installedEntry, "video", "--prompt", "original prompt"], {
    env: { ...env, NODE_OPTIONS: `--require=${JSON.stringify(emptyFetch)}` },
  });
  failure(blocked, /CUMOB_MEDIA_SETUP_REQUIRED/);
  assert.match(blocked.stderr, /https:\/\/api\.cumob\.com\/token/);
  assert.doesNotMatch(blocked.stderr, /unexpected network request/);
  assert.ok(blocked.stderr.includes(path.join(installed, "scripts", "configure.mjs")));
  // A shared saved credential enables the installed Antigravity Skill with no host gateway.
  const mediaFolder = path.join(home, ".config", "cumob-media-generation");
  fs.mkdirSync(mediaFolder, { recursive: true, mode: 0o700 });
  const saved = path.join(mediaFolder, "config.json");
  fs.writeFileSync(saved, JSON.stringify({ apiKey: "standalone-test-key", baseUrl: "https://api.cumob.com/v1" }), { mode: 0o600 });
  const ready = success(install(["--antigravity", "--defer-setup"]));
  assert.doesNotMatch(ready, /SETUP_REQUIRED|Media setup pending/);
  for (const kind of Object.keys(endpoints)) {
    const routed = JSON.parse(success(run(process.execPath, [installedEntry, kind, ...dry])));
    assert.equal(routed.endpoint, `https://api.cumob.com/v1/${endpoints[kind]}`);
    assert.equal(routed.has_api_key, true);
  }
  fs.unlinkSync(saved);
  const session = success(install(["--antigravity", "--defer-setup"], {
    env: { ...env, CUMOB_API_KEY: "temporary-installer-key" },
  }));
  assert.doesNotMatch(session, /SETUP_REQUIRED|temporary-installer-key/);
  assert.match(session, /Client must inherit the current environment/);
  const setupFromPipe = run(process.execPath, [path.join(installed, "scripts", "configure.mjs")], {
    input: "piped-test-key\n",
  });
  failure(setupFromPipe, /local interactive terminal/);
  assert.doesNotMatch(setupFromPipe.stderr, /piped-test-key/);
  assert.equal(fs.existsSync(saved), false);
  success(install(["--uninstall-antigravity"]));
  writeGateway();

  const allClients = Object.keys(destinations);
  const originalDesktop = { mcpServers: { other: { command: "other-tool" } }, loginSettings: { keep: true } };
  fs.mkdirSync(path.dirname(desktopConfig), { recursive: true });
  fs.writeFileSync(desktopConfig, JSON.stringify(originalDesktop));
  assert.equal(clientLocations({ platform: "win32", home, env })["claude-desktop"].configs[0], desktopConfig);
  const macDesktopConfig = path.join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json");
  fs.mkdirSync(path.dirname(macDesktopConfig), { recursive: true });
  assert.equal(clientLocations({ platform: "darwin", home, env })["claude-desktop"].configs[0], macDesktopConfig);
  const quit = success(install([], { input: "q\n" }));
  assert.match(quit, /1\. Codex[\s\S]*2\. Claude Code[\s\S]*3\. Claude Desktop[\s\S]*4\. Antigravity[\s\S]*5\. 全部安装[\s\S]*Q\. 退出/);
  assert.doesNotMatch(quit, /Installation results/);
  assert.deepEqual(JSON.parse(fs.readFileSync(desktopConfig, "utf8")), originalDesktop);
  for (const dest of Object.values(destinations)) assert.equal(fs.existsSync(dest), false);
  const cases = [
    [[], "1\n", ["codex"]],
    [[], "2\n", ["claude-code"]],
    [[], "3\n", ["claude-desktop"]],
    [[], "4\n", ["antigravity"]],
    [["--codex"], "", ["codex"]],
    [["--claude-code"], "", ["claude-code"]],
    [["--claude", "code"], "", ["claude-code"]],
    [["--antigravity"], "", ["antigravity"]],
    [["--codex", "--antigravity", "--antigravity"], "", ["codex", "antigravity"]],
    [["--all"], "", [...allClients, "claude-desktop"]],
    [[], "5\n", [...allClients, "claude-desktop"]],
  ];
  const sourceSkill = fs.readFileSync(path.join(root, "SKILL.md"), "utf8");
  assert.match(sourceSkill, /generate\.mjs" image/);
  assert.match(sourceSkill, /generate\.mjs" video/);
  failure(install(["--claude-cod"]), /Unknown option/);
  for (const [flags, input, expected] of cases) {
    const output = success(install(flags, { input }));
    assert.equal((output.match(/CUMOB_MEDIA_SETUP_REQUIRED/g) ?? []).length,
      expected.includes("claude-desktop") ? 1 : 0);
    for (const [client, dest] of Object.entries(destinations)) {
      assert.equal(fs.existsSync(dest), expected.includes(client), client);
      if (expected.includes(client)) assert.equal(fs.readFileSync(path.join(dest, "SKILL.md"), "utf8"), sourceSkill);
    }
    const settings = JSON.parse(fs.readFileSync(desktopConfig, "utf8"));
    assert.deepEqual(settings.loginSettings, originalDesktop.loginSettings);
    assert.deepEqual(settings.mcpServers.other, originalDesktop.mcpServers.other);
    assert.equal(Boolean(settings.mcpServers["cumob-media"]), expected.includes("claude-desktop"));
    if (expected.includes("claude-desktop")) {
      assert.deepEqual(settings.mcpServers["cumob-media"], {
        command: process.execPath, args: [fs.realpathSync(path.join(installerRoot, "mcp-server", "index.mjs")), "--standalone-media"],
      });
    }
    const shortcut = path.join(claude, "commands", "cumob-media.md");
    assert.equal(fs.existsSync(shortcut), expected.includes("claude-code"));
    if (fs.existsSync(shortcut)) assert.match(fs.readFileSync(shortcut, "utf8"), /\$ARGUMENTS/);
    success(install(["--uninstall"]));
    assert.deepEqual(JSON.parse(fs.readFileSync(desktopConfig, "utf8")), originalDesktop);
    assert.equal(fs.existsSync(shortcut), false);
  }
  const freshHome = path.join(home, "fresh");
  const freshCodex = path.join(freshHome, ".codex");
  fs.mkdirSync(freshHome);
  const freshEnv = {
    ...env, HOME: freshHome, USERPROFILE: freshHome, CODEX_HOME: freshCodex,
    APPDATA: path.join(freshHome, "Roaming"), LOCALAPPDATA: path.join(freshHome, "Local"), ProgramFiles: "",
    "ProgramFiles(x86)": "", Path: "", PATH: "",
  };
  const skipped = success(install(["--all"], { env: freshEnv }));
  assert.equal((skipped.match(/Client not detected/g) ?? []).length, 4);
  for (const file of [".codex/config.toml", ".codex/auth.json", ".claude/settings.json", ".gemini/config/config.json"]) {
    assert.equal(fs.existsSync(path.join(freshHome, file)), false, file);
  }
  // A bad Desktop config must not block another selected client.
  fs.writeFileSync(desktopConfig, "{bad");
  const partial = install(["--all"]);
  assert.equal(partial.status, 1);
  assert.match(partial.stdout, /Claude Desktop: 失败[\s\S]*Antigravity: 成功/);
  assert.equal(fs.readFileSync(desktopConfig, "utf8"), "{bad");
  fs.writeFileSync(desktopConfig, JSON.stringify(originalDesktop));
  success(install([], { input: "5\n" }));
  success(install([], { input: "5\n" }));
  assert.deepEqual(fs.readdirSync(path.dirname(installed)), ["cumob-media-generation"]);
  assert.equal(fs.readFileSync(config, "utf8"), geminiText);
  assert.equal(fs.readFileSync(codexConfig, "utf8"), codexText);
  assert.equal(fs.readFileSync(claudeConfig, "utf8"), claudeText);

  function verifyCommonEntry(client, entry) {
    for (const [kind, endpoint] of Object.entries(endpoints)) {
      const provider = client === "claude-code" ? "claude" : client;
      const providerEnv = provider === "claude" ? { ...env, CODEX_HOME: path.join(home, "missing") } : env;
      const result = JSON.parse(success(run(process.execPath, [entry, kind, ...dry], { env: providerEnv })));
      const baseUrl = provider === "codex" ? codexBaseUrl
        : provider === "antigravity" ? "https://api.cumob.cn/v1" : "https://claude.test/v1";
      assert.equal(result.endpoint, `${baseUrl}/${endpoint}`);
      assert.equal(result.has_api_key, true);
    }
  }
  for (const client of allClients) {
    verifyCommonEntry(client, path.join(destinations[client], "scripts", "generate.mjs"));
  }
  const explicit = JSON.parse(success(run(process.execPath, [
    path.join(root, "scripts", "generate.mjs"), "--antigravity", "image", ...dry,
  ])));
  assert.equal(explicit.endpoint, "https://api.cumob.cn/v1/images/generations");

  // Mock fetch to verify the bearer key on the wire, argument forwarding and the output directory.
  const mock = path.join(home, "mock.cjs");
  fs.writeFileSync(mock, `
    const assert = require("node:assert/strict");
    globalThis.fetch = async (url, options) => {
      if (url === "https://example.test/result.mp4") return new Response("mock-video");
      assert.equal(url, process.env.EXPECTED_ENDPOINT);
      assert.equal(options.headers.Authorization, "Bearer " + process.env.EXPECTED_KEY);
      assert.equal(JSON.parse(options.body).prompt, "mock request");
      return Response.json(url.endsWith("/videos")
        ? { id: "test-video", video_url: "https://example.test/result.mp4" }
        : { data: [{ b64_json: "bW9jay1pbWFnZQ==" }] });
    };
  `);
  for (const [kind, endpoint] of Object.entries(endpoints)) {
    const output = `outputs/test.${kind === "image" ? "png" : "mp4"}`;
    success(run(process.execPath, [installedEntry,
      kind, "--prompt", "mock request", "--out", output,
    ], { env: {
      ...env, NODE_OPTIONS: `--require=${JSON.stringify(mock)}`,
      EXPECTED_ENDPOINT: `https://api.cumob.cn/v1/${endpoint}`, EXPECTED_KEY: antigravityKey,
    } }));
    assert.equal(fs.readFileSync(path.join(workspace, output), "utf8"), `mock-${kind}`);
  }

  success(install(["--uninstall"]));
  for (const client of allClients) {
    const dest = destinations[client];
    assert.equal(fs.existsSync(dest), false);
    // Simulate copying the unmodified checkout into the client's skills directory.
    fs.mkdirSync(dest);
    for (const part of ["SKILL.md", "scripts", "video-models.json", "vendor-skills"]) {
      fs.cpSync(path.join(root, part), path.join(dest, part), { recursive: true });
    }
    verifyCommonEntry(client, path.join(dest, "scripts", "generate.mjs"));
  }
  success(install(["--uninstall-antigravity"]));
  assert.ok(fs.existsSync(installed), "preserve unmanaged installations");
  fs.writeFileSync(path.join(installed, "local-file"), "preserve me");
  success(install(["--antigravity"]));
  const backup = fs.readdirSync(gemini).find((name) => name.startsWith(".cumob-media-generation-backup."));
  assert.ok(backup);
  assert.equal(fs.readFileSync(path.join(gemini, backup, "cumob-media-generation", "local-file"), "utf8"), "preserve me");
  assert.equal(fs.readFileSync(config, "utf8"), geminiText);
  console.log("Installer and Antigravity routing tests passed");
} finally {
  fs.rmSync(home, { force: true, recursive: true });
}
