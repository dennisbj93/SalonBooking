import { overlaps } from '@lightbook/domain';
import type {
  AuditEntry, Booking, Customer, JournalEntry, Location, OutboxMessage, Payment, Resource, Sale, Service, ServiceCategory,
  Settlement, Staff, Tenant, Terminal, TerminalAttempt,
} from './types';

export class SlotTakenError extends Error {
  constructor(readonly kind: 'staff' | 'resource') {
    super('slot_taken');
  }
}
export class VersionConflictError extends Error {
  constructor() {
    super('version_conflict');
  }
}

const isActive = (b: Booking, now: number) =>
  b.status === 'booked' || b.status === 'arrived' || b.status === 'completed' || (b.status === 'held' && (b.holdExpiresAt ?? 0) > now);

/**
 * In-memory stand-in for the Postgres data plane, used by this draft so it runs
 * with `wrangler dev` and no database. Every method is tenant-scoped exactly
 * like `withTenant()` + RLS, and `commitBooking` enforces the same no-overlap
 * rule as the exclusion constraints in 0001_core.sql.
 *
 * Limitation: state lives in the isolate's memory and resets on restart.
 */
export class MemoryStore {
  tenants: Tenant[] = [];
  locations: Location[] = [];
  staff: Staff[] = [];
  resources: Resource[] = [];
  categories: ServiceCategory[] = [];
  services: Service[] = [];
  customers: Customer[] = [];
  bookings: Booking[] = [];
  outbox: OutboxMessage[] = [];
  audit: AuditEntry[] = [];
  payments: Payment[] = [];
  sales: Sale[] = [];
  settlements: Settlement[] = [];
  journal: JournalEntry[] = [];
  terminals: Terminal[] = [];
  terminalAttempts: TerminalAttempt[] = [];
  idempotency = new Map<string, { hash: string; status: number; body: unknown }>();

  tenantBySlug(slug: string) {
    return this.tenants.find((t) => t.slug === slug) ?? null;
  }
  tenant(tenantId: string) {
    return this.tenants.find((t) => t.id === tenantId) ?? null;
  }
  locationsOf(tenantId: string) {
    return this.locations.filter((l) => l.tenantId === tenantId).sort((a, b) => a.sortOrder - b.sortOrder);
  }
  location(tenantId: string, id: string) {
    return this.locations.find((l) => l.tenantId === tenantId && l.id === id) ?? null;
  }
  staffOf(tenantId: string) {
    return this.staff.filter((s) => s.tenantId === tenantId);
  }
  /** Staff with working hours at the location. */
  staffAt(tenantId: string, locationId: string) {
    return this.staffOf(tenantId).filter((s) => !!s.schedules[locationId]);
  }
  /** Services offered at the location. */
  servicesAt(tenantId: string, locationId: string) {
    return this.servicesOf(tenantId).filter((s) => s.locationIds.includes(locationId));
  }
  resourcesOf(tenantId: string, locationId: string) {
    return this.resources.filter((r) => r.tenantId === tenantId && r.locationId === locationId);
  }
  categoriesOf(tenantId: string) {
    return this.categories.filter((c) => c.tenantId === tenantId).sort((a, b) => a.sortOrder - b.sortOrder);
  }
  servicesOf(tenantId: string) {
    return this.services.filter((s) => s.tenantId === tenantId);
  }
  customer(tenantId: string, id: string) {
    return this.customers.find((c) => c.tenantId === tenantId && c.id === id) ?? null;
  }
  booking(tenantId: string, id: string) {
    return this.bookings.find((b) => b.tenantId === tenantId && b.id === id) ?? null;
  }

  /** Bookings (incl. live holds) overlapping [from, to) at a location (null = all locations). */
  bookingsBetween(tenantId: string, locationId: string | null, from: number, to: number, now: number, includeCancelled = false) {
    return this.bookings.filter(
      (b) =>
        b.tenantId === tenantId &&
        (locationId === null || b.locationId === locationId) &&
        (includeCancelled ? b.status !== 'held' || isActive(b, now) : isActive(b, now)) &&
        overlaps(b, { start: from, end: to }),
    );
  }

  findOrCreateCustomer(tenantId: string, input: { id: string; name: string; phone?: string | undefined; email?: string | undefined }) {
    const existing = input.phone
      ? this.customers.find((c) => c.tenantId === tenantId && c.phone === input.phone)
      : undefined;
    if (existing) return existing;
    const c: Customer = { tenantId, id: input.id, name: input.name, phone: input.phone ?? null, email: input.email ?? null };
    this.customers.push(c);
    return c;
  }

  /**
   * Inserts or replaces a booking atomically. Mirrors the exclusion constraints:
   * no two active segments may share staff or resource in overlapping time.
   * Workers run one request at a time per isolate and this method is synchronous,
   * so check-and-write cannot interleave.
   */
  commitBooking(next: Booking, now: number, expectedVersion?: number): Booking {
    const current = this.booking(next.tenantId, next.id);
    if (expectedVersion !== undefined && current && current.version !== expectedVersion) {
      throw new VersionConflictError();
    }
    if (isActive(next, now)) {
      for (const other of this.bookings) {
        if (other.tenantId !== next.tenantId || other.id === next.id || !isActive(other, now)) continue;
        for (const a of next.segments) {
          for (const b of other.segments) {
            if (!overlaps(a, b)) continue;
            if (a.staffId && a.staffId === b.staffId) throw new SlotTakenError('staff');
            if (a.resourceId && a.resourceId === b.resourceId) throw new SlotTakenError('resource');
          }
        }
      }
    }
    if (current) Object.assign(current, next);
    else this.bookings.push(next);
    return next;
  }
}
