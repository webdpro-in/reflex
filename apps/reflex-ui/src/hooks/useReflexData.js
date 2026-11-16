import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { desktopBridge, supabase } from '../lib/supabase';

const empty = { devices: [], agents: [], tasks: [], events: [], approvals: [], commands: [], emailConnections: [] };

export function useReflexData(user) {
  const [data, setData] = useState(empty);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lastSync, setLastSync] = useState(null);
  const refreshTimer = useRef(null);

  const refresh = useCallback(async () => {
    if (!supabase || !user) return;
    const results = await Promise.all([
      supabase.from('devices').select('*').order('last_heartbeat_at', { ascending: false, nullsFirst: false }),
      supabase.from('agents').select('*').order('last_activity_at', { ascending: false, nullsFirst: false }),
      supabase.from('tasks').select('*').order('last_activity_at', { ascending: false }).limit(250),
      supabase.from('task_events').select('*').order('occurred_at', { ascending: false }).limit(300),
      supabase.from('approvals').select('*').order('created_at', { ascending: false }).limit(100),
      supabase.from('remote_commands').select('*').order('created_at', { ascending: false }).limit(60),
      supabase.from('email_connections').select('*').order('created_at', { ascending: false }),
    ]);
    const failure = results.find((result) => result.error)?.error;
    if (failure) {
      setError(failure.message);
      setLoading(false);
      return;
    }
    setData({
      devices: results[0].data || [],
      agents: results[1].data || [],
      tasks: results[2].data || [],
      events: results[3].data || [],
      approvals: results[4].data || [],
      commands: results[5].data || [],
      emailConnections: results[6].data || [],
    });
    setError('');
    setLastSync(new Date());
    setLoading(false);
  }, [user]);

  const scheduleRefresh = useCallback(() => {
    clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(refresh, 180);
  }, [refresh]);

  useEffect(() => {
    if (!user || !supabase) return undefined;
    void refresh();
    const channel = supabase.channel(`reflex-control-${user.id}`);
    for (const table of ['devices', 'agents', 'tasks', 'task_events', 'approvals', 'remote_commands']) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, scheduleRefresh);
    }
    channel.subscribe();
    const interval = setInterval(refresh, 30_000);
    return () => {
      clearInterval(interval);
      clearTimeout(refreshTimer.current);
      void supabase.removeChannel(channel);
    };
  }, [refresh, scheduleRefresh, user]);

  const sendPrompt = useCallback(async (deviceId, prompt) => {
    const clean = String(prompt || '').trim().slice(0, 4000);
    if (!clean) throw new Error('Enter a prompt first.');
    if (!deviceId) throw new Error('Choose an online desktop.');
    const { error: insertError } = await supabase.from('remote_commands').insert({
      user_id: user.id,
      target_device_id: deviceId,
      command_type: 'prompt',
      payload: { prompt: clean, mode: 'fast', think: false, requested_from: desktopBridge() ? 'desktop_control_center' : 'mobile' },
    });
    if (insertError) throw insertError;
    scheduleRefresh();
  }, [scheduleRefresh, user]);

  const sendControl = useCallback(async (deviceId, commandType) => {
    const { error: insertError } = await supabase.from('remote_commands').insert({
      user_id: user.id,
      target_device_id: deviceId,
      command_type: commandType,
      payload: { requested_from: desktopBridge() ? 'desktop_control_center' : 'mobile' },
    });
    if (insertError) throw insertError;
  }, [user]);

  const decideApproval = useCallback(async (approval, status, note = '') => {
    if (approval.status !== 'pending') throw new Error('This request has already been decided.');
    if (new Date(approval.expires_at).getTime() <= Date.now()) throw new Error('This request has expired.');
    const { data: rows, error: updateError } = await supabase
      .from('approvals')
      .update({ status, decision_note: note || null, decided_at: new Date().toISOString() })
      .eq('id', approval.id)
      .eq('status', 'pending')
      .select('id');
    if (updateError) throw updateError;
    if (!rows?.length) throw new Error('The request changed before the decision was saved.');
    scheduleRefresh();
  }, [scheduleRefresh]);

  const setScreenSharing = useCallback(async (enabled) => {
    const bridge = desktopBridge();
    if (!bridge) throw new Error('Screen sharing can only be enabled from the desktop app.');
    const result = await bridge.invoke('live:set-screen-sharing', { enabled });
    if (!result?.ok) throw new Error(result?.reason || 'Could not change screen sharing.');
    scheduleRefresh();
    return result;
  }, [scheduleRefresh]);

  const loadFrame = useCallback(async (device) => {
    if (!device?.screen_sharing_enabled) return null;
    const path = `${user.id}/${device.id}/latest.jpg`;
    const { data: blob, error: downloadError } = await supabase.storage.from('screen-frames').download(path);
    if (downloadError) throw downloadError;
    return URL.createObjectURL(blob);
  }, [user]);

  return useMemo(() => ({ ...data, loading, error, lastSync, refresh, sendPrompt, sendControl, decideApproval, setScreenSharing, loadFrame }), [data, loading, error, lastSync, refresh, sendPrompt, sendControl, decideApproval, setScreenSharing, loadFrame]);
}
