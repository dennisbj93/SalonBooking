-- 0006_multi_location: a salon can have several locations (afdelinger).
-- Already per location since 0001/0002: opening_hours, schedules (a staff member may
-- have hours at several locations), resources, bookings, booking_segments, sales,
-- payment_terminals. Staff double booking across locations is already impossible:
-- no_staff_overlap on booking_segments is per (tenant, staff), not per location.
-- Pre-production: no rows exist yet, so the new not-null columns need no backfill.

alter table locations add column short_name text not null default '';  -- "Havnen" in switchers and lists
alter table locations add column phone text;
alter table locations add column sort_order int not null default 0;

-- Which locations offer a service. A service is bookable at a location only with a row here.
create table service_locations (
  tenant_id    uuid not null,
  service_id   uuid not null,
  location_id  uuid not null,
  primary key (tenant_id, service_id, location_id),
  foreign key (tenant_id, service_id) references services(tenant_id, id),
  foreign key (tenant_id, location_id) references locations(tenant_id, id)
);
alter table service_locations enable row level security;
alter table service_locations force row level security;
create policy tenant_isolation on service_locations
  using (tenant_id = app.current_tenant()) with check (tenant_id = app.current_tenant());
grant select, insert, update, delete on service_locations to app_user;

-- Money is kept per location: each shop has its own till and terminals, providers pay
-- out per store, and every journal entry carries the location as a department
-- dimension for the accounting system (e-conomic "afdeling", Dinero/Billy tag).
-- Receipt and journal numbers stay one series per company.
alter table payments add column location_id uuid not null;
alter table payments add foreign key (tenant_id, location_id) references locations(tenant_id, id);
alter table settlements add column location_id uuid not null;
alter table settlements add foreign key (tenant_id, location_id) references locations(tenant_id, id);
alter table settlements drop constraint settlements_tenant_id_method_provider_reference_key;
alter table settlements add unique (tenant_id, location_id, method, provider_reference);
alter table journal_entries add column location_id uuid not null;
alter table journal_entries add foreign key (tenant_id, location_id) references locations(tenant_id, id);
create index journal_entries_location on journal_entries (tenant_id, location_id, posted_at);
create index sales_location on sales (tenant_id, location_id, completed_at);
