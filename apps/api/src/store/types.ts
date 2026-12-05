import type { Money, PrepaymentRule, ServiceSegmentDef } from '@lightbook/domain';

/** Row shapes of the data plane (mirrors packages/db/migrations). Times are epoch ms. */
export interface Tenant { id: string; slug: string; name: string; tagline: string }
export interface Location {
  tenantId: string; id: string; name: string; address: string; timeZone: string; slotStepMinutes: number;
  /** ISO weekday → [openMinute, closeMinute] in local time; missing = closed. */
  openingHours: Partial<Record<number, [number, number]>>;
}
export interface Staff {
  tenantId: string; id: string; displayName: string; title: string; color: string;
  /** ISO weekday → [startMinute, endMinute] at the location. */
  schedule: Partial<Record<number, [number, number]>>;
  serviceIds: string[];
}
export interface Resource { tenantId: string; id: string; locationId: string; type: string; name: string }
export interface ServiceCategory { tenantId: string; id: string; name: string; sortOrder: number }
export interface Service {
  tenantId: string; id: string; categoryId: string; name: string; description: string | null;
  price: Money; vatRateBp: number; onlineBookable: boolean; color: string; segments: ServiceSegmentDef[];
  /** Order in combined bookings (lower first): colour 10, cut 20, barber 30, styling 40. */
  comboPosition: number;
  prepayment: PrepaymentRule;
}
export interface Customer { tenantId: string; id: string; name: string; phone: string | null; email: string | null }
export type BookingStatus = 'held' | 'booked' | 'arrived' | 'completed' | 'cancelled' | 'no_show';
export interface BookingSegment {
  id: string; position: number; label: string; start: number; end: number;
  blocksStaff: boolean; staffId: string | null; resourceId: string | null; serviceId: string | null;
}
export interface Booking {
  tenantId: string; id: string; locationId: string; customerId: string;
  /** Services in the order performed (booking_items in the database). */
  serviceIds: string[]; staffId: string;
  channel: 'internal' | 'online'; status: BookingStatus; start: number; end: number; price: Money;
  note: string | null; holdExpiresAt: number | null; version: number; segments: BookingSegment[];
  /** Required up-front amount and what has been paid (production: from the payments table). */
  prepaymentRequired: Money; prepaymentPaid: Money;
}
export interface OutboxMessage { tenantId: string; id: string; topic: string; payload: unknown; createdAt: number }
export interface AuditEntry {
  tenantId: string; id: string; at: number; actor: string; action: string; entity: string; entityId: string;
  before: unknown; after: unknown;
}
