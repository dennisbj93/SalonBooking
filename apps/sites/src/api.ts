import type { PublicHoldDto, PublicSalonDto, SlotDto } from '@lightbook/contracts';

export class PublicApiError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
  }
}

async function call<T>(path: string, init?: RequestInit, idempotencyKey?: string): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body) headers.set('content-type', 'application/json');
  if (idempotencyKey) headers.set('idempotency-key', idempotencyKey);
  const res = await fetch(path, { ...init, headers });
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new PublicApiError(res.status, body.error ?? 'unknown');
  return body as T;
}

export const publicApi = (slug: string) => {
  const base = `/public/v1/salons/${encodeURIComponent(slug)}`;
  return {
    salon: () => call<PublicSalonDto>(base),
    availability: (locationId: string, serviceIds: string[], date: string, staffId?: string) =>
      call<{ slots: SlotDto[] }>(
        `${base}/availability?locationId=${locationId}&serviceIds=${serviceIds.join(',')}&date=${date}${staffId ? `&staffId=${staffId}` : ''}`,
      ),
    hold: (body: { locationId: string; serviceIds: string[]; staffId?: string; start: string }, key: string) =>
      call<PublicHoldDto>(`${base}/holds`, { method: 'POST', body: JSON.stringify(body) }, key),
    confirm: (body: unknown, key: string) =>
      call<{ id: string; locationId: string }>(`${base}/bookings`, { method: 'POST', body: JSON.stringify(body) }, key),
  };
};
