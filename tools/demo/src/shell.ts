import app from '@lightbook/api';
import '@lightbook/ui/base.css';
import './shell.css';

// One API instance for both frames, so online bookings appear in the calendar.
// The shell also notes the latest online booking so the calendar can jump to it.
let lastOnline: { date: string; bookingId: string; locationId: string } | null = null;
(window as Window & { __lightbookApi?: unknown }).__lightbookApi = {
  async request(path: string, init?: RequestInit) {
    const res = await app.request(path, init);
    if (init?.method === 'POST' && /^\/public\/v1\/salons\/[^/]+\/bookings$/.test(path) && res.status === 201) {
      const body = (await res.clone().json()) as { id: string; start: string; locationId: string };
      const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Copenhagen' }).format(new Date(body.start));
      lastOnline = { date, bookingId: body.id, locationId: body.locationId };
    }
    return res;
  },
};

const frames = {
  kalender: makeFrame('admin.html', 'Salonens kalender', document.getElementById('view-kalender')!),
  booking: makeFrame('booking.html', 'Kundens onlinebooking', document.querySelector('#view-booking .phone')!),
};

function makeFrame(src: string, title: string, parent: Element): HTMLIFrameElement {
  const f = document.createElement('iframe');
  f.src = src;
  f.title = title;
  parent.appendChild(f);
  return f;
}

type View = keyof typeof frames;

function show(view: View) {
  for (const b of document.querySelectorAll<HTMLButtonElement>('.tabs button')) {
    b.setAttribute('aria-selected', String(b.dataset.view === view));
  }
  // The customer's page is the salon's: no LightBook logo above it.
  document.body.dataset.view = view;
  document.getElementById('view-kalender')!.hidden = view !== 'kalender';
  document.getElementById('view-booking')!.hidden = view !== 'booking';
  if (view === 'kalender') {
    const w = frames.kalender.contentWindow;
    if (lastOnline && w) {
      w.dispatchEvent(new (w as unknown as typeof globalThis).CustomEvent('lightbook:goto', { detail: lastOnline }));
      lastOnline = null;
    }
    w?.dispatchEvent(new Event('lightbook:refresh'));
  }
  try {
    history.replaceState(null, '', `#${view}`);
  } catch {
    /* sandboxed */
  }
}

for (const b of document.querySelectorAll<HTMLButtonElement>('.tabs button')) {
  b.addEventListener('click', () => show(b.dataset.view as View));
}
const initial = location.hash.slice(1);
show(initial === 'booking' || initial === 'kalender' ? initial : window.innerWidth < 700 ? 'booking' : 'kalender');
