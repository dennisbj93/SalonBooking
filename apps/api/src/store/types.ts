import type { JournalLine, Money, PaymentMethod, PrepaymentRule, ServiceSegmentDef } from '@lightbook/domain';

/** Row shapes of the data plane (mirrors packages/db/migrations). Times are epoch ms. */
export interface Tenant { id: string; slug: string; name: string; tagline: string; cvr: string | null; email: string | null;
  /** Salon logo (production: uploaded to R2). Relative to the app in the demo. */
  logoUrl: string | null;
  /** Square symbol for small places (collapsed menu, favicon). */
  markUrl: string | null }
export interface Location {
  tenantId: string; id: string; name: string; address: string; timeZone: string; slotStepMinutes: number;
  /** Short name shown in the location switcher and online booking (e.g. "Havnen"). */
  shortName: string; phone: string | null; sortOrder: number;
  /** ISO weekday → [openMinute, closeMinute] in local time; missing = closed. */
  openingHours: Partial<Record<number, [number, number]>>;
}
export interface Staff {
  tenantId: string; id: string; displayName: string; title: string; color: string;
  /**
   * Working hours per location: location id → ISO weekday → [startMinute, endMinute].
   * A staff member belongs to every location they have hours at, and may work at
   * several (bookings across locations can never overlap for the same person).
   */
  schedules: Record<string, Partial<Record<number, [number, number]>>>;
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
  /** Services the client may add to this one in online booking, in display order. */
  addOnIds: string[];
  /** Only offered as an add-on online, never as the first choice (e.g. Hårkur). */
  addOnOnly: boolean;
  /** Locations that offer the service (service_locations). */
  locationIds: string[];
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

/** A payment from a customer. Holding account follows from the method (PAYMENT_METHODS). */
export interface Payment {
  /** A refund is money going back to the customer; amount is always positive. */
  tenantId: string; id: string; kind: 'payment' | 'refund'; refundOf: string | null;
  method: PaymentMethod; amount: Money; status: 'captured'; locationId: string;
  bookingId: string | null; saleId: string | null; providerRef: string | null;
  /** Set when a payout/bank deposit has emptied this payment from its holding account. */
  settlementId: string | null; at: number;
}
export interface SaleLine { serviceId: string | null; name: string; gross: Money; vatRateBp: number }
export interface Sale {
  tenantId: string; id: string; number: number; locationId: string; bookingId: string | null; customerId: string | null;
  lines: SaleLine[]; total: Money; appliedPrepayment: Money; change: Money; at: number; actor: string;
  /** A credit note is a negative sale that refers to the original; the original is never changed. */
  kind: 'sale' | 'credit_note'; creditOf: string | null;
  /** On a credit note: which lines (positions) of the original it credits. */
  creditsLines: number[];
}
export interface Settlement {
  tenantId: string; id: string; locationId: string; method: PaymentMethod; gross: Money; fee: Money; paymentIds: string[]; at: number;
}
/** Append-only, balanced (debit = credit), sequential number per tenant. */
export interface JournalEntry {
  tenantId: string; id: string; number: number; at: number; kind: 'prepayment' | 'sale' | 'credit_note' | 'refund' | 'settlement'; text: string;
  lines: JournalLine[]; source: { type: 'payment' | 'sale' | 'settlement'; id: string }; bookingId: string | null;
  /** Department dimension in the accounting system (e-conomic "afdeling", Dinero/Billy tag). */
  locationId: string;
}
/** A physical card/NFC terminal at a location (production: registered with the provider). */
export interface Terminal { tenantId: string; id: string; locationId: string; name: string; provider: 'test' | 'adyen' | 'nexi' }
/**
 * One push of an amount to a terminal. State machine (docs/07):
 * sent_to_terminal → authorised | declined | cancelled, or unknown on timeout
 * (resolved by a status request – never an automatic retry).
 */
export interface TerminalAttempt {
  /** A card terminal attempt has terminalId; a MobilePay request has the customer's phone instead. */
  tenantId: string; id: string; terminalId: string | null; phone: string | null; bookingId: string; method: PaymentMethod; amount: Money;
  status: 'sent_to_terminal' | 'authorised' | 'declined' | 'cancelled' | 'unknown';
  reference: string | null; createdAt: number; completedAt: number | null; saleId: string | null;
  /** The rest of the checkout (manual payments) completed together with the terminal payment. */
  pending: { payments: Array<{ method: PaymentMethod; amount: Money }> };
}
