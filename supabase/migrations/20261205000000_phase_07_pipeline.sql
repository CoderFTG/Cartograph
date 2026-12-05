-- Phase 7: Pipeline stages, parsed graph storage, and per-analysis Realtime broadcast

-- 1. Enforce one project row per repository URL within an organization
alter table public.projects
  add constraint projects_org_repo_url_key unique (organization_id, repo_url);

-- 2. Extend analyses with named pipeline stages, failure stage, coverage, and updated_at
alter table public.analyses
  drop constraint if exists analyses_status_check;

update public.analyses
  set status = 'fetching'
  where status = 'cloning';

alter table public.analyses
  add constraint analyses_status_check
  check (status in ('queued', 'fetching', 'selecting', 'parsing', 'storing', 'completed', 'failed'));

alter table public.analyses
  add column if not exists stage_message text,
  add column if not exists failed_stage text check (failed_stage in ('fetching', 'selecting', 'parsing', 'storing')),
  add column if not exists adapter text,
  add column if not exists coverage jsonb,
  add column if not exists updated_at timestamptz not null default now();

create or replace function public.set_analyses_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists analyses_set_updated_at on public.analyses;
create trigger analyses_set_updated_at
  before update on public.analyses
  for each row
  execute function public.set_analyses_updated_at();

-- 3. Extend files with graph metadata needed by the explorer
alter table public.files
  add column if not exists folder text not null default '.',
  add column if not exists extension text not null default '',
  add column if not exists line_count integer not null default 0,
  add column if not exists content_hash text not null default '',
  add column if not exists fan_in integer not null default 0,
  add column if not exists fan_out integer not null default 0;

alter table public.files
  add constraint files_analysis_path_key unique (analysis_id, path);

-- 4. Broadcast stage transitions over private per-analysis Realtime channels
create or replace function public.broadcast_analysis_stage()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, realtime
as $$
begin
  if tg_op = 'INSERT'
     or new.status is distinct from old.status
     or new.stage_message is distinct from old.stage_message
     or new.failed_stage is distinct from old.failed_stage
     or new.error_message is distinct from old.error_message then
    perform realtime.send(
      jsonb_build_object(
        'stage', new.status,
        'message', coalesce(new.stage_message, ''),
        'failed_stage', new.failed_stage,
        'error_message', new.error_message
      ),
      'stage',
      'analysis:' || new.id::text,
      true
    );
  end if;
  return new;
end;
$$;

revoke all on function public.broadcast_analysis_stage() from public, anon, authenticated;

drop trigger if exists analyses_broadcast_stage on public.analyses;
create trigger analyses_broadcast_stage
  after insert or update of status, stage_message, failed_stage, error_message
  on public.analyses
  for each row
  execute function public.broadcast_analysis_stage();

-- 5. Authorize Realtime broadcast subscriptions only for the owning organization
drop policy if exists "analyses_realtime_broadcast_select" on realtime.messages;
create policy "analyses_realtime_broadcast_select"
  on realtime.messages
  for select
  to authenticated
  using (
    extension = 'broadcast'
    and exists (
      select 1
      from public.analyses a
      where realtime.topic() = 'analysis:' || a.id::text
        and a.organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id'))
    )
  );
