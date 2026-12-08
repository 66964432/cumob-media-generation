import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

export const DEFAULT_BASE_URL = "https://api.cumob.com/v1";
export const TOKEN_URL = "https://api.cumob.com/token";
export const SETUP_REQUIRED = "CUMOB_MEDIA_SETUP_REQUIRED";
export const mediaConfigPath = () => path.join(os.homedir(), ".config", "cumob-media-generation", "config.json");

export function env(name, values = process.env) {
  if (values[name] !== undefined) return values[name];
  const wanted = name.toLowerCase();
  return Object.entries(values).find(([key]) => key.toLowerCase() === wanted)?.[1];
}

export function setupCommand(file = fileURLToPath(new URL("./configure.mjs", import.meta.url))) {
  if (process.platform === "win32") return `node '${file.replaceAll("'", "''")}'`;
  return `node '${file.replaceAll("'", "'\\''")}'`;
}

export class MediaSetupError extends Error {
  constructor(reason = "No CUMOB media API key found.") {
    super(`${SETUP_REQUIRED}: ${reason}\nGet a Key at ${TOKEN_URL}. In your local terminal run:\n${setupCommand()}\nEnter the Key only at the hidden terminal prompt, never in chat.`);
    this.code = SETUP_REQUIRED;
  }
}

export function authFailureMessage() {
  return `HTTP 401: CUMOB rejected the API key. Check the configured key (including CUMOB_API_KEY if set) or replace it using ${setupCommand()}. Get a Key at ${TOKEN_URL}. Do not paste it into chat.`;
}

export function normalizeBaseUrl(value) {
  try {
    if (typeof value !== "string" || /[?#\\\s]/.test(value.trim())) throw new Error();
    const url = new URL(value.trim());
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.username || url.password || !(url.protocol === "https:" || (loopback && url.protocol === "http:"))) {
      throw new Error();
    }
    return url.origin + (url.pathname.replace(/\/+$/, "") || "/v1");
  } catch {
    throw new Error("API base URL must use HTTPS (HTTP only for loopback) and contain no credentials, query, or fragment");
  }
}

export function normalizeApiKey(value) {
  const key = typeof value === "string" ? value.trim() : "";
  if (!/^[\x21-\x7e]+$/.test(key)) throw new Error("Set a valid CUMOB API key");
  return key;
}

export function isCumobBaseUrl(value) {
  try {
    const { origin } = new URL(normalizeBaseUrl(value));
    return ["https://api.cumob.com", "https://api.cumob.cn"].includes(origin);
  } catch {
    return false;
  }
}

export function readMediaConfig() {
  const file = mediaConfigPath();
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw new Error(`Cannot open media configuration at ${file}; check file access`);
  }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || (process.platform !== "win32" && (stat.mode & 0o077))) {
      throw new Error(`Media configuration at ${file} must be a private file (chmod 600), or rerun scripts/configure.mjs`);
    }
    let config;
    try {
      config = JSON.parse(fs.readFileSync(fd, "utf8"));
    } catch {
      throw new Error(`Cannot read media configuration at ${file}; rerun scripts/configure.mjs`);
    }
    return {
      apiKey: normalizeApiKey(config?.apiKey),
      baseUrl: normalizeBaseUrl(config?.baseUrl ?? DEFAULT_BASE_URL),
    };
  } finally {
    fs.closeSync(fd);
  }
}

export function saveMediaConfig({ apiKey, baseUrl }) {
  const config = { apiKey: normalizeApiKey(apiKey), baseUrl: normalizeBaseUrl(baseUrl) };
  const file = mediaConfigPath();
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = path.join(path.dirname(file), `.config-${randomUUID()}.tmp`);
  let fd;
  try {
    fd = fs.openSync(temp, "wx", 0o600);
    fs.writeFileSync(fd, JSON.stringify(config, null, 2) + "\n");
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(temp, file);
  } catch (error) {
    if (fd !== undefined) fs.closeSync(fd);
    if (error.code !== "EEXIST") fs.rmSync(temp, { force: true });
    throw error;
  }
  return file;
}
