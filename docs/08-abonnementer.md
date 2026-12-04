# 08 – Abonnementsmotor og superadmin

## Beslutning: Stripe Billing på en separat platformkonto

At bygge egen abonnementsfakturering (proration, dunning, kort-opdatering, moms, kreditnotaer) er måneders arbejde uden konkurrencefordel. Stripe Billing dækker alle krav:

- Månedlige og årlige priser, flere pakker.
- Pris pr. enhed (medarbejder, kalender, lokation) via `quantity` på subscription items.
- Tilkøbsmoduler som separate subscription items.
- Kuponer og rabatkoder (promotion codes).
- Prøveperiode, automatisk opkrævning, dunning (Smart Retries), kundeportal til betalingskort og fakturaer.
- Op- og nedgradering med proration, opsigelse ved periodens udløb.
- Moms: dansk moms på B2B i Danmark, reverse charge for andre EU-lande hvis vi udvider. Stripe Tax kan beregne det.

Platformens Stripe-konto er **fuldstændig adskilt** fra salonernes betalinger (andre nøgler, andre webhooks, anden kode-modul `billing`). Saloner betaler os; deres kunder betaler dem.

## Vores egen model: entitlements

Stripe er kilden til *hvad der er betalt*. Vores `platform`-database har en afledt model af *hvad tenanten må*:

- `plans` (fx Basis, Pro, Kæde) med standard-entitlements.
- `addons` (fx Webshop, Marketing automation, Ekstra lokation, Avanceret lager).
- `tenant_entitlements` (beregnet): moduler, grænser (antal medarbejdere, lokationer, SMS-kvote), features.
- Opdateres via Stripe-webhooks (gennem `inbox_events`) og cachet i KV.
- API'et tjekker entitlements i middleware (`requireFeature('webshop')`), og UI skjuler eller viser "opgradér".

Fordi entitlements er vores egne, kan superadmin give midlertidig adgang, forlænge prøveperioder og lave særaftaler uden at manipulere Stripe.

## Livscyklus

```
signup → trialing (fx 30 dage, uden kort) → active
                         ↘ trial_expired (læseadgang + "tilføj betaling") → active | cancelled
active → past_due (dunning, fuld adgang i X dage) → restricted (kun læs + betaling) → suspended → (efter Y dage) data slettes efter varsel
active → cancelled_at_period_end → cancelled → data-eksport tilbydes → sletning efter politik
```

- **Vigtigt:** Onlinebooking og kassen stoppes aldrig midt i en arbejdsdag. Begrænsning træder i kraft om natten, med varsler i UI og mail forud.
- Bogføringspligtige data bevares efter opsigelse i den lovpligtige periode (se 13), med eksportmulighed.

## Prismodellen (forslag, skal besluttes)

Pr. medarbejder/kalender er branchens mest udbredte model og skalerer med kundens værdi. Forslag:

- Basispris pr. lokation + pris pr. aktiv kalender (medarbejder med bookbare tider).
- SMS afregnes efter forbrug (pakker eller pr. stk.), fordi det er den største variable omkostning.
- Tilkøbsmoduler for webshop, marketing automation og avanceret lager.
- Evt. lavere abonnement for saloner, der bruger platformens integrerede betalinger (embedded payments) – her ligger den langsigtede indtjening.

Den konkrete pris er en forretningsbeslutning (se åbne spørgsmål).

## Superadmin (`apps/platform`)

Kun for platformsejere, bag Cloudflare Access + egen login med 2FA/hardwarenøgle.

- **Virksomheder:** søg, status, plan, entitlements, prøveperiode, noter, celle, forbrug, sundhed (fejl i integrationer).
- **Abonnementer:** spejl af Stripe, manuelle justeringer, kreditter, særaftaler.
- **Databaser/celler:** celler, kapacitet, migrationsstatus, flyt tenant til ny celle (Workflow).
- **Integrationer:** status pr. tenant for betaling og bogføring, fejlkø med genbehandling.
- **Domæner:** custom hostnames, TLS-status, verifikationsfejl.
- **Support:** impersonation med begrundelse og log, tidslinje over tenantens hændelser.
- **Systemforbrug:** requests, SMS, lagerplads, omkostning pr. tenant (Analytics Engine).
- **Platform-audit:** alt hvad superadmins gør, logges separat.
