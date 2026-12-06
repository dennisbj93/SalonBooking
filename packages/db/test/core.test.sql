-- Integration test for 0001_core: tenant isolation (RLS) and double-booking guard.
-- Run with tools/test-db.sh. Any failed assertion aborts with a non-zero exit code.
\set ON_ERROR_STOP on

-- Superuser seeds two tenants (bypasses RLS as owner-less superuser).
insert into tenants (id, slug, name) values
  ('00000000-0000-0000-0000-00000000000a', 'salon-a', 'Salon A'),
  ('00000000-0000-0000-0000-00000000000b', 'salon-b', 'Salon B');

create role test_app login password 'x' in role app_user;
set role test_app;

-- Tenant A writes its data.
begin;
set local app.tenant_id = '00000000-0000-0000-0000-00000000000a';
insert into locations (tenant_id, id, name) values (app.current_tenant(), '10000000-0000-0000-0000-000000000001', 'Nørrebro');
insert into staff (tenant_id, id, display_name) values (app.current_tenant(), '20000000-0000-0000-0000-000000000001', 'Anna');
insert into resources (tenant_id, id, location_id, type, name) values (app.current_tenant(), '30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'chair', 'Stol 1');
insert into service_categories (tenant_id, id, name) values (app.current_tenant(), '40000000-0000-0000-0000-000000000001', 'Klip');
insert into services (tenant_id, id, category_id, name, price_amount) values (app.current_tenant(), '50000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'Herreklip', 39500);
insert into customers (tenant_id, id, name) values (app.current_tenant(), '60000000-0000-0000-0000-000000000001', 'Kunde');
insert into bookings (tenant_id, id, location_id, customer_id, staff_id, channel, status, during, price_amount)
  values (app.current_tenant(), '70000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000001',
          '20000000-0000-0000-0000-000000000001', 'internal', 'booked',
          '[2026-12-07 10:00+01, 2026-12-07 10:30+01)', 39500);
insert into booking_items (tenant_id, booking_id, position, service_id, price_amount)
  values (app.current_tenant(), '70000000-0000-0000-0000-000000000001', 0, '50000000-0000-0000-0000-000000000001', 39500);
insert into booking_segments (tenant_id, id, booking_id, location_id, position, label, staff_id, resource_id, during, status)
  values (app.current_tenant(), '80000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
          0, 'Herreklip', '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001',
          '[2026-12-07 10:00+01, 2026-12-07 10:30+01)', 'booked');
commit;

-- 1. Tenant B sees nothing of tenant A.
begin;
set local app.tenant_id = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  if (select count(*) from bookings) <> 0 or (select count(*) from staff) <> 0 or (select count(*) from tenants) <> 1 then
    raise exception 'RLS leak: tenant B can see tenant A rows';
  end if;
end $$;
commit;

-- 2. Tenant B cannot write rows claiming to be tenant A.
begin;
set local app.tenant_id = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  begin
    insert into customers (tenant_id, id, name) values ('00000000-0000-0000-0000-00000000000a', gen_random_uuid(), 'Hacker');
    raise exception 'RLS failed: cross-tenant insert was accepted';
  exception when insufficient_privilege then null; -- expected: new row violates row-level security policy
  end;
end $$;
commit;

-- 3. No tenant context → no rows.
do $$ begin
  if (select count(*) from bookings) <> 0 then raise exception 'RLS: rows visible without tenant context'; end if;
end $$;

-- 4. Overlapping active segment for the same staff member is rejected by the database.
begin;
set local app.tenant_id = '00000000-0000-0000-0000-00000000000a';
do $$ begin
  begin
    insert into booking_segments (tenant_id, id, booking_id, location_id, position, label, staff_id, during, status)
      values (app.current_tenant(), gen_random_uuid(), '70000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
              1, 'Overlap', '20000000-0000-0000-0000-000000000001', '[2026-12-07 10:15+01, 2026-12-07 10:45+01)', 'held');
    raise exception 'Double booking was accepted';
  exception when exclusion_violation then null; -- expected
  end;
  -- Processing time (no staff_id) in the same interval is allowed, on another chair-less row.
  insert into booking_segments (tenant_id, id, booking_id, location_id, position, label, staff_id, during, status)
    values (app.current_tenant(), gen_random_uuid(), '70000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
            2, 'Trækketid', null, '[2026-12-07 10:15+01, 2026-12-07 10:45+01)', 'booked');
  -- A cancelled segment no longer blocks.
  update booking_segments set status = 'cancelled' where id = '80000000-0000-0000-0000-000000000001';
  insert into booking_segments (tenant_id, id, booking_id, location_id, position, label, staff_id, during, status)
    values (app.current_tenant(), gen_random_uuid(), '70000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
            3, 'Ny tid', '20000000-0000-0000-0000-000000000001', '[2026-12-07 10:15+01, 2026-12-07 10:45+01)', 'booked');
end $$;
rollback;

-- 5. Every table with tenant_id has RLS forced and a policy.
reset role;
do $$
declare missing text;
begin
  select string_agg(c.relname, ', ') into missing
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r'
    and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped)
    and (not c.relrowsecurity or not c.relforcerowsecurity
         or not exists (select 1 from pg_policy p where p.polrelid = c.oid));
  if missing is not null then raise exception 'Tables without RLS: %', missing; end if;
end $$;

\echo 'db tests: OK (RLS isolation, cross-tenant write blocked, exclusion constraints, RLS coverage)'
