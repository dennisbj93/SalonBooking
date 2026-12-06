# 02 – Teknologistack

Kriterier: kører på Cloudflare Workers, TypeScript fra ende til anden, modent nok til produktion, lille driftsbyrde for et lille team.

## Backend

| Behov | Valg | Begrundelse |
|---|---|---|
| Runtime | Cloudflare Workers (`nodejs_compat`) | Fast krav. Global, ingen servere. |
| HTTP-framework | **Hono** | Bygget til Workers, hurtigt, typestærkt, middleware til auth/CORS/validering. |
| Validering og kontrakter | **Zod** + `@hono/zod-openapi` | Én kilde til validering, typer og OpenAPI 3.1-dokumentation. |
| Database-adgang | **Drizzle ORM** + `postgres` (postgres.js) via Hyperdrive | SQL-nært, typestærkt, gode migrationer, understøtter RLS og rå SQL, hvor det er nødvendigt (exclusion constraints, tstzrange). |
| Baggrundsjob | Cloudflare Queues + Workflows + Cron Triggers | Native, ingen ekstern jobserver. |
| Realtid | Durable Objects med WebSocket hibernation | Native, billig ved inaktive forbindelser. |
| Autentificering | **Better Auth** (selvhostet i Workers, Postgres-adapter) | Organisationer/medlemskaber, passkeys, e-mail-login, 2FA. Ingen tredjepart med persondata. Alternativ: egen implementering bygget på samme principper. |
| Superadmin-adgang | Cloudflare Access (Zero Trust) + egen RBAC | Platformsejere logger ind via SSO; to lag af beskyttelse. |
| Datoer og tid | **Temporal API** (polyfill `temporal-polyfill`) | Korrekt tidszone- og sommertidshåndtering er livsvigtigt i en kalender. Alt gemmes som `timestamptz`, vises i lokationens tidszone. |
| Logning/fejl | Workers Logs + Logpush til R2, **Sentry** for fejl | Struktureret JSON-logning med `tenant_id`, `request_id`, `correlation_id`. |

## Frontend

| Behov | Valg | Begrundelse |
|---|---|---|
| Admin (desktop/tablet) | **React + Vite**, TanStack Router + TanStack Query | SPA giver den hurtigste oplevelse i en kalender, der er åben hele dagen. Serveres som static assets fra Workers. |
| Kalender-UI | Egen komponent oven på virtualisering (`@tanstack/react-virtual`) + `dnd-kit` | Færdige kalenderbiblioteker kan ikke vise segmenter med trækketid pænt. Kalenderen er produktets hjerte og skal være vores egen. |
| Komponenter | Radix UI-primitiver + eget designsystem (`packages/ui`), Tailwind CSS | Tilgængelighed fra Radix, fuldt eget udtryk (skandinavisk, minimalistisk). |
| Formularer | React Hook Form + Zod | Samme skemaer som API'et. |
| Offentlige sider og booking | **Astro** (SSR på Workers) med React-øer | Hurtige, SEO-venlige, mobile-first sider. Kun bookingflow og kurv er interaktive. |
| i18n | `@formatjs/intl` / ICU-beskeder | Dansk først, flere sprog senere. |
| PWA | Admin som installerbar PWA på iPad | Fuldskærm i salonen uden App Store. |

## Test og kvalitet

| Lag | Værktøj |
|---|---|
| Unit (domænelogik) | Vitest + property-based tests (`fast-check`) for bookingmotor og moms |
| Integration (Workers, DO, Queues) | `@cloudflare/vitest-pool-workers` mod lokal Postgres (Docker) |
| Samtidighed/idempotency | Dedikerede tests, der fyrer parallelle kald og verificerer invarianter |
| E2E | Playwright (admin + booking + kasse med mock-terminal) |
| Kontrakter | OpenAPI-diff i CI (breaking changes stopper PR) |
| Statisk | TypeScript `strict`, ESLint, Prettier |

## Eksterne tjenester

| Behov | Første valg | Kommentar |
|---|---|---|
| Postgres | PlanetScale Postgres (kan oprettes og faktureres via Cloudflare) eller Neon, EU-region (Frankfurt) | Skal have PITR, EU-data, høj tilgængelighed. Endelig udbyder vælges efter en kort test af latens og drift. |
| SaaS-fakturering | Stripe Billing (separat platformkonto) | Se 08. |
| Kortterminaler | Adyen eller Nexi/Nets (Dankort er et krav) | Se 07. |
| MobilePay | Vipps MobilePay ePayment API | Både i butik (push til telefonnummer/QR) og online. |
| Onlinebetaling | Stripe eller Adyen | Afhænger af den kommercielle betalingsbeslutning. |
| SMS | Dansk/EU-gateway (fx GatewayAPI) | Data i EU, dansk afsendernavn, kvitteringer pr. besked. |
| Transaktionelle e-mails | Postmark eller lignende med EU-datacenter | Høj leveringsrate. Marketingmails via samme udbyder med separat stream. |
| Billeder | R2 + Cloudflare Images (transformationer) | |
