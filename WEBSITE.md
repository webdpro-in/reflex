# The live website (reflex.waspid.com)

**The website that goes live is the folder [`apps/website/`](apps/website/).** Nothing else in this repository is part of the public site.

| What you want to change | Edit this |
|---|---|
| Landing page layout and text | `apps/website/src/index.html` |
| Look and feel (colors, cards, the moving website showcase, mobile layout) | `apps/website/src/styles.css` |
| Hero photos (sky at the back, land in front) | `apps/website/src/assets/sky.webp`, `apps/website/src/assets/land.webp` |
| Page behavior (showcase loop, Reflex bar demo, menu, live downloads, “Try Reflex”) | `apps/website/src/app.js` |
| Documentation pages (`/docs/...`) | `apps/website/src/docs/*.md` (page template: `apps/website/src/doc.html`) |
| Logo / favicon | `apps/website/src/logo.svg` |
| Download list (`/api/releases`) | `apps/website/api/releases.js` |
| Hosting settings, security headers | `apps/website/vercel.json` |
| Landing page (`/`) and control center (`/live`) — the one web UI | `apps/reflex-ui/` (built into `public/` by `apps/website/build.mjs`) |

`apps/website/public/` is **generated** by the build — don't edit it (it isn't committed).

> Not the website: `apps/desktop/src/renderer/` is the UI **inside the Reflex app** (task bar, reply panel, settings). `apps/web-portal/` is the account/licensing server for Pro (not deployed).

## Preview locally

```bash
npm run website          # from the repo root → http://localhost:4321
```

## Put it live (Vercel)

**Option A — Vercel dashboard (auto-deploys on every push):**
1. vercel.com → **Add New → Project** → import `webdpro-in/reflex`.
2. **Root Directory: `apps/website`** · Framework preset: **Other** (build, output and headers come from `apps/website/vercel.json`).
3. Enable **Include source files outside the Root Directory** so the shared `apps/reflex-ui` control center can be built.
4. Environment variables: `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` for `/live`; optionally `REFLEX_RELEASES_REPO=webdpro-in/reflex` and a read-only `GITHUB_TOKEN` for downloads.
5. Deploy.

**Option B — command line:**
```bash
cd apps/website
vercel deploy --prod
```

## Connect the domain (DNS at Hostinger)

1. Vercel → the website project → **Settings → Domains → Add** `reflex.waspid.com`.
2. Hostinger → **Domains → waspid.com → DNS / Nameservers → Manage DNS records**, add one record:

| Type | Name | Value |
|---|---|---|
| **A** | `reflex` | `76.76.21.21` |

(or a **CNAME** `reflex` → `cname.vercel-dns.com`, or the exact value Vercel's domain screen shows). Remove any other record named `reflex`. HTTPS is issued automatically once DNS resolves.

## Where the downloads come from

The Download section, the hero button (which picks the visitor's system) and the in-app updater all read the **latest GitHub Release** of `webdpro-in/reflex`. Publishing a release is: push a tag like `v1.2.0` → `.github/workflows/release.yml` builds macOS (.dmg/.zip, Apple silicon + Intel), Windows (.exe, .msi) and Linux (.AppImage, .deb, .rpm) and attaches them. The site shows only installers that really exist; if `/api/releases` is unavailable, the page asks GitHub directly.
