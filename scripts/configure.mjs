#!/usr/bin/env node

import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { DEFAULT_BASE_URL, TOKEN_URL, mediaConfigPath, normalizeBaseUrl, readMediaConfig, saveMediaConfig } from "./media-credentials.mjs";

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "--help") {
    console.log(`Usage: node scripts/configure.mjs [--base-url <url>]\nSave or replace media credentials in ${mediaConfigPath()}.\nGet a Key at ${TOKEN_URL} and enter it only at the hidden terminal prompt.`);
    return;
  }
  const customURL = args.length === 2 && args[0] === "--base-url" && !args[1].startsWith("--");
  if (args.length && !customURL) throw new Error("Only --base-url <url> is accepted. Never pass the API key as an argument.");
  if (!process.stdin.isTTY || !process.stderr.isTTY) {
    throw new Error(`Get a Key at ${TOKEN_URL} and run this command yourself in a local interactive terminal. Do not pipe or pass the Key as an argument.`);
  }
  let baseUrl = DEFAULT_BASE_URL;
  if (customURL) baseUrl = normalizeBaseUrl(args[1]);
  else {
    try {
      baseUrl = readMediaConfig()?.baseUrl ?? DEFAULT_BASE_URL;
    } catch {
      // Allow the setup command to replace an invalid saved configuration.
    }
  }

  const output = new Writable({
    write(chunk, encoding, callback) {
      callback();
    },
  });
  const terminal = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  const abort = new AbortController();
  terminal.on("SIGINT", () => abort.abort());
  terminal.on("close", () => abort.abort());
  try {
    process.stderr.write(`获取 API Key / Get a Key: ${TOKEN_URL}\nCUMOB API Key（隐藏输入 / hidden）: `);
    let apiKey;
    try {
      apiKey = await terminal.question("", { signal: abort.signal });
    } finally {
      process.stderr.write("\n");
    }
    const file = saveMediaConfig({ apiKey, baseUrl });
    console.log(`Saved CUMOB media configuration to ${file}. Client settings were not changed.`);
  } catch (error) {
    if (abort.signal.aborted) throw new Error("Setup canceled; no credentials saved.");
    throw error;
  } finally {
    terminal.close();
  }
}

main().catch((error) => {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
});
