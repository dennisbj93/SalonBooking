-- 0005_tenant_logo: the salon's own logo, shown in admin, online booking and on invoices.
alter table tenants add column logo_url text;  -- object in R2 (public bucket / image transform URL)
alter table tenants add column mark_url text;  -- square symbol for small places
