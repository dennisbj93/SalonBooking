# ADR-0007: Platformens abonnementer via Stripe Billing på separat konto

- Status: Foreslået
- Dato: 2026-12-04

## Beslutning
- Stripe Billing håndterer pakker, pris pr. enhed, tilkøb, kuponer, prøveperioder, opkrævning, dunning og proration.
- En separat Stripe-konto, der kun bruges til platformens egne abonnementer – aldrig til salonernes kundebetalinger.
- Vores egen entitlement-model i `platform`-databasen, opdateret via webhooks, styrer adgang.

## Konsekvenser
- Hurtig time-to-market; Stripe tager et gebyr på fakturering.
- Superadmin kan give særaftaler uden at ændre i Stripe.
