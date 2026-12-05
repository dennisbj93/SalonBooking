# 11 – Udviklingsfaser

Princip: **fundamentet bygges til det fulde produkt, funktionerne leveres i lag.** Hver fase slutter med noget, rigtige saloner bruger. Tidsangivelser er grove estimater for et lille team med AI-assisteret udvikling og skal kalibreres efter fase 0.

## Fase 0 – Fundament (ca. 6–8 uger)

Ingen synlige features for kunder, men alt det, der er dyrt at ændre senere.

- Monorepo, CI/CD, tre miljøer, preview-deploys, Terraform for Cloudflare.
- Postgres-udbyder valgt efter latens- og driftstest; Hyperdrive; celle-routing; `withTenant`; RLS + RLS-tests.
- Auth (ejer, medarbejder, enhed + PIN), RBAC med scope, audit log.
- Tenant-provisionering som Workflow; subdomæner.
- Idempotency-middleware, outbox/inbox, domænehændelser, fejlkø.
- `Money`, moms og afrunding i `packages/domain` med tests.
- Designsystem (tokens, kernekomponenter), app-skal for admin, i18n.
- Observability (logs, Sentry, sporing af korrelations-id).
- **Parallelt (forretning):** kommercielle samtaler med Adyen og Nexi, udviklerkonti hos e-conomic/Dinero/Billy/Uniconta, juridisk afklaring (se 13), rekruttering af 3–5 pilotsaloner.

## Fase 1 – Salon-kerne / MVP til pilotsaloner (ca. 4–5 måneder)

Det, en salon skal bruge for at skifte fra sit nuværende system:

- Lokationer, medarbejdere, arbejdstider, fravær/ferie, ressourcer.
- Ydelser med segmenter (aktiv tid/trækketid), kompetencer, pris/tid pr. medarbejder.
- **Kalender** med dag/uge-visning, flere medarbejdere, drag-and-drop, realtid.
- **Bookingmotor** med exclusion constraints, holds og onlinebooking (hostet side + widget).
- Kunder/CRM: kartotek, historik, noter, samtykker, import fra CSV (vigtigt for skift fra konkurrent).
- SMS/e-mail: bekræftelse, påmindelse, afbud/ombooking-link.
- **Kasse (POS):** salg af ydelser og varer (simpelt produktkartotek uden lagerstyring), rabatter, kontant, **kortterminal (første udbyder)**, **MobilePay**, delbetaling, refusion/kreditnota, kvittering, kasse-session med X/Z-rapport, elektronisk journal.
- **Provision:** medarbejder på hver salgslinje, provisionsrapport pr. lønperiode, drikkepenge pr. medarbejder, integration til første lønsystem + CSV-eksport (se 14).
- **Bogføring:** intern journal, kontomapping, dagsopgørelse til **e-conomic** (første adapter), fejlkø.
- SaaS: selvbetjent oprettelse, prøveperiode, Stripe Billing med én–to pakker.
- Superadmin v1: tenants, abonnementer, impersonation, fejlkø.
- Dashboard med dagens nøgletal; basale rapporter (omsætning, betalingsmetoder, medarbejderomsætning).

**Exit-kriterie:** 3–5 pilotsaloner kører dagligt på systemet i mindst 4 uger, dagsopgørelser stemmer med økonomisystem og indløser, ingen dobbeltbookinger eller dobbeltbetalinger.

## Fase 2 – Kommerciel lancering (ca. 3–4 måneder)

- Lagerstyring pr. lokation, produktforbrug ved behandlinger, optælling, overførsler.
- Gavekort og klippekort (inkl. salg online), depositum og no-show-gebyr.
- Ventelister, gentagne bookinger.
- Provision: trapper, delte linjer, fradrag for produktforbrug, låste lønperioder, flere lønsystem-adaptere.
- **Dinero** og **Billy**-adaptere; PSP-afregning og afstemning.
- Udvidede rapporter og statistik; eksport.
- Abonnementspakker, tilkøbsmoduler, rabatkoder, op-/nedgradering.
- Data-import fra de mest udbredte konkurrentsystemer.

## Fase 3 – Hjemmeside og webshop (ca. 3 måneder)

- Hjemmesidebygger med 3–5 skabeloner, sektioner, blog, SEO.
- Egne domæner via Cloudflare for SaaS.
- Anmeldelser (indsamling og visning).
- Webshop med afhentning og forsendelse.

## Fase 4 – Vækstmoduler (løbende)

- Marketing automation (genbookingspåmindelser, fødselsdag, win-back), segmenter, kampagner.
- Medlemskaber og kundeklub.
- Leverandører og varebestilling (indkøbsforslag ud fra lager og forbrug).
- Vagtplanlægning og tidsregistrering (eksport til løn).
- **Uniconta**-adapter, anden terminaludbyder.
- Offentligt partner-API.

## Fase 5 – Udvidelse

- Branchepakker (negle, vipper, hudpleje, barber, massage) via konfiguration.
- Kæde/franchise-funktioner, dedikerede celler (Enterprise).
- Nordiske markeder (sprog, moms, lokale betalings- og økonomisystemer).
- Evt. native apps; evt. klinik/sundhed efter separat compliance-forløb.

## Hvorfor denne rækkefølge

- Kalender + kasse + bogføring er det, kunder skifter system for, og det sværeste at gøre rigtigt. Lykkes det, er resten "bare" features.
- Hjemmesidebyggeren er værdifuld, men saloner har allerede en hjemmeside. Den sælger bedre som opgradering til eksisterende kunder end som grund til at skifte.
- Betalings- og bogføringsaftaler har lang leveringstid hos tredjeparter og starter derfor i fase 0.
