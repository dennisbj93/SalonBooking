# ADR-0003: Durable Objects til realtid og serialisering

- Status: Foreslået
- Dato: 2026-12-04

## Kontekst
Kalenderen skal opdateres i realtid på alle enheder. En betalingsterminal må kun have én aktiv transaktion. Onlinebooking skal kunne holde en tid kortvarigt.

## Beslutning
- `LocationCalendar` (ét objekt pr. lokation): WebSocket-forbindelser (hibernation API), broadcast af ændringer, timer-baseret oprydning af udløbne holds.
- `PaymentTerminal` (ét objekt pr. fysisk terminal): serialiserer betalingsforespørgsler, holder status mens kunden betaler, håndterer timeout og statusforespørgsel.
- `TenantRateLimiter`: SMS-budget og andre tællere pr. tenant.
- Postgres forbliver sandheden. DO'er gemmer kun flygtig koordineringsstate.
- DO'er oprettes med EU-jurisdiktion.

## Konsekvenser
- Realtid uden ekstern pub/sub-tjeneste.
- DO-state må kunne genskabes fra Postgres, hvis et objekt nulstilles.
