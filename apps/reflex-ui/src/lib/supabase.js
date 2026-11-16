import { createClient } from '@supabase/supabase-js';

export const supabaseUrl = String(import.meta.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
export const supabasePublishableKey = String(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || '');
export const hasSupabaseConfig = /^https:\/\//.test(supabaseUrl) && supabasePublishableKey.startsWith('sb_');

export const supabase = hasSupabaseConfig
  ? createClient(supabaseUrl, supabasePublishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: 'reflex-live-session',
      },
      realtime: { params: { eventsPerSecond: 8 } },
    })
  : null;

export function desktopBridge() {
  return typeof window !== 'undefined' && window.reflex?.role === 'control-center' ? window.reflex : null;
}

export async function handSessionToDesktop(session) {
  const bridge = desktopBridge();
  if (!bridge) return;
  if (!session) {
    await bridge.invoke('live:sign-out');
    return;
  }
  await bridge.invoke('live:set-session', {
    url: supabaseUrl,
    publishableKey: supabasePublishableKey,
    accessToken: session.access_token,
    refreshToken: session.refresh_token,
    expiresAt: session.expires_at,
    userId: session.user.id,
    email: session.user.email,
  });
}
