# ADR-0002: PostgreSQL via Hyperdrive med RLS og celle-routing i stedet for D1 pr. tenant

- Status: Foreslået (kræver produktejerens accept, se åbne spørgsmål #1)
- Dato: 2026-12-04

## Kontekst
Det oprindelige ønske var en separat database pr. virksomhed, helst D1. Systemet har krævende krav til dataintegritet (betaling, bogføring, lager, booking), rapportering, superadmin på tværs af tenants og automatisk provisionering uden deploy.

Fakta (Cloudflare docs, dec. 2026): D1 tillader op til 1 mio. databaser, men hver er maks. 10 GB (kan ikke hæves), enkelttrådet, uden interaktive transaktioner (kun `batch()`), og en Worker kan binde ca. 5.000 databaser, hvor nye bindinger kræver deploy. Hyperdrive er inkluderet i Workers Paid, pooler op til 1.500 forbindelser pr. konfiguration og tillader 100 konfigurationer pr. konto.

## Beslutning
1. **PostgreSQL** (managed, EU-region, HA, PITR) er system of record for alle forretningsdata, tilgået via **Hyperdrive** og Drizzle.
2. **Delt skema med `tenant_id`** på alle tenant-tabeller, **Row Level Security** med `FORCE`, og en applikationsrolle uden `BYPASSRLS`. Tenant sættes med `SET LOCAL` i hver transaktion via `withTenant`.
3. **Celle-routing fra dag ét:** `platform.tenants.cell_id` peger på en database + Hyperdrive-konfiguration. Start med én delt celle. Store kunder kan få en dedikeret celle ("egen database") som Enterprise-tilvalg; flere delte celler bruges til vandret skalering.
4. Separat `platform`-database til kontrolplanen.
5. D1 bruges ikke til forretningsdata.

## Alternativer
- **D1 pr. tenant:** fravalgt pga. manglende interaktive transaktioner, binding-grænse/deploy-krav, migrationer over tusindvis af databaser og svær rapportering/superadmin.
- **Durable Object med SQLite pr. tenant:** ægte fysisk isolation og stærk serialisering, Cloudflare-native. Fravalgt fordi rapportering, migrationer, fejlsøgning og værktøjer bliver markant dyrere, og leverandørbindingen bliver total. Kan genovervejes, hvis Cloudflare leverer bedre værktøjer.
- **Schema pr. tenant i Postgres:** giver migrationsbyrde og katalog-bloat ved tusindvis af tenants uden reel sikkerhedsgevinst over RLS.
- **Database pr. tenant i Postgres:** for dyrt og tungt at drive som standard; tilbydes i stedet som dedikeret celle.

## Konsekvenser
- Fuld ACID, `SERIALIZABLE` hvor nødvendigt, exclusion constraints mod dobbeltbooking.
- Isolation afhænger af korrekt RLS – derfor automatiske tests af RLS-dækning og cross-tenant-adgang for hvert endpoint.
- Postgres ligger uden for Cloudflare: én ekstra leverandør, netværkslatens fra Worker til database (mindskes med Smart Placement og EU-region tæt på Danmark).
- "Egen database" bliver en salgbar Enterprise-feature i stedet for en omkostning for alle.
