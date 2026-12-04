# 10 – Repository-struktur, CI/CD og miljøer

## Monorepo (pnpm workspaces + Turborepo)

```
salonsystemet/
├── CLAUDE.md
├── apps/
│   ├── api/                     # Hono-Worker: REST API, DO-klasser, Queue-consumers, Workflows
│   │   ├── src/
│   │   │   ├── modules/         # booking, sales, payments, inventory, crm, accounting,
│   │   │   │                    # marketing, website, staff, billing, platform
│   │   │   │   └── booking/
│   │   │   │       ├── routes.ts      # HTTP (zod-openapi)
│   │   │   │       ├── service.ts     # use cases, transaktioner
│   │   │   │       ├── repository.ts  # Drizzle-forespørgsler
│   │   │   │       └── events.ts      # domænehændelser
│   │   │   ├── durable-objects/       # LocationCalendar, PaymentTerminal, TenantRateLimiter
│   │   │   ├── workflows/             # TenantProvisioning, DailyClose, Settlement, ...
│   │   │   ├── queues/                # consumers
│   │   │   ├── middleware/            # auth, tenant, idempotency, entitlements, audit
│   │   │   └── index.ts
│   │   └── wrangler.jsonc
│   ├── admin/                   # React + Vite SPA (salonens administration)
│   ├── sites/                   # Astro SSR: hjemmesider, booking, webshop
│   └── platform/                # Superadmin (React SPA bag Cloudflare Access)
├── packages/
│   ├── domain/                  # ren logik: booking, money, vat, pricing, state machines
│   ├── db/                      # Drizzle-skema, SQL-migrationer, RLS, seed, withTenant
│   ├── contracts/               # Zod-skemaer + genereret OpenAPI + typed API-klient
│   ├── payments/                # PaymentProvider + adaptere + mock-terminal
│   ├── accounting/              # AccountingProvider + adaptere + sandbox-tests
│   ├── messaging/               # SMS/e-mail-adaptere, skabeloner
│   ├── ui/                      # designsystem: tokens, komponenter, ikoner
│   ├── i18n/                    # oversættelser
│   └── config/                  # tsconfig, eslint, vitest, prettier
├── infra/                       # Terraform til Cloudflare-konto (zoner, Access, R2, Hyperdrive, DNS)
├── docs/
├── tools/                       # scripts: lokal Postgres (docker compose), seed, fixtures
└── .github/workflows/
```

### Afhængighedsregler (håndhævet af lint)

- `domain` må ikke importere noget med I/O.
- `apps/*` må importere `packages/*`, ikke hinanden.
- Moduler i `api` må kun kalde hinanden via eksporterede service-interfaces, ikke via hinandens repositories eller tabeller.
- Kun `packages/db` må oprette databaseforbindelser.

## Branches og PR'er

- `main` er altid deploybar. Feature branches → PR → review → squash merge.
- Conventional Commits (`feat(booking): …`). Changesets til versionering af API-kontrakten.
- CODEOWNERS for `packages/payments`, `packages/accounting`, `packages/db/migrations` (kræver ekstra review).

## CI (GitHub Actions)

På hver PR:
1. `pnpm install` med cache, Turborepo remote cache.
2. Typecheck, lint, format-check.
3. Unit-tests (domain) og integrationstests (Workers pool) mod Postgres i en service-container.
4. Migration-test: kør alle migrationer på tom database; tjek RLS-dækning; tjek at migrationen er bagudkompatibel.
5. OpenAPI-diff mod `main` (breaking changes kræver label).
6. Build af alle apps.
7. Preview-deploy af `api`, `admin` og `sites` til dev med PR-specifik database (branch hos Postgres-udbyder).
8. Playwright E2E mod preview.

## CD

- Merge til `main` → automatisk deploy til **staging** (migrationer først, derefter Workers) → smoke-tests.
- **Production** deployes fra et tag/release med manuel godkendelse i GitHub Environments.
- Workers Gradual Deployments: ny version ruller ud til 10 % → 50 % → 100 % med automatisk rollback ved forhøjet fejlrate.
- Migrationer er expand/contract, så rollback af kode aldrig kræver rollback af databasen.

## Miljøer

| Miljø | Cloudflare | Postgres | Betaling/bogføring | Data |
|---|---|---|---|---|
| development | Lokal `wrangler dev` + preview pr. PR | Docker lokalt / branch pr. PR | Mocks + sandbox | Seed-data |
| staging | Separat miljø | Separat database | Sandbox-konti | Syntetisk + anonymiseret |
| production | Separat konto/tokens | HA + PITR | Live | Rigtige data |

Hemmeligheder ligger i Cloudflare Secrets Store og GitHub Environments – aldrig i repoet.
