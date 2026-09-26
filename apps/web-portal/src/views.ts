import { esc } from "./markdown.ts";
import { PLAN_COMPARISON } from "../../../packages/core/src/plans/entitlements.ts";

export interface PageCtx {
  title: string;
  user?: { email: string; plan: "free" | "pro" } | null;
  csrf?: string;
  path: string;
}

const LOGO = `<svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true"><path d="M6 3.5 L26 16.2 L16.6 17.8 L12.2 27.4 Z" fill="#6c5ce7" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12.4" cy="14.6" r="2" fill="#fff"/><circle cx="16.4" cy="16.2" r="2" fill="#fff"/><circle cx="12.9" cy="14.9" r="0.9" fill="#1b1830"/><circle cx="16.9" cy="16.5" r="0.9" fill="#1b1830"/></svg>`;

export function layout(ctx: PageCtx, body: string): string {
  const nav = [
    ["/", "Home"],
    ["/pricing", "Pricing"],
    ["/download", "Download"],
    ["/docs", "Docs"],
    ["/changelog", "Changelog"],
  ]
    .map(([href, label]) => `<a href="${href}"${ctx.path === href || (href !== "/" && ctx.path.startsWith(href)) ? ' class="active"' : ""}>${label}</a>`)
    .join("");
  const account = ctx.user
    ? `<a href="/account" class="btn ghost">${esc(ctx.user.email)}${ctx.user.plan === "pro" ? ' <span class="chip">PRO</span>' : ""}</a>`
    : `<a href="/login" class="btn ghost">Sign in</a><a href="/download" class="btn">Download</a>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(ctx.title)} — Reflex</title>
<meta name="description" content="Reflex is a local-first AI worker with its own cursor and its own voice. It learns how your software works and gets faster every time.">
<link rel="icon" href="/assets/logo.svg" type="image/svg+xml">
<link rel="stylesheet" href="/assets/site.css">
</head>
<body>
<header class="site"><div class="wrap">
  <a href="/" class="brand">${LOGO}<span>Reflex</span><span class="by">by WASPID</span></a>
  <nav>${nav}</nav>
  <div class="acct">${account}</div>
</div></header>
<main>${body}</main>
<footer class="site"><div class="wrap">
  <span>© ${new Date().getFullYear()} WASPID · reflex.waspid.com</span>
  <span><a href="/privacy">Privacy</a> · <a href="/live">Reflex Live</a> · <a href="/docs">Docs</a></span>
</div></footer>
</body>
</html>`;
}

export function home(): string {
  return `
<section class="hero"><div class="wrap">
  <p class="eyebrow">Local-first AI worker</p>
  <h1>An AI with its own cursor.<br>Your cursor stays yours.</h1>
  <p class="lead">Reflex lives beside your screen. Tell it what to do — it works in your apps with its own visible cursor, talks you through what matters, learns unfamiliar workflows from approved documentation, and remembers them so it's faster every time.</p>
  <p class="cta"><a class="btn big" href="/download">Download for free</a><a class="btn ghost big" href="/docs/getting-started">How it works</a></p>
  <p class="small">macOS · Windows · Linux</p>
</div></section>

<section class="loop"><div class="wrap">
  <ol class="steps">
    <li><b>Unknown</b><span>“Find all unresolved high-priority tickets.” Reflex hasn't done this before.</span></li>
    <li><b>Learn once</b><span>It reads your approved docs and follows the procedure with its own cursor — asking before anything sensitive.</span></li>
    <li><b>Remember</b><span>Verified steps become a local skill: a plan, not a macro, re-checked every run.</span></li>
    <li><b>Faster next time</b><span>Next time it runs from memory, on your device, at no cost.</span></li>
  </ol>
</div></section>

<section class="features"><div class="wrap grid">
  <article><h3>Its own cursor</h3><p>Reflex never moves, hides or takes over your pointer or keyboard. Its cursor shows what it's about to do; actions go through each app's accessibility interface.</p></article>
  <article><h3>Talks while it works</h3><p>Short spoken updates at the moments that matter — “I found the workflow”, “This will submit the incident. Should I go ahead?”, “Done.” (Pro)</p></article>
  <article><h3>Local AI first</h3><p>Qwen3-0.6B and Qwen3-4B run on your computer and handle most decisions. The cloud is used deliberately, within the spend limits you set.</p></article>
  <article><h3>Safe by design</h3><p>Read-only until you allow it. Every action passes a deterministic permission kernel. Sensitive steps ask every time. Instructions hidden in web pages or docs are ignored.</p></article>
  <article><h3>You set the budget</h3><p>Maximum task time, number of actions, cloud spend, risk level, allowed apps and working hours. Stop it instantly with a shortcut or by saying “Stop Reflex”.</p></article>
  <article><h3>Private</h3><p>What Reflex sees and learns stays on your device. This website never receives your screen, your tasks or your skills.</p></article>
</div></section>`;
}

export function pricing(ctx: PageCtx, priceLabel: string): string {
  const rows = PLAN_COMPARISON.map((r) => `<tr><td>${esc(r.feature)}</td><td>${esc(r.free)}</td><td>${esc(r.pro)}</td></tr>`).join("");
  const proCta = ctx.user
    ? ctx.user.plan === "pro"
      ? `<span class="chip">Your plan</span>`
      : `<form method="post" action="/billing/checkout"><input type="hidden" name="csrf" value="${esc(ctx.csrf ?? "")}"><button class="btn">Upgrade to Pro</button></form>`
    : `<a class="btn" href="/signup?next=/pricing">Get Pro</a>`;
  return `
<section class="page"><div class="wrap">
  <h1>Plans</h1>
  <p class="lead">The core Reflex experience is free and runs locally. Pro expands what Reflex can do, how long it can work on its own, and how you talk to it.</p>
  <div class="plans">
    <article class="plan"><h2>Free</h2><p class="price">$0</p><p>Text task bar, the Reflex cursor, local execution with Qwen3 models, and learned skills.</p><a class="btn ghost" href="/download">Download</a></article>
    <article class="plan pro"><h2>Pro</h2><p class="price">${esc(priceLabel)}</p><p>Voice in and out, selectable voices, longer autonomous runs, cloud reasoning, advanced learning and richer notifications.</p>${proCta}</article>
  </div>
  <div class="table"><table><thead><tr><th></th><th>Free</th><th>Pro</th></tr></thead><tbody>${rows}</tbody></table></div>
  <p class="small">Safety features — stop, confirmations, the permission kernel and the audit log — are never plan-gated.</p>
</div></section>`;
}

export interface ReleaseFile {
  name: string;
  size: number;
  sha256: string;
  platform: "macos" | "windows" | "linux";
  arch: string;
  href: string;
}

export function download(files: ReleaseFile[], detected: string, version: string, releasesUrl: string): string {
  const card = (platform: "macos" | "windows" | "linux", label: string, req: string) => {
    const list = files.filter((f) => f.platform === platform);
    const links = list.length
      ? list.map((f) => `<li><a class="btn${platform === detected ? "" : " ghost"}" href="${esc(f.href)}">${esc(f.arch)} · ${esc(f.name.split(".").pop()!.toUpperCase())}</a><span class="small mono">${(f.size / 1048576).toFixed(0)} MB · sha256 ${esc(f.sha256.slice(0, 16))}…</span></li>`).join("")
      : `<li><a class="btn ghost" href="${esc(releasesUrl)}">Get the latest release</a></li>`;
    return `<article class="dl${platform === detected ? " detected" : ""}"><h3>${label}${platform === detected ? ' <span class="chip">Your system</span>' : ""}</h3><ul>${links}</ul><p class="small">${req}</p></article>`;
  };
  return `
<section class="page"><div class="wrap">
  <h1>Download Reflex ${esc(version)}</h1>
  <p class="lead">Signed installers. Reflex lives in your menu bar or system tray and opens the Practice Desk on first run so you can try it safely.</p>
  <div class="grid3">
    ${card("macos", "macOS", "macOS 12 or later. Apple Silicon and Intel. Asks for Accessibility permission once.")}
    ${card("windows", "Windows", "Windows 10 (2004) or later, x64. Uses UI Automation; no admin rights needed.")}
    ${card("linux", "Linux", "X11 desktop with AT-SPI (python3-gi, gir1.2-atspi-2.0). Wayland: Guide mode and DOM features.")}
  </div>
  <h2>Browser extension</h2>
  <p>For precise, pointer-free work in web apps, add the Reflex extension to Chrome or Edge and pair it from Reflex → Settings → Browser extension.</p>
  <h2>Local AI models</h2>
  <p>On first run you can download Qwen3-0.6B (~640 MB) and Qwen3-4B (~2.5 GB). They run on your device (Metal, CUDA, Vulkan or CPU).</p>
</div></section>`;
}

export function authForm(kind: "login" | "signup", csrf: string, next: string, error = ""): string {
  const isLogin = kind === "login";
  return `
<section class="page narrow"><div class="wrap">
  <h1>${isLogin ? "Sign in" : "Create your account"}</h1>
  <p class="lead">${isLogin ? "Sign in to manage your plan and linked devices." : "You only need an account for Reflex Pro. Reflex Free works without one."}</p>
  ${error ? `<p class="error">${esc(error)}</p>` : ""}
  <form method="post" action="/${kind}" class="form">
    <input type="hidden" name="csrf" value="${esc(csrf)}">
    <input type="hidden" name="next" value="${esc(next)}">
    <label>Email<input type="email" name="email" required autocomplete="email"></label>
    <label>Password<input type="password" name="password" required minlength="10" autocomplete="${isLogin ? "current-password" : "new-password"}"></label>
    <button class="btn">${isLogin ? "Sign in" : "Create account"}</button>
  </form>
  <p class="small">${isLogin ? `New here? <a href="/signup?next=${encodeURIComponent(next)}">Create an account</a>` : `Already have an account? <a href="/login?next=${encodeURIComponent(next)}">Sign in</a>`}</p>
</div></section>`;
}

export function account(ctx: PageCtx, devices: { id: string; name: string; platform: string; last_seen: number; revoked: number }[], billingMode: "stripe" | "dev" | "off", waitlisted: boolean): string {
  const user = ctx.user!;
  const rows = devices.length
    ? devices
        .map(
          (d) =>
            `<tr><td>${esc(d.name)}</td><td>${esc(d.platform)}</td><td>${new Date(d.last_seen).toLocaleString("en-US")}</td><td>${d.revoked ? '<span class="chip">revoked</span>' : `<form method="post" action="/account/devices/${esc(d.id)}/revoke"><input type="hidden" name="csrf" value="${esc(ctx.csrf ?? "")}"><button class="btn ghost small">Revoke</button></form>`}</td></tr>`,
        )
        .join("")
    : `<tr><td colspan="4" class="small">No devices yet. In Reflex, open Settings → Plan & account → Link account.</td></tr>`;
  const upgrade =
    user.plan === "pro"
      ? `<p>You're on <b>Reflex Pro</b>. Linked devices get Pro features at their next license refresh (within 24 hours) or when you re-link.</p>`
      : billingMode === "off"
        ? `<p>Upgrades aren't available on this server yet.</p>`
        : `<form method="post" action="/billing/checkout"><input type="hidden" name="csrf" value="${esc(ctx.csrf ?? "")}"><button class="btn">${billingMode === "dev" ? "Activate Pro (development server)" : "Upgrade to Pro"}</button></form>`;
  return `
<section class="page"><div class="wrap">
  <h1>Your account</h1>
  <div class="grid2">
    <article class="card"><h3>Plan: ${user.plan === "pro" ? "Pro" : "Free"}</h3>${upgrade}</article>
    <article class="card"><h3>Reflex Live</h3><p>An optional cloud worker that continues approved tasks while your computer is away, and hands them back. Coming after v1.</p>${
      waitlisted ? '<span class="chip">You’re on the waitlist</span>' : `<form method="post" action="/live"><input type="hidden" name="csrf" value="${esc(ctx.csrf ?? "")}"><input type="hidden" name="email" value="${esc(user.email)}"><button class="btn ghost">Join the waitlist</button></form>`
    }</article>
  </div>
  <h2>Linked devices</h2>
  <div class="table"><table><thead><tr><th>Device</th><th>Platform</th><th>Last seen</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
  <form method="post" action="/logout"><input type="hidden" name="csrf" value="${esc(ctx.csrf ?? "")}"><button class="btn ghost">Sign out</button></form>
</div></section>`;
}

export function linkPage(ctx: PageCtx, code: string, device: { name: string; platform: string } | null, error = ""): string {
  if (!device) {
    return `<section class="page narrow"><div class="wrap"><h1>Link a device</h1>${error ? `<p class="error">${esc(error)}</p>` : ""}
<form method="get" action="/link" class="form"><label>Code shown in Reflex<input name="code" value="${esc(code)}" placeholder="ABCD-1234" required></label><button class="btn">Continue</button></form></div></section>`;
  }
  return `<section class="page narrow"><div class="wrap">
  <h1>Link this device?</h1>
  <p class="lead"><b>${esc(device.name)}</b> (${esc(device.platform)}) wants to use your Reflex ${ctx.user!.plan === "pro" ? "Pro" : "Free"} plan. Code <span class="mono">${esc(code)}</span>.</p>
  <p class="small">Linking only shares your plan with the app. This website never receives what Reflex sees or does on that device.</p>
  <form method="post" action="/link" class="row">
    <input type="hidden" name="csrf" value="${esc(ctx.csrf ?? "")}"><input type="hidden" name="code" value="${esc(code)}">
    <button class="btn" name="decision" value="approve">Link device</button>
    <button class="btn ghost" name="decision" value="deny">Cancel</button>
  </form>
</div></section>`;
}

export function message(title: string, text: string, link?: { href: string; label: string }): string {
  return `<section class="page narrow"><div class="wrap"><h1>${esc(title)}</h1><p class="lead">${esc(text)}</p>${link ? `<p><a class="btn" href="${esc(link.href)}">${esc(link.label)}</a></p>` : ""}</div></section>`;
}

export function live(ctx: PageCtx, done: boolean): string {
  return `<section class="page narrow"><div class="wrap">
  <p class="eyebrow">Coming after v1</p>
  <h1>Reflex Live</h1>
  <p class="lead">An optional cloud worker that can continue tasks you've already approved when your computer is asleep or offline, send progress to your phone, and hand the task back to Reflex on your desktop. It will follow the same permission kernel, confirmations and autonomy budget.</p>
  ${done ? '<p class="chip">Thanks — you’re on the waitlist.</p>' : `<form method="post" action="/live" class="form"><input type="hidden" name="csrf" value="${esc(ctx.csrf ?? "")}"><label>Email<input type="email" name="email" required value="${esc(ctx.user?.email ?? "")}"></label><button class="btn">Join the waitlist</button></form>`}
</div></section>`;
}

export function privacy(): string {
  return `<section class="page narrow"><div class="wrap">
  <h1>Privacy</h1>
  <p class="lead">Reflex is local-first. The desktop app does its work on your computer.</p>
  <ul class="plain">
    <li><b>This website</b> stores your email, a password hash, your plan, and the devices you link. It never receives screen captures, task text, or learned skills.</li>
    <li><b>The desktop app</b> keeps settings, skills, the audit log and paused-task checkpoints on your device. Skills never contain passwords or per-run personal values.</li>
    <li><b>Voice</b> is recognized and spoken on-device. No audio leaves your computer.</li>
    <li><b>Cloud reasoning</b> (Pro, optional) sends the relevant on-screen element list — never secret fields — to the model provider you configure, within the spend limits you set.</li>
    <li><b>Documentation retrieval</b> reads only the sources you approve.</li>
  </ul>
</div></section>`;
}

export function docsIndex(docs: { slug: string; title: string; summary: string }[]): string {
  return `<section class="page"><div class="wrap"><h1>Documentation</h1><div class="grid2">${docs
    .map((d) => `<a class="card link" href="/docs/${esc(d.slug)}"><h3>${esc(d.title)}</h3><p>${esc(d.summary)}</p></a>`)
    .join("")}</div></div></section>`;
}

export function docPage(html: string, toc: { level: number; text: string; id: string }[]): string {
  const nav = toc.filter((t) => t.level >= 2 && t.level <= 3).map((t) => `<a class="l${t.level}" href="#${esc(t.id)}">${esc(t.text)}</a>`).join("");
  return `<section class="page doc"><div class="wrap docgrid"><aside class="toc">${nav}</aside><article class="prose">${html}</article></div></section>`;
}
