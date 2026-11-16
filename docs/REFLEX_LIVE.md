# Reflex Live setup and operating boundaries

Reflex Live is the authenticated task, device, event, and approval control plane shared by the desktop app and the mobile PWA. It does not move local execution into the cloud by itself.

## Configure Supabase

The repository is initialized with the Supabase CLI. For a new project:

```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase db push
supabase db advisors --linked --type security
supabase db advisors --linked --type performance
```

Copy `apps/reflex-ui/.env.example` to `apps/reflex-ui/.env.local`:

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

Only the publishable browser key belongs here. Never use the database password, a secret key, or the service-role key in the PWA or Electron renderer.

Email/password signup is the initial authentication method. Hosted Supabase email confirmation should remain enabled. Configure custom SMTP before production traffic; the built-in mail service is intentionally rate-limited and best-effort.

## Run and build

```bash
npm run control-center
npm run build:control-center
npm run build -w @reflex/desktop
npm run build -w @reflex/website
```

The desktop build copies the control center into the Electron package. The website build publishes the same PWA under `/live`.

For the documented Vercel setup, expose `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` at build time and allow the build to include `apps/reflex-ui` outside the website root.

## What works now

- Email/password create-account and sign-in flows.
- Per-user task, agent, device, event, approval, command, audit, and connector records.
- Real orchestrator task state and result synchronization.
- Mobile prompt, pause, resume, and stop command queue.
- Expiring approval decisions synchronized to the matching live HUD request.
- Laptop heartbeat, suspend/resume state, stale-device detection, and reconnect replay.
- Opt-in private screen snapshots, enabled only from the desktop app.
- Limited process-presence detection for Codex, Claude Code, and Cursor when their process names are visible. This does not claim task control.

## Deliberate limitations

- Laptop-only tasks pause when the laptop sleeps or loses connectivity. A cloud task can continue only after an isolated worker is deployed and the user explicitly hands it off.
- Gmail is a connector boundary only until Google OAuth credentials, callback handling, encrypted token storage, and provider-side webhook/watch infrastructure are configured. No email is read or sent today.
- Browser push notifications require VAPID keys and a server-side notification dispatcher. Realtime updates work while the PWA is open; the UI does not claim background push is configured.
- A screen frame is not interactive remote desktop control. It is a replace-in-place, user-enabled monitoring snapshot.

## Security checks

The migration enables RLS on every exposed table, indexes ownership and high-frequency query columns, explicitly grants Data API access, and uses ownership predicates based on `(select auth.uid())`. Approval clients can update only decision columns. Storage policies isolate `screen-frames/<user-id>/...`.

Run after every schema change:

```bash
supabase db lint --linked --fail-on error
supabase db advisors --linked --type security --fail-on error
supabase db advisors --linked --type performance --fail-on error
```
