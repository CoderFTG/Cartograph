-- Allow authenticated users to register their active Clerk organization row on first analysis

create policy "organizations_insert_active_org"
  on public.organizations
  for insert
  to authenticated
  with check (
    id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id'))
  );
