const ago = (milliseconds) => new Date(Date.now() - milliseconds).toISOString();
const ahead = (milliseconds) => new Date(Date.now() + milliseconds).toISOString();

const previewOnly = async () => {
  throw new Error('This is sample data. Sync your devices (optional, free) to send live commands.');
};

export const DEMO_SESSION = {
  user: { id: 'demo-user', email: 'preview@reflex.local' },
};

export const DEMO_DATA = {
  demo: true,
  loading: false,
  error: '',
  lastSync: new Date(),
  devices: [
    {
      id: 'demo-mac',
      kind: 'desktop',
      name: 'Durga’s MacBook Pro',
      platform: 'macos',
      status: 'online',
      last_heartbeat_at: ago(3_000),
      screen_sharing_enabled: true,
      screen_frame_updated_at: ago(2_000),
      revoked_at: null,
    },
    {
      id: 'demo-phone',
      kind: 'mobile',
      name: 'Reflex Mobile',
      platform: 'ios',
      status: 'online',
      last_heartbeat_at: ago(8_000),
      screen_sharing_enabled: false,
      revoked_at: null,
    },
  ],
  agents: [
    { id: 'agent-reflex', device_id: 'demo-mac', provider: 'reflex', name: 'Reflex Desktop', model: 'Local orchestrator', status: 'running', last_activity_at: ago(3_000), capabilities: { prompts: true, approvals: true, pause_resume: true, screen_view: true } },
    { id: 'agent-coding', device_id: 'demo-mac', provider: 'coding', name: 'Code agent', model: 'Coding agent', status: 'running', last_activity_at: ago(8_000), capabilities: { process_detection: true, task_observation: true } },
    { id: 'agent-assistant', device_id: 'demo-mac', provider: 'assistant', name: 'Assistant', model: 'Desktop agent', status: 'idle', last_activity_at: ago(22 * 60_000), capabilities: { process_detection: true } },
  ],
  tasks: [
    {
      id: 'task-release', agent_id: 'agent-reflex', device_id: 'demo-mac', title: 'Ship the Reflex control center',
      prompt: 'Finish the new monitoring UI, verify the release, and pause before publishing.', current_activity: 'Running desktop and mobile verification',
      status: 'running', origin: 'desktop', environment: 'local', project_name: 'Reflex', workspace_label: 'reflex/main',
      progress_current: 7, progress_total: 9, started_at: ago(24 * 60_000), created_at: ago(26 * 60_000), updated_at: ago(3_000), last_activity_at: ago(3_000),
    },
    {
      id: 'task-email', agent_id: 'agent-coding', device_id: 'demo-mac', title: 'Prepare email connection plan',
      prompt: 'Define the minimum OAuth scopes and approval boundary for email.', current_activity: 'Waiting before enabling provider credentials',
      status: 'waiting_approval', origin: 'mobile', environment: 'local', project_name: 'Integrations', workspace_label: 'reflex/connectors',
      progress_current: 3, progress_total: 4, started_at: ago(52 * 60_000), created_at: ago(54 * 60_000), updated_at: ago(6 * 60_000), last_activity_at: ago(6 * 60_000),
    },
    {
      id: 'task-schema', agent_id: 'agent-reflex', device_id: 'demo-mac', title: 'Secure live-sync schema',
      prompt: 'Apply RLS, per-user policies, and realtime publication.', current_activity: 'Migration verified', final_output: 'Schema applied with RLS, ownership constraints, and realtime tables.',
      status: 'completed', origin: 'desktop', environment: 'local', project_name: 'Reflex', workspace_label: 'reflex/cloud',
      progress_current: 6, progress_total: 6, started_at: ago(2 * 60 * 60_000), completed_at: ago(38 * 60_000), created_at: ago(2.2 * 60 * 60_000), updated_at: ago(38 * 60_000), last_activity_at: ago(38 * 60_000),
    },
  ],
  events: [
    { id: 'event-1', task_id: 'task-release', event_type: 'progress', level: 'info', summary: 'Responsive desktop and landscape-mobile layouts passed.', occurred_at: ago(18_000), payload: { detail: 'Viewport checks: 1440×900, 844×390' } },
    { id: 'event-2', task_id: 'task-release', event_type: 'command', level: 'info', summary: 'Live prompt channel connected to the desktop queue.', occurred_at: ago(54_000), payload: {} },
    { id: 'event-3', task_id: 'task-email', event_type: 'approval', level: 'warning', summary: 'Provider setup paused until OAuth credentials are configured.', occurred_at: ago(6 * 60_000), payload: {} },
    { id: 'event-4', task_id: 'task-schema', event_type: 'result', level: 'info', summary: 'Cloud migration and security checks completed.', occurred_at: ago(38 * 60_000), payload: { detail: 'No security advisor findings' } },
  ],
  approvals: [
    {
      id: 'approval-email', task_id: 'task-email', device_id: 'demo-mac', status: 'pending', risk: 'high', action_kind: 'oauth_connection',
      action_summary: 'Enable the email connection', exact_action: { provider: 'email', scopes: ['mail.read', 'mail.draft'], send_requires_approval: true },
      created_at: ago(6 * 60_000), expires_at: ahead(24 * 60_000),
    },
    {
      id: 'approval-migration', task_id: 'task-schema', device_id: 'demo-mac', status: 'applied', risk: 'medium', action_kind: 'database_migration',
      action_summary: 'Apply Reflex live schema', exact_action: { migration: 'reflex_live_foundation' },
      created_at: ago(65 * 60_000), expires_at: ago(35 * 60_000), decided_at: ago(48 * 60_000), applied_at: ago(46 * 60_000),
    },
  ],
  commands: [],
  emailConnections: [],
  refresh: async () => undefined,
  sendPrompt: previewOnly,
  sendControl: previewOnly,
  decideApproval: previewOnly,
  setScreenSharing: previewOnly,
  loadFrame: async () => null,
};
