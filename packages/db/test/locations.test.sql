-- Integration test for 0006_multi_location: one staff member, two locations, never two places at once.
-- Runs after core.test.sql (tenant A, location 1000…001, Anna booked 10:00–10:30 on 7 Dec, role test_app).
\set ON_ERROR_STOP on
set role test_app;

begin;
set local app.tenant_id = '00000000-0000-0000-0000-00000000000a';
insert into locations (tenant_id, id, name, short_name, sort_order)
  values (app.current_tenant(), '10000000-0000-0000-0000-000000000002', 'Salon A Havnen', 'Havnen', 2);
insert into schedules (tenant_id, staff_id, location_id, iso_weekday, start_minute, end_minute)
  values (app.current_tenant(), '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002', 1, 600, 1080);
insert into service_locations (tenant_id, service_id, location_id)
  values (app.current_tenant(), '50000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002');
commit;

-- 1. Anna cannot be booked at Havnen while she is booked in the first location.
do $$ begin
  begin
    set local app.tenant_id = '00000000-0000-0000-0000-00000000000a';
    insert into bookings (tenant_id, id, location_id, customer_id, staff_id, channel, status, during, price_amount)
      values (app.current_tenant(), '70000000-0000-0000-0000-0000000000c1', '10000000-0000-0000-0000-000000000002',
              '60000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'internal', 'booked',
              '[2026-12-07 10:15+01, 2026-12-07 10:45+01)', 39500);
    insert into booking_segments (tenant_id, id, booking_id, location_id, position, label, staff_id, during, status)
      values (app.current_tenant(), gen_random_uuid(), '70000000-0000-0000-0000-0000000000c1', '10000000-0000-0000-0000-000000000002',
              0, 'Herreklip', '20000000-0000-0000-0000-000000000001', '[2026-12-07 10:15+01, 2026-12-07 10:45+01)', 'booked');
    raise exception 'Staff member was double booked across locations';
  exception when exclusion_violation then null; -- expected
  end;
end $$;

-- 2. Another tenant sees none of the location's services.
begin;
set local app.tenant_id = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  if (select count(*) from service_locations) <> 0 then raise exception 'RLS leak: service_locations'; end if;
end $$;
commit;

reset role;
\echo 'locations.test.sql: OK'
