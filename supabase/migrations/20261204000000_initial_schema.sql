-- Phase 2: Initial schema and row-level security
-- Every table owns its rows through a foreign key to public.organizations(id)
-- with ON DELETE CASCADE, and RLS policies read the organization claim off the
-- Clerk session JWT.

create table public.organizations (
  id text primary key,
  name text not null,
  created_at timestamptz not null default now()
);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  name text not null,
  repo_url text not null,
  default_branch text not null default 'main',
  created_at timestamptz not null default now(),
  unique (id, organization_id)
);

create table public.analyses (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  project_id uuid not null,
  status text not null check (status in ('queued', 'cloning', 'parsing', 'completed', 'failed')),
  commit_sha text,
  file_count integer not null default 0,
  edge_count integer not null default 0,
  error_message text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, organization_id),
  foreign key (project_id, organization_id)
    references public.projects(id, organization_id) on delete cascade
);

create table public.files (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  analysis_id uuid not null,
  path text not null,
  language text not null,
  parsed boolean not null default true,
  skip_reason text,
  created_at timestamptz not null default now(),
  unique (id, analysis_id, organization_id),
  foreign key (analysis_id, organization_id)
    references public.analyses(id, organization_id) on delete cascade
);

create table public.edges (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  analysis_id uuid not null,
  source_file_id uuid not null,
  target_file_id uuid,
  specifier text not null,
  kind text not null,
  resolved boolean not null default true,
  unresolved_reason text,
  created_at timestamptz not null default now(),
  foreign key (analysis_id, organization_id)
    references public.analyses(id, organization_id) on delete cascade,
  foreign key (source_file_id, analysis_id, organization_id)
    references public.files(id, analysis_id, organization_id) on delete cascade,
  foreign key (target_file_id, analysis_id, organization_id)
    references public.files(id, analysis_id, organization_id) on delete cascade
);

create table public.routes (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  analysis_id uuid not null,
  file_id uuid not null,
  method text not null,
  path text not null,
  created_at timestamptz not null default now(),
  foreign key (analysis_id, organization_id)
    references public.analyses(id, organization_id) on delete cascade,
  foreign key (file_id, analysis_id, organization_id)
    references public.files(id, analysis_id, organization_id) on delete cascade
);

create table public.explanations (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  analysis_id uuid not null,
  file_id uuid not null,
  content_hash text not null,
  summary text not null,
  created_at timestamptz not null default now(),
  foreign key (analysis_id, organization_id)
    references public.analyses(id, organization_id) on delete cascade,
  foreign key (file_id, analysis_id, organization_id)
    references public.files(id, analysis_id, organization_id) on delete cascade
);

create table public.file_roles (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  analysis_id uuid not null,
  file_id uuid not null,
  role text not null,
  source text not null,
  created_at timestamptz not null default now(),
  foreign key (analysis_id, organization_id)
    references public.analyses(id, organization_id) on delete cascade,
  foreign key (file_id, analysis_id, organization_id)
    references public.files(id, analysis_id, organization_id) on delete cascade
);

create table public.insights (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  analysis_id uuid not null,
  kind text not null,
  title text not null,
  body text not null,
  created_at timestamptz not null default now(),
  foreign key (analysis_id, organization_id)
    references public.analyses(id, organization_id) on delete cascade
);

-- Indexes for foreign keys and RLS organization_id predicates
create index idx_projects_organization_id on public.projects (organization_id);
create index idx_analyses_organization_id on public.analyses (organization_id);
create index idx_analyses_project_id on public.analyses (project_id);
create index idx_analyses_org_created_at on public.analyses (organization_id, created_at desc);
create index idx_files_organization_id on public.files (organization_id);
create index idx_files_analysis_id on public.files (analysis_id);
create index idx_edges_organization_id on public.edges (organization_id);
create index idx_edges_analysis_id on public.edges (analysis_id);
create index idx_edges_source_file_id on public.edges (source_file_id);
create index idx_edges_target_file_id on public.edges (target_file_id);
create index idx_routes_organization_id on public.routes (organization_id);
create index idx_routes_analysis_id on public.routes (analysis_id);
create index idx_routes_file_id on public.routes (file_id);
create index idx_explanations_organization_id on public.explanations (organization_id);
create index idx_explanations_analysis_id on public.explanations (analysis_id);
create index idx_explanations_file_id on public.explanations (file_id);
create index idx_file_roles_organization_id on public.file_roles (organization_id);
create index idx_file_roles_analysis_id on public.file_roles (analysis_id);
create index idx_file_roles_file_id on public.file_roles (file_id);
create index idx_insights_organization_id on public.insights (organization_id);
create index idx_insights_analysis_id on public.insights (analysis_id);

-- Grant table access to authenticated role (RLS enforces row ownership)
grant select, insert, update, delete on table
  public.organizations,
  public.projects,
  public.analyses,
  public.files,
  public.edges,
  public.routes,
  public.explanations,
  public.file_roles,
  public.insights
to authenticated;

-- Enable Row-Level Security on every table
alter table public.organizations enable row level security;
alter table public.projects enable row level security;
alter table public.analyses enable row level security;
alter table public.files enable row level security;
alter table public.edges enable row level security;
alter table public.routes enable row level security;
alter table public.explanations enable row level security;
alter table public.file_roles enable row level security;
alter table public.insights enable row level security;

-- Automatically enable RLS on any future table created in public
create or replace function public.ensure_rls_on_new_public_table()
returns event_trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  obj record;
begin
  for obj in
    select object_identity
    from pg_event_trigger_ddl_commands()
    where command_tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      and schema_name = 'public'
  loop
    execute format('alter table %s enable row level security', obj.object_identity);
  end loop;
end;
$$;

create event trigger ensure_rls_on_new_public_table_trigger
  on ddl_command_end
  when tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
  execute function public.ensure_rls_on_new_public_table();

-- Organizations policy: visible only when token's active org matches id
create policy "organizations_select_active_org"
  on public.organizations
  for select
  to authenticated
  using (
    id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id'))
  );

-- Macro-style uniform policies for all eight tenant-owned tables
create policy "projects_org_select" on public.projects for select to authenticated
  using (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
create policy "projects_org_insert" on public.projects for insert to authenticated
  with check (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
create policy "projects_org_update" on public.projects for update to authenticated
  using (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')))
  with check (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
create policy "projects_org_delete" on public.projects for delete to authenticated
  using (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));

create policy "analyses_org_select" on public.analyses for select to authenticated
  using (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
create policy "analyses_org_insert" on public.analyses for insert to authenticated
  with check (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
create policy "analyses_org_update" on public.analyses for update to authenticated
  using (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')))
  with check (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
create policy "analyses_org_delete" on public.analyses for delete to authenticated
  using (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));

create policy "files_org_select" on public.files for select to authenticated
  using (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
create policy "files_org_insert" on public.files for insert to authenticated
  with check (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
create policy "files_org_update" on public.files for update to authenticated
  using (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')))
  with check (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
create policy "files_org_delete" on public.files for delete to authenticated
  using (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));

create policy "edges_org_select" on public.edges for select to authenticated
  using (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
create policy "edges_org_insert" on public.edges for insert to authenticated
  with check (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
create policy "edges_org_update" on public.edges for update to authenticated
  using (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')))
  with check (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
create policy "edges_org_delete" on public.edges for delete to authenticated
  using (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));

create policy "routes_org_select" on public.routes for select to authenticated
  using (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
create policy "routes_org_insert" on public.routes for insert to authenticated
  with check (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
create policy "routes_org_update" on public.routes for update to authenticated
  using (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')))
  with check (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
create policy "routes_org_delete" on public.routes for delete to authenticated
  using (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));

create policy "explanations_org_select" on public.explanations for select to authenticated
  using (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
create policy "explanations_org_insert" on public.explanations for insert to authenticated
  with check (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
create policy "explanations_org_update" on public.explanations for update to authenticated
  using (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')))
  with check (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
create policy "explanations_org_delete" on public.explanations for delete to authenticated
  using (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));

create policy "file_roles_org_select" on public.file_roles for select to authenticated
  using (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
create policy "file_roles_org_insert" on public.file_roles for insert to authenticated
  with check (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
create policy "file_roles_org_update" on public.file_roles for update to authenticated
  using (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')))
  with check (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
create policy "file_roles_org_delete" on public.file_roles for delete to authenticated
  using (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));

create policy "insights_org_select" on public.insights for select to authenticated
  using (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
create policy "insights_org_insert" on public.insights for insert to authenticated
  with check (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
create policy "insights_org_update" on public.insights for update to authenticated
  using (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')))
  with check (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
create policy "insights_org_delete" on public.insights for delete to authenticated
  using (organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id')));
