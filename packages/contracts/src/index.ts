import { z } from 'zod';

/**
 * Shared request/response contracts between the API and its clients.
 * Instants are ISO-8601 strings in UTC; money is integer minor units (øre).
 */

export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');
export const isoInstant = z.iso.datetime({ offset: true });
export const uuid = z.string().min(1);

export const MoneyDto = z.object({ amount: z.number().int(), currency: z.string().length(3) });
export type MoneyDto = z.infer<typeof MoneyDto>;

export const SegmentDefDto = z.object({
  label: z.string(),
  minutes: z.number().int().positive(),
  blocksStaff: z.boolean(),
  resourceType: z.string().nullable(),
});

export const ServiceDto = z.object({
  id: uuid,
  categoryId: uuid,
  name: z.string(),
  description: z.string().nullable(),
  price: MoneyDto,
  durationMinutes: z.number().int(),
  activeMinutes: z.number().int(),
  segments: z.array(SegmentDefDto),
  onlineBookable: z.boolean(),
  color: z.string(),
  /** Order when combined with other services in one booking (lower first, e.g. colour before cut). */
  comboPosition: z.number().int(),
  /** What an online client pays up front for this service (amount = resolved for its price). */
  prepayment: z.object({ mode: z.enum(['none', 'deposit', 'full']), amount: MoneyDto }),
  /** Online booking: services that can be added once this one is chosen. */
  addOnIds: z.array(uuid),
  /** Online booking: only offered as an add-on, not as the first choice. */
  addOnOnly: z.boolean(),
  /** Locations that offer the service. */
  locationIds: z.array(uuid),
});
export type ServiceDto = z.infer<typeof ServiceDto>;

export const ServiceCategoryDto = z.object({ id: uuid, name: z.string(), sortOrder: z.number().int() });
export type ServiceCategoryDto = z.infer<typeof ServiceCategoryDto>;

export const StaffDto = z.object({
  id: uuid,
  displayName: z.string(),
  title: z.string(),
  initials: z.string(),
  color: z.string(),
  serviceIds: z.array(uuid),
  /** Locations the staff member works at (may be several). */
  locationIds: z.array(uuid),
});
export type StaffDto = z.infer<typeof StaffDto>;

export const ResourceDto = z.object({ id: uuid, name: z.string(), type: z.string() });
export type ResourceDto = z.infer<typeof ResourceDto>;

export const LocationDto = z.object({
  id: uuid,
  name: z.string(),
  /** Short name for switchers and lists, e.g. "Havnen". */
  shortName: z.string(),
  address: z.string(),
  phone: z.string().nullable(),
  timeZone: z.string(),
  slotStepMinutes: z.number().int(),
});
export type LocationDto = z.infer<typeof LocationDto>;

export const BookingSegmentDto = z.object({
  index: z.number().int(),
  label: z.string(),
  start: isoInstant,
  end: isoInstant,
  blocksStaff: z.boolean(),
  staffId: uuid.nullable(),
  resourceId: uuid.nullable(),
  serviceId: uuid.nullable(),
});
export type BookingSegmentDto = z.infer<typeof BookingSegmentDto>;

export const BookingStatus = z.enum(['held', 'booked', 'arrived', 'completed', 'cancelled', 'no_show']);
export type BookingStatus = z.infer<typeof BookingStatus>;

export const BookingDto = z.object({
  id: uuid,
  locationId: uuid,
  status: BookingStatus,
  channel: z.enum(['internal', 'online']),
  /** Services in the order they are performed. */
  serviceIds: z.array(uuid).min(1),
  staffId: uuid,
  customer: z.object({ id: uuid, name: z.string(), phone: z.string().nullable() }),
  start: isoInstant,
  end: isoInstant,
  price: MoneyDto,
  note: z.string().nullable(),
  payment: z.object({
    required: MoneyDto,
    paid: MoneyDto,
    status: z.enum(['not_required', 'pending', 'paid']),
  }),
  version: z.number().int(),
  segments: z.array(BookingSegmentDto),
});
export type BookingDto = z.infer<typeof BookingDto>;

export const CalendarDayDto = z.object({
  date: isoDate,
  location: LocationDto,
  opening: z.object({ start: isoInstant, end: isoInstant }).nullable(),
  staff: z.array(
    StaffDto.extend({ working: z.array(z.object({ start: isoInstant, end: isoInstant })) }),
  ),
  resources: z.array(ResourceDto),
  services: z.array(ServiceDto),
  bookings: z.array(BookingDto),
});
export type CalendarDayDto = z.infer<typeof CalendarDayDto>;

export const ConflictReason = z.enum([
  'outside_working_hours',
  'staff_busy',
  'resource_unavailable',
  'client_busy',
  'in_past',
  'outside_opening_hours',
  'not_qualified',
  'not_at_location',
]);
export type ConflictReason = z.infer<typeof ConflictReason>;

export const SlotDto = z.object({ start: isoInstant, end: isoInstant, staffId: uuid });
export type SlotDto = z.infer<typeof SlotDto>;

/** One booking may hold several services (e.g. colour + cut). */
export const ServiceIdList = z.array(uuid).min(1).max(5);
/** Query form: `serviceIds=a,b,c`. */
const serviceIdsParam = z
  .string()
  .transform((v) => v.split(',').filter(Boolean))
  .pipe(ServiceIdList);

export const AvailabilityQuery = z.object({
  /** Omitted = the salon's first location. */
  locationId: uuid.optional(),
  serviceIds: serviceIdsParam,
  date: isoDate,
  staffId: uuid.optional(),
});

export const CreateBookingRequest = z.object({
  locationId: uuid.optional(),
  serviceIds: ServiceIdList,
  staffId: uuid,
  start: isoInstant,
  customer: z.object({
    name: z.string().trim().min(1).max(120),
    phone: z.string().trim().max(32).optional(),
    email: z.email().optional(),
  }),
  note: z.string().max(500).optional(),
});
export type CreateBookingRequest = z.infer<typeof CreateBookingRequest>;

export const MoveBookingRequest = z.object({
  staffId: uuid,
  start: isoInstant,
  version: z.number().int(),
});
export type MoveBookingRequest = z.infer<typeof MoveBookingRequest>;

export const PublicHoldRequest = z.object({
  locationId: uuid.optional(),
  serviceIds: ServiceIdList,
  staffId: uuid.optional(),
  start: isoInstant,
});
export const PublicHoldDto = z.object({
  holdId: uuid,
  staffId: uuid,
  start: isoInstant,
  end: isoInstant,
  expiresAt: isoInstant,
  /** Amount to pay online before the booking is confirmed (0 = pay in the salon). */
  prepayment: MoneyDto,
  total: MoneyDto,
});
export type PublicHoldDto = z.infer<typeof PublicHoldDto>;

export const PublicConfirmRequest = z.object({
  holdId: uuid,
  customer: z.object({
    name: z.string().trim().min(1).max(120),
    phone: z.string().trim().min(8).max(32),
    email: z.email().optional(),
  }),
  note: z.string().max(500).optional(),
  acceptedTerms: z.literal(true),
  marketingConsent: z.boolean().default(false),
  /** Required when the hold has a prepayment. Draft: only the built-in test provider. */
  payment: z.object({ method: z.enum(['test_card']) }).optional(),
  /** The client may always choose to pay the whole booking up front (e.g. a parent booking for a child). */
  payFull: z.boolean().default(false),
});
export type PublicConfirmRequest = z.infer<typeof PublicConfirmRequest>;

export const SalonBrandDto = z.object({ name: z.string(), logoUrl: z.string().nullable(), markUrl: z.string().nullable() });
export type SalonBrandDto = z.infer<typeof SalonBrandDto>;

export const PublicSalonDto = z.object({
  name: z.string(),
  tagline: z.string(),
  logoUrl: z.string().nullable(),
  /** Every location (afdeling) that takes online bookings, in display order. */
  locations: z.array(LocationDto),
  categories: z.array(ServiceCategoryDto),
  services: z.array(ServiceDto),
  staff: z.array(StaffDto.pick({ id: true, displayName: true, title: true, initials: true, color: true, serviceIds: true, locationIds: true })),
});
export type PublicSalonDto = z.infer<typeof PublicSalonDto>;

export const ApiError = z.object({
  error: z.string(),
  reason: ConflictReason.optional(),
  message: z.string().optional(),
  suggestion: SlotDto.optional(),
});
export type ApiError = z.infer<typeof ApiError>;

// ---------- Kasse, betaling og bogføring ----------

export const PaymentMethodId = z.enum(['online_card', 'terminal_card', 'mobilepay', 'cash', 'external_card', 'bank_transfer']);
export type PaymentMethodId = z.infer<typeof PaymentMethodId>;

/** Amounts in øre. */
export const CheckoutRequest = z.object({
  /** Empty when the booking was paid in full online. */
  payments: z.array(z.object({ method: PaymentMethodId, amount: z.number().int().positive() })).max(5),
  terminalId: uuid.optional(),
  /** MobilePay: the customer's mobile number the payment request is sent to. */
  phone: z.string().max(20).optional(),
});
export type CheckoutRequest = z.input<typeof CheckoutRequest>;

export const TerminalEventRequest = z.object({ outcome: z.enum(['authorised', 'declined']) });
export const SettleRequest = z.object({ method: PaymentMethodId, locationId: uuid.optional() });
/** Kasse/bogføring and invoices: one location, or all when omitted. */
export const LocationFilter = z.object({ locationId: uuid.optional() });

export type TerminalAttemptStatus = 'sent_to_terminal' | 'authorised' | 'declined' | 'cancelled' | 'unknown';
export interface TerminalAttemptDto {
  id: string; terminalId: string | null; phone: string | null; bookingId: string; method: PaymentMethodId; methodName: string; amount: MoneyDto;
  status: TerminalAttemptStatus; reference: string | null; saleId: string | null; customer: string | null; createdAt: string;
}
export interface TerminalDto { id: string; locationId: string; name: string; provider: string; current: TerminalAttemptDto | null }
export interface TerminalsResponse { terminals: TerminalDto[]; appRequests: TerminalAttemptDto[] }

export interface SaleDto {
  id: string; number: number; at: string; locationId: string; bookingId: string | null; customer: string | null;
  kind: 'sale' | 'credit_note'; creditOfNumber: number | null; creditedLines: number[];
  total: MoneyDto; appliedPrepayment: MoneyDto; change: MoneyDto;
  lines: Array<{ name: string; gross: MoneyDto }>;
  payments: Array<{ method: PaymentMethodId; kind: 'payment' | 'refund'; amount: MoneyDto; at: string }>;
}

export type CheckoutResponse =
  | { kind: 'completed'; sale: SaleDto }
  | { kind: 'awaiting_terminal'; attempt: TerminalAttemptDto };

export interface DayReportDto {
  date: string;
  /** null = all locations together. */
  locationId: string | null;
  sales: SaleDto[];
  totals: { sales: MoneyDto; vat: MoneyDto };
  byMethod: Array<{
    method: PaymentMethodId; name: string; channel: 'online' | 'terminal' | 'manual'; account: string;
    count: number; amount: MoneyDto; unsettled: MoneyDto;
  }>;
  accounts: Array<{ code: string; name: string; kind: 'asset' | 'liability' | 'revenue' | 'expense'; holding: boolean; balance: MoneyDto }>;
  journal: Array<{
    id: string; number: number; at: string; kind: 'prepayment' | 'sale' | 'credit_note' | 'refund' | 'settlement'; text: string; bookingId: string | null;
    lines: Array<{ account: string; accountName: string; debit: MoneyDto; credit: MoneyDto }>;
  }>;
}

export const CreditRequest = z.object({
  lines: z.array(z.number().int().min(0)).min(1),
  /** Omit to refund the way the customer paid. Amounts in øre. */
  refunds: z.array(z.object({ method: PaymentMethodId, amount: z.number().int().positive() })).max(5).optional(),
});
export type CreditRequest = z.infer<typeof CreditRequest>;
export const NoShowRequest = z.object({ keepDeposit: z.boolean() });

export const InvoiceQuery = z.object({
  from: isoDate, to: isoDate,
  q: z.string().max(100).optional(),
  kind: z.enum(['all', 'sale', 'credit_note']).default('all'),
  locationId: uuid.optional(),
});

export interface InvoiceRowDto {
  id: string; number: number; kind: 'sale' | 'credit_note'; at: string; locationId: string; location: string; customer: string | null; staff: string | null;
  total: MoneyDto; vat: MoneyDto; methods: PaymentMethodId[];
  status: 'paid' | 'credited' | 'partly_credited' | 'credit_note';
  creditOfNumber: number | null;
}

export interface InvoiceDto extends InvoiceRowDto {
  seller: { name: string; address: string; cvr: string | null; email: string | null };
  customerPhone: string | null;
  bookingId: string | null;
  lines: Array<{ position: number; name: string; gross: MoneyDto; net: MoneyDto; vat: MoneyDto; vatRateBp: number; credited: boolean }>;
  vatByRate: Array<{ rateBp: number; net: MoneyDto; vat: MoneyDto }>;
  appliedPrepayment: MoneyDto; change: MoneyDto;
  payments: Array<{ method: PaymentMethodId; methodName: string; kind: 'payment' | 'refund'; amount: MoneyDto; at: string; reference: string | null }>;
  creditNotes: Array<{ id: string; number: number; total: MoneyDto; at: string }>;
  creditOfId: string | null;
}
