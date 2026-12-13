-- Read-only health check for a ShopSheet database. Every row should say ok = true.
with checks(name, ok) as (
  values
  ('7 app tables exist',
    (select count(*) = 7 from pg_tables where schemaname = 'public'
      and tablename in ('shops','memberships','service_presets','customers','vehicles','jobs','job_photos'))),
  ('row-level security on every app table',
    (select bool_and(rowsecurity) from pg_tables where schemaname = 'public'
      and tablename in ('shops','memberships','service_presets','customers','vehicles','jobs','job_photos'))),
  ('no DELETE policies (soft delete only)',
    (select count(*) = 0 from pg_policies where schemaname = 'public' and cmd = 'DELETE')),
  ('workflow trigger installed',
    exists (select 1 from pg_trigger where tgname = 'jobs_before_write')),
  ('admin-column guards installed',
    (select count(*) = 4 from pg_trigger where tgname in ('customers_guard','vehicles_guard','photos_guard','customers_guard_ins'))),
  ('create_shop callable by signed-in users only',
    has_function_privilege('authenticated', 'public.create_shop(text,text)', 'execute')
    and not has_function_privilege('anon', 'public.create_shop(text,text)', 'execute')),
  ('user_id_by_email hidden from browsers',
    not has_function_privilege('authenticated', 'public.user_id_by_email(text)', 'execute')
    and not has_function_privilege('anon', 'public.user_id_by_email(text)', 'execute')),
  ('private job-files bucket',
    exists (select 1 from storage.buckets where id = 'job-files' and public = false)),
  ('4 storage policies',
    (select count(*) = 4 from pg_policies where schemaname = 'storage' and policyname like 'job_files_%')),
  ('jobs published for realtime',
    exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'jobs')),
  ('migration history recorded',
    (select count(*) >= 2 from supabase_migrations.schema_migrations where version like '20261213%'))
)
select name, ok from checks;
