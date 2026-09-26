import { createPublicKey, verify } from "node:crypto";
import type { PlanId } from "@reflex/core";

export interface LicenseClaims {
  sub: string;
  email: string;
  plan: PlanId;
  deviceId: string;
  iat: number;
  exp: number;
  iss: string;
}

function b64urlDecode(s: string): Buffer {
  return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

/** Verify an Ed25519-signed license token (`payload.signature`, base64url). Works offline. */
export function verifyLicense(token: string, publicKeyPem: string, now = Date.now()): LicenseClaims | null {
  const [p, sig] = token.split(".");
  if (!p || !sig) return null;
  try {
    const key = createPublicKey(publicKeyPem);
    const ok = verify(null, Buffer.from(p), key, b64urlDecode(sig));
    if (!ok) return null;
    const claims = JSON.parse(b64urlDecode(p).toString("utf8")) as LicenseClaims;
    if (claims.iss !== "reflex.waspid.com" || !["free", "pro"].includes(claims.plan)) return null;
    if (claims.exp * 1000 < now) return null;
    return claims;
  } catch {
    return null;
  }
}

