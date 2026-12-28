import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Credentials } from "google-auth-library";

/**
 * Saves each device's Google tokens in <DATA_DIR>/tokens.json, so you stay
 * signed in across server restarts. DATA_DIR defaults to server/data
 * (gitignored); in production point it at a persistent disk.
 *
 * If TOKEN_ENCRYPTION_KEY is set (32 bytes as 64 hex chars or base64), the file
 * is encrypted with AES-256-GCM. An existing plaintext file is still read and
 * gets encrypted on the next write.
 */
export interface StoredAuth {
  tokens: Credentials;
  email?: string;
}

const DEFAULT_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../data");
const DATA_DIR = process.env.DATA_DIR ? resolve(process.env.DATA_DIR) : DEFAULT_DIR;
const FILE = join(DATA_DIR, "tokens.json");

const KEY = parseKey(process.env.TOKEN_ENCRYPTION_KEY);

function parseKey(raw: string | undefined): Buffer | null {
  if (!raw) return null;
  const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new Error("TOKEN_ENCRYPTION_KEY must be 32 bytes: 64 hex chars or base64 (try: openssl rand -hex 32)");
  }
  return key;
}

interface Encrypted {
  v: 1;
  alg: "aes-256-gcm";
  iv: string;
  tag: string;
  data: string;
}

function isEncrypted(x: unknown): x is Encrypted {
  return typeof x === "object" && x !== null && (x as Encrypted).alg === "aes-256-gcm" && typeof (x as Encrypted).data === "string";
}

function encrypt(plain: string, key: Buffer): Encrypted {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return { v: 1, alg: "aes-256-gcm", iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") };
}

function decrypt(env: Encrypted, key: Buffer): string {
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(env.iv, "base64"));
  decipher.setAuthTag(Buffer.from(env.tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(env.data, "base64")), decipher.final()]).toString("utf8");
}

function load(): Record<string, StoredAuth> {
  let raw: string;
  try {
    raw = readFileSync(FILE, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw err;
  }
  // Throw (rather than return {}) on bad data, so the next save can't wipe everyone's sign-ins.
  const parsed: unknown = JSON.parse(raw);
  if (!isEncrypted(parsed)) return parsed as Record<string, StoredAuth>;
  if (!KEY) throw new Error(`${FILE} is encrypted but TOKEN_ENCRYPTION_KEY is not set`);
  try {
    return JSON.parse(decrypt(parsed, KEY));
  } catch {
    throw new Error(`Could not decrypt ${FILE}: wrong TOKEN_ENCRYPTION_KEY?`);
  }
}

/** Write to a temp file then rename, so a crash mid-write never leaves a half-written file. */
function save(all: Record<string, StoredAuth>) {
  mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  const json = JSON.stringify(all, null, 2);
  const contents = KEY ? JSON.stringify(encrypt(json, KEY)) : json;
  const tmp = `${FILE}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    writeFileSync(tmp, contents, { mode: 0o600 });
    renameSync(tmp, FILE);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

export const tokenStore = {
  get(deviceId: string): StoredAuth | undefined {
    return load()[deviceId];
  },
  set(deviceId: string, auth: StoredAuth) {
    const all = load();
    all[deviceId] = auth;
    save(all);
  },
  /** Google only sends a refresh_token the first time, so merge instead of replacing. */
  mergeTokens(deviceId: string, tokens: Credentials) {
    const all = load();
    if (!all[deviceId]) return;
    all[deviceId].tokens = { ...all[deviceId].tokens, ...tokens };
    save(all);
  },
  delete(deviceId: string) {
    const all = load();
    delete all[deviceId];
    save(all);
  },
};
