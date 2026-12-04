# CLAUDE.md – Salonsystemet

Dette dokument er den første fil, enhver udvikler eller AI-agent skal læse. Det beskriver hvad vi bygger, de bindende arkitekturbeslutninger og de regler, koden skal overholde. Det opdateres løbende, når en ADR ændres eller tilføjes.

## Produktet i én sætning

Et multi-tenant SaaS-"operativsystem" til frisører og (senere) andre service- og behandlingsvirksomheder: kalender, booking, kasse, betaling, lager, CRM, markedsføring, hjemmeside og webshop i ét system, med fuld automatisk bogføring i kundens eksterne økonomisystem.

## Sprog

- Kommunikation med produktejeren (Dennis), dokumentation og UI-tekster: **dansk**.
- Kode, identifikatorer, database-tabeller, commit-beskeder og kodekommentarer: **engelsk**.
- UI er i18n-klar fra dag ét (da-DK primært, en, sv, nb senere). Ingen hårdkodede tekster i komponenter.

## Bindende beslutninger (se `docs/adr/`)

| Område | Beslutning | ADR |
|---|---|---|
| Runtime | Cloudflare Workers (TypeScript, Hono) | 0001 |
| Primær database | PostgreSQL via Cloudflare Hyperdrive, delt skema med `tenant_id` + Row Level Security, "celle"-routing så en tenant kan flyttes til egen database | 0002 |
| D1 | Bruges **ikke** til forretningsdata. Kan bruges til små, isolerede hjælpefunktioner | 0002 |
| Realtid og serialisering | Durable Objects: `LocationCalendar` (live-kalender, slot-holds) og `PaymentTerminal` (én aktiv transaktion pr. terminal) | 0003 |
| Penge og moms | Heltal i øre (`bigint`), priser inkl. moms for B2C, moms beregnes og gemmes pr. linje | 0004 |
| Betalinger | Udbyder-uafhængigt `PaymentProvider`-interface, idempotency keys, inbox/outbox, tilstandsmaskine | 0005 |
| Bogføring | Intern, uforanderlig posteringsjournal + outbox til økonomisystemer; aldrig dobbeltbogføring | 0006 |
| SaaS-abonnementer | Stripe Billing på en **separat** platformkonto | 0007 |
| Domæner | Subdomæne + Cloudflare for SaaS (custom hostnames) | 0008 |
| Repository | pnpm + Turborepo monorepo | 0009 |

Ændr aldrig en bindende beslutning i koden uden først at skrive en ny ADR, der erstatter den gamle.

## Gyldne regler (ufravigelige)

1. **Tenant-kontekst kommer altid fra den autentificerede session**, aldrig fra request-body, query eller headers, som klienten styrer. Al databaseadgang går gennem `withTenant(tenantId, tx => ...)`, som sætter `SET LOCAL app.tenant_id` i en transaktion, så RLS håndhæver isolationen.
2. **Alle tenant-tabeller har `tenant_id`** som første kolonne i primærnøgle eller i et unikt indeks, og fremmednøgler er sammensatte `(tenant_id, id)`.
3. **Penge er heltal i øre.** Aldrig `number` med decimaler, aldrig `float`. Brug `Money`-typen fra `packages/domain`.
4. **Alle muterende API-kald, der rører penge, lager, booking eller bogføring, kræver en `Idempotency-Key`.** Serveren gemmer resultatet og returnerer det samme svar ved gentagelse.
5. **Eksterne kald (betaling, bogføring, SMS, e-mail) sker aldrig inde i en databasetransaktion.** Skriv en outbox-række i transaktionen, og lad en Queue-consumer eller Workflow udføre kaldet.
6. **Indgående webhooks skrives først til `inbox_events` med unik `(provider, event_id)`**, og behandles derefter. Dubletter ignoreres.
7. **Finansielle data er append-only.** Et salg slettes eller ændres aldrig efter afslutning; det krediteres. Gælder salg, betalinger, posteringer, gavekortbevægelser og lagerbevægelser.
8. **Dobbeltbooking forhindres i databasen** (exclusion constraint på tidsintervaller), ikke kun i applikationskoden.
9. **Audit log** for alle ændringer af forretningsdata: hvem, hvad, hvornår, før/efter, fra hvilken enhed.
10. **Ingen hemmeligheder i kode eller repo.** Tenant-hemmeligheder (API-nøgler til økonomisystemer m.m.) krypteres med envelope encryption.
11. **Persondata minimeres.** Behandlingsnoter kan være følsomme oplysninger; de krypteres på feltniveau og logges aldrig.

## Monorepo-overblik

```
apps/
  api/          Hono API-Worker (REST, OpenAPI), Durable Objects, Queue-consumers, Workflows
  admin/        Salonadministration (React SPA), desktop/tablet
  sites/        Offentlige hjemmesider, onlinebooking og webshop (SSR, mobile-first)
  platform/     Superadmin for platformsejere (bag Cloudflare Access)
packages/
  domain/       Ren forretningslogik uden I/O: bookingmotor, Money, moms, tilstandsmaskiner
  db/           Drizzle-skema, migrationer, RLS-policies, seed
  contracts/    Zod-skemaer og OpenAPI-kontrakter delt mellem API og klienter
  payments/     PaymentProvider-interface og adaptere (Adyen, Nexi, Stripe, Vipps MobilePay)
  accounting/   AccountingProvider-interface og adaptere (e-conomic, Dinero, Billy, Uniconta)
  ui/           Designsystem (tokens, komponenter)
  config/       Delt tsconfig, eslint, vitest-konfiguration
docs/           Arkitektur, ADR'er, faser, compliance
```

## Kommandoer

```bash
pnpm install
pnpm dev            # alle apps lokalt (wrangler dev + vite)
pnpm test           # unit + integration (vitest)
pnpm db:test        # migrationer + RLS/exclusion-tests mod frisk Postgres
pnpm typecheck
pnpm build
# Planlagt: pnpm test:e2e (Playwright), pnpm lint, pnpm db:migrate
```

## Miljøer

`development` (lokalt + preview pr. PR), `staging`, `production`. Hver har egen Cloudflare-konfiguration, egen Postgres-database og egne betalings-/bogføringsnøgler (sandbox i dev/staging). Deploy sker kun via GitHub Actions.

## Arbejdsgang

- Én opgave = én branch = én PR. PR'er skal have grønne tests, typecheck og lint.
- Nye funktioner i betaling, bogføring, lager eller booking kræver tests af samtidighed og idempotency (fx to parallelle kald med samme nøgle).
- Opdatér `docs/` i samme PR, når en beslutning eller et domæne ændres.
- Store beslutninger: skriv en ADR i `docs/adr/` (skabelon: `docs/adr/0000-template.md`).

## Udkastets status

Første udkast (se README) kører med en in-memory datastore i `apps/api/src/store/memory.ts`, en demo-session og polling i stedet for Durable Objects. Al forretningslogik ligger allerede i `packages/domain` og skal ikke ændres, når Postgres kobles på; kun repository-laget udskiftes.

## Dokumentation

Start i `docs/README.md`. Åbne spørgsmål, der kræver produktejerens beslutning, står i `docs/aabne-spoergsmaal.md`.
