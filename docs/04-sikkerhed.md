# 04 – Sikkerhed og tenant-isolation

## Trusselsbillede (det vigtigste først)

1. **Data lækker mellem saloner** (fejl i en forespørgsel, manipuleret tenant-id). Konsekvens: tab af tillid, GDPR-brud.
2. **Svindel i kassen** (slettede salg, manipulerede rabatter, falske refusioner).
3. **Kompromitterede API-nøgler** til økonomisystemer og betalingsudbydere.
4. **Kontoovertagelse** af salonejer eller platformsadministrator.
5. **Misbrug af offentlige endpoints** (onlinebooking-spam, SMS-pumping, scraping).

## Tenant-isolation

- **Tenant-resolution:** Admin-API'et finder tenant ud fra sessionens aktive medlemskab. Offentlige endpoints finder tenant ud fra hostname (`salon.platform.dk` eller custom domæne → KV-opslag → `tenant_id`). Klienten kan aldrig vælge tenant via parameter.
- **`withTenant`-wrapperen** er den eneste vej til dataplan-databasen. Den starter en transaktion, kører `SET LOCAL app.tenant_id = $1` og `SET LOCAL app.user_id = $2`, og giver en Drizzle-transaktion videre. En lint-regel forbyder import af den rå database-klient uden for `packages/db`.
- **RLS** på alle tenant-tabeller med `FORCE ROW LEVEL SECURITY`. Applikationsrollen er ikke tabelejer og har ikke `BYPASSRLS`. En separat rolle til platformsrapportering har kun læseadgang og bruges kun fra superadmin.
- **Automatiske tests:** (a) hver tabel med `tenant_id` har policy, (b) for hvert API-endpoint kører en test, der forsøger at tilgå en anden tenants ressource og forventer 404.
- **Cache-nøgler** (KV, Cache API) indeholder altid `tenant_id`.
- **R2-objekter** ligger under `tenants/{tenant_id}/…` og udleveres kun via signerede, kortlivede URL'er eller via Workeren.

## Autentificering

- Salonbrugere: e-mail + adgangskode eller magic link, **passkeys** anbefalet, TOTP-2FA påkrævet for ejere og administratorer.
- **Hurtigt medarbejderskift i kassen:** en delt, betroet enhed (iPad i salonen) er logget ind som "enhed", og den enkelte medarbejder identificerer sig med personlig PIN for handlinger. Hver handling i kassen er knyttet til både enhed og medarbejder (krav til elektronisk journal).
- Kunder (onlinebooking/webshop): valgfri konto, login med engangskode via SMS/e-mail. Ingen adgangskoder for slutkunder.
- Superadmin: Cloudflare Access foran `platform`-appen + egen login med hardwarenøgle. **Impersonation** af en salon kræver begrundelse, er tidsbegrænset, vises for salonen og logges.
- Sessioner: httpOnly, Secure, SameSite=Lax cookies; korte access-tokens til API-klienter; rotation og tilbagekaldelse.

## Roller og rettigheder (RBAC med scope)

- Rettigheder er fintkornede strenge (`calendar.view_all`, `calendar.edit_own`, `pos.refund`, `pos.discount_over_limit`, `reports.financial`, `customers.export`, `settings.integrations` …).
- Roller er navngivne samlinger af rettigheder. Standardroller (Ejer, Manager, Frisør, Elev, Receptionist, Bogholder) leveres, og salonen kan oprette egne.
- Tildeling har scope: hele virksomheden eller udvalgte lokationer.
- Følsomme handlinger (refusion over grænse, sletning af kunde, ændring af bankoplysninger) kan kræve godkendelse af en anden bruger med rettighed.

## Kryptering og hemmeligheder

- Al trafik over TLS. Data i hvile krypteres af database- og R2-udbyder.
- **Feltkryptering** (AES-GCM via WebCrypto) for behandlingsnoter, CPR-lignende felter og tenant-hemmeligheder. Nøgler: envelope encryption med en master-nøgle i Cloudflare Secrets Store og en datanøgle pr. tenant. Sletning af tenantens datanøgle gør backups af disse felter ulæselige (kryptografisk sletning).
- API-nøgler til økonomi- og betalingssystemer gemmes krypteret, vises aldrig igen efter indtastning, og bruges kun i baggrundsjob.

## Beskyttelse af offentlige endpoints

- Turnstile på onlinebooking, kontaktformularer og kontooprettelse.
- Rate limiting (Workers Rate Limiting binding) pr. IP, pr. telefonnummer og pr. tenant.
- **SMS-pumping-værn:** max SMS pr. telefonnummer og pr. tenant pr. time, landefilter (kun nordiske numre som standard), budgetloft pr. tenant.
- WAF og bot-beskyttelse via Cloudflare.

## Audit log

- `audit_log` (append-only): tidspunkt, tenant, aktør (bruger/enhed/system/superadmin via impersonation), handling, ressource, før/efter-diff, IP, user agent, korrelations-id.
- Skrives i samme transaktion som ændringen.
- Kan ses af salonens ejer, filtreres og eksporteres. Opbevares i mindst 5 år for finansielle handlinger.

## GDPR

- Platformen er **databehandler** for salonerne (dataansvarlige). Standard-databehandleraftale accepteres ved oprettelse. Underdatabehandlere (Cloudflare, Postgres-udbyder, SMS, e-mail, Stripe) listes offentligt.
- **Data i EU:** Postgres i EU-region, R2 og D1 (hvis brugt) med EU-jurisdiktion, Durable Objects med EU-jurisdiktion, logs til R2 i EU.
- **Registreredes rettigheder:** indsigt (eksport af alt om en kunde), sletning (anonymisering af kunden; finansielle bilag bevares i 5 år efter bogføringsloven med minimal identifikation), berigtigelse.
- **Samtykker** gemmes med tidspunkt, kanal og tekst-version. Markedsføring kræver aktivt samtykke (markedsføringsloven § 10).
- **Opbevaringspolitikker** pr. datatype, håndhævet af et natligt job.
- **Opsigelse af salon:** eksport af alle data (JSON/CSV + bilag), derefter sletning efter en fastsat periode – bortset fra det, bogføringsloven kræver opbevaret (se 13).

## Backup og disaster recovery

| Lag | Mekanisme | Mål |
|---|---|---|
| Postgres | Udbyderens PITR (mindst 7–30 dage) + HA-replika | RPO ≤ 5 min, RTO ≤ 1 time |
| Postgres, langtid | Natlig logisk dump pr. celle til R2 (EU, anden region/konto), krypteret, opbevaret 35 dage + månedlige i 5 år | Beskyttelse mod udbydersvigt og fejl, der opdages sent |
| Pr. tenant | Natlig eksport af tenantens data til R2 | Gendan én salon uden at røre andre |
| R2 | Versionering + replikering til sekundær bucket | |
| Konfiguration | Alt infrastruktur som kode (wrangler + Terraform for Cloudflare) | Genskab miljø fra repo |

Gendannelse testes **kvartalsvis** i staging, og testen dokumenteres.
