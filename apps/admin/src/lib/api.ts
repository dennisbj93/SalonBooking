import type { ApiError, BookingDto, CalendarDayDto, CreateBookingRequest, MoveBookingRequest, SlotDto } from '@lightbook/contracts';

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
};
