# LightBook

![LightBook – dit komplette bookingsystem](docs/brand/lightbook-logo.png)

Multi-tenant SaaS-platform til frisør- og behandlingsbranchen, bygget på Cloudflare Workers.

Start med [CLAUDE.md](CLAUDE.md) og [docs/README.md](docs/README.md).

## Status: første udkast (december 2026)

Et klikbart udkast af salon-kernen ovenpå arkitekturplanen:

| Del | Hvad virker | Hvor |
|---|---|---|
| Bookingmotor | Ydelser med segmenter (aktiv tid / trækketid), ressourcer (stol, vask), søgning efter ledige tider, "smart gap filling", forklaring af hvorfor en tid ikke er ledig, sommertid | `packages/domain` |
| Database | Postgres-skema med `tenant_id`, Row Level Security på alle tenant-tabeller, exclusion constraints mod dobbeltbooking, `withTenant()` | `packages/db` |
| API | Hono på Workers: kalender, ledige tider, opret/flyt/aflys booking, offentlig booking med 7-minutters hold, Idempotency-Key, outbox og audit log | `apps/api` |
| Admin | Dagskalender pr. medarbejder, trækketid vist som smal skraveret stribe så andre kunder kan ligge ved siden af, træk-og-slip med optimistisk UI og forklaring ved afvisning, ny booking, bookingdetaljer | `apps/admin` |
| Onlinebooking | Mobile-first flow i 4 trin: behandling → frisør (eller "første ledige") → tid → oplysninger med samtykker → bekræftelse | `apps/sites` |

![Kalender](docs/udkast/admin-kalender.png)
![Onlinebooking](docs/udkast/onlinebooking.png)

### Det antager udkastet (ikke endeligt besluttet – se `docs/aabne-spoergsmaal.md`)

- **Postgres via Hyperdrive + RLS** i stedet for D1 pr. salon (spørgsmål 1). Skemaet og RLS-testene er skrevet til Postgres.
- **MVP-afgrænsningen** (spørgsmål 4): kalender og booking først. Kasse, betaling og bogføring er ikke med i udkastet.
- Betalingsudbyder (Adyen/Nexi) er ikke relevant endnu, fordi udkastet ikke håndterer betaling.

### Det er bevidst forenklet (næste skridt)

- **Data ligger i hukommelsen** i API-Workeren (`DATA_BACKEND=memory`) og nulstilles ved genstart. Samme regler som i databasen håndhæves i koden. Næste skridt: repository mod Postgres via Hyperdrive.
- **Login er en demo-session** (ejer af "Salon Nord"). Næste skridt: Better Auth, roller og PIN på enhed.
- **Realtid** er polling hvert 20. sekund. Næste skridt: `LocationCalendar` Durable Object med WebSocket.
- **Offentlige sider** er en Vite/React-SPA; planen er Astro SSR med bookingflowet som React-ø.
- Ingen SMS/e-mail endnu – beskeder skrives kun til outbox.

## Kom i gang

```bash
pnpm install
pnpm dev          # API på :8787, admin på :5173, onlinebooking på :5174/salon-nord
pnpm test         # bookingmotor + API (vitest)
pnpm db:test      # migrationer + RLS- og dobbeltbookingtests mod en midlertidig Postgres
pnpm typecheck
pnpm build
```

Kræver Node 22+ og pnpm 10.

### Klikbar demo uden server

`pnpm --filter @lightbook/demo build:demo` bygger `tools/demo/dist/`: kalender og onlinebooking som statiske filer, hvor det rigtige API (Hono) kører i browseren med demodata. En onlinebooking dukker op i kalenderen. Kun til demo – `tools/demo` må importere fra `apps/*`, det må apps ikke indbyrdes. `pnpm db:test` bruger `DATABASE_URL`, eller starter selv en lokal Postgres 16, hvis den er installeret.
