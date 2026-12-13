# 05 – Cloudflare-infrastruktur

Princip: brug Cloudflare-produktet, når det er det rigtige værktøj – ikke fordi det findes. Tal er fra Cloudflares dokumentation pr. december 2026 (se [kilder](kilder.md)).

## Hvad bruges til hvad

| Produkt | Brug | Bemærkninger |
|---|---|---|
| **Workers** | `api`, `sites`, `platform`, statiske assets til `admin` | Workers Paid. Smart Placement på `api`, så koden kører tæt på Postgres. |
| **Hyperdrive** | Forbindelse til Postgres, én konfiguration pr. celle | Inkluderet i Workers Paid. 100 konfigurationer pr. konto. Caching kun på eksplicit cachebare læsninger (fx offentlige prislister), aldrig på kasse/booking. |
| **Durable Objects (SQLite)** | `LocationCalendar` (WebSocket-broadcast, slot-holds under onlinebooking), `PaymentTerminal` (én aktiv transaktion pr. terminal, venter på svar), `TenantRateLimiter` (SMS-budget m.m.) | Ubegrænset antal objekter, 10 GB pr. objekt, ca. 1.000 req/s pr. objekt (rigeligt pr. lokation). EU-jurisdiktion. |
| **Queues** | `outbox` (generisk), `notifications` (SMS/e-mail), `accounting`, `webhooks-in`, `search-index` | At-least-once levering: alle consumers er idempotente. Dead-letter-kø pr. kø. |
| **Workflows** | Tenant-provisionering, dagsafslutning og bogføring, afstemning af PSP-afregninger, påmindelsesforløb, dataeksport/sletning, migrationer pr. celle | Paid: op til 25.000 trin, 50.000 samtidige instanser, `step.sleep` op til 365 dage, state-retention op til 30 dage. Ideelt til "send påmindelse 24 timer før". |
| **KV** | `hostname → tenant/site`, renderet site-cache, feature flags, offentlige konfigurationer | Eventual consistency (op til ~60 s). Aldrig til penge eller tilgængelighed. |
| **R2** (EU-jurisdiktion) | Billeder, kvitterings-PDF'er, bogføringsbilag, eksporter, backups, logs | Ingen egress-gebyrer. |
| **Images** | Resizing og formatkonvertering af salon- og produktbilleder | |
| **Cloudflare for SaaS** | Custom hostnames til salonernes egne domæner med automatisk TLS | 100 hostnames inkluderet, derefter $0,10/md. Op til 50.000 uden Enterprise. Apex-domæner kræver Enterprise – se 09. |
| **Turnstile** | Bot-beskyttelse på offentlige formularer | |
| **Rate Limiting binding** | Beskyttelse af offentlige endpoints | |
| **Analytics Engine** | Forbrugsmåling pr. tenant (requests, SMS, lagerplads) til superadmin og evt. forbrugsbaseret pris | |
| **Access (Zero Trust)** | Beskyttelse af superadmin og interne værktøjer | |
| **Cron Triggers** | Starter natlige Workflows (dagsafslutning, opbevaringspolitik, backups) | |
| **Secrets Store** | Master-nøgler og platformens API-nøgler | |

## Hvad bruges bevidst ikke (nu)

| Produkt | Hvorfor ikke |
|---|---|
| **D1** til forretningsdata | Se [03](03-database.md). Mangler interaktive transaktioner, binding-grænse, migration over mange databaser. Kan bruges til små, isolerede hjælpedata, hvis det giver mening senere. |
| **Workers for Platforms** | Er lavet til at køre *kundens egen kode* i isolerede Workers. Vi har én fælles kodebase og ingen kundekode. Det giver først mening, hvis vi åbner for tredjeparts-apps/plugins eller kundespecifik logik. Pris: $25/md. + forbrug. |
| **Dynamic Workers / Dynamic Workflows** | I beta. Relevant samme dag som en app-markedsplads. |

## Miljøer

Den praktiske opsætning (wrangler-konfigurationer, secrets, GitHub Actions) står i [15 – Deploy](15-deploy.md).

- Tre Cloudflare-miljøer (`development`, `staging`, `production`) i wrangler-konfigurationen. Production ligger på en separat Cloudflare-konto (eller som minimum separate API-tokens med mindste rettigheder).
- **Preview-deploys pr. PR** til en delt dev-database med et unikt skema pr. PR, eller en Neon/PlanetScale-branch pr. PR.
- Staging bruger sandbox-nøgler hos alle betalings- og bogføringsudbydere.

## Domæner

- `app.<platform>.dk` – admin
- `api.<platform>.dk` – API
- `<salon>.<platform>.dk` – salonens hjemmeside/booking (wildcard)
- `www.salonensdomæne.dk` – custom hostname via Cloudflare for SaaS
- `platform.<platform>.dk` – superadmin bag Access

Produktnavnet er **LightBook**. Domænet er ikke besluttet (se åbne spørgsmål).

## Automatisk provisionering (uden manuel deployment)

En `TenantProvisioning`-Workflow kører, når en virksomhed opretter sig:

1. Opret `platform.tenants`-række (status `provisioning`), vælg celle (standard: den delte).
2. Opret tenant-data i cellen: standardroller, standardkontoplan til bogføringsmapping, branchepakke (ydelser, kategorier, skabeloner), første lokation, ejerens medarbejderprofil.
3. Generér tenantens datakrypteringsnøgle.
4. Reservér subdomæne og skriv `hostname → tenant` i KV.
5. Opret Stripe-kunde og abonnement i prøveperiode (via outbox).
6. Opret standardhjemmeside ud fra valgt skabelon.
7. Sæt status `active`, send velkomstmail.

Alle trin er idempotente, så Workflowen kan genoptages, hvis et trin fejler. Ingen trin kræver deploy, fordi en ny tenant er rækker – ikke ny infrastruktur. Custom domæner oprettes senere via Cloudflare API'et, når salonen tilføjer dem.
