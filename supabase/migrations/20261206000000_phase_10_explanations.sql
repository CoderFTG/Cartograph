-- Phase 10: Cached, model-pinned explanations for files, folded folders, and AI role classification

alter table public.explanations
  alter column file_id drop not null;

alter table public.explanations
  add column if not exists target_kind text not null default 'file'
    check (target_kind in ('file', 'folder', 'role')),
  add column if not exists target_key text not null default '',
  add column if not exists model text not null default '';

-- Backfill target_key from files.path for any legacy file explanation rows.
update public.explanations e
set target_key = f.path
from public.files f
where e.file_id = f.id
  and e.target_key = '';

-- Remove obsolete legacy rows that lack a model or target_key, or keep only the newest row per cache key.
delete from public.explanations
where model = '' or target_key = '';

delete from public.explanations e
using (
  select id,
    row_number() over (
      partition by organization_id, target_kind, target_key, content_hash, model
      order by created_at desc, id desc
    ) as rn
  from public.explanations
) ranked
where e.id = ranked.id
  and ranked.rn > 1;

create unique index if not exists idx_explanations_cache_key
  on public.explanations (organization_id, target_kind, target_key, content_hash, model);

-- Allow starting a fresh re-analysis when the previous run is already completed,
-- while still blocking concurrent active (queued/fetching/selecting/parsing/storing) runs.
drop index if exists public.idx_analyses_one_non_failed_per_project;
create unique index if not exists idx_analyses_one_active_per_project
  on public.analyses (project_id)
  where (status not in ('completed', 'failed'));
