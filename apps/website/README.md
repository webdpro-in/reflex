# reflex.waspid.com

> Which folder is the live website? **This one (`apps/website`).** See [../../WEBSITE.md](../../WEBSITE.md).

The public Reflex website: landing page, live downloads from GitHub Releases, and documentation. Static HTML/CSS/JS plus one serverless function (`api/releases.js`). No dependencies need to be installed to build it.

## Local preview

```bash
npm run website            # from the repo root → http://localhost:4321
```

## Deploy to Vercel

1. In Vercel, **Add New → Project**, import this Git repository.
2. **Root Directory:** `apps/website`. Framework preset: **Other**. Vercel reads `vercel.json` (no install step; build = `node build.mjs`; output = `public`).
3. **Environment variables:**
   - `REFLEX_RELEASES_REPO` = `webdpro-in/reflex` (optional — this is already the default).
   - `GITHUB_TOKEN` (optional) — a fine-grained read-only token, only to raise GitHub's API rate limit (60/hour/IP without it; responses are cached for 5 minutes).
4. Deploy.

Download buttons only ever link to installers that exist in the latest release. Until a release is published the page says so instead of showing links. If `/api/releases` can't answer (rate limit, static hosting elsewhere), the page asks the GitHub API directly.

Command line instead of the dashboard: `cd apps/website && vercel deploy --prod`.

## Connect reflex.waspid.com (DNS at Hostinger)

In Vercel: **Project → Settings → Domains → Add** `reflex.waspid.com`. Then in Hostinger: **Domains → waspid.com → DNS / Nameservers → Manage DNS records** and add **one** of:

| Type | Name | Points to | TTL |
|---|---|---|---|
| **A** | `reflex` | `76.76.21.21` | 3600 (or default) |
| CNAME | `reflex` | `cname.vercel-dns.com` | 3600 (or default) |

Use the A record if you prefer an IPv4 record for the `reflex` subdomain; use the CNAME if Vercel's domain screen shows a project-specific CNAME target (then use that value). Remove any other A/AAAA/CNAME record named `reflex`. Vercel issues the HTTPS certificate automatically once DNS resolves (usually a few minutes; up to 48 hours).

## What's where

| Path | |
|---|---|
| `src/index.html`, `src/styles.css`, `src/app.js` | Landing page. Hero layers: sky photo (back) → nine mini websites built in HTML/CSS where Reflex's cursor does a task (middle) → land photo (front) → the Reflex bar |
| `src/assets/` | `sky.webp`, `land.webp` (the land keeps its transparency) |
| `src/docs/*.md` | Docs (rendered to `/docs/<name>` at build) |
| `src/preview-entry.ts` → `src/preview.js` | “Try Reflex”: Reflex's real instruction parser from `packages/core`, bundled for the browser (committed; rebuilt when esbuild is available) |
| `api/releases.js` | `GET /api/releases` — latest GitHub release, normalized per OS |
| `vercel.json` | Build settings, security headers, clean URLs |
