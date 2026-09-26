import { createServer, type IncomingMessage, type ServerResponse, type Server } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import type { DatabaseSync } from "node:sqlite";
import { openDb, type Device, type DeviceCode, type User } from "./db.ts";
import { RateLimiter, hashPassword, loadKeys, randomToken, verifyLicenseToken, sha256, signLicense, userCode, verifyPassword, verifyStripeSignature, type LicenseKeys } from "./security.ts";
import { renderMarkdown } from "./markdown.ts";
import * as V from "./views.ts";

const here = dirname(fileURLToPath(import.meta.url));
const REPO = join(here, "..", "..", "..");

export interface PortalConfig {
  port: number;
  host: string;
  baseUrl: string;
  dataDir: string;
  docsDir: string;
  releasesDir: string;
  releasesUrl: string;
  version: string;
  devBilling: boolean;
  stripe?: { secretKey: string; priceId: string; webhookSecret: string };
  priceLabel: string;
  licenseDays: number;
}

export function configFromEnv(): PortalConfig {
  const port = Number(process.env.PORT ?? 8787);
  const stripe = process.env.STRIPE_SECRET_KEY && process.env.STRIPE_PRICE_PRO && process.env.STRIPE_WEBHOOK_SECRET
    ? { secretKey: process.env.STRIPE_SECRET_KEY, priceId: process.env.STRIPE_PRICE_PRO, webhookSecret: process.env.STRIPE_WEBHOOK_SECRET }
    : undefined;
  return {
    port,
    host: process.env.HOST ?? "127.0.0.1",
    baseUrl: (process.env.BASE_URL ?? `http://localhost:${port}`).replace(/\/$/, ""),
    dataDir: process.env.DATA_DIR ?? join(here, "..", "data"),
    docsDir: process.env.DOCS_DIR ?? join(REPO, "docs"),
    releasesDir: process.env.RELEASES_DIR ?? join(REPO, "apps", "desktop", "release"),
    releasesUrl: process.env.RELEASES_URL ?? "https://github.com/waspid/reflex/releases/latest",
    version: process.env.REFLEX_VERSION ?? "1.0.0",
    devBilling: process.env.PORTAL_DEV === "1" || (!stripe && !process.env.BASE_URL?.startsWith("https://")),
    stripe,
    priceLabel: process.env.PRO_PRICE_LABEL ?? "Upgrade in your account",
    licenseDays: Number(process.env.LICENSE_DAYS ?? 14),
  };
}

interface Req {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: IncomingMessage["headers"];
  cookies: Record<string, string>;
  ip: string;
  raw: string;
  form: URLSearchParams;
  json: Record<string, unknown>;
  user: User | null;
  session: { token_hash: string; csrf: string } | null;
}

type Handler = (req: Req, res: ServerResponse) => Promise<void> | void;

const MIME: Record<string, string> = { ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".js": "text/javascript" };
const SESSION_DAYS = 30;

function parseCookies(h: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (h ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

async function readBody(req: IncomingMessage, limit = 256 * 1024): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new Error("body too large");
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function createPortal(cfg: PortalConfig): { server: Server; db: DatabaseSync; keys: LicenseKeys; close: () => Promise<void> } {
  const db = openDb(join(cfg.dataDir, "portal.sqlite"));
  const keys = loadKeys(cfg.dataDir);
  const secure = cfg.baseUrl.startsWith("https://");
  const loginLimiter = new RateLimiter(10, 15 * 60_000);
  const apiLimiter = new RateLimiter(120, 60_000);
  const routes: { method: string; pattern: RegExp; handler: (req: Req, res: ServerResponse, m: RegExpMatchArray) => Promise<void> | void }[] = [];
  const route = (method: string, path: string | RegExp, handler: (req: Req, res: ServerResponse, m: RegExpMatchArray) => Promise<void> | void) =>
    routes.push({ method, pattern: typeof path === "string" ? new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) : path, handler });

  // ───────────── helpers ─────────────
  const headers = (res: ServerResponse) => {
    res.setHeader("Content-Security-Policy", "default-src 'self'; style-src 'self'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("X-Frame-Options", "DENY");
    if (secure) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  };
  const html = (res: ServerResponse, status: number, body: string) => {
    res.writeHead(status, { "content-type": "text/html; charset=utf-8" });
    res.end(body);
  };
  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  };
  const redirect = (res: ServerResponse, to: string) => {
    res.writeHead(303, { location: to });
    res.end();
  };
  const ctx = (req: Req, title: string) => ({ title, user: req.user ? { email: req.user.email, plan: req.user.plan } : null, csrf: req.session?.csrf ?? req.cookies.pre_csrf ?? "", path: req.path });
  const page = (req: Req, res: ServerResponse, title: string, body: string, status = 200) => html(res, status, V.layout(ctx(req, title), body));
  const safeNext = (n: string | null | undefined) => (n && /^\/[a-zA-Z0-9/_?=&.-]*$/.test(n) && !n.startsWith("//") ? n : "/account");
  const setCookie = (res: ServerResponse, name: string, value: string, maxAgeS: number) => {
    const prev = res.getHeader("set-cookie");
    const c = `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeS}${secure ? "; Secure" : ""}`;
    res.setHeader("set-cookie", prev ? [...(Array.isArray(prev) ? prev : [String(prev)]), c] : [c]);
  };
  const ensurePreCsrf = (req: Req, res: ServerResponse): string => {
    let t = req.cookies.pre_csrf;
    if (!t) {
      t = randomToken(18);
      setCookie(res, "pre_csrf", t, 3600);
      req.cookies.pre_csrf = t;
    }
    return t;
  };
  const checkCsrf = (req: Req): boolean => {
    const sent = req.form.get("csrf") ?? "";
    const expected = req.session?.csrf ?? req.cookies.pre_csrf ?? "";
    return !!sent && sent === expected;
  };
  const startSession = (res: ServerResponse, userId: string) => {
    const token = randomToken(32);
    db.prepare("INSERT INTO sessions (token_hash, user_id, csrf, expires_at) VALUES (?, ?, ?, ?)").run(sha256(token), userId, randomToken(18), Date.now() + SESSION_DAYS * 86_400_000);
    setCookie(res, "sid", token, SESSION_DAYS * 86_400);
  };
  const issueLicense = (user: User, deviceId: string) =>
    signLicense(keys, { sub: user.id, email: user.email, plan: user.plan, deviceId, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + cfg.licenseDays * 86_400, iss: "reflex.waspid.com" });

  const releases = (): V.ReleaseFile[] => {
    if (!existsSync(cfg.releasesDir)) return [];
    const out: V.ReleaseFile[] = [];
    for (const name of readdirSync(cfg.releasesDir)) {
      const ext = extname(name).toLowerCase();
      const platform = ext === ".dmg" || (ext === ".zip" && /mac/i.test(name)) ? "macos" : ext === ".exe" || ext === ".msi" || ext === ".msix" ? "windows" : ext === ".appimage" || ext === ".deb" || ext === ".rpm" ? "linux" : null;
      if (!platform) continue;
      const p = join(cfg.releasesDir, name);
      const buf = readFileSync(p);
      out.push({
        name,
        size: statSync(p).size,
        sha256: createHash("sha256").update(buf).digest("hex"),
        platform,
        arch: /arm64/i.test(name) ? "Apple Silicon / ARM64" : /x64|amd64|x86_64/i.test(name) ? "x64" : platform === "macos" ? "Universal" : "x64",
        href: `/downloads/${encodeURIComponent(name)}`,
      });
    }
    return out;
  };
  let releaseCache: { at: number; files: V.ReleaseFile[] } | null = null;
  const releaseList = () => {
    if (!releaseCache || Date.now() - releaseCache.at > 60_000) releaseCache = { at: Date.now(), files: releases() };
    return releaseCache.files;
  };

  const DOCS: { slug: string; file: string; title: string; summary: string }[] = [
    { slug: "getting-started", file: "GETTING_STARTED.md", title: "Getting started", summary: "Install Reflex, grant permissions, try the Practice Desk, and learn the shortcuts." },
    { slug: "testing", file: "TESTING.md", title: "Testing Reflex locally", summary: "Run the self-test, the demo, the benchmarks and the unit tests." },
    { slug: "spec", file: "WASPID_Reflex_Master_Project_Document_v4.md", title: "Master Project Document v4", summary: "The complete product and engineering specification." },
    { slug: "architecture", file: "ARCHITECTURE.md", title: "Architecture", summary: "How the runtime, permission kernel, backends and models fit together." },
  ];

  // ───────────── pages ─────────────
  route("GET", "/", (req, res) => page(req, res, "Local-first AI worker", V.home()));
  route("GET", "/pricing", (req, res) => page(req, res, "Pricing", V.pricing(ctx(req, "Pricing"), cfg.priceLabel)));
  route("GET", "/download", (req, res) => {
    const ua = String(req.headers["user-agent"] ?? "");
    const detected = /Mac OS X|Macintosh/.test(ua) ? "macos" : /Windows/.test(ua) ? "windows" : /Linux|X11/.test(ua) ? "linux" : "";
    page(req, res, "Download", V.download(releaseList(), detected, cfg.version, cfg.releasesUrl));
  });
  route("GET", /^\/downloads\/([^/]+)$/, (req, res, m) => {
    const name = basename(decodeURIComponent(m[1]));
    const file = releaseList().find((f) => f.name === name);
    if (!file) return page(req, res, "Not found", V.message("Not found", "That file isn't available."), 404);
    const p = join(cfg.releasesDir, name);
    res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(file.size), "content-disposition": `attachment; filename="${name}"`, "x-checksum-sha256": file.sha256 });
    createReadStream(p).pipe(res);
  });
  // Auto-update feed for electron-updater (latest*.yml, blockmaps, zips, installers).
  route("GET", /^\/updates\/([^/]+)$/, (req, res, m) => {
    const name = basename(decodeURIComponent(m[1]));
    if (!/\.(ya?ml|blockmap|zip|dmg|exe|appimage|deb)$/i.test(name)) return page(req, res, "Not found", V.message("Not found", "."), 404);
    const p = join(cfg.releasesDir, name);
    if (!existsSync(p)) return page(req, res, "Not found", V.message("Not found", "."), 404);
    res.writeHead(200, { "content-type": /\.ya?ml$/i.test(name) ? "text/yaml; charset=utf-8" : "application/octet-stream", "content-length": String(statSync(p).size), "cache-control": /\.ya?ml$/i.test(name) ? "no-cache" : "public, max-age=86400" });
    createReadStream(p).pipe(res);
  });
  route("GET", "/docs", (req, res) => page(req, res, "Docs", V.docsIndex(DOCS.filter((d) => existsSync(join(cfg.docsDir, d.file))))));
  route("GET", /^\/docs\/([a-z0-9-]+)$/, (req, res, m) => {
    const d = DOCS.find((x) => x.slug === m[1]);
    if (!d || !existsSync(join(cfg.docsDir, d.file))) return page(req, res, "Not found", V.message("Not found", "That page doesn't exist."), 404);
    const r = renderMarkdown(readFileSync(join(cfg.docsDir, d.file), "utf8"));
    page(req, res, r.title || d.title, V.docPage(r.html, r.toc));
  });
  route("GET", "/changelog", (req, res) => {
    const p = join(cfg.docsDir, "CHANGELOG.md");
    const r = existsSync(p) ? renderMarkdown(readFileSync(p, "utf8")) : { html: "<p>No releases yet.</p>", toc: [], title: "Changelog" };
    page(req, res, "Changelog", V.docPage(r.html, r.toc));
  });
  route("GET", "/privacy", (req, res) => page(req, res, "Privacy", V.privacy()));
  route("GET", "/live", (req, res) => {
    ensurePreCsrf(req, res);
    page(req, res, "Reflex Live", V.live(ctx(req, "Reflex Live"), req.query.get("joined") === "1"));
  });
  route("POST", "/live", (req, res) => {
    if (!checkCsrf(req)) return page(req, res, "Error", V.message("Session expired", "Please try again."), 400);
    const email = (req.form.get("email") ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return page(req, res, "Reflex Live", V.message("Check the email", "That email address doesn't look right."), 400);
    db.prepare("INSERT OR IGNORE INTO waitlist (email, created_at) VALUES (?, ?)").run(email, Date.now());
    redirect(res, req.user ? "/account" : "/live?joined=1");
  });

  // ───────────── auth ─────────────
  route("GET", "/signup", (req, res) => page(req, res, "Create account", V.authForm("signup", ensurePreCsrf(req, res), safeNext(req.query.get("next")))));
  route("GET", "/login", (req, res) => page(req, res, "Sign in", V.authForm("login", ensurePreCsrf(req, res), safeNext(req.query.get("next")))));
  route("POST", "/signup", (req, res) => {
    const next = safeNext(req.form.get("next"));
    if (!checkCsrf(req)) return page(req, res, "Create account", V.authForm("signup", ensurePreCsrf(req, res), next, "Your session expired. Try again."), 400);
    if (!loginLimiter.allow(`signup:${req.ip}`)) return page(req, res, "Create account", V.authForm("signup", ensurePreCsrf(req, res), next, "Too many attempts. Try again later."), 429);
    const email = (req.form.get("email") ?? "").trim().toLowerCase();
    const password = req.form.get("password") ?? "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return page(req, res, "Create account", V.authForm("signup", ensurePreCsrf(req, res), next, "Enter a valid email."), 400);
    if (password.length < 10) return page(req, res, "Create account", V.authForm("signup", ensurePreCsrf(req, res), next, "Use at least 10 characters for your password."), 400);
    if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(email)) return page(req, res, "Create account", V.authForm("signup", ensurePreCsrf(req, res), next, "An account with that email already exists. Sign in instead."), 409);
    const id = randomUUID();
    db.prepare("INSERT INTO users (id, email, password_hash, plan, created_at) VALUES (?, ?, ?, 'free', ?)").run(id, email, hashPassword(password), Date.now());
    startSession(res, id);
    redirect(res, next);
  });
  route("POST", "/login", (req, res) => {
    const next = safeNext(req.form.get("next"));
    if (!checkCsrf(req)) return page(req, res, "Sign in", V.authForm("login", ensurePreCsrf(req, res), next, "Your session expired. Try again."), 400);
    if (!loginLimiter.allow(`login:${req.ip}`)) return page(req, res, "Sign in", V.authForm("login", ensurePreCsrf(req, res), next, "Too many attempts. Try again in 15 minutes."), 429);
    const email = (req.form.get("email") ?? "").trim().toLowerCase();
    const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email) as User | undefined;
    if (!user || !verifyPassword(req.form.get("password") ?? "", user.password_hash)) return page(req, res, "Sign in", V.authForm("login", ensurePreCsrf(req, res), next, "Email or password is incorrect."), 401);
    startSession(res, user.id);
    redirect(res, next);
  });
  route("POST", "/logout", (req, res) => {
    if (req.session && checkCsrf(req)) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(req.session.token_hash);
    setCookie(res, "sid", "", 0);
    redirect(res, "/");
  });

  const requireUser = (req: Req, res: ServerResponse): boolean => {
    if (req.user) return true;
    redirect(res, `/login?next=${encodeURIComponent(req.path + (req.query.toString() ? `?${req.query}` : ""))}`);
    return false;
  };

  route("GET", "/account", (req, res) => {
    if (!requireUser(req, res)) return;
    const devices = db.prepare("SELECT id, name, platform, last_seen, revoked FROM devices WHERE user_id = ? ORDER BY last_seen DESC").all(req.user!.id) as { id: string; name: string; platform: string; last_seen: number; revoked: number }[];
    const waitlisted = !!db.prepare("SELECT 1 FROM waitlist WHERE email = ?").get(req.user!.email);
    page(req, res, "Account", V.account(ctx(req, "Account"), devices, cfg.stripe ? "stripe" : cfg.devBilling ? "dev" : "off", waitlisted));
  });
  route("POST", /^\/account\/devices\/([a-z0-9-]+)\/revoke$/, (req, res, m) => {
    if (!requireUser(req, res)) return;
    if (!checkCsrf(req)) return page(req, res, "Error", V.message("Session expired", "Please try again."), 400);
    db.prepare("UPDATE devices SET revoked = 1 WHERE id = ? AND user_id = ?").run(m[1], req.user!.id);
    redirect(res, "/account");
  });

  // ───────────── device linking (desktop app) ─────────────
  route("POST", "/api/device/start", (req, res) => {
    if (!apiLimiter.allow(`dev:${req.ip}`)) return json(res, 429, { error: "Too many requests" });
    const deviceId = String(req.json.deviceId ?? "");
    if (!/^[0-9a-f-]{36}$/.test(deviceId)) return json(res, 400, { error: "invalid deviceId" });
    const deviceCode = randomToken(32);
    let code = userCode();
    while (db.prepare("SELECT 1 FROM device_codes WHERE user_code = ?").get(code)) code = userCode();
    db.prepare("DELETE FROM device_codes WHERE expires_at < ?").run(Date.now() - 3600_000);
    db.prepare("INSERT INTO device_codes (device_code_hash, user_code, device_id, device_name, platform, status, expires_at, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)").run(
      sha256(deviceCode),
      code,
      deviceId,
      String(req.json.deviceName ?? "Computer").slice(0, 60),
      ["macos", "windows", "linux"].includes(String(req.json.platform)) ? String(req.json.platform) : "unknown",
      Date.now() + 10 * 60_000,
      Date.now(),
    );
    json(res, 200, { deviceCode, userCode: code, verifyUrl: `${cfg.baseUrl}/link`, interval: 3, expiresIn: 600 });
  });
  route("POST", "/api/device/poll", (req, res) => {
    if (!apiLimiter.allow(`poll:${req.ip}`)) return json(res, 429, { error: "Too many requests" });
    const row = db.prepare("SELECT * FROM device_codes WHERE device_code_hash = ?").get(sha256(String(req.json.deviceCode ?? ""))) as DeviceCode | undefined;
    if (!row || row.expires_at < Date.now()) return json(res, 410, { error: "expired" });
    if (row.status === "pending") return json(res, 200, { status: "pending" });
    if (row.status === "denied") return json(res, 200, { status: "denied" });
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(row.user_id) as User | undefined;
    if (!user) return json(res, 410, { error: "expired" });
    db.prepare("DELETE FROM device_codes WHERE device_code_hash = ?").run(row.device_code_hash);
    json(res, 200, { status: "approved", token: issueLicense(user, row.device_id) });
  });
  route("GET", "/link", (req, res) => {
    if (!requireUser(req, res)) return;
    const code = (req.query.get("code") ?? "").toUpperCase().trim();
    if (!code) return page(req, res, "Link a device", V.linkPage(ctx(req, "Link"), "", null));
    const row = db.prepare("SELECT * FROM device_codes WHERE user_code = ? AND status = 'pending' AND expires_at > ?").get(code, Date.now()) as DeviceCode | undefined;
    if (!row) return page(req, res, "Link a device", V.linkPage(ctx(req, "Link"), code, null, "That code is invalid or expired. Start again from Reflex."), 404);
    page(req, res, "Link a device", V.linkPage(ctx(req, "Link"), code, { name: row.device_name, platform: row.platform }));
  });
  route("POST", "/link", (req, res) => {
    if (!requireUser(req, res)) return;
    if (!checkCsrf(req)) return page(req, res, "Error", V.message("Session expired", "Please try again."), 400);
    const code = (req.form.get("code") ?? "").toUpperCase().trim();
    const row = db.prepare("SELECT * FROM device_codes WHERE user_code = ? AND status = 'pending' AND expires_at > ?").get(code, Date.now()) as DeviceCode | undefined;
    if (!row) return page(req, res, "Link a device", V.message("Code expired", "Start linking again from Reflex."), 404);
    if (req.form.get("decision") !== "approve") {
      db.prepare("UPDATE device_codes SET status = 'denied' WHERE device_code_hash = ?").run(row.device_code_hash);
      return page(req, res, "Link a device", V.message("Cancelled", "The device was not linked."));
    }
    db.prepare("UPDATE device_codes SET status = 'approved', user_id = ? WHERE device_code_hash = ?").run(req.user!.id, row.device_code_hash);
    db.prepare(
      "INSERT INTO devices (id, user_id, device_id, name, platform, created_at, last_seen, revoked) VALUES (?, ?, ?, ?, ?, ?, ?, 0) ON CONFLICT(user_id, device_id) DO UPDATE SET name = excluded.name, last_seen = excluded.last_seen, revoked = 0",
    ).run(randomUUID(), req.user!.id, row.device_id, row.device_name, row.platform, Date.now(), Date.now());
    page(req, res, "Device linked", V.message("Device linked", "You can close this tab. Reflex will update in a few seconds.", { href: "/account", label: "Go to your account" }));
  });

  // ───────────── licenses ─────────────
  route("GET", "/api/license/public-key", (_req, res) => json(res, 200, { publicKey: keys.publicKeyPem, alg: "Ed25519" }));
  route("POST", "/api/license/refresh", (req, res) => {
    if (!apiLimiter.allow(`refresh:${req.ip}`)) return json(res, 429, { error: "Too many requests" });
    const token = String(req.json.token ?? "");
    const claims = verifyLicenseToken(keys, token);
    const deviceId = String(req.json.deviceId ?? "");
    if (!claims || claims.deviceId !== deviceId) return json(res, 401, { error: "invalid license" });
    // Renew only for devices that are still linked and not revoked; the plan is read fresh.
    const device = db.prepare("SELECT * FROM devices WHERE user_id = ? AND device_id = ?").get(claims.sub, deviceId) as Device | undefined;
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(claims.sub) as User | undefined;
    if (!device || device.revoked || !user) return json(res, 403, { error: "This device is no longer linked." });
    db.prepare("UPDATE devices SET last_seen = ? WHERE id = ?").run(Date.now(), device.id);
    json(res, 200, { token: issueLicense(user, deviceId) });
  });

  // ───────────── billing ─────────────
  route("POST", "/billing/checkout", async (req, res) => {
    if (!requireUser(req, res)) return;
    if (!checkCsrf(req)) return page(req, res, "Error", V.message("Session expired", "Please try again."), 400);
    if (cfg.stripe) {
      const body = new URLSearchParams({
        mode: "subscription",
        "line_items[0][price]": cfg.stripe.priceId,
        "line_items[0][quantity]": "1",
        success_url: `${cfg.baseUrl}/account?upgraded=1`,
        cancel_url: `${cfg.baseUrl}/pricing`,
        client_reference_id: req.user!.id,
        customer_email: req.user!.email,
      });
      const r = await fetch("https://api.stripe.com/v1/checkout/sessions", { method: "POST", headers: { authorization: `Bearer ${cfg.stripe.secretKey}`, "content-type": "application/x-www-form-urlencoded" }, body });
      const s = (await r.json()) as { url?: string; error?: { message: string } };
      if (!r.ok || !s.url) return page(req, res, "Upgrade", V.message("Checkout unavailable", s.error?.message ?? "Please try again later."), 502);
      return redirect(res, s.url);
    }
    if (cfg.devBilling) {
      db.prepare("UPDATE users SET plan = 'pro' WHERE id = ?").run(req.user!.id);
      return redirect(res, "/account?upgraded=1");
    }
    page(req, res, "Upgrade", V.message("Upgrades unavailable", "Billing isn't configured on this server."), 503);
  });
  route("POST", "/api/billing/webhook", (req, res) => {
    if (!cfg.stripe) return json(res, 404, { error: "not configured" });
    if (!verifyStripeSignature(req.raw, String(req.headers["stripe-signature"] ?? ""), cfg.stripe.webhookSecret)) return json(res, 400, { error: "bad signature" });
    const ev = JSON.parse(req.raw) as { type: string; data: { object: { client_reference_id?: string; customer?: string } } };
    const o = ev.data.object;
    if (ev.type === "checkout.session.completed" && o.client_reference_id) {
      db.prepare("UPDATE users SET plan = 'pro', stripe_customer = ? WHERE id = ?").run(o.customer ?? null, o.client_reference_id);
    } else if (ev.type === "customer.subscription.deleted" && o.customer) {
      db.prepare("UPDATE users SET plan = 'free' WHERE stripe_customer = ?").run(o.customer);
    }
    json(res, 200, { received: true });
  });

  route("GET", "/api/health", (_req, res) => json(res, 200, { ok: true, version: cfg.version }));

  // ───────────── static ─────────────
  const publicDir = join(here, "..", "public");
  route("GET", /^\/assets\/([a-z0-9._-]+)$/, (req, res, m) => {
    const p = normalize(join(publicDir, m[1]));
    if (!p.startsWith(publicDir) || !existsSync(p)) return page(req, res, "Not found", V.message("Not found", "."), 404);
    res.writeHead(200, { "content-type": MIME[extname(p)] ?? "application/octet-stream", "cache-control": "public, max-age=3600" });
    createReadStream(p).pipe(res);
  });

  // ───────────── dispatcher ─────────────
  const server = createServer(async (ireq, res) => {
    headers(res);
    try {
      const url = new URL(ireq.url ?? "/", cfg.baseUrl);
      const cookies = parseCookies(ireq.headers.cookie);
      const method = (ireq.method ?? "GET").toUpperCase();
      const raw = method === "POST" ? await readBody(ireq) : "";
      const ctype = String(ireq.headers["content-type"] ?? "");
      let session: Req["session"] = null;
      let user: User | null = null;
      if (cookies.sid) {
        const s = db.prepare("SELECT token_hash, user_id, csrf, expires_at FROM sessions WHERE token_hash = ?").get(sha256(cookies.sid)) as { token_hash: string; user_id: string; csrf: string; expires_at: number } | undefined;
        if (s && s.expires_at > Date.now()) {
          session = { token_hash: s.token_hash, csrf: s.csrf };
          user = (db.prepare("SELECT * FROM users WHERE id = ?").get(s.user_id) as User | undefined) ?? null;
        }
      }
      let jsonBody: Record<string, unknown> = {};
      if (raw && ctype.includes("application/json")) {
        try {
          jsonBody = JSON.parse(raw);
        } catch {
          return json(res, 400, { error: "invalid JSON" });
        }
      }
      const req: Req = {
        method,
        path: url.pathname,
        query: url.searchParams,
        headers: ireq.headers,
        cookies,
        ip: String(ireq.socket.remoteAddress ?? ""),
        raw,
        form: ctype.includes("application/x-www-form-urlencoded") ? new URLSearchParams(raw) : new URLSearchParams(),
        json: jsonBody,
        user,
        session,
      };
      for (const r of routes) {
        if (r.method !== method) continue;
        const m = url.pathname.match(r.pattern);
        if (m) {
          await r.handler(req, res, m);
          return;
        }
      }
      page(req, res, "Not found", V.message("Page not found", "That page doesn't exist."), 404);
    } catch (err) {
      console.error("[portal]", err);
      if (!res.headersSent) json(res, 500, { error: "internal error" });
      else res.end();
    }
  });

  return {
    server,
    db,
    keys,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          db.close();
          resolve();
        });
      }),
  };
}

// Run directly: node --experimental-strip-types src/server.ts
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const cfg = configFromEnv();
  const { server } = createPortal(cfg);
  server.listen(cfg.port, cfg.host, () => {
    console.log(`Reflex portal on ${cfg.baseUrl} (billing: ${cfg.stripe ? "stripe" : cfg.devBilling ? "development" : "off"})`);
  });
}
