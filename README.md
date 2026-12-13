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
| Onlinebooking | Mobile-first flow i 4 trin: behandlinger → frisør (eller "første ledige") → tid → oplysninger med samtykker → bekræftelse | `apps/sites` |
| Kombinationer og tilvalg | Online vælger kunden først én behandling. Derefter vises de tilvalg, salonen har knyttet til netop den behandling (fx Dameklip → Hårkur, Bundfarve), eller kunden fortsætter direkte. Behandlinger uden tilvalg går direkte videre til frisør og tid. Tilvalg udføres i fast rækkefølge (farve før klip), kun frisører der kan det hele vises, og API'et afviser kombinationer, salonen ikke tilbyder. Salonen kan selv kombinere frit i kalenderen | `packages/domain`, `apps/sites`, `packages/db/migrations/0003_service_add_ons.sql` |
| Kasse og bogføring | Betal en booking med kort/MobilePay på terminal, kontant, ekstern terminal eller bankoverførsel, også delt. Beløbet sendes til terminalen, og salget bogføres først, når kunden har betalt. Hver betaling bogføres straks som en postering, der altid balancerer, på betalingsmådens beholdningskonto; udbetalinger flytter pengene til Bank minus gebyr. Kassesiden viser dagens betalinger, beholdning og posteringer | `packages/domain/src/accounting`, `apps/api/src/modules/payments`, `apps/admin/src/pos` |
| Fakturaer | Fanen Fakturaer viser alle fakturaer og kreditnotaer med periode, søgning på nummer eller kunde og status (betalt, delvist krediteret, krediteret). Hver faktura vises som et dokument med salonens CVR, linjer ekskl./inkl. moms, moms pr. sats, forudbetaling, betalinger med reference og tilknyttede kreditnotaer; den kan printes/gemmes som PDF og krediteres direkte | `apps/admin/src/invoices`, `GET /api/v1/invoices` |
| Forudbetaling | Regel pr. behandling: ingen, depositum (beløb eller procent) eller fuld forudbetaling. Kunden kan desuden altid vælge at betale hele beløbet online (fx en forælder, der booker til sit barn). Gælder kun onlinebooking; kalenderen viser betalingsstatus. Udkastet bruger en testbetaling i stedet for en rigtig betalingsudbyder | `packages/domain/src/booking/prepayment.ts`, `apps/api` |

![Kalender](docs/udkast/admin-kalender.png)
![Onlinebooking](docs/udkast/onlinebooking.png)
![Tilvalg](docs/udkast/onlinebooking-tilvalg.png)
![Forudbetaling](docs/udkast/onlinebooking-forudbetaling.png)
![Kombination i kalenderen](docs/udkast/kombination-kalender.png)
![Betaling](docs/udkast/kasse-betaling.png)
![Terminal](docs/udkast/kasse-terminal.png)
![Kasse og bogføring](docs/udkast/kasse-bogfoering.png)
![Fakturaer](docs/udkast/fakturaer.png)
![Faktura](docs/udkast/faktura.png)

### Det antager udkastet (ikke endeligt besluttet – se `docs/aabne-spoergsmaal.md`)

- **Postgres via Hyperdrive + RLS** i stedet for D1 pr. salon (spørgsmål 1). Skemaet og RLS-testene er skrevet til Postgres.
- **MVP-afgrænsningen** (spørgsmål 4): kalender og booking først. Kasse, fakturaer og bogføring er med i udkastet som første version.
- **Betaling** bruger testudbydere: onlinebetalingen godkendes altid, og en testterminal i admin simulerer den fysiske NFC-terminal. Bogføringen er intern; eksport til økonomisystemet er endnu kun en outbox-besked.
- **Forudbetaling** bruger en testbetaling (`apps/api/src/modules/payments/test-provider.ts`). Betalingsudbyder (Adyen/Nexi) vælges senere; et depositum skal bogføres som forudbetaling (gæld), indtil behandlingen er udført.

### Det er bevidst forenklet (næste skridt)

- **Data ligger i hukommelsen** i API-Workeren (`DATA_BACKEND=memory`) og nulstilles ved genstart. Samme regler som i databasen håndhæves i koden. Næste skridt: repository mod Postgres via Hyperdrive.
- **Login er en demo-session** (ejer af pilotsalonen "Frisør Linding"; navn og logo er rigtige, ydelser, medarbejdere og kunder er opdigtede). Næste skridt: Better Auth, roller og PIN på enhed.
- **Realtid** er polling hvert 20. sekund. Næste skridt: `LocationCalendar` Durable Object med WebSocket.
- **Offentlige sider** er en Vite/React-SPA; planen er Astro SSR med bookingflowet som React-ø.
- Ingen SMS/e-mail endnu – beskeder skrives kun til outbox.

## Kom i gang

```bash
pnpm install
pnpm dev          # API på :8787, admin på :5173, onlinebooking på :5174/frisor-linding
pnpm deploy:staging  # til Cloudflare, se docs/15-deploy.md
pnpm test         # bookingmotor + API (vitest)
pnpm db:test      # migrationer + RLS- og dobbeltbookingtests mod en midlertidig Postgres
pnpm typecheck
pnpm build
```

Kræver Node 22+ og pnpm 10.

### Klikbar demo uden server

`pnpm --filter @lightbook/demo build:demo` bygger `tools/demo/dist/`: kalender og onlinebooking som statiske filer, hvor det rigtige API (Hono) kører i browseren med demodata. En onlinebooking dukker op i kalenderen. Kun til demo – `tools/demo` må importere fra `apps/*`, det må apps ikke indbyrdes. `pnpm db:test` bruger `DATABASE_URL`, eller starter selv en lokal Postgres 16, hvis den er installeret.
