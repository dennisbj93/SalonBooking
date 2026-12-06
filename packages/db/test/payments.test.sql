-- Integration test for 0002_payments_accounting: balanced journal, append-only, one live terminal payment.
-- Runs after core.test.sql (tenant A, booking 7000…001 and role test_app exist).
\set ON_ERROR_STOP on
set role test_app;

-- 1. A balanced entry commits.
begin;
set local app.tenant_id = '00000000-0000-0000-0000-00000000000a';
insert into journal_entries (tenant_id, id, number, kind, text, source_type, source_id, location_id)
  values (app.current_tenant(), '90000000-0000-0000-0000-000000000001', 1, 'prepayment', 'Depositum', 'payment', gen_random_uuid(),
          '10000000-0000-0000-0000-000000000001');
insert into journal_lines (tenant_id, entry_id, position, account, debit, credit) values
  (app.current_tenant(), '90000000-0000-0000-0000-000000000001', 0, 'online_receivable', 30000, 0),
  (app.current_tenant(), '90000000-0000-0000-0000-000000000001', 1, 'customer_prepayments', 0, 30000);
commit;

-- 2. An unbalanced entry is rejected at commit.
do $$ begin
  begin
    set local app.tenant_id = '00000000-0000-0000-0000-00000000000a';
    insert into journal_entries (tenant_id, id, number, kind, text, source_type, source_id, location_id)
      values (app.current_tenant(), gen_random_uuid(), 2, 'sale', 'Skæv', 'sale', '90000000-0000-0000-0000-0000000000ff',
              '10000000-0000-0000-0000-000000000001');
    insert into journal_lines (tenant_id, entry_id, position, account, debit, credit)
      select app.current_tenant(), id, 0, 'cash', 50000, 0 from journal_entries where source_id = '90000000-0000-0000-0000-0000000000ff';
    insert into journal_lines (tenant_id, entry_id, position, account, debit, credit)
      select app.current_tenant(), id, 1, 'sales_services', 0, 40000 from journal_entries where source_id = '90000000-0000-0000-0000-0000000000ff';
    set constraints journal_balanced immediate;
    raise exception 'Unbalanced journal entry was accepted';
  exception when check_violation then null; -- expected
  end;
end $$;

-- 3. The journal is append-only for the app.
begin;
set local app.tenant_id = '00000000-0000-0000-0000-00000000000a';
do $$ begin
  begin
    update journal_lines set debit = 1 where entry_id = '90000000-0000-0000-0000-000000000001' and position = 0;
    raise exception 'Journal line was updated';
  exception when insufficient_privilege then null; -- expected
  end;
end $$;
commit;

-- 4. Only one live terminal payment per terminal.
begin;
set local app.tenant_id = '00000000-0000-0000-0000-00000000000a';
insert into payment_terminals (tenant_id, id, location_id, name, provider)
  values (app.current_tenant(), 'a0000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Disken', 'test');
insert into terminal_attempts (tenant_id, id, terminal_id, booking_id, method, amount, status, pending_checkout)
  values (app.current_tenant(), gen_random_uuid(), 'a0000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001',
          'terminal_card', 39500, 'sent_to_terminal', '{}');
do $$ begin
  begin
    insert into terminal_attempts (tenant_id, id, terminal_id, booking_id, method, amount, status, pending_checkout)
      values (app.current_tenant(), gen_random_uuid(), 'a0000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001',
              'terminal_card', 39500, 'sent_to_terminal', '{}');
    raise exception 'Second live terminal payment was accepted';
  exception when unique_violation then null; -- expected
  end;
end $$;
rollback;

-- 4b. MobilePay is a request to a phone number, never to a terminal.
begin;
set local app.tenant_id = '00000000-0000-0000-0000-00000000000a';
insert into terminal_attempts (tenant_id, id, terminal_id, phone, booking_id, method, amount, status, pending_checkout)
  values (app.current_tenant(), gen_random_uuid(), null, '+4520412345', '70000000-0000-0000-0000-000000000001',
          'mobilepay', 39500, 'cancelled', '{}');
do $$ begin
  begin
    insert into terminal_attempts (tenant_id, id, terminal_id, phone, booking_id, method, amount, status, pending_checkout)
      values (app.current_tenant(), gen_random_uuid(), null, null, '70000000-0000-0000-0000-000000000001',
              'mobilepay', 39500, 'sent_to_terminal', '{}');
    raise exception 'MobilePay request without phone was accepted';
  exception when check_violation then null; -- expected
  end;
end $$;
rollback;

-- 5. A sale line can only be credited once.
begin;
set local app.tenant_id = '00000000-0000-0000-0000-00000000000a';
insert into sales (tenant_id, id, number, location_id, total_amount, actor)
  values (app.current_tenant(), 'b0000000-0000-0000-0000-000000000001', 1, '10000000-0000-0000-0000-000000000001', 39500, 'test');
insert into sale_lines (tenant_id, sale_id, position, name, gross_amount, vat_rate_bp)
  values (app.current_tenant(), 'b0000000-0000-0000-0000-000000000001', 0, 'Herreklip', 39500, 2500);
insert into sales (tenant_id, id, number, kind, credit_of_sale_id, location_id, total_amount, actor)
  values (app.current_tenant(), 'b0000000-0000-0000-0000-000000000002', 2, 'credit_note', 'b0000000-0000-0000-0000-000000000001',
          '10000000-0000-0000-0000-000000000001', 39500, 'test');
insert into sale_lines (tenant_id, sale_id, position, name, gross_amount, vat_rate_bp, credited_sale_id, credits_position)
  values (app.current_tenant(), 'b0000000-0000-0000-0000-000000000002', 0, 'Herreklip', 39500, 2500, 'b0000000-0000-0000-0000-000000000001', 0);
do $$ begin
  begin
    insert into sales (tenant_id, id, number, kind, credit_of_sale_id, location_id, total_amount, actor)
      values (app.current_tenant(), 'b0000000-0000-0000-0000-000000000003', 3, 'credit_note', 'b0000000-0000-0000-0000-000000000001',
              '10000000-0000-0000-0000-000000000001', 39500, 'test');
    insert into sale_lines (tenant_id, sale_id, position, name, gross_amount, vat_rate_bp, credited_sale_id, credits_position)
      values (app.current_tenant(), 'b0000000-0000-0000-0000-000000000003', 0, 'Herreklip', 39500, 2500, 'b0000000-0000-0000-0000-000000000001', 0);
    raise exception 'A sale line was credited twice';
  exception when unique_violation then null; -- expected
  end;
end $$;
rollback;

reset role;
\echo 'db tests: OK (balanced journal, append-only journal, one live terminal payment, credit once)'
