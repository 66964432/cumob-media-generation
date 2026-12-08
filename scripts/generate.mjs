#!/usr/bin/env node

import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const usage = "Usage: node scripts/generate.mjs [--antigravity] <image|video> [generation options]";
const args = process.argv.slice(2);
const explicitAntigravity = args[0] === "--antigravity";
if (explicitAntigravity) args.shift();
const [kind, ...options] = args;

if (kind === "--help") {
  console.log(usage);
} else if (kind !== "image" && kind !== "video") {
  console.error(usage);
  process.exitCode = 1;
} else {
  // Use the invocation path, not the presence of a config file. Multiple
  // clients can be installed on the same machine.
  const inAntigravitySkills = ["config", "antigravity", "antigravity-cli"].some((dir) => {
    const root = path.join(os.homedir(), ".gemini", dir, "skills") + path.sep;
    return path.resolve(process.argv[1]).startsWith(root);
  });
  const antigravity = explicitAntigravity || inAntigravitySkills;
  const script = new URL(antigravity ? "./generate-antigravity.mjs" : `./generate-${kind}.mjs`, import.meta.url);
  process.argv = [process.execPath, fileURLToPath(script), ...(antigravity ? [kind, ...options] : options)];
  await import(script);
}
