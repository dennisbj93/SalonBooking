# 03 – Databasestruktur

## Beslutningen: D1 pr. tenant eller Postgres via Hyperdrive?

Konklusion: **PostgreSQL via Hyperdrive som eneste system of record for forretningsdata**, med `tenant_id` + Row Level Security og celle-routing. Fuld begrundelse i [ADR-0002](adr/0002-database-postgres-via-hyperdrive.md). Her er sammenligningen, baseret på Cloudflares aktuelle dokumentation (december 2026).

### Fakta om D1 (Workers Paid)

- Op til 1.000.000 databaser pr. konto (100.000 inkluderet, derefter $0,10/md. pr. database). Antallet er altså ikke problemet.
- Maks. **10 GB pr. database**, og grænsen kan ikke hæves. 1 TB samlet pr. konto (kan hæves).
- **Hver database er enkelttrådet** og behandler én forespørgsel ad gangen.
- **Ingen interaktive transaktioner.** Kun `batch()` er atomisk; man kan ikke læse, beslutte og skrive i samme transaktion.
- En Worker kan binde **ca. 5.000 databaser**, og en ny binding kræver en ny deploy af Workeren. Alternativet er D1's REST API, som er langsommere og underlagt Cloudflares API-rate limits.
- Time Travel (point-in-time restore) i 30 dage.
- EU-jurisdiktion kan sættes ved oprettelse.

### Fakta om Hyperdrive

- Inkluderet i Workers Paid uden pris pr. forespørgsel.
- Connection pooling (op til 1.500 forbindelser pr. konfiguration på Paid) og valgfri caching af læseforespørgsler.
- 100 konfigurationer pr. konto på Paid, så "én konfiguration pr. celle" giver rigeligt plads.
- Postgres kører uden for Cloudflare (fx PlanetScale Postgres, som nu kan oprettes og faktureres via Cloudflare, eller Neon).

### Sammenligning

| Krav | D1 pr. tenant | Durable Object (SQLite) pr. tenant | Postgres via Hyperdrive |
|---|---|---|---|
| Interaktive transaktioner (betaling, lager, gavekort) | Nej, kun batch | Ja (inden for objektet) | Ja, fuld ACID, `SERIALIZABLE` mulig |
| Dobbeltbooking forhindret i databasen | Kun via unikke nøgler | Via serialisering i objektet | **Exclusion constraint på `tstzrange`** – den stærkeste garanti |
| Dynamisk oprettelse uden deploy | Nej (binding kræver deploy, eller REST API) | Ja | Ja (rækker, ikke databaser) |
| Migrationer | Skal køres på tusindvis af databaser | Skal køres dovent i hvert objekt | Én migration |
| Rapportering og superadmin på tværs | Meget svært | Meget svært | Ligetil (med RLS slået fra for platformsroller) |
| Værktøjer (psql, BI, debugging) | Begrænset | Ingen direkte adgang | Fuldt økosystem |
| Isolation | Fysisk | Fysisk | Logisk (RLS) + mulighed for fysisk via celler |
| Cloudflare-native | Ja | Ja | Delvist (Postgres hos partner) |
| Backup/PITR | 30 dage | 30 dage | Udbyderens PITR + egne dumps til R2 |
| Leverandørbinding | Høj | Meget høj | Lav (standard SQL) |

**Durable Objects med SQLite pr. tenant** var det seriøse alternativ: ægte separat database pr. virksomhed, stærk serialisering og native på Cloudflare. Det blev fravalgt, fordi rapportering, superadmin, migrationer og fejlsøgning bliver markant dyrere, og fordi et lille team får mest ud af et modent, standardiseret økosystem. Durable Objects bruges i stedet til det, de er bedst til: realtid og koordinering (se 05).

### Hvad med kravet om separat database?

Isolationen leveres i tre lag:

1. **Applikation:** tenant-kontekst udledes altid af sessionen og sendes aldrig fra klienten.
2. **Database:** RLS-policies på alle tenant-tabeller (`tenant_id = current_setting('app.tenant_id')::uuid`). Applikationen forbinder som en rolle uden `BYPASSRLS`. Selv en fejl i en forespørgsel kan ikke returnere en anden tenants rækker.
3. **Celler:** `platform.tenants.cell_id` bestemmer, hvilken Postgres-database (og Hyperdrive-konfiguration) en tenant bor i. Celle 1 er delt. En stor kæde kan få sin egen celle (dedikeret database) som Enterprise-tilvalg, og cellerne giver også en vej til at skalere vandret, når én database ikke længere er nok.

## Databaser

- `platform` – kontrolplan: tenants, celler, domæner, abonnementer (spejl af Stripe), superadmin-brugere, platform-audit, systemforbrug.
- `cell_N` – dataplan: alt tenantens forretningsdata. Samme skema i alle celler.

## Konventioner

- Primærnøgler: `uuid` (UUIDv7, tidssorterbar), genereret i applikationen, så klienten kan kende id'et før kaldet (vigtigt for idempotency).
- Alle tenant-tabeller: `tenant_id uuid not null`, sammensat unik `(tenant_id, id)`, fremmednøgler `(tenant_id, x_id)`.
- Tidsstempler: `timestamptz`. Tidszone gemmes på lokationen (`Europe/Copenhagen`).
- Penge: `bigint` i øre + `currency char(3)` (DKK som standard, men aldrig antaget).
- Soft delete kun for stamdata (`archived_at`). Finansielle data slettes aldrig.
- Optimistisk låsning: `version int` på redigerbare rækker.
- Fortløbende numre (kvitteringsnummer, fakturanummer) pr. tenant via tællertabel med `SELECT … FOR UPDATE`, så der ikke opstår huller.

## Domæner og hovedtabeller (dataplan)

**Organisation:** `tenants`(spejl), `locations`, `rooms`, `resources` (stole, vaske, lamper, behandlingsrum), `industry_profiles`, `settings`.

**Personer og adgang:** `users` (login-identitet, global), `memberships` (bruger ↔ tenant), `staff` (medarbejderprofil), `staff_locations`, `roles`, `role_permissions`, `staff_role_assignments` (med valgfrit lokationsscope).

**Ydelser:** `service_categories`, `services`, `service_variants` (fx kort/langt hår, junior/senior-pris), `service_segments` (rækkefølge, varighed, `blocks_staff`, `blocks_resource`, påkrævet ressourcetype), `staff_services` (kompetence, evt. pris- og tidsafvigelse pr. medarbejder).

**Tid og kalender:** `schedules` (gentagne arbejdstider pr. medarbejder pr. lokation), `schedule_exceptions` (fravær, ferie, ekstra vagter), `opening_hours`, `closures`, `bookings`, `booking_items` (ydelse pr. booking), `booking_segments` (konkret tidsinterval, medarbejder, ressource, `blocks`), `slot_holds`, `waitlist_entries`.

**Kunder og CRM:** `customers`, `customer_consents` (marketing, SMS, e-mail – med tidsstempel og kilde), `customer_notes`, `treatment_records` (krypteret), `customer_tags`, `customer_files` (R2).

**Salg og kasse:** `registers` (kasser), `cash_sessions` (åbning/lukning, optælling), `sales`, `sale_lines`, `sale_discounts`, `receipts`, `credit_notes`, `payment_attempts`, `payments`, `refunds`, `cash_movements`, `electronic_journal` (append-only log af alle kassehandlinger, se 13).

**Produkter og lager:** `products`, `product_variants`, `suppliers`, `purchase_orders`, `purchase_order_lines`, `goods_receipts`, `stock_levels` (pr. lokation, afledt), `stock_movements` (append-only: salg, forbrug, modtagelse, svind, optælling, overførsel), `service_product_usage` (standardforbrug pr. ydelse).

**Værdikort:** `gift_cards`, `punch_cards` (klippekort), `memberships_plans`, `customer_memberships`, `value_ledger` (append-only bevægelser; saldo er altid summen).

**Markedsføring:** `campaigns`, `discount_rules`, `discount_codes`, `segments`, `automations`, `message_templates`, `messages` (sendte SMS/e-mails med status og pris).

**Bogføring:** `ledger_accounts` (intern kontoplan), `journal_entries` + `journal_lines` (append-only dobbelt bogholderi), `account_mappings` (intern konto → økonomisystemets konto/momskode), `accounting_connections`, `accounting_exports` (outbox med status), `settlements` (afregninger fra PSP), `reconciliation_matches`.

**Hjemmeside og webshop:** `sites`, `site_pages`, `site_sections` (JSON-blokke), `site_media`, `blog_posts`, `reviews`, `carts`, `orders` (webshop-ordre bliver til et `sale` med kanal `web`).

**Teknisk:** `idempotency_keys`, `outbox`, `inbox_events`, `domain_events`, `audit_log`, `integration_errors`.

## Migrationer

- Drizzle Kit genererer SQL; vi reviewer og committer SQL-filerne. RLS-policies, exclusion constraints og triggere skrives som rå SQL i migrationerne.
- Migrationer er **expand/contract**: tilføj nyt, deploy kode der bruger begge, fjern gammelt i en senere release. Aldrig destruktive ændringer i samme release som kodeændringen.
- CI kører migrationer mod en frisk database og mod en kopi af staging, og kører en RLS-test, der verificerer at **alle** tabeller med `tenant_id` har en policy.
- Ved flere celler kører en Workflow migrationen celle for celle med status i `platform.cell_migrations`.

## Flere lokationer (afdelinger)

En salon kan have flere lokationer. Det, der hører til et sted, er pr. lokation; det, der hører til virksomheden, er fælles.

| Pr. lokation | Fælles for salonen |
|---|---|
| Åbningstider, ressourcer (stole, vaske), terminaler, kasse og kontanter | Kunder, ydelseskatalog og priser, kategorier |
| Hvilke ydelser der tilbydes (`service_locations`) | Medarbejderprofiler (én person kan arbejde flere steder) |
| Medarbejdernes arbejdstider (`schedules` har `location_id`) | Bon- og bilagsnumre (én fortløbende serie pr. virksomhed) |
| Salg, betalinger, udbetalinger og posteringer (`location_id`) | Kontoplan og økonomisystem |

- En medarbejder hører til de lokationer, hvor vedkommende har arbejdstid. Dobbeltbooking på tværs af lokationer er umulig, fordi `no_staff_overlap` gælder pr. medarbejder og ikke pr. lokation.
- Hver postering har lokationen som afdelingsdimension, så salonen kan se omsætning pr. afdeling i e-conomic/Dinero/Billy. Udbetalinger og kontantindsættelser er pr. lokation, fordi hver butik har sin egen kasse, og udbyderne afregner pr. butik (Adyen store).
- Admin arbejder i én valgt lokation ad gangen (kalender, kasse, terminaler, fakturaer). Valget gemmes på enheden. Onlinebookingen spørger først om afdeling, når der er mere end én.
- Migration: `0006_multi_location.sql`. Klientens `locationId` er et filter, ikke en rettighed: serveren afviser en lokation, der ikke tilhører sessionens tenant (og senere: som brugeren ikke har adgang til, jf. rolle-scope i [04](04-sikkerhed.md)).
