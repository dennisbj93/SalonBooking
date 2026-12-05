import type { Money, ServiceSegmentDef } from '@lightbooking/domain';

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
}
export interface Customer { tenantId: string; id: string; name: string; phone: string | null; email: string | null }
export type BookingStatus = 'held' | 'booked' | 'arrived' | 'completed' | 'cancelled' | 'no_show';
export interface BookingSegment {
  id: string; position: number; label: string; start: number; end: number;
  blocksStaff: boolean; staffId: string | null; resourceId: string | null;
}
export interface Booking {
  tenantId: string; id: string; locationId: string; customerId: string; serviceId: string; staffId: string;
  channel: 'internal' | 'online'; status: BookingStatus; start: number; end: number; price: Money;
  note: string | null; holdExpiresAt: number | null; version: number; segments: BookingSegment[];
}
export interface OutboxMessage { tenantId: string; id: string; topic: string; payload: unknown; createdAt: number }
export interface AuditEntry {
  tenantId: string; id: string; at: number; actor: string; action: string; entity: string; entityId: string;
  before: unknown; after: unknown;
}
