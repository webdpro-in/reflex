import { createHash, createHmac, generateKeyPairSync, randomBytes, scryptSync, sign, verify, timingSafeEqual, createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

export function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/** scrypt password hash: scrypt$N$r$p$salt$hash */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const N = 16384;
  const hash = scryptSync(password, salt, 64, { N, r: 8, p: 1 });
  return `scrypt$${N}$8$1$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, salt, hash] = parts;
  const expected = Buffer.from(hash, "base64");
  const got = scryptSync(password, Buffer.from(salt, "base64"), expected.length, { N: Number(n), r: Number(r), p: Number(p) });
  return got.length === expected.length && timingSafeEqual(got, expected);
}

export interface LicenseKeys {
  privateKey: KeyObject;
  publicKeyPem: string;
}

/** Ed25519 key pair for signing license tokens; generated once and kept in the data dir. */
export function loadKeys(dataDir: string): LicenseKeys {
  mkdirSync(dataDir, { recursive: true });
  const privPath = join(dataDir, "license-ed25519.pem");
  const pubPath = join(dataDir, "license-ed25519.pub.pem");
  if (!existsSync(privPath)) {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    writeFileSync(privPath, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
    writeFileSync(pubPath, publicKey.export({ type: "spki", format: "pem" }));
  }
  const privateKey = createPrivateKey(readFileSync(privPath));
  const publicKeyPem = createPublicKey(privateKey).export({ type: "spki", format: "pem" }).toString();
  return { privateKey, publicKeyPem };
}

export interface LicenseClaims {
  sub: string;
  email: string;
  plan: "free" | "pro";
  deviceId: string;
  iat: number;
  exp: number;
  iss: "reflex.waspid.com";
}

/** License token: base64url(JSON claims) + "." + base64url(Ed25519 signature). */
export function signLicense(keys: LicenseKeys, claims: LicenseClaims): string {
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const sig = sign(null, Buffer.from(payload), keys.privateKey).toString("base64url");
  return `${payload}.${sig}`;
}

/**
 * Verify a license token's Ed25519 signature. Expired tokens are accepted for renewal
 * within `graceS` seconds after expiry (the device must still be linked).
 */
export function verifyLicenseToken(keys: LicenseKeys, token: string, graceS = 60 * 86_400): LicenseClaims | null {
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  try {
    const ok = verify(null, Buffer.from(payload), createPublicKey(keys.publicKeyPem), Buffer.from(sig, "base64url"));
    if (!ok) return null;
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as LicenseClaims;
    if (claims.iss !== "reflex.waspid.com") return null;
    if (claims.exp + graceS < Date.now() / 1000) return null;
    return claims;
  } catch {
    return null;
  }
}

/** Short human code for device linking: XXXX-XXXX from an unambiguous alphabet. */
export function userCode(): string {
  const alphabet = "BCDFGHJKLMNPQRSTVWXZ23456789";
  const b = randomBytes(8);
  let s = "";
  for (let i = 0; i < 8; i++) s += alphabet[b[i] % alphabet.length];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

/** Fixed-window rate limiter (per key). */
export class RateLimiter {
  private hits = new Map<string, { n: number; reset: number }>();
  private readonly limit: number;
  private readonly windowMs: number;

  constructor(limit: number, windowMs: number) {
    this.limit = limit;
    this.windowMs = windowMs;
  }

  allow(key: string): boolean {
    const now = Date.now();
    const h = this.hits.get(key);
    if (!h || now > h.reset) {
      this.hits.set(key, { n: 1, reset: now + this.windowMs });
      return true;
    }
    h.n++;
    return h.n <= this.limit;
  }
}

/** Verify a Stripe webhook signature (t=…,v1=… HMAC-SHA256 over "t.payload"). */
export function verifyStripeSignature(payload: string, header: string, secret: string, toleranceS = 300): boolean {
  const parts = Object.fromEntries(header.split(",").map((kv) => kv.split("=") as [string, string]));
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > toleranceS || !parts.v1) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex"), "hex");
  const got = Buffer.from(parts.v1, "hex");
  return expected.length === got.length && timingSafeEqual(expected, got);
}
