-- Phase 12: Scoped read-only snapshot RPC for the Cartograph agent tool surface.
-- Reads a single completed analysis and its graph rows for a verified
-- (analysis_id, organization_id) pair without requiring a service_role key.

create or replace function public.get_agent_analysis_snapshot(
  p_analysis_id uuid,
  p_organization_id text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_analysis jsonb;
  v_files jsonb;
  v_file_roles jsonb;
  v_edges jsonb;
  v_routes jsonb;
begin
  select jsonb_build_object(
    'id', a.id,
    'status', a.status,
    'adapter', a.adapter,
    'coverage', a.coverage,
    'completed_at', a.completed_at,
    'created_at', a.created_at,
    'repo_url', p.repo_url
  )
  into v_analysis
  from public.analyses a
  join public.projects p on p.id = a.project_id
  where a.id = p_analysis_id
    and a.organization_id = p_organization_id
    and a.status = 'completed';

  if v_analysis is null then
    return null;
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', f.id,
        'path', f.path,
        'folder', f.folder,
        'extension', f.extension,
        'line_count', f.line_count,
        'content_hash', f.content_hash,
        'fan_in', f.fan_in,
        'fan_out', f.fan_out
      )
      order by f.path asc, f.id asc
    ),
    '[]'::jsonb
  )
  into v_files
  from public.files f
  where f.analysis_id = p_analysis_id
    and f.organization_id = p_organization_id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'file_id', fr.file_id,
        'role', fr.role
      )
      order by fr.id asc
    ),
    '[]'::jsonb
  )
  into v_file_roles
  from public.file_roles fr
  where fr.analysis_id = p_analysis_id
    and fr.organization_id = p_organization_id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'source_file_id', e.source_file_id,
        'target_file_id', e.target_file_id,
        'kind', e.kind,
        'resolved', e.resolved
      )
      order by e.id asc
    ),
    '[]'::jsonb
  )
  into v_edges
  from public.edges e
  where e.analysis_id = p_analysis_id
    and e.organization_id = p_organization_id
    and e.resolved = true;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'file_id', r.file_id,
        'method', r.method,
        'path', r.path
      )
      order by r.path asc, r.id asc
    ),
    '[]'::jsonb
  )
  into v_routes
  from public.routes r
  where r.analysis_id = p_analysis_id
    and r.organization_id = p_organization_id;

  return jsonb_build_object(
    'analysis', v_analysis,
    'files', v_files,
    'file_roles', v_file_roles,
    'edges', v_edges,
    'routes', v_routes
  );
end;
$$;

revoke all on function public.get_agent_analysis_snapshot(uuid, text) from public;
grant execute on function public.get_agent_analysis_snapshot(uuid, text) to anon, authenticated;
