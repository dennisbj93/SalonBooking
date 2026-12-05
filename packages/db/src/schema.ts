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
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const locations = pgTable(
  'locations',
  {
    tenantId: tenantId(),
    id: uuid('id').notNull(),
    name: text('name').notNull(),
    address: text('address').notNull().default(''),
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
    version: integer('version').notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.id] })],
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
