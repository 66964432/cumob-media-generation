#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { resolveMediaConfig } from "./media-common.mjs";
import { SETUP_REQUIRED, TOKEN_URL, setupCommand } from "./media-credentials.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const NAME = "cumob-media-generation";
const MARKER = ".cumob-skill-install";
const COMMAND_MARKER = "<!-- managed by cumob-media-generation -->";
const SERVER_MARKER = "--standalone-media";
const CLIENTS = [
  ["codex", "Codex", "安装媒体 Skill，保留网关与模型目录 / Keep gateway and model catalog"],
  ["claude-code", "Claude Code", "安装媒体 Skill 和 /cumob-media / No chat changes"],
  ["claude-desktop", "Claude Desktop", "注册媒体 MCP / No chat or login changes"],
  ["antigravity", "Antigravity", "安装媒体 Skill / No Gemini gateway changes"],
];
const PARTS = ["SKILL.md", "scripts", "vendor-skills", "video-models.json", "README.md", "README.en.md", "LICENSE"];

function stat(file) {
  return fs.lstatSync(file, { throwIfNoEntry: false });
}

function atomicWrite(file, text) {
  const existing = stat(file);
  const staging = fs.mkdtempSync(path.join(path.dirname(file), ".cumob-write-"));
  try {
    const temp = path.join(staging, "new");
    fs.writeFileSync(temp, text, { mode: (existing?.mode ?? 0o600) & 0o777 });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

function readSettings(file) {
  if (!stat(file)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    return parsed;
  } catch {
    throw new Error(`Invalid or unreadable JSON; file was not changed: ${file}`);
  }
}

function cliOnPath(name, platform, env) {
  const windows = platform === "win32";
  const paths = (env.PATH ?? env.Path ?? "").split(windows ? ";" : ":").filter(Boolean);
  const extensions = windows ? [".exe", ".cmd", ".bat"] : [""];
  return paths.some((dir) => extensions.some((ext) => {
    try {
      fs.accessSync(path.join(dir.replace(/^"|"$/g, ""), name + ext), fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  }));
}

export function clientLocations({ platform = process.platform, home = os.homedir(), env = process.env } = {}) {
  const codex = path.resolve(env.CODEX_HOME || path.join(home, ".codex"));
  const claude = path.join(home, ".claude");
  const antigravity = path.join(home, ".gemini", "config");
  const windows = platform === "win32";
  const roaming = windows ? env.APPDATA || path.join(home, "AppData", "Roaming")
    : platform === "darwin" ? path.join(home, "Library", "Application Support")
      : env.XDG_CONFIG_HOME || path.join(home, ".config");
  const local = env.LOCALAPPDATA || path.join(home, "AppData", "Local");
  const appRoots = platform === "darwin" ? ["/Applications", path.join(home, "Applications")]
    : windows ? [path.join(local, "Programs"), env.ProgramFiles, env["ProgramFiles(x86)"]].filter(Boolean)
      : [];
  function hasApp(...names) {
    return appRoots.some((root) => names.some((name) => fs.existsSync(path.join(root, name))));
  }
  const packages = (() => {
    if (!windows) return [];
    try { return fs.readdirSync(path.join(local, "Packages")); }
    catch { return []; }
  })();
  const desktopDirs = ["Claude-3p", "Claude"].map((name) => path.join(roaming, name));
  const packagedDesktopDirs = packages.filter((name) => /^Claude_/.test(name))
    .map((name) => path.join(local, "Packages", name, "LocalCache", "Roaming", "Claude"));
  const desktopCandidates = [...desktopDirs, ...packagedDesktopDirs];
  const existingDesktop = desktopCandidates.filter((dir) => fs.existsSync(dir));
  const desktopApp = windows ? hasApp("Claude", "Claude Desktop") : hasApp("Claude.app");
  const desktopConfigs = (existingDesktop.length ? existingDesktop
    : packagedDesktopDirs.length ? packagedDesktopDirs : desktopApp ? [desktopDirs[1]] : [])
    .map((dir) => path.join(dir, "claude_desktop_config.json"));
  const hasCodex = fs.existsSync(path.join(codex, "config.toml")) || fs.existsSync(path.join(codex, "auth.json"))
    || cliOnPath("codex", platform, env)
    || (windows ? hasApp("Codex") || packages.some((name) => /^OpenAI\.Codex_/i.test(name)) : hasApp("Codex.app"));
  const hasClaude = fs.existsSync(path.join(claude, "settings.json")) || fs.existsSync(path.join(home, ".claude.json"))
    || cliOnPath("claude", platform, env) || (windows && fs.existsSync(path.join(home, ".local", "bin", "claude.exe")));
  const hasAntigravity = fs.existsSync(path.join(antigravity, "config.json"))
    || fs.existsSync(path.join(home, ".gemini", "antigravity"))
    || cliOnPath("agy", platform, env) || cliOnPath("antigravity", platform, env)
    || (windows ? hasApp("Antigravity", "Antigravity IDE") : hasApp("Antigravity.app", "Antigravity IDE.app"));
  const skill = (dir) => path.join(dir, "skills", NAME);
  return {
    codex: { installed: hasCodex, skill: skill(codex) },
    "claude-code": { installed: hasClaude, skill: skill(claude), command: path.join(claude, "commands", "cumob-media.md") },
    "claude-desktop": { installed: desktopConfigs.length > 0, configs: desktopConfigs },
    antigravity: { installed: hasAntigravity, skill: skill(antigravity) },
  };
}

function isManaged(target, client) {
  return Boolean(stat(target)?.isDirectory()
    && (stat(path.join(target, MARKER)) || (client === "antigravity" && stat(path.join(target, ".cumob-antigravity")))));
}

function installSkill(client, target) {
  if (stat(target)?.isDirectory() && fs.realpathSync(target) === fs.realpathSync(ROOT)) return;
  const skills = path.dirname(target);
  fs.mkdirSync(skills, { recursive: true });
  const staging = fs.mkdtempSync(path.join(path.dirname(skills), ".cumob-media-generation-"));
  const bundle = path.join(staging, "bundle");
  let previous;
  let preserveStaging = false;
  try {
    fs.mkdirSync(bundle);
    for (const part of PARTS) {
      fs.cpSync(path.join(ROOT, part), path.join(bundle, part), { recursive: true });
    }
    fs.writeFileSync(path.join(bundle, MARKER), "");
    if (stat(target)) {
      const parent = isManaged(target, client) ? staging
        : fs.mkdtempSync(path.join(path.dirname(skills), ".cumob-media-generation-backup."));
      const backup = path.join(parent, NAME);
      fs.renameSync(target, backup);
      previous = backup;
    }
    fs.renameSync(bundle, target);
    if (previous && path.dirname(previous) !== staging) console.log(`  Backup: ${previous}`);
  } catch (error) {
    if (previous && !stat(target)) {
      try {
        fs.renameSync(previous, target);
      } catch {
        preserveStaging = true;
        throw new Error(`Install failed; the previous Skill is saved at ${previous}`);
      }
    }
    throw error;
  } finally {
    if (!preserveStaging) fs.rmSync(staging, { recursive: true, force: true });
  }
}

function installClaudeCommand(file) {
  if (stat(file)) return; // Preserve existing shortcuts, including user-edited ones.
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `---
description: Generate images or videos with CUMOB
argument-hint: [media request]
---

${COMMAND_MARKER}

Use the cumob-media-generation Skill for this request: $ARGUMENTS

Read its SKILL.md first and run the appropriate command from the user's workspace.
`, { flag: "wx" });
}

function installDesktop(configs) {
  // Validate every target before installing npm dependencies or touching any config.
  const entries = configs.map((file) => {
    const settings = readSettings(file);
    const servers = settings.mcpServers ?? {};
    if (typeof servers !== "object" || Array.isArray(servers)) throw new Error(`Invalid mcpServers in ${file}`);
    return { file, settings, servers };
  });
  const cwd = path.join(ROOT, "mcp-server");
  const modulePath = path.join(cwd, "node_modules", "@modelcontextprotocol", "sdk", "package.json");
  if (!fs.existsSync(modulePath)) {
    const args = ["install", "--no-audit", "--no-fund"];
    const windows = process.platform === "win32";
    const npm = windows ? process.env.ComSpec || "cmd.exe" : "npm";
    const result = spawnSync(npm, windows ? ["/d", "/s", "/c", "npm " + args.join(" ")] : args, { cwd, stdio: "inherit" });
    if (result.error || result.status !== 0 || !fs.existsSync(modulePath)) {
      throw new Error("Could not install Claude Desktop MCP dependencies; check that npm is available.");
    }
  }
  for (const { file, settings, servers } of entries) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const previous = servers["cumob-media"] ?? {};
    servers["cumob-media"] = {
      ...previous,
      command: process.execPath,
      args: [path.join(cwd, "index.mjs"), SERVER_MARKER],
    };
    settings.mcpServers = servers;
    atomicWrite(file, JSON.stringify(settings, null, 2) + "\n");
  }
  return "Restart Claude Desktop; keep the extracted project folder in place.";
}

function uninstall(locations, antigravityOnly) {
  for (const [client] of CLIENTS) {
    if (antigravityOnly && client !== "antigravity") continue;
    const { skill, command, configs } = locations[client];
    if (skill && isManaged(skill, client)) fs.rmSync(skill, { recursive: true });
    if (command && stat(command)?.isFile() && fs.readFileSync(command, "utf8").includes(COMMAND_MARKER)) {
      fs.unlinkSync(command);
    }
    for (const file of configs ?? []) {
      if (!stat(file)) continue;
      const settings = readSettings(file);
      if (!settings.mcpServers?.["cumob-media"]?.args?.includes(SERVER_MARKER)) continue;
      delete settings.mcpServers["cumob-media"];
      atomicWrite(file, JSON.stringify(settings, null, 2) + "\n");
    }
  }
}

function menu() {
  console.log("\nCUMOB Media Generation Installer\n");
  CLIENTS.forEach(([, label, summary], i) => console.log(`  ${i + 1}. ${label} — ${summary}`));
  console.log("  5. 全部安装 / Install all (skip undetected clients)");
  console.log("  Q. 退出 / Quit");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return (async () => {
    try {
      rl.setPrompt("请选择 / Choose [1-5/Q]: ");
      rl.prompt();
      for await (const line of rl) {
        const choice = line.trim().toLowerCase();
        if (choice === "q") return [];
        if (choice === "5") return ["all"];
        if (/^[1-4]$/.test(choice)) return [CLIENTS[Number(choice) - 1][0]];
        rl.prompt();
      }
      return [];
    } finally {
      rl.close();
    }
  })();
}

function parseArgs(args) {
  const targets = new Set();
  let configure = false;
  let deferSetup = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--configure") configure = true;
    else if (arg === "--defer-setup") deferSetup = true;
    else if (arg === "--all") targets.add("all");
    else if (arg === "--claude") {
      targets.add("claude-code");
      if (args[i + 1] === "code") i++;
    } else if (CLIENTS.some(([key]) => arg === "--" + key)) targets.add(arg.slice(2));
    else throw new Error(`Unknown option: ${arg} (see --help)`);
  }
  if (configure && deferSetup) throw new Error("--configure and --defer-setup cannot be combined");
  return { targets: [...targets], configure, deferSetup };
}

function credentialState(key, configs) {
  // Probe with the same resolver as generation. An installer shell's inherited
  // variables are not proof that a GUI-launched client will inherit them.
  const clientEnvs = key === "claude-desktop"
    ? configs.map((file) => readSettings(file).mcpServers?.["cumob-media"]?.env ?? {})
    : [{}];
  let sessionOnly = false;
  for (const values of clientEnvs) {
    try {
      resolveMediaConfig({}, "image", { client: key, values });
    } catch {
      const merged = { ...process.env };
      for (const [name, value] of Object.entries(values)) {
        for (const current of Object.keys(merged)) {
          if (current.toLowerCase() === name.toLowerCase()) delete merged[current];
        }
        merged[name] = value;
      }
      try {
        resolveMediaConfig({}, "image", { client: key, values: merged });
        sessionOnly = true;
      } catch {
        return "pending";
      }
    }
  }
  return sessionOnly ? "session" : "ready";
}

async function offerSetup(file, configureNow, deferSetup) {
  console.log(`\n${SETUP_REQUIRED}: 媒体凭证待配置 / Media credentials needed`);
  console.log(`获取并复制 API Key / Get and copy a Key: ${TOKEN_URL}`);
  console.log(`在本机终端运行 / In your local terminal run:\n${setupCommand(file)}`);
  console.log("仅在终端隐藏输入时粘贴，勿发到对话 / Enter the Key only at the hidden terminal prompt, never in chat.");
  if (deferSetup || !process.stdin.isTTY || !process.stdout.isTTY || !process.stderr.isTTY) return;
  if (!configureNow) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const configure = await new Promise((resolve) => {
      rl.on("close", () => resolve(false));
      rl.on("SIGINT", () => rl.close());
      rl.question("1. 现在配置 / Configure now   2. 稍后配置 / Later [1/2, default 2]: ", (answer) => {
        resolve(answer.trim() === "1");
        rl.close();
      });
    });
    if (!configure) return;
  }
  const result = spawnSync(process.execPath, [file], { stdio: "inherit" });
  if (result.status !== 0) console.log("配置未完成 / Setup not completed. You can configure later using the command above.");
}

export async function main(args, locationOptions) {
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
    console.log("Usage: install [--codex | --claude-code | --claude-desktop | --antigravity | --all]");
    console.log("Run without arguments for the menu. --all skips undetected clients.");
    console.log("--configure opens the hidden terminal setup immediately when credentials are missing and a local TTY is available.");
    console.log("--defer-setup reports missing credentials and prints next steps without prompting (for assisted installation).");
    console.log("--uninstall removes managed entries; --uninstall-antigravity removes just that Skill.");
    return;
  }
  if (Number(process.versions.node.split(".")[0]) < 18) throw new Error("Node.js 18+ is required.");
  if (args.length === 1 && ["--uninstall", "--uninstall-antigravity"].includes(args[0])) {
    uninstall(clientLocations(locationOptions), args[0] === "--uninstall-antigravity");
    return;
  }
  const parsed = parseArgs(args);
  const targets = parsed.targets.length ? parsed.targets : await menu();
  if (!targets.length) return;
  const locations = clientLocations(locationOptions);
  const all = targets.includes("all");
  const results = [];
  for (const [key, label] of CLIENTS) {
    if (!all && !targets.includes(key)) continue;
    const { installed, skill, command, configs } = locations[key];
    if (!installed && (all || key === "claude-desktop")) {
      results.push([label, "跳过 / Skipped", "Client not detected"]);
      continue;
    }
    try {
      let detail = skill;
      if (skill) {
        installSkill(key, skill);
        if (command) installClaudeCommand(command);
      } else detail = installDesktop(configs);
      results.push([label, "成功 / Installed", detail, key]);
    } catch (error) {
      results.push([label, "失败 / Failed", error.message]);
      process.exitCode = 1;
    }
  }
  const pending = results.filter(([, , , key]) => key && credentialState(key, locations[key].configs) === "pending");
  if (pending.length) {
    // Prefer an installed copy so setup still works after the download is removed.
    const skill = pending.map(([, , , key]) => locations[key].skill).find(Boolean);
    await offerSetup(path.join(skill ?? ROOT, "scripts", "configure.mjs"), parsed.configure, parsed.deferSetup);
  }
  console.log("\n安装结果 / Installation results");
  for (const [label, status, detail, key] of results) {
    const credential = key ? credentialState(key, locations[key].configs) : null;
    const note = credential === "pending" ? " — 媒体凭证待配置 / Media setup pending"
      : credential === "session" ? " — 仅检测到当前进程环境凭证 / Client must inherit the current environment"
        : "";
    console.log(`  ${label}: ${status} — ${detail}${note}`);
  }
}

if (process.argv[1] && fs.existsSync(process.argv[1])
  && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
