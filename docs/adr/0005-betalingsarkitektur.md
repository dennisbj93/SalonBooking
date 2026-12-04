# ADR-0005: Udbyder-uafhængig betalingsarkitektur med idempotency

- Status: Foreslået
- Dato: 2026-12-04

## Beslutning
- `PaymentProvider`-interface i `packages/payments`; adaptere pr. udbyder (Adyen, Nexi, Stripe, Vipps MobilePay) samt kontant og gavekort.
- Alle betalingsforsøg har en tilstandsmaskine med compare-and-set-overgange.
- `Idempotency-Key` på alle betalings-endpoints; unikt partielt indeks sikrer højst ét aktivt forsøg pr. salg; `PaymentTerminal`-DO sikrer én aktiv transaktion pr. terminal.
- Ukendt udfald (timeout) fører til status `unknown` og statusforespørgsel hos udbyderen – aldrig automatisk genforsøg.
- Webhooks dedupliceres i `inbox_events`.
- Natlig afstemning mod udbyderens transaktioner og afregninger.
- Dankort er et krav for terminaludbyderen i Danmark; derfor er Stripe ikke kandidat som eneste terminaludbyder.

## Konsekvenser
- Ny udbyder = ny adapter + certificering, ingen ændring i kasse eller bogføring.
- Kræver omhyggelige tests af race conditions (webhook før API-svar, dobbelte webhooks, timeout).
