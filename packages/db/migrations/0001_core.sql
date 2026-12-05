-- 0001_core: tenants, organisation, services with segments, calendar, bookings.
-- Hand-reviewed SQL. RLS policies and exclusion constraints are written by hand
-- (Drizzle Kit cannot express them). See docs/03-database.md and docs/06-bookingmotor.md.

create extension if not exists btree_gist;

-- Role used by the API through Hyperdrive. Not table owner, no BYPASSRLS.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'app_user') then
    create role app_user nologin;
  end if;
end $$;

create schema if not exists app;

-- Current tenant from the transaction-local setting written by withTenant().
create or replace function app.current_tenant() returns uuid
  language sql stable as $$ select nullif(current_setting('app.tenant_id', true), '')::uuid $$;

create table tenants (
  id          uuid primary key,
  slug        text not null unique,
  name        text not null,
  cell_id     int  not null default 1,
  created_at  timestamptz not null default now()
);

create table locations (
  tenant_id         uuid not null references tenants(id),
  id                uuid not null,
  name              text not null,
  address           text not null default '',
  time_zone         text not null default 'Europe/Copenhagen',
  slot_step_minutes int  not null default 15 check (slot_step_minutes in (5, 10, 15, 20, 30)),
  archived_at       timestamptz,
  primary key (tenant_id, id)
);

create table opening_hours (
  tenant_id     uuid not null,
  location_id   uuid not null,
  iso_weekday   int  not null check (iso_weekday between 1 and 7),
  opens_minute  int  not null check (opens_minute between 0 and 1440),
  closes_minute int  not null check (closes_minute between 0 and 1440),
  primary key (tenant_id, location_id, iso_weekday, opens_minute),
  foreign key (tenant_id, location_id) references locations(tenant_id, id),
  check (closes_minute > opens_minute)
);

create table staff (
  tenant_id     uuid not null references tenants(id),
  id            uuid not null,
  display_name  text not null,
  title         text not null default '',
  color         text not null default '#8a9a8c',
  archived_at   timestamptz,
  version       int  not null default 1,
  primary key (tenant_id, id)
);

create table schedules (
  tenant_id      uuid not null,
  staff_id       uuid not null,
  location_id    uuid not null,
  iso_weekday    int  not null check (iso_weekday between 1 and 7),
  start_minute   int  not null,
  end_minute     int  not null,
  primary key (tenant_id, staff_id, location_id, iso_weekday, start_minute),
  foreign key (tenant_id, staff_id) references staff(tenant_id, id),
  foreign key (tenant_id, location_id) references locations(tenant_id, id),
  check (end_minute > start_minute)
);

create table resources (
  tenant_id    uuid not null,
  id           uuid not null,
  location_id  uuid not null,
  type         text not null,         -- chair | wash | climazone | room …
  name         text not null,
  archived_at  timestamptz,
  primary key (tenant_id, id),
  foreign key (tenant_id, location_id) references locations(tenant_id, id)
);

create table service_categories (
  tenant_id  uuid not null references tenants(id),
  id         uuid not null,
  name       text not null,
  sort_order int  not null default 0,
  primary key (tenant_id, id)
);

create table services (
  tenant_id       uuid not null,
  id              uuid not null,
  category_id     uuid not null,
  name            text not null,
  description     text,
  price_amount    bigint not null check (price_amount >= 0),  -- øre, incl. VAT
  currency        char(3) not null default 'DKK',
  vat_rate_bp     int    not null default 2500,               -- basis points, 25 % = 2500
  online_bookable boolean not null default true,
  color           text not null default '#c9b8a6',
  combo_position  int  not null default 100,          -- order when combined in one booking (colour before cut)
  prepayment_mode text not null default 'none' check (prepayment_mode in ('none', 'deposit', 'full')),
  deposit_amount  bigint check (deposit_amount >= 0),  -- fixed deposit in øre, or
  deposit_percent_bp int check (deposit_percent_bp between 0 and 10000),
  archived_at     timestamptz,
  version         int not null default 1,
  primary key (tenant_id, id),
  foreign key (tenant_id, category_id) references service_categories(tenant_id, id)
);

create table service_segments (
  tenant_id      uuid not null,
  service_id     uuid not null,
  position       int  not null,
  label          text not null,
  minutes        int  not null check (minutes > 0),
  blocks_staff   boolean not null,      -- false = processing time ("trækketid")
  resource_type  text,
  primary key (tenant_id, service_id, position),
  foreign key (tenant_id, service_id) references services(tenant_id, id)
);

create table staff_services (
  tenant_id      uuid not null,
  staff_id       uuid not null,
  service_id     uuid not null,
  price_amount   bigint,     -- optional override per staff (junior/senior)
  primary key (tenant_id, staff_id, service_id),
  foreign key (tenant_id, staff_id) references staff(tenant_id, id),
  foreign key (tenant_id, service_id) references services(tenant_id, id)
);

create table customers (
  tenant_id    uuid not null references tenants(id),
  id           uuid not null,
  name         text not null,
  phone        text,
  email        text,
  created_at   timestamptz not null default now(),
  archived_at  timestamptz,
  primary key (tenant_id, id)
);
create index customers_phone on customers (tenant_id, phone);

create table customer_consents (
  tenant_id     uuid not null,
  customer_id   uuid not null,
  kind          text not null,           -- marketing_sms | marketing_email | terms
  granted       boolean not null,
  text_version  text not null,
  source        text not null,           -- online_booking | admin | import
  recorded_at   timestamptz not null default now(),
  foreign key (tenant_id, customer_id) references customers(tenant_id, id)
);

create table bookings (
  tenant_id     uuid not null,
  id            uuid not null,
  location_id   uuid not null,
  customer_id   uuid not null,
  staff_id      uuid not null,
  channel       text not null check (channel in ('internal', 'online')),
  status        text not null check (status in ('held', 'booked', 'arrived', 'completed', 'cancelled', 'no_show')),
  during        tstzrange not null,
  price_amount  bigint not null,                 -- sum of booking_items
  currency      char(3) not null default 'DKK',
  prepayment_required_amount bigint not null default 0, -- online rule at booking time; paid amount comes from payments
  note          text,
  hold_expires_at timestamptz,
  version       int not null default 1,
  created_at    timestamptz not null default now(),
  primary key (tenant_id, id),
  foreign key (tenant_id, location_id) references locations(tenant_id, id),
  foreign key (tenant_id, customer_id) references customers(tenant_id, id),
  foreign key (tenant_id, staff_id) references staff(tenant_id, id)
);

-- One booking can hold several services (e.g. colour + cut), in the order performed.
create table booking_items (
  tenant_id     uuid not null,
  booking_id    uuid not null,
  position      int  not null,
  service_id    uuid not null,
  price_amount  bigint not null,
  prepayment_amount bigint not null default 0,
  primary key (tenant_id, booking_id, position),
  foreign key (tenant_id, booking_id) references bookings(tenant_id, id),
  foreign key (tenant_id, service_id) references services(tenant_id, id)
);
create index bookings_day on bookings using gist (tenant_id, location_id, during);

-- One row per concrete occupied interval. The exclusion constraints are the
-- final guarantee against double booking (rule 8 in CLAUDE.md).
create table booking_segments (
  tenant_id    uuid not null,
  id           uuid not null,
  booking_id   uuid not null,
  location_id  uuid not null,
  position     int  not null,
  label        text not null,
  service_id   uuid,          -- which service of the booking the segment belongs to
  staff_id     uuid,          -- set when the segment occupies the staff member
  resource_id  uuid,          -- set when the segment occupies a resource
  during       tstzrange not null,
  status       text not null check (status in ('held', 'booked', 'cancelled')),
  primary key (tenant_id, id),
  foreign key (tenant_id, booking_id) references bookings(tenant_id, id),
  foreign key (tenant_id, staff_id) references staff(tenant_id, id),
  foreign key (tenant_id, resource_id) references resources(tenant_id, id),
  constraint no_staff_overlap exclude using gist (tenant_id with =, staff_id with =, during with &&)
    where (staff_id is not null and status in ('held', 'booked')),
  constraint no_resource_overlap exclude using gist (tenant_id with =, resource_id with =, during with &&)
    where (resource_id is not null and status in ('held', 'booked'))
);

-- Technical tables
create table idempotency_keys (
  tenant_id     uuid not null,
  key           text not null,
  request_hash  text not null,
  status_code   int,
  response      jsonb,
  created_at    timestamptz not null default now(),
  primary key (tenant_id, key)
);

create table outbox (
  tenant_id     uuid not null,
  id            uuid not null,
  topic         text not null,           -- e.g. notifications.booking_confirmed
  payload       jsonb not null,
  created_at    timestamptz not null default now(),
  dispatched_at timestamptz,
  attempts      int not null default 0,
  primary key (tenant_id, id)
);
create index outbox_pending on outbox (created_at) where dispatched_at is null;

create table audit_log (
  tenant_id    uuid not null,
  id           uuid not null,
  occurred_at  timestamptz not null default now(),
  actor_type   text not null,            -- user | device | system | platform_admin
  actor_id     text,
  action       text not null,
  entity       text not null,
  entity_id    uuid,
  before       jsonb,
  after        jsonb,
  ip           inet,
  user_agent   text,
  correlation_id text,
  primary key (tenant_id, id)
);

-- Append-only: no update/delete on audit_log for the app role.
-- Row Level Security on every tenant table.
do $$
declare t text;
begin
  for t in
    select c.table_name from information_schema.columns c
    join information_schema.tables tb using (table_schema, table_name)
    where c.table_schema = 'public' and c.column_name = 'tenant_id' and tb.table_type = 'BASE TABLE'
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format(
      'create policy tenant_isolation on %I using (tenant_id = app.current_tenant()) with check (tenant_id = app.current_tenant())', t);
    execute format('grant select, insert, update on %I to app_user', t);
  end loop;
end $$;

-- tenants is the control-plane mirror; the app may only read its own row.
alter table tenants enable row level security;
alter table tenants force row level security;
create policy tenant_self on tenants using (id = app.current_tenant());
grant select on tenants to app_user;
grant usage on schema app to app_user;

revoke update on audit_log from app_user;
grant delete on idempotency_keys to app_user;
