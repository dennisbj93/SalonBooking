-- 0003_service_add_ons: online booking picks one main service first, then optional add-ons.
-- The salon decides per service which other services can be added to it (e.g. Dameklip → Hårkur, Bundfarve).

alter table services add column add_on_only boolean not null default false;  -- only offered as an add-on, never alone
comment on column services.add_on_only is 'Not shown as a main service in online booking; only as an add-on.';

create table service_add_ons (
  tenant_id   uuid not null,
  service_id  uuid not null,   -- the main service
  add_on_id   uuid not null,   -- a service that may be added to it
  position    int  not null default 0,
  primary key (tenant_id, service_id, add_on_id),
  check (service_id <> add_on_id),
  foreign key (tenant_id, service_id) references services(tenant_id, id),
  foreign key (tenant_id, add_on_id) references services(tenant_id, id)
);

alter table service_add_ons enable row level security;
alter table service_add_ons force row level security;
create policy tenant_isolation on service_add_ons
  using (tenant_id = app.current_tenant()) with check (tenant_id = app.current_tenant());
grant select, insert, update, delete on service_add_ons to app_user;
