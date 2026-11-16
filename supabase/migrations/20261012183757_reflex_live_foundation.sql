-- Reflex Live foundation.
-- Local execution stays on the device; this schema synchronizes the observable
-- state, commands, approvals, audit history, and explicitly shared screen frame.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create type public.reflex_device_status as enum ('online', 'idle', 'sleeping', 'offline', 'revoked');
create type public.reflex_agent_status as enum ('running', 'waiting', 'blocked', 'completed', 'failed', 'paused', 'disconnected', 'idle');
create type public.reflex_task_status as enum ('inbox', 'queued', 'running', 'waiting_approval', 'waiting_local_access', 'blocked', 'failed', 'completed', 'paused', 'stopped', 'sync_pending');
create type public.reflex_execution_environment as enum ('local', 'cloud');
create type public.reflex_approval_status as enum ('pending', 'approved', 'rejected', 'deferred', 'expired', 'applied', 'failed');
create type public.reflex_command_status as enum ('queued', 'dispatched', 'running', 'completed', 'failed', 'cancelled');

create or replace function private.touch_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

revoke execute on function private.touch_updated_at() from public, anon, authenticated;

create table public.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  installation_id text not null,
  name text not null check (char_length(name) between 1 and 120),
  platform text not null check (platform in ('macos', 'windows', 'linux', 'web', 'ios', 'android')),
  kind text not null default 'desktop' check (kind in ('desktop', 'mobile', 'browser', 'worker')),
  status public.reflex_device_status not null default 'offline',
  app_version text,
  capabilities jsonb not null default '{}'::jsonb,
  screen_sharing_enabled boolean not null default false,
  screen_frame_updated_at timestamptz,
  last_heartbeat_at timestamptz,
  last_connected_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, installation_id),
  unique (id, user_id)
);

create table public.agents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid,
  provider text not null check (provider in ('reflex', 'codex', 'claude', 'cursor', 'replit', 'antigravity', 'mcp', 'custom')),
  external_id text not null,
  name text not null,
  model text,
  version text,
  status public.reflex_agent_status not null default 'idle',
  capabilities jsonb not null default '{}'::jsonb,
  current_task_id uuid,
  last_activity_at timestamptz,
  last_heartbeat_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, provider, external_id),
  unique (id, user_id),
  foreign key (device_id, user_id) references public.devices(id, user_id) on delete set null (device_id)
);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid,
  agent_id uuid,
  external_id text,
  origin text not null default 'reflex' check (origin in ('reflex', 'observed', 'email', 'remote', 'cloud_handoff')),
  title text not null check (char_length(title) between 1 and 240),
  prompt text,
  project_name text,
  workspace_label text,
  status public.reflex_task_status not null default 'inbox',
  environment public.reflex_execution_environment not null default 'local',
  current_activity text,
  progress_current integer check (progress_current is null or progress_current >= 0),
  progress_total integer check (progress_total is null or progress_total > 0),
  cloud_eligible boolean not null default false,
  handoff_consent_at timestamptz,
  final_output text,
  error_message text,
  started_at timestamptz,
  completed_at timestamptz,
  last_activity_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, external_id),
  unique (id, user_id),
  foreign key (device_id, user_id) references public.devices(id, user_id) on delete set null (device_id),
  foreign key (agent_id, user_id) references public.agents(id, user_id) on delete set null (agent_id),
  check (progress_current is null or progress_total is null or progress_current <= progress_total)
);

alter table public.agents
  add constraint agents_current_task_id_fkey foreign key (current_task_id, user_id) references public.tasks(id, user_id) on delete set null (current_task_id);

create table public.task_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id uuid not null,
  device_id uuid,
  event_type text not null check (event_type in ('created', 'status', 'message', 'tool', 'command', 'file', 'diff', 'approval', 'sync', 'result', 'error', 'heartbeat')),
  level text not null default 'info' check (level in ('debug', 'info', 'warning', 'error')),
  summary text not null check (char_length(summary) between 1 and 2000),
  payload jsonb not null default '{}'::jsonb,
  sequence bigint,
  idempotency_key text,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  foreign key (task_id, user_id) references public.tasks(id, user_id) on delete cascade,
  foreign key (device_id, user_id) references public.devices(id, user_id) on delete set null (device_id),
  unique (task_id, sequence)
);

create unique index task_events_idempotency_idx on public.task_events (user_id, idempotency_key) where idempotency_key is not null;

create table public.approvals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id uuid not null,
  device_id uuid,
  agent_id uuid,
  request_id text not null,
  action_kind text not null,
  action_summary text not null check (char_length(action_summary) between 1 and 2000),
  exact_action jsonb not null default '{}'::jsonb,
  risk text not null check (risk in ('low', 'medium', 'high', 'critical')),
  status public.reflex_approval_status not null default 'pending',
  decision_note text check (decision_note is null or char_length(decision_note) <= 1000),
  expires_at timestamptz not null,
  decided_at timestamptz,
  applied_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, request_id),
  foreign key (task_id, user_id) references public.tasks(id, user_id) on delete cascade,
  foreign key (device_id, user_id) references public.devices(id, user_id) on delete set null (device_id),
  foreign key (agent_id, user_id) references public.agents(id, user_id) on delete set null (agent_id)
);

create table public.remote_commands (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  target_device_id uuid not null,
  task_id uuid,
  command_type text not null check (command_type in ('prompt', 'pause', 'resume', 'stop', 'refresh', 'screen_share_off')),
  payload jsonb not null default '{}'::jsonb,
  status public.reflex_command_status not null default 'queued',
  error_message text,
  expires_at timestamptz not null default (now() + interval '15 minutes'),
  dispatched_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (task_id, user_id) references public.tasks(id, user_id) on delete set null (task_id),
  foreign key (target_device_id, user_id) references public.devices(id, user_id) on delete cascade
);

create table public.audit_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id uuid,
  device_id uuid,
  event_type text not null,
  actor_type text not null check (actor_type in ('user', 'device', 'agent', 'cloud', 'system')),
  actor_id text,
  details jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now(),
  foreign key (task_id, user_id) references public.tasks(id, user_id) on delete set null (task_id),
  foreign key (device_id, user_id) references public.devices(id, user_id) on delete set null (device_id)
);

create table public.email_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('gmail', 'google_workspace')),
  account_email text not null,
  status text not null default 'disconnected' check (status in ('disconnected', 'connecting', 'connected', 'error', 'revoked')),
  scopes text[] not null default '{}',
  token_reference text,
  last_sync_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, provider, account_email)
);

create index devices_user_heartbeat_idx on public.devices (user_id, last_heartbeat_at desc);
create index agents_user_status_activity_idx on public.agents (user_id, status, last_activity_at desc);
create index agents_device_id_idx on public.agents (device_id);
create index agents_current_task_id_idx on public.agents (current_task_id);
create index tasks_user_status_activity_idx on public.tasks (user_id, status, last_activity_at desc);
create index tasks_device_id_idx on public.tasks (device_id);
create index tasks_agent_id_idx on public.tasks (agent_id);
create index task_events_task_time_idx on public.task_events (task_id, occurred_at desc, id desc);
create index task_events_user_time_idx on public.task_events (user_id, occurred_at desc, id desc);
create index task_events_device_id_idx on public.task_events (device_id);
create index approvals_user_pending_idx on public.approvals (user_id, created_at desc) where status = 'pending';
create index approvals_task_id_idx on public.approvals (task_id);
create index approvals_device_id_idx on public.approvals (device_id);
create index approvals_agent_id_idx on public.approvals (agent_id);
create index remote_commands_device_queue_idx on public.remote_commands (target_device_id, created_at) where status = 'queued';
create index remote_commands_user_created_idx on public.remote_commands (user_id, created_at desc);
create index remote_commands_task_id_idx on public.remote_commands (task_id);
create index audit_events_user_time_idx on public.audit_events (user_id, occurred_at desc, id desc);
create index audit_events_task_id_idx on public.audit_events (task_id);
create index audit_events_device_id_idx on public.audit_events (device_id);

create trigger devices_touch_updated_at before update on public.devices for each row execute function private.touch_updated_at();
create trigger agents_touch_updated_at before update on public.agents for each row execute function private.touch_updated_at();
create trigger tasks_touch_updated_at before update on public.tasks for each row execute function private.touch_updated_at();
create trigger approvals_touch_updated_at before update on public.approvals for each row execute function private.touch_updated_at();
create trigger remote_commands_touch_updated_at before update on public.remote_commands for each row execute function private.touch_updated_at();
create trigger email_connections_touch_updated_at before update on public.email_connections for each row execute function private.touch_updated_at();

alter table public.devices enable row level security;
alter table public.agents enable row level security;
alter table public.tasks enable row level security;
alter table public.task_events enable row level security;
alter table public.approvals enable row level security;
alter table public.remote_commands enable row level security;
alter table public.audit_events enable row level security;
alter table public.email_connections enable row level security;

create policy devices_owner_select on public.devices for select to authenticated using ((select auth.uid()) = user_id);
create policy devices_owner_insert on public.devices for insert to authenticated with check ((select auth.uid()) = user_id);
create policy devices_owner_update on public.devices for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create policy agents_owner_select on public.agents for select to authenticated using ((select auth.uid()) = user_id);
create policy agents_owner_insert on public.agents for insert to authenticated with check ((select auth.uid()) = user_id);
create policy agents_owner_update on public.agents for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create policy tasks_owner_select on public.tasks for select to authenticated using ((select auth.uid()) = user_id);
create policy tasks_owner_insert on public.tasks for insert to authenticated with check ((select auth.uid()) = user_id);
create policy tasks_owner_update on public.tasks for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create policy task_events_owner_select on public.task_events for select to authenticated using ((select auth.uid()) = user_id);
create policy task_events_owner_insert on public.task_events for insert to authenticated with check (
  (select auth.uid()) = user_id
  and exists (select 1 from public.tasks t where t.id = task_id and t.user_id = (select auth.uid()))
);

create policy approvals_owner_select on public.approvals for select to authenticated using ((select auth.uid()) = user_id);
create policy approvals_owner_insert on public.approvals for insert to authenticated with check (
  (select auth.uid()) = user_id
  and exists (select 1 from public.tasks t where t.id = task_id and t.user_id = (select auth.uid()))
);
create policy approvals_owner_update on public.approvals for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create policy remote_commands_owner_select on public.remote_commands for select to authenticated using ((select auth.uid()) = user_id);
create policy remote_commands_owner_insert on public.remote_commands for insert to authenticated with check (
  (select auth.uid()) = user_id
  and exists (select 1 from public.devices d where d.id = target_device_id and d.user_id = (select auth.uid()) and d.revoked_at is null)
);
create policy remote_commands_owner_update on public.remote_commands for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create policy audit_events_owner_select on public.audit_events for select to authenticated using ((select auth.uid()) = user_id);
create policy audit_events_owner_insert on public.audit_events for insert to authenticated with check ((select auth.uid()) = user_id);

create policy email_connections_owner_select on public.email_connections for select to authenticated using ((select auth.uid()) = user_id);
create policy email_connections_owner_insert on public.email_connections for insert to authenticated with check ((select auth.uid()) = user_id);
create policy email_connections_owner_update on public.email_connections for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy email_connections_owner_delete on public.email_connections for delete to authenticated using ((select auth.uid()) = user_id);

-- Explicit grants are required by the current Data API exposure model.
grant usage on schema public to authenticated;
grant select, insert, update on public.devices, public.agents, public.tasks, public.remote_commands, public.email_connections to authenticated;
grant select, insert on public.task_events, public.audit_events to authenticated;
grant select, insert on public.approvals to authenticated;
grant update (status, decision_note, decided_at, applied_at, updated_at) on public.approvals to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- A single latest frame per device. Storage RLS keeps frames private to the
-- authenticated user's first path segment: <user-id>/<device-id>/latest.webp.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('screen-frames', 'screen-frames', false, 1572864, array['image/webp', 'image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy screen_frames_owner_select on storage.objects for select to authenticated using (
  bucket_id = 'screen-frames' and (storage.foldername(name))[1] = (select auth.uid())::text
);
create policy screen_frames_owner_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'screen-frames' and (storage.foldername(name))[1] = (select auth.uid())::text
);
create policy screen_frames_owner_update on storage.objects for update to authenticated using (
  bucket_id = 'screen-frames' and (storage.foldername(name))[1] = (select auth.uid())::text
) with check (
  bucket_id = 'screen-frames' and (storage.foldername(name))[1] = (select auth.uid())::text
);
create policy screen_frames_owner_delete on storage.objects for delete to authenticated using (
  bucket_id = 'screen-frames' and (storage.foldername(name))[1] = (select auth.uid())::text
);

-- Realtime is intentionally enabled only for compact control-plane tables.
do $$
declare
  table_name text;
begin
  foreach table_name in array array['devices', 'agents', 'tasks', 'task_events', 'approvals', 'remote_commands']
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = table_name
    ) then
      execute format('alter publication supabase_realtime add table public.%I', table_name);
    end if;
  end loop;
end $$;
