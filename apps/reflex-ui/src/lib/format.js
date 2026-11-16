export const terminalStatuses = new Set(['completed', 'failed', 'stopped']);

export function timeAgo(value) {
  if (!value) return 'never';
  const delta = Date.now() - new Date(value).getTime();
  if (delta < 8_000) return 'now';
  const seconds = Math.max(0, Math.floor(delta / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(value));
}

export function exactTime(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

export function titleCase(value = '') {
  return String(value).replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function compactText(value = '', limit = 110) {
  const text = String(value).replace(/\s+/g, ' ').trim();
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

export function devicePresence(device) {
  if (!device) return { status: 'offline', label: 'No device', live: false };
  if (device.revoked_at) return { status: 'revoked', label: 'Revoked', live: false };
  const age = device.last_heartbeat_at ? Date.now() - new Date(device.last_heartbeat_at).getTime() : Infinity;
  if (age > 75_000) return { status: 'offline', label: 'Offline', live: false };
  if (device.status === 'sleeping') return { status: 'sleeping', label: 'Sleeping', live: false };
  return { status: device.status || 'online', label: device.status === 'idle' ? 'Idle' : 'Online', live: true };
}

export function taskVisualStatus(task, devices) {
  const device = devices.find((item) => item.id === task.device_id);
  const presence = devicePresence(device);
  if (task.environment === 'local' && task.status === 'running' && !presence.live) {
    return { status: 'waiting_local_access', label: 'Waiting for laptop', warning: true };
  }
  return { status: task.status, label: titleCase(task.status), warning: ['blocked', 'failed', 'waiting_approval'].includes(task.status) };
}
