-- Phase 10: Cached, model-pinned explanations for files, folded folders, and AI role classification

alter table public.explanations
  alter column file_id drop not null;

alter table public.explanations
  add column if not exists target_kind text not null default 'file'
    check (target_kind in ('file', 'folder', 'role')),
  add column if not exists target_key text not null default '',
  add column if not exists model text not null default '';

create unique index if not exists idx_explanations_cache_key
  on public.explanations (organization_id, target_kind, target_key, content_hash, model);
