# ADR-0004: Repræsentation af penge og moms

- Status: Foreslået
- Dato: 2026-12-04

## Beslutning
- Beløb gemmes som heltal i mindste enhed (øre) i `bigint`, med `currency`. I TypeScript bruges `Money`-typen (bigint-baseret) fra `packages/domain`; aritmetik på `number` er forbudt for beløb.
- B2C-priser er inkl. moms. Pr. linje gemmes: bruttobeløb, nettobeløb, momsbeløb, momssats og momskode.
- Rabatter fordeles på linjer før momsberegning. Afrundingsregel: moms beregnes pr. linje og afrundes til nærmeste øre (half-up); differencer på totalen fordeles deterministisk.
- Kontantafrunding (50 øre) registreres som egen linje/konto.

## Konsekvenser
- Ingen afrundingsfejl mellem kasse, kvittering og bogføring.
- Property-based tests skal bevise, at sum af linjer = total, og at momsen pr. sats stemmer.
