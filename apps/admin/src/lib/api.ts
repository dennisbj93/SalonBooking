import type {
  ApiError, BookingDto, CalendarDayDto, CheckoutRequest, CheckoutResponse, CreditRequest, SaleDto, CreateBookingRequest, DayReportDto, MoveBookingRequest,
  InvoiceDto, InvoiceRowDto, PaymentMethodId, SalonBrandDto, SlotDto, TerminalAttemptDto, TerminalsResponse,
} from '@lightbook/contracts';

export class ApiRequestError extends Error {
  constructor(readonly status: number, readonly body: ApiError) {
    super(body.error);
  }
}

async function request<T>(path: string, init?: RequestInit & { idempotent?: boolean }): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body) headers.set('content-type', 'application/json');
  // A fresh key per user action; retries of the same action must reuse it.
  if (init?.idempotent) headers.set('idempotency-key', crypto.randomUUID());
  const res = await fetch(path, { ...init, headers });
  const body = await res.json().catch(() => ({ error: 'invalid_response' }));
  if (!res.ok) throw new ApiRequestError(res.status, body as ApiError);
  return body as T;
}

export const api = {
  salon: () => request<SalonBrandDto>('/api/v1/salon'),
  calendar: (date: string) => request<CalendarDayDto>(`/api/v1/calendar?date=${date}`),
  availability: (serviceIds: string[], date: string, staffId?: string) =>
    request<{ slots: SlotDto[] }>(
      `/api/v1/availability?serviceIds=${serviceIds.join(',')}&date=${date}${staffId ? `&staffId=${staffId}` : ''}`,
    ),
  createBooking: (body: CreateBookingRequest) =>
    request<BookingDto>('/api/v1/bookings', { method: 'POST', body: JSON.stringify(body), idempotent: true }),
  moveBooking: (id: string, body: MoveBookingRequest) =>
    request<BookingDto>(`/api/v1/bookings/${id}/move`, { method: 'POST', body: JSON.stringify(body), idempotent: true }),
  cancelBooking: (id: string) =>
    request<BookingDto>(`/api/v1/bookings/${id}/cancel`, { method: 'POST', idempotent: true }),
  checkout: (id: string, body: CheckoutRequest) =>
    request<CheckoutResponse>(`/api/v1/bookings/${id}/checkout`, { method: 'POST', body: JSON.stringify(body), idempotent: true }),
  terminals: () => request<TerminalsResponse>('/api/v1/terminals'),
  attempt: (id: string) => request<TerminalAttemptDto>(`/api/v1/terminal-attempts/${id}`),
  cancelAttempt: (id: string) =>
    request<TerminalAttemptDto>(`/api/v1/terminal-attempts/${id}/cancel`, { method: 'POST', idempotent: true }),
  /** Demo only: the simulated terminal reports the customer's tap. */
  terminalEvent: (id: string, outcome: 'authorised' | 'declined') =>
    request<TerminalAttemptDto>(`/api/v1/terminal-attempts/${id}/test-event`, { method: 'POST', body: JSON.stringify({ outcome }) }),
  credit: (saleId: string, body: CreditRequest) =>
    request<SaleDto>(`/api/v1/sales/${saleId}/credit`, { method: 'POST', body: JSON.stringify(body), idempotent: true }),
  noShow: (bookingId: string, keepDeposit: boolean) =>
    request<{ fee: SaleDto | null }>(`/api/v1/bookings/${bookingId}/no-show`, { method: 'POST', body: JSON.stringify({ keepDeposit }), idempotent: true }),
  invoices: (q: { from: string; to: string; q?: string; kind: 'all' | 'sale' | 'credit_note' }) => {
    const qs = new URLSearchParams({ from: q.from, to: q.to, kind: q.kind, ...(q.q ? { q: q.q } : {}) });
    return request<{ invoices: InvoiceRowDto[] }>(`/api/v1/invoices?${qs}`);
  },
  invoice: (id: string) => request<InvoiceDto>(`/api/v1/invoices/${id}`),
  dayReport: (date: string) => request<DayReportDto>(`/api/v1/accounting/day?date=${date}`),
  settle: (method: PaymentMethodId) =>
    request<{ id: string; gross: { amount: number; currency: string }; fee: { amount: number; currency: string } }>(
      '/api/v1/accounting/settlements', { method: 'POST', body: JSON.stringify({ method }), idempotent: true }),
};

/** Tells the other views (calendar, kasse, terminal) that money or bookings changed. */
export const notifyChanged = () => window.dispatchEvent(new Event('lightbook:refresh'));
