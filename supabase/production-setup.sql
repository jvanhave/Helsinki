-- ShopSheet production setup: run once in a NEW, empty Supabase project
-- (Dashboard → SQL Editor → New query → paste → Run). Generated from supabase/migrations.
begin;

-- ===== 20261213000000_init.sql =====
-- ShopSheet initial schema: multi-shop job records for small mobile/fleet repair shops.
--
-- Security model (enforced in the database, not the browser):
--   * Every row belongs to a shop (shop_id). Row-level security only shows rows of
--     shops where the caller has an ACTIVE membership.
--   * Roles: owner > admin > tech. Admin-only actions (pricing, presets, labor rates,
--     deleting, reopening invoiced jobs) are checked by triggers, so a tech calling
--     the REST API directly cannot bypass them.
--   * Nothing is hard-deleted by app users: there is no DELETE policy. "Delete" sets
--     deleted_at, which an admin can undo.
--   * Job workflow gates (VIN/mileage before Completed, invoice # before Invoiced,
--     signature when required) are re-checked by a trigger.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- shops & members

create table public.shops (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 120),
  phone text not null default '',
  email text not null default '',
  address text not null default '',
  -- Pricing settings (Stage 2). Percentages are whole numbers, e.g. 20 = 20 %.
  default_labor_rate numeric(10,2) not null default 125 check (default_labor_rate >= 0),
  parts_markup_pct numeric(6,2) not null default 20 check (parts_markup_pct >= 0),
  shop_supplies_pct numeric(6,2) not null default 10 check (shop_supplies_pct >= 0),
  shop_supplies_cap numeric(10,2) check (shop_supplies_cap is null or shop_supplies_cap >= 0),
  tax_rate_pct numeric(6,3) not null default 0 check (tax_rate_pct >= 0),
  tax_parts boolean not null default true,
  tax_labor boolean not null default false,
  auto_file_days int not null default 30 check (auto_file_days between 1 and 3650),
  signature_default boolean not null default false,
  next_job_number int not null default 1001,
  created_at timestamptz not null default now()
);

create table public.memberships (
  shop_id uuid not null references public.shops(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','admin','tech')),
  display_name text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (shop_id, user_id)
);
create index on public.memberships(user_id);

-- Helper predicates. SECURITY DEFINER so they can read memberships without
-- recursing through memberships' own RLS policy.
create or replace function public.is_member(p_shop uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships
                 where shop_id = p_shop and user_id = auth.uid() and active);
$$;

create or replace function public.is_admin(p_shop uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships
                 where shop_id = p_shop and user_id = auth.uid() and active
                   and role in ('owner','admin'));
$$;

-- --------------------------------------------------------------- service presets

create table public.service_presets (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  label text not null check (length(trim(label)) between 1 and 80),
  detail text not null default '',
  default_hours numeric(6,2) not null default 0.5 check (default_hours >= 0),
  invoice_text text not null default '',
  sort int not null default 0,
  archived boolean not null default false,
  created_at timestamptz not null default now()
);
create index on public.service_presets(shop_id);

-- ------------------------------------------------------------ customers & units

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 160),
  phone text not null default '',
  email text not null default '',
  notes text not null default '',
  labor_rate numeric(10,2) check (labor_rate is null or labor_rate >= 0), -- null = shop default
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index on public.customers(shop_id);
create unique index customers_shop_name_uniq on public.customers(shop_id, lower(name)) where deleted_at is null;

create table public.vehicles (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  customer_id uuid references public.customers(id),
  unit_number text not null default '',
  unit_type text not null default 'truck' check (unit_type in ('truck','trailer','reefer','other')),
  vin text not null default '',
  year text not null default '',
  make text not null default '',
  model text not null default '',
  last_mileage text not null default '',
  dot_inspected_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index on public.vehicles(shop_id);
create index on public.vehicles(customer_id);

-- --------------------------------------------------------------------------- jobs

create table public.jobs (
  id uuid primary key,                       -- generated on the device so offline jobs keep their id
  shop_id uuid not null references public.shops(id) on delete cascade,
  number int,                                 -- assigned by trigger, per shop
  status text not null default 'open' check (status in ('open','completed','invoiced')),
  customer_id uuid references public.customers(id),
  vehicle_id uuid references public.vehicles(id),
  data jsonb not null default '{}'::jsonb,    -- complaints, labor, parts, checklist, signature...
  version int not null default 1,             -- optimistic concurrency for offline sync
  invoice_number text,
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id),
  completed_at timestamptz,
  invoiced_at timestamptz,
  deleted_at timestamptz,
  deleted_by uuid references auth.users(id),
  unique (shop_id, number)
);
create index on public.jobs(shop_id, status) where deleted_at is null;
create index on public.jobs(vehicle_id);

create table public.job_photos (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  job_id uuid not null references public.jobs(id) on delete cascade,
  storage_path text not null,
  caption text not null default '',
  kind text not null default 'photo' check (kind in ('photo','part_invoice','signature')),
  ref_id text,                                -- complaint or part id inside job data
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index on public.job_photos(job_id);

-- ------------------------------------------------------------------- triggers

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at := now(); return new; end $$;

create trigger customers_touch before update on public.customers
  for each row execute function public.touch_updated_at();
create trigger vehicles_touch before update on public.vehicles
  for each row execute function public.touch_updated_at();

-- Only admins may soft-delete/restore, or change a customer's labor rate.
create or replace function public.guard_admin_columns() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.shop_id is distinct from old.shop_id then
    raise exception 'Records cannot move between shops' using errcode = '42501';
  end if;
  if new.deleted_at is distinct from old.deleted_at and not is_admin(old.shop_id) then
    raise exception 'Only an admin can delete or restore records' using errcode = '42501';
  end if;
  if tg_table_name = 'customers' and new.labor_rate is distinct from old.labor_rate
     and not is_admin(old.shop_id) then
    raise exception 'Only an admin can change a labor rate' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger customers_guard before update on public.customers
  for each row execute function public.guard_admin_columns();
create trigger vehicles_guard before update on public.vehicles
  for each row execute function public.guard_admin_columns();
create trigger photos_guard before update on public.job_photos
  for each row execute function public.guard_admin_columns();

-- Customer labor rates set on insert also need admin rights.
create or replace function public.guard_customer_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.labor_rate is not null and not is_admin(new.shop_id) then
    raise exception 'Only an admin can set a labor rate' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger customers_guard_ins before insert on public.customers
  for each row execute function public.guard_customer_insert();

-- Workflow gates. Mirrors src/lib/workflow.ts; the database is the authority.
create or replace function public.job_gate_errors(j public.jobs) returns text[]
language plpgsql stable as $$
declare
  errs text[] := '{}';
  unit_type text := coalesce(j.data #>> '{unit,unitType}', 'truck');
begin
  if j.status in ('completed','invoiced') then
    if coalesce(trim(j.data #>> '{unit,vin}'), '') = '' then
      errs := array_append(errs, 'VIN is required before Completed');
    end if;
    if unit_type in ('truck','reefer') and coalesce(trim(j.data #>> '{unit,mileage}'), '') = '' then
      errs := array_append(errs, (case when unit_type = 'reefer' then 'Engine hours are' else 'Mileage is' end)
                      || ' required before Completed');
    end if;
    if coalesce((j.data #>> '{signature,required}')::boolean, false)
       and coalesce(j.data #>> '{signature,path}', '') = '' then
      errs := array_append(errs, 'Customer signature is required before Completed');
    end if;
  end if;
  if j.status = 'invoiced' and coalesce(trim(j.invoice_number), '') = '' then
    errs := array_append(errs, 'Invoice number is required before Invoiced');
  end if;
  return errs;
end $$;

create or replace function public.jobs_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  errs text[];
  rank_old int;
  rank_new int;
begin
  if tg_op = 'INSERT' then
    -- per-shop sequential job number
    update shops set next_job_number = next_job_number + 1
      where id = new.shop_id returning next_job_number - 1 into new.number;
    new.version := 1;
    new.created_at := now();
    new.deleted_at := null;
    if new.status <> 'open' then
      raise exception 'New jobs start as Open' using errcode = '23514';
    end if;
  else
    if new.shop_id is distinct from old.shop_id or new.number is distinct from old.number
       or new.created_by is distinct from old.created_by then
      raise exception 'Job identity fields are read-only' using errcode = '42501';
    end if;
    if new.deleted_at is distinct from old.deleted_at and not is_admin(old.shop_id) then
      raise exception 'Only an admin can delete or restore a job' using errcode = '42501';
    end if;
    -- Invoiced jobs are locked for techs; admins may edit or reopen them.
    if old.status = 'invoiced' and not is_admin(old.shop_id)
       and (new.data is distinct from old.data or new.status is distinct from old.status
            or new.invoice_number is distinct from old.invoice_number) then
      raise exception 'Invoiced jobs can only be changed by an admin' using errcode = '42501';
    end if;
    rank_old := array_position(array['open','completed','invoiced'], old.status);
    rank_new := array_position(array['open','completed','invoiced'], new.status);
    if rank_new > rank_old + 1 then
      raise exception 'A job must be Completed before it is Invoiced' using errcode = '23514';
    end if;
    if rank_new < rank_old and not is_admin(old.shop_id) and old.status = 'invoiced' then
      raise exception 'Only an admin can reopen an invoiced job' using errcode = '42501';
    end if;
    new.version := old.version + 1;
    new.created_at := old.created_at;
  end if;

  errs := job_gate_errors(new);
  if array_length(errs, 1) > 0 then
    raise exception '%', array_to_string(errs, '; ') using errcode = '23514';
  end if;

  if new.status in ('completed','invoiced') and (tg_op = 'INSERT' or old.status = 'open') then
    new.completed_at := now();
  elsif new.status = 'open' then
    new.completed_at := null;
  end if;
  if new.status = 'invoiced' and (tg_op = 'INSERT' or old.status <> 'invoiced') then
    new.invoiced_at := now();
  elsif new.status <> 'invoiced' then
    new.invoiced_at := null;
  end if;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;

create trigger jobs_before_write before insert or update on public.jobs
  for each row execute function public.jobs_before_write();

-- Settings and presets: admin only (RLS below), plus protect counters.
create or replace function public.guard_shop_update() returns trigger
language plpgsql as $$
begin
  if new.next_job_number is distinct from old.next_job_number
     and current_setting('role', true) = 'authenticated'
     and pg_trigger_depth() = 1 then
    raise exception 'next_job_number is managed by the database' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger shops_guard before update on public.shops
  for each row execute function public.guard_shop_update();

-- --------------------------------------------------------------- shop creation

-- Self-serve: any signed-in user can create a shop and becomes its owner.
create or replace function public.create_shop(p_name text, p_display_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_shop uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if (select count(*) from memberships where user_id = auth.uid() and role = 'owner') >= 5 then
    raise exception 'Shop limit reached' using errcode = '54000';
  end if;
  insert into shops(name) values (trim(p_name)) returning id into v_shop;
  insert into memberships(shop_id, user_id, role, display_name)
    values (v_shop, auth.uid(), 'owner', coalesce(nullif(trim(p_display_name), ''), 'Owner'));
  insert into service_presets(shop_id, label, detail, default_hours, invoice_text, sort) values
    (v_shop, 'DOT annual inspection', 'Annual inspection per 49 CFR 396.17', 1,
     'Annual DOT Inspection: Performed a complete periodic inspection per 49 CFR 396.17 and Appendix G, completed the inspection report, and applied the inspection decal.', 1),
    (v_shop, 'Chassis grease', 'Grease all chassis fittings', 0.5,
     'Chassis Lubrication: Lubricated all chassis grease fittings, including steering linkage, kingpins, suspension pivots, slack adjusters, U-joints, slip splines, and fifth wheel where equipped.', 2),
    (v_shop, 'Reefer PM', 'Refrigeration unit preventive maintenance', 1,
     'Refrigeration Unit PM: Replaced fuel, oil, and air filters, changed engine oil, and verified unit operation.', 3),
    (v_shop, 'Diagnostic scan', 'ECM hook-up and fault-code scan', 1,
     'Computer Diagnostic: Connected to the vehicle data bus, retrieved fault codes, and performed an initial electronic system evaluation.', 4);
  return v_shop;
end $$;
revoke all on function public.create_shop(text, text) from public, anon;
grant execute on function public.create_shop(text, text) to authenticated;

-- ------------------------------------------------------------ row-level security

alter table public.shops enable row level security;
alter table public.memberships enable row level security;
alter table public.service_presets enable row level security;
alter table public.customers enable row level security;
alter table public.vehicles enable row level security;
alter table public.jobs enable row level security;
alter table public.job_photos enable row level security;

create policy shops_read on public.shops for select to authenticated using (is_member(id));
create policy shops_admin_update on public.shops for update to authenticated
  using (is_admin(id)) with check (is_admin(id));

-- Members see the roster of their shops; changes go through the team API (service role).
create policy members_read on public.memberships for select to authenticated
  using (user_id = auth.uid() or is_member(shop_id));

create policy presets_read on public.service_presets for select to authenticated using (is_member(shop_id));
create policy presets_admin_ins on public.service_presets for insert to authenticated with check (is_admin(shop_id));
create policy presets_admin_upd on public.service_presets for update to authenticated
  using (is_admin(shop_id)) with check (is_admin(shop_id));

-- customers, vehicles, jobs, photos: members read/insert/update; triggers guard admin-only columns.
create policy customers_read on public.customers for select to authenticated using (is_member(shop_id));
create policy customers_ins on public.customers for insert to authenticated with check (is_member(shop_id));
create policy customers_upd on public.customers for update to authenticated
  using (is_member(shop_id)) with check (is_member(shop_id));

create policy vehicles_read on public.vehicles for select to authenticated using (is_member(shop_id));
create policy vehicles_ins on public.vehicles for insert to authenticated with check (is_member(shop_id));
create policy vehicles_upd on public.vehicles for update to authenticated
  using (is_member(shop_id)) with check (is_member(shop_id));

create policy jobs_read on public.jobs for select to authenticated using (is_member(shop_id));
create policy jobs_ins on public.jobs for insert to authenticated with check (is_member(shop_id));
create policy jobs_upd on public.jobs for update to authenticated
  using (is_member(shop_id)) with check (is_member(shop_id));

create policy photos_read on public.job_photos for select to authenticated using (is_member(shop_id));
create policy photos_ins on public.job_photos for insert to authenticated
  with check (is_member(shop_id) and exists (select 1 from jobs where jobs.id = job_id and jobs.shop_id = job_photos.shop_id));
create policy photos_upd on public.job_photos for update to authenticated
  using (is_member(shop_id)) with check (is_member(shop_id));

-- Customer/vehicle/job foreign keys must stay inside the same shop.
create or replace function public.guard_same_shop() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'vehicles' and new.customer_id is not null
     and not exists (select 1 from customers where id = new.customer_id and shop_id = new.shop_id) then
    raise exception 'Customer belongs to another shop' using errcode = '42501';
  end if;
  if tg_table_name = 'jobs' then
    if new.customer_id is not null
       and not exists (select 1 from customers where id = new.customer_id and shop_id = new.shop_id) then
      raise exception 'Customer belongs to another shop' using errcode = '42501';
    end if;
    if new.vehicle_id is not null
       and not exists (select 1 from vehicles where id = new.vehicle_id and shop_id = new.shop_id) then
      raise exception 'Vehicle belongs to another shop' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger vehicles_same_shop before insert or update on public.vehicles
  for each row execute function public.guard_same_shop();
create trigger jobs_same_shop before insert or update on public.jobs
  for each row execute function public.guard_same_shop();

-- -------------------------------------------------------------------- storage

insert into storage.buckets (id, name, public, file_size_limit)
values ('job-files', 'job-files', false, 15728640)
on conflict (id) do nothing;

-- Object paths are "<shop_id>/<job_id>/<file>".
create or replace function public.storage_shop(p_name text) returns uuid
language sql immutable as $$
  select case when split_part(p_name, '/', 1) ~ '^[0-9a-f-]{36}$'
              then split_part(p_name, '/', 1)::uuid end;
$$;

create policy job_files_read on storage.objects for select to authenticated
  using (bucket_id = 'job-files' and public.is_member(public.storage_shop(name)));
create policy job_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'job-files' and public.is_member(public.storage_shop(name)));
create policy job_files_update on storage.objects for update to authenticated
  using (bucket_id = 'job-files' and public.is_member(public.storage_shop(name)));
create policy job_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'job-files' and public.is_admin(public.storage_shop(name)));

-- ------------------------------------------------------------------- realtime

alter publication supabase_realtime add table public.jobs;

-- ===== 20261213000100_team_helpers.sql =====
-- Lets the server-side team API add an existing account to a shop by email.
-- Only the service role may call it (never exposed to browsers).
create or replace function public.user_id_by_email(p_email text) returns uuid
language sql stable security definer set search_path = auth, public as $$
  select id from auth.users where lower(email) = lower(trim(p_email)) limit 1;
$$;
revoke all on function public.user_id_by_email(text) from public, anon, authenticated;
grant execute on function public.user_id_by_email(text) to service_role;

-- Record the migrations so `supabase db push` knows they're applied.
create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text);
insert into supabase_migrations.schema_migrations(version, name) values
  ('20261213000000', 'init'), ('20261213000100', 'team_helpers')
on conflict do nothing;
commit;
