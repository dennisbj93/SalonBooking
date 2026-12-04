# 01 – Systemarkitektur

## Overblik

```
                    ┌──────────────────────────── Cloudflare ─────────────────────────────┐
 Salon-personale ──►│ admin (SPA, static assets) ──► api Worker (Hono, REST/OpenAPI)       │
 Kunder (mobil) ───►│ sites Worker (SSR: hjemmeside, booking, webshop) ──► api (service    │
 Platformsejere ───►│ platform (superadmin, bag Cloudflare Access)          binding)       │
 Terminaler/PSP ───►│ webhooks ► inbox ► Queue                                             │
                    │                                                                      │
                    │  Durable Objects: LocationCalendar (pr. lokation), PaymentTerminal   │
                    │  Queues: outbox, notifications, accounting, webhooks                  │
                    │  Workflows: provisioning, dagsafslutning, bogføring, afstemning       │
                    │  KV: hostname→tenant, site-cache, feature flags                       │
                    │  R2 (EU): billeder, kvitteringer, bilag, eksporter, backups           │
                    │  Hyperdrive ───────────────────────────────┐                          │
                    └────────────────────────────────────────────┼──────────────────────────┘
                                                                 ▼
                                    PostgreSQL (EU, managed, PITR) – "celle" 1..n
                                                                 │
              Eksterne: Adyen/Nexi/Stripe/Vipps MobilePay · e-conomic/Dinero/Billy/Uniconta
                        SMS-gateway (EU) · e-mail-udbyder · Stripe Billing (platformkonto)
```

## Arkitekturprincipper

1. **Modulær monolit på Workers.** Ét API med klart adskilte domænemoduler (booking, sales, payments, inventory, crm, accounting, marketing, website, billing). Modulerne kommunikerer gennem interne interfaces og domænehændelser, ikke direkte tabeladgang på tværs. Det giver en kodebase, der kan opdeles senere, uden mikroservice-kompleksitet nu.
2. **Kontrolplan og dataplan.** Kontrolplanen (tenants, abonnementer, domæner, celler, superadmin) ligger i en separat `platform`-database. Dataplanen (alt salonens data) ligger i celle-databaser. API'et slår tenantens celle op (cachet i KV) og forbinder via den tilhørende Hyperdrive-konfiguration.
3. **Ren domænekerne.** Bookingmotor, prisberegning, moms og tilstandsmaskiner ligger i `packages/domain` uden I/O, så de kan testes udtømmende og genbruges i både API og klient (fx forhåndsvisning af ledige tider).
4. **Transaktionel outbox overalt, hvor vi taler med omverdenen.** Forretningsændring + outbox-række skrives i samme databasetransaktion. En Queue-consumer udfører det eksterne kald med retry og idempotency.
5. **Hændelser som sporbarhedens rygrad.** Hver forretningshændelse (`booking.created`, `sale.completed`, `payment.captured`, `posting.booked` …) gemmes i `domain_events` med korrelations-id, så hele kæden fra booking til bogført bilag kan følges.
6. **API-first.** Alle funktioner, også dem admin-UI bruger, eksponeres via et versioneret, dokumenteret REST-API (OpenAPI 3.1 genereret fra Zod). Det åbner for partnerintegrationer og en offentlig API senere.

## Request-flow (eksempel: medarbejder afslutter et salg med kort)

1. Admin-UI har oprettet salget med en klient-genereret `sale_id` (UUIDv7). Ved "Betal med kort" sendes `POST /v1/sales/{id}/payments` med `Idempotency-Key`.
2. API'et validerer session → tenant → rettighed (`pos.take_payment`) og åbner en transaktion via `withTenant`.
3. Der oprettes en `payment_attempt` (status `pending`) med unik nøgle. Gentagne kald med samme nøgle returnerer samme forsøg.
4. API'et kalder `PaymentTerminal`-Durable Object for den valgte terminal. DO'en sikrer, at der kun er én aktiv transaktion pr. terminal, og sender beløbet til udbyderens cloud-API.
5. Resultatet kommer via udbyderens svar eller webhook → `inbox_events` (dedup) → tilstandsmaskinen opdaterer forsøget til `authorized/captured` eller `failed`.
6. Ved timeout uden svar spørger systemet udbyderen om status (transaction status request) i stedet for at prøve igen. Personalet ser "Afventer terminal – verificerer" og kan ikke starte en ny betaling på samme salg, før status er kendt.
7. Når salget er fuldt betalt: `sale.completed` → kvittering (R2 + SMS/e-mail), lagerbevægelser, gavekortbevægelser, interne posteringer i journalen. Alt i én transaktion.
8. `LocationCalendar`-DO'en får besked og pusher opdateringen til alle åbne kalendere via WebSocket.
9. Ved dagsafslutning samler en Workflow dagens posteringer pr. lokation til et bilag og bogfører det i økonomisystemet via outbox.

## Realtid

Hver lokation har en `LocationCalendar`-Durable Object. Admin-klienter forbinder via WebSocket (hibernation API, så inaktive forbindelser ikke koster CPU). DO'en sender ændringer (bookinger, statusskift, holds fra onlinebooking) til alle tilsluttede klienter. Postgres er sandheden; DO'en er broadcast og kortvarig koordinering.

## Fejlhåndtering og robusthed

- Alle eksterne integrationer har timeouts, eksponentiel backoff og dead-letter-køer.
- Alt der fejler permanent, ender i en **fejlkø pr. tenant**, som både salonen (forenklet) og superadmin (detaljeret) kan se og genbehandle sikkert.
- Hvis Postgres er utilgængelig, svarer offentlige sider fra cache, og onlinebooking viser en venlig fejl. Kassen kan ikke fungere offline i første version (se åbne spørgsmål).
