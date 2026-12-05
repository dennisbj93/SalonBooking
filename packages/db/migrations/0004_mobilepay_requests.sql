-- 0004_mobilepay_requests: MobilePay is a payment request to the customer's phone (Vipps MobilePay ePayment),
-- not a terminal transaction. Staff type the customer's number as the confirmation step.

alter table terminal_attempts alter column terminal_id drop not null;
alter table terminal_attempts add column phone text;   -- E.164, e.g. +4512345678; personal data, kept with the payment
alter table terminal_attempts add constraint terminal_attempts_target check (
  (method = 'terminal_card' and terminal_id is not null and phone is null)
  or (method = 'mobilepay' and terminal_id is null and phone is not null and phone ~ '^\+45[2-9][0-9]{7}$')
);
