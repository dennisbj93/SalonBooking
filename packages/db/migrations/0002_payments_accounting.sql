-- 0002_payments_accounting: kasse (sales), payments incl. terminal attempts,
-- payouts and the internal double-entry journal. See docs/07 and ADR-0005/0006.
-- Amounts are bigint in minor units (øre).

-- Payment terminals at a location (registered with the provider).
create table payment_terminals (
  tenant_id     uuid not null,
  id            uuid not null,
  location_id   uuid not null,
  name          text not null,
  provider      text not null check (provider in ('test', 'adyen', 'nexi')),
  provider_terminal_id text,                     -- e.g. Adyen POIID / Nexi terminal id
  primary key (tenant_id, id),
  foreign key (tenant_id, location_id) references locations(tenant_id, id)
);

create table sales (
  tenant_id     uuid not null,
  id            uuid not null,
  number        bigint not null,                 -- sequential per tenant, no gaps (receipt number)
  kind          text not null default 'sale' check (kind in ('sale', 'credit_note')),
  credit_of_sale_id uuid,                        -- a credit note refers to the sale it credits
  location_id   uuid not null,
  booking_id    uuid,
  customer_id   uuid,
  total_amount  bigint not null,
  tip_amount    bigint not null default 0 check (tip_amount >= 0),
  applied_prepayment_amount bigint not null default 0,
  change_amount bigint not null default 0 check (change_amount >= 0),
  currency      char(3) not null default 'DKK',
  completed_at  timestamptz not null default now(),
  actor         text not null,
  primary key (tenant_id, id),
  unique (tenant_id, number),
  foreign key (tenant_id, booking_id) references bookings(tenant_id, id),
  foreign key (tenant_id, customer_id) references customers(tenant_id, id),
  foreign key (tenant_id, credit_of_sale_id) references sales(tenant_id, id),
  check ((kind = 'credit_note') = (credit_of_sale_id is not null))
);
-- A booking can be sold once (corrections are credit notes, never edits).
create unique index sales_one_per_booking on sales (tenant_id, booking_id) where booking_id is not null and kind = 'sale';

create table sale_lines (
  tenant_id     uuid not null,
  sale_id       uuid not null,
  position      int not null,
  service_id    uuid,
  name          text not null,
  gross_amount  bigint not null,
  vat_rate_bp   int not null,
  credited_sale_id uuid,                         -- on a credit note line: the original sale …
  credits_position int,                          -- … and the line position it credits
  primary key (tenant_id, sale_id, position),
  foreign key (tenant_id, sale_id) references sales(tenant_id, id),
  foreign key (tenant_id, service_id) references services(tenant_id, id),
  foreign key (tenant_id, credited_sale_id, credits_position) references sale_lines(tenant_id, sale_id, position)
);
-- A sale line can be credited at most once.
create unique index sale_lines_credited_once on sale_lines (tenant_id, credited_sale_id, credits_position)
  where credited_sale_id is not null;

create table settlements (
  tenant_id     uuid not null,
  id            uuid not null,
  method        text not null,
  gross_amount  bigint not null,
  fee_amount    bigint not null default 0,
  provider_reference text,                       -- payout id from the provider's settlement report
  settled_at    timestamptz not null,
  primary key (tenant_id, id),
  unique (tenant_id, method, provider_reference)
);

create table payments (
  tenant_id     uuid not null,
  id            uuid not null,
  kind          text not null default 'payment' check (kind in ('payment', 'refund')), -- amount is always positive
  refund_of     uuid,                            -- a refund refers to the payment it pays back
  method        text not null check (method in ('online_card', 'terminal_card', 'mobilepay', 'cash', 'external_card', 'bank_transfer')),
  amount        bigint not null check (amount > 0),
  currency      char(3) not null default 'DKK',
  status        text not null check (status in ('captured', 'partially_refunded', 'refunded')),
  booking_id    uuid,
  sale_id       uuid,                            -- null for a deposit until the visit is sold
  provider_reference text,
  settlement_id uuid,                            -- set when the money has left its holding account
  paid_at       timestamptz not null,
  primary key (tenant_id, id),
  unique (tenant_id, method, provider_reference),
  foreign key (tenant_id, booking_id) references bookings(tenant_id, id),
  foreign key (tenant_id, sale_id) references sales(tenant_id, id),
  foreign key (tenant_id, settlement_id) references settlements(tenant_id, id),
  foreign key (tenant_id, refund_of) references payments(tenant_id, id)
);

-- One push of an amount to a terminal. Status changes only by compare-and-set:
-- UPDATE … SET status = $new WHERE id = $id AND status = 'sent_to_terminal'.
create table terminal_attempts (
  tenant_id     uuid not null,
  id            uuid not null,
  terminal_id   uuid not null,
  booking_id    uuid not null,
  method        text not null check (method in ('terminal_card', 'mobilepay')),
  amount        bigint not null check (amount > 0),
  status        text not null check (status in ('sent_to_terminal', 'authorised', 'declined', 'cancelled', 'unknown')),
  provider_reference text,
  pending_checkout jsonb not null,               -- manual payments + tip completed with the terminal payment
  sale_id       uuid,
  created_at    timestamptz not null default now(),
  completed_at  timestamptz,
  primary key (tenant_id, id),
  foreign key (tenant_id, terminal_id) references payment_terminals(tenant_id, id),
  foreign key (tenant_id, booking_id) references bookings(tenant_id, id),
  foreign key (tenant_id, sale_id) references sales(tenant_id, id)
);
-- At most one live transaction per physical terminal and per booking.
create unique index terminal_one_live_per_terminal on terminal_attempts (tenant_id, terminal_id)
  where status in ('sent_to_terminal', 'unknown');
create unique index terminal_one_live_per_booking on terminal_attempts (tenant_id, booking_id)
  where status in ('sent_to_terminal', 'unknown');

-- Internal double-entry journal. Append-only; every entry balances.
create table journal_entries (
  tenant_id     uuid not null,
  id            uuid not null,
  number        bigint not null,
  kind          text not null check (kind in ('prepayment', 'sale', 'credit_note', 'refund', 'settlement')),
  text          text not null,
  source_type   text not null check (source_type in ('payment', 'sale', 'settlement')),
  source_id     uuid not null,
  booking_id    uuid,
  posted_at     timestamptz not null default now(),
  primary key (tenant_id, id),
  unique (tenant_id, number),
  unique (tenant_id, source_type, source_id)     -- an event is posted exactly once
);

create table journal_lines (
  tenant_id     uuid not null,
  entry_id      uuid not null,
  position      int not null,
  account       text not null check (account in (
    'cash', 'terminal_receivable', 'online_receivable', 'mobilepay_receivable', 'external_card_receivable', 'bank',
    'customer_prepayments', 'output_vat', 'tips_payable', 'sales_services', 'payment_fees', 'cash_difference')),
  debit         bigint not null default 0 check (debit >= 0),
  credit        bigint not null default 0 check (credit >= 0),
  vat_rate_bp   int,
  primary key (tenant_id, entry_id, position),
  check ((debit = 0) <> (credit = 0)),
  foreign key (tenant_id, entry_id) references journal_entries(tenant_id, id)
);

-- Checked at commit, so all lines of an entry can be inserted first.
create function app.check_journal_balanced() returns trigger language plpgsql as $$
declare d bigint; c bigint;
begin
  select coalesce(sum(debit), 0), coalesce(sum(credit), 0) into d, c
  from journal_lines where tenant_id = new.tenant_id and entry_id = new.entry_id;
  if d <> c or d = 0 then
    raise exception 'journal entry % does not balance (debit %, credit %)', new.entry_id, d, c
      using errcode = 'check_violation';
  end if;
  return null;
end $$;

create constraint trigger journal_balanced after insert on journal_lines
  deferrable initially deferred for each row execute function app.check_journal_balanced();

do $$
declare t text;
begin
  foreach t in array array['payment_terminals', 'sales', 'sale_lines', 'settlements', 'payments', 'terminal_attempts', 'journal_entries', 'journal_lines']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format(
      'create policy tenant_isolation on %I using (tenant_id = app.current_tenant()) with check (tenant_id = app.current_tenant())', t);
    execute format('grant select, insert, update on %I to app_user', t);
  end loop;
end $$;

-- Bookkeeping and sales are append-only for the app: corrections are new entries/credit notes.
revoke update on journal_entries, journal_lines, sales, sale_lines from app_user;
