-- Phase 7/8 concurrency guard: at most one non-failed analysis per project at a time.
-- Failed analyses may be retried by creating a fresh analysis row.
create unique index if not exists idx_analyses_one_non_failed_per_project
  on public.analyses (project_id)
  where (status <> 'failed');
