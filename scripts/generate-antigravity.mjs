#!/usr/bin/env node

import { spawn } from "node:child_process";
import { once } from "node:events";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { resolveMediaConfig } from "./media-common.mjs";

const USAGE = "Usage: node scripts/generate-antigravity.mjs <image|video> [generation options]";
async function run(script, args, env) {
  const child = spawn(process.execPath, [script, ...args], { env, stdio: "inherit" });
  const forward = (signal) => child.kill(signal);
  process.on("SIGINT", forward);
  process.on("SIGTERM", forward);
  try {
    const [code, signal] = await once(child, "exit");
    process.exitCode = code ?? (128 + (os.constants.signals[signal] ?? 0));
  } finally {
    process.off("SIGINT", forward);
    process.off("SIGTERM", forward);
  }
}

async function main() {
  const [kind, ...args] = process.argv.slice(2);
  if (kind === "--help") {
    console.log(USAGE);
    return;
  }
  if (kind !== "image" && kind !== "video") throw new Error(USAGE);
  const script = fileURLToPath(new URL(`./generate-${kind}.mjs`, import.meta.url));
  if (args.length === 1 && args[0] === "--help") {
    console.log(USAGE);
    await run(script, args);
    return;
  }
  if (args.some((arg) => ["--base-url", "--codex-home", "--api-key-env"].includes(arg))) {
    throw new Error("gateway settings must come from CUMOB environment variables, saved media credentials, or Antigravity configuration");
  }
  const { apiKey, baseUrl } = resolveMediaConfig({}, kind, { client: "antigravity" });
  const env = {};
  for (const name of Object.keys(process.env)) {
    if (!/^CUMOB_(API_KEY|BASE_URL)$/i.test(name)) env[name] = process.env[name];
  }
  Object.assign(env, { CUMOB_API_KEY: apiKey, CUMOB_BASE_URL: baseUrl });

  // Pass the selected pair only to the child, not as arguments or global settings.
  await run(script, args, env);
}

main().catch((error) => {
  console.error(`Antigravity launcher: ${error.message}`);
  process.exitCode = 1;
});
