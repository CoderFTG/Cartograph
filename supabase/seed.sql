-- Phase 2 seed data: two organizations with distinct projects and analyses
-- so RLS isolation can be verified across organization switches.
--
-- Clerk organization mapping:
--   1. 'org_3N0IY2l7qF7us0akNrzxxvw3xWA' -> Primary Clerk organization.
--   2. 'org_seed_secondary_team'       -> Placeholder for a second Clerk
--      organization. To test switching in the Clerk OrganizationSwitcher UI,
--      create a second organization in Clerk and replace
--      'org_seed_secondary_team' below (in organizations, projects, and
--      analyses) with that Clerk organization's `org_...` ID before seeding.

insert into public.organizations (id, name) values
  ('org_3N0IY2l7qF7us0akNrzxxvw3xWA', 'Tanishq''s Organization'),
  ('org_seed_secondary_team', 'Acme Engineering')
on conflict (id) do update set name = excluded.name;

insert into public.projects (id, organization_id, name, repo_url, default_branch) values
  ('11111111-1111-4111-8111-111111111101', 'org_3N0IY2l7qF7us0akNrzxxvw3xWA', 'cartograph', 'https://github.com/coderftg/cartograph', 'main'),
  ('11111111-1111-4111-8111-111111111102', 'org_3N0IY2l7qF7us0akNrzxxvw3xWA', 'next-commerce', 'https://github.com/vercel/commerce', 'main'),
  ('22222222-2222-4222-8222-222222222201', 'org_seed_secondary_team', 'acme-api', 'https://github.com/acme/acme-api', 'main')
on conflict (id) do nothing;

insert into public.analyses (
  id,
  organization_id,
  project_id,
  status,
  commit_sha,
  file_count,
  edge_count,
  error_message,
  started_at,
  completed_at,
  created_at
) values
  (
    'aaaa1111-1111-4111-8111-111111111101',
    'org_3N0IY2l7qF7us0akNrzxxvw3xWA',
    '11111111-1111-4111-8111-111111111101',
    'completed',
    'dae75df',
    42,
    118,
    null,
    now() - interval '2 hours',
    now() - interval '1 hour 59 minutes',
    now() - interval '2 hours'
  ),
  (
    'aaaa1111-1111-4111-8111-111111111102',
    'org_3N0IY2l7qF7us0akNrzxxvw3xWA',
    '11111111-1111-4111-8111-111111111102',
    'parsing',
    '9f3c21a',
    19,
    0,
    null,
    now() - interval '10 minutes',
    null,
    now() - interval '10 minutes'
  ),
  (
    'aaaa1111-1111-4111-8111-111111111103',
    'org_3N0IY2l7qF7us0akNrzxxvw3xWA',
    '11111111-1111-4111-8111-111111111101',
    'failed',
    '0382d61',
    0,
    0,
    'Repository exceeded file limit.',
    now() - interval '1 day',
    now() - interval '23 hours 59 minutes',
    now() - interval '1 day'
  ),
  (
    'bbbb2222-2222-4222-8222-222222222201',
    'org_seed_secondary_team',
    '22222222-2222-4222-8222-222222222201',
    'completed',
    '7c4e110',
    87,
    245,
    null,
    now() - interval '3 hours',
    now() - interval '2 hours 58 minutes',
    now() - interval '3 hours'
  )
on conflict (id) do nothing;
