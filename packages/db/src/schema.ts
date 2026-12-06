/**
 * Drizzle schema for the data plane. Must match migrations/*.sql, which are the
 * source of truth for RLS policies and exclusion constraints.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  customType,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

/** Postgres `tstzrange`, exchanged as the literal text form `[start,end)`. */
export const tstzrange = customType<{ data: string }>({ dataType: () => 'tstzrange' });

const tenantId = () => uuid('tenant_id').notNull();

export const tenants = pgTable('tenants', {
  id: uuid('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  cellId: integer('cell_id').notNull().default(1),
  logoUrl: text('logo_url'),
  markUrl: text('mark_url'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const locations = pgTable(
  'locations',
  {
    tenantId: tenantId(),
    id: uuid('id').notNull(),
    name: text('name').notNull(),
    /** Short name for switchers and lists, e.g. "Havnen" (0006). */
    shortName: text('short_name').notNull().default(''),
    address: text('address').notNull().default(''),
    phone: text('phone'),
    sortOrder: integer('sort_order').notNull().default(0),
    timeZone: text('time_zone').notNull().default('Europe/Copenhagen'),
    slotStepMinutes: integer('slot_step_minutes').notNull().default(15),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.id] })],
);

export const staff = pgTable(
  'staff',
  {
    tenantId: tenantId(),
    id: uuid('id').notNull(),
    displayName: text('display_name').notNull(),
    title: text('title').notNull().default(''),
    color: text('color').notNull(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.id] })],
);

export const resources = pgTable(
  'resources',
  {
    tenantId: tenantId(),
    id: uuid('id').notNull(),
    locationId: uuid('location_id').notNull(),
    type: text('type').notNull(),
    name: text('name').notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.id] })],
);

export const services = pgTable(
  'services',
  {
    tenantId: tenantId(),
    id: uuid('id').notNull(),
    categoryId: uuid('category_id').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    priceAmount: bigint('price_amount', { mode: 'number' }).notNull(),
    currency: char('currency', { length: 3 }).notNull().default('DKK'),
    vatRateBp: integer('vat_rate_bp').notNull().default(2500),
    onlineBookable: boolean('online_bookable').notNull().default(true),
    color: text('color').notNull(),
    comboPosition: integer('combo_position').notNull().default(100),
    prepaymentMode: text('prepayment_mode').$type<'none' | 'deposit' | 'full'>().notNull().default('none'),
    depositAmount: bigint('deposit_amount', { mode: 'number' }),
    depositPercentBp: integer('deposit_percent_bp'),
    addOnOnly: boolean('add_on_only').notNull().default(false),
    version: integer('version').notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.id] })],
);

/** Which services may be added to a main service in online booking (0003). */
export const serviceAddOns = pgTable(
  'service_add_ons',
  {
    tenantId: tenantId(),
    serviceId: uuid('service_id').notNull(),
    addOnId: uuid('add_on_id').notNull(),
    position: integer('position').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.serviceId, t.addOnId] })],
);

/** Which locations offer a service (0006). */
export const serviceLocations = pgTable(
  'service_locations',
  {
    tenantId: tenantId(),
    serviceId: uuid('service_id').notNull(),
    locationId: uuid('location_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.serviceId, t.locationId] })],
);

export const serviceSegments = pgTable(
  'service_segments',
  {
    tenantId: tenantId(),
    serviceId: uuid('service_id').notNull(),
    position: integer('position').notNull(),
    label: text('label').notNull(),
    minutes: integer('minutes').notNull(),
    blocksStaff: boolean('blocks_staff').notNull(),
    resourceType: text('resource_type'),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.serviceId, t.position] })],
);

export const customers = pgTable(
  'customers',
  {
    tenantId: tenantId(),
    id: uuid('id').notNull(),
    name: text('name').notNull(),
    phone: text('phone'),
    email: text('email'),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.id] })],
);

export const bookings = pgTable(
  'bookings',
  {
    tenantId: tenantId(),
    id: uuid('id').notNull(),
    locationId: uuid('location_id').notNull(),
    customerId: uuid('customer_id').notNull(),
    staffId: uuid('staff_id').notNull(),
    channel: text('channel').$type<'internal' | 'online'>().notNull(),
    status: text('status').notNull(),
    during: tstzrange('during').notNull(),
    priceAmount: bigint('price_amount', { mode: 'number' }).notNull(),
    prepaymentRequiredAmount: bigint('prepayment_required_amount', { mode: 'number' }).notNull().default(0),
    note: text('note'),
    holdExpiresAt: timestamp('hold_expires_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.id] })],
);

export const bookingItems = pgTable(
  'booking_items',
  {
    tenantId: tenantId(),
    bookingId: uuid('booking_id').notNull(),
    position: integer('position').notNull(),
    serviceId: uuid('service_id').notNull(),
    priceAmount: bigint('price_amount', { mode: 'number' }).notNull(),
    prepaymentAmount: bigint('prepayment_amount', { mode: 'number' }).notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.bookingId, t.position] })],
);

export const bookingSegments = pgTable(
  'booking_segments',
  {
    tenantId: tenantId(),
    id: uuid('id').notNull(),
    bookingId: uuid('booking_id').notNull(),
    locationId: uuid('location_id').notNull(),
    position: integer('position').notNull(),
    label: text('label').notNull(),
    serviceId: uuid('service_id'),
    staffId: uuid('staff_id'),
    resourceId: uuid('resource_id'),
    during: tstzrange('during').notNull(),
    status: text('status').$type<'held' | 'booked' | 'cancelled'>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.id] })],
);

export const outbox = pgTable(
  'outbox',
  {
    tenantId: tenantId(),
    id: uuid('id').notNull(),
    topic: text('topic').notNull(),
    payload: jsonb('payload').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    dispatchedAt: timestamp('dispatched_at', { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.id] })],
);

export const currentTenant = sql`app.current_tenant()`;

// ---------- 0002_payments_accounting ----------
const money = (name: string) => bigint(name, { mode: 'number' });

export const paymentTerminals = pgTable(
  'payment_terminals',
  {
    tenantId: tenantId(),
    id: uuid('id').notNull(),
    locationId: uuid('location_id').notNull(),
    name: text('name').notNull(),
    provider: text('provider').$type<'test' | 'adyen' | 'nexi'>().notNull(),
    providerTerminalId: text('provider_terminal_id'),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.id] })],
);

export const sales = pgTable(
  'sales',
  {
    tenantId: tenantId(),
    id: uuid('id').notNull(),
    number: bigint('number', { mode: 'number' }).notNull(),
    kind: text('kind').$type<'sale' | 'credit_note'>().notNull().default('sale'),
    creditOfSaleId: uuid('credit_of_sale_id'),
    locationId: uuid('location_id').notNull(),
    bookingId: uuid('booking_id'),
    customerId: uuid('customer_id'),
    totalAmount: money('total_amount').notNull(),
    appliedPrepaymentAmount: money('applied_prepayment_amount').notNull().default(0),
    changeAmount: money('change_amount').notNull().default(0),
    currency: char('currency', { length: 3 }).notNull().default('DKK'),
    completedAt: timestamp('completed_at', { withTimezone: true }).notNull().default(sql`now()`),
    actor: text('actor').notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.id] })],
);

export const saleLines = pgTable(
  'sale_lines',
  {
    tenantId: tenantId(),
    saleId: uuid('sale_id').notNull(),
    position: integer('position').notNull(),
    serviceId: uuid('service_id'),
    name: text('name').notNull(),
    grossAmount: money('gross_amount').notNull(),
    vatRateBp: integer('vat_rate_bp').notNull(),
    creditedSaleId: uuid('credited_sale_id'),
    creditsPosition: integer('credits_position'),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.saleId, t.position] })],
);

export const settlements = pgTable(
  'settlements',
  {
    tenantId: tenantId(),
    id: uuid('id').notNull(),
    locationId: uuid('location_id').notNull(),
    method: text('method').notNull(),
    grossAmount: money('gross_amount').notNull(),
    feeAmount: money('fee_amount').notNull().default(0),
    providerReference: text('provider_reference'),
    settledAt: timestamp('settled_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.id] })],
);

export const payments = pgTable(
  'payments',
  {
    tenantId: tenantId(),
    id: uuid('id').notNull(),
    kind: text('kind').$type<'payment' | 'refund'>().notNull().default('payment'),
    refundOf: uuid('refund_of'),
    method: text('method').notNull(),
    amount: money('amount').notNull(),
    currency: char('currency', { length: 3 }).notNull().default('DKK'),
    status: text('status').notNull(),
    locationId: uuid('location_id').notNull(),
    bookingId: uuid('booking_id'),
    saleId: uuid('sale_id'),
    providerReference: text('provider_reference'),
    settlementId: uuid('settlement_id'),
    paidAt: timestamp('paid_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.id] })],
);

export const terminalAttempts = pgTable(
  'terminal_attempts',
  {
    tenantId: tenantId(),
    id: uuid('id').notNull(),
    terminalId: uuid('terminal_id'),
    /** MobilePay requests: the customer's number (E.164) instead of a terminal (0004). */
    phone: text('phone'),
    bookingId: uuid('booking_id').notNull(),
    method: text('method').notNull(),
    amount: money('amount').notNull(),
    status: text('status').notNull(),
    providerReference: text('provider_reference'),
    pendingCheckout: jsonb('pending_checkout').notNull(),
    saleId: uuid('sale_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`now()`),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.id] })],
);

export const journalEntries = pgTable(
  'journal_entries',
  {
    tenantId: tenantId(),
    id: uuid('id').notNull(),
    number: bigint('number', { mode: 'number' }).notNull(),
    kind: text('kind').$type<'prepayment' | 'sale' | 'credit_note' | 'refund' | 'settlement'>().notNull(),
    text: text('text').notNull(),
    sourceType: text('source_type').notNull(),
    sourceId: uuid('source_id').notNull(),
    bookingId: uuid('booking_id'),
    /** Department dimension in the accounting system (0006). */
    locationId: uuid('location_id').notNull(),
    postedAt: timestamp('posted_at', { withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.id] })],
);

export const journalLines = pgTable(
  'journal_lines',
  {
    tenantId: tenantId(),
    entryId: uuid('entry_id').notNull(),
    position: integer('position').notNull(),
    account: text('account').notNull(),
    debit: money('debit').notNull().default(0),
    credit: money('credit').notNull().default(0),
    vatRateBp: integer('vat_rate_bp'),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.entryId, t.position] })],
);
