# Åbne spørgsmål til produktejeren

Beslutninger, der påvirker arkitektur, plan eller forretning. Status opdateres, når de besluttes.

| # | Spørgsmål | Anbefaling | Status |
|---|---|---|---|
| 1 | Accepterer du Postgres via Hyperdrive med logisk isolation (RLS) + mulighed for dedikeret database pr. kæde, i stedet for D1 pr. virksomhed? | Ja (ADR-0002) | Åben |
| 2 | Hvilken terminaludbyder skal vi starte med? | Start samtaler med Adyen og Nexi nu; byg mod den første aftale (Adyen er teknisk hurtigst) | Åben |
| 3 | Skal platformen tilbyde embedded payments (vi bliver betalingsplatform og tjener på transaktioner)? | Undersøg seriøst – stor indtægtskilde, men kræver KYC-flow og aftale | Åben |
| 4 | Accepterer du MVP-afgrænsningen i fase 1 (uden webshop, hjemmesidebygger, marketing automation, vagtplan)? | Ja | Åben |
| 5 | Bogføringsniveau: dagsopgørelse pr. lokation som standard? | Ja, pr. salg som option | Åben |
| 6 | Første økonomisystem: e-conomic? | Ja (størst udbredelse blandt saloner med bogholder; bedst dokumenteret API) | Åben |
| 7 | Skal kassen kunne arbejde offline (fx ved internetudfald)? | Ikke i fase 1. Kortterminaler kræver alligevel netværk; kontantsalg offline kan komme senere | Åben |
| 8 | Produktnavn og domæne? | – | Navn besluttet 5/12: **lightbooking**. Domæne åbent |
| 9 | Prismodel og pakker (pr. kalender/medarbejder, SMS-kvote, tilkøb)? | Basis pr. lokation + pr. kalender; SMS efter forbrug | Åben |
| 10 | Juridisk afklaring: bogføringsloven (registrering?), OCES-signering, gavekortmoms. Hvem er revisor/advokat? | Book et møde i fase 0 | Åben |
| 11 | Pilotsaloner: har du 3–5 saloner, der vil være med fra fase 1? | Afgørende for at ramme rigtigt | Åben |
| 12 | Sundheds-/klinikbranchen: skal den være med inden for de første 2 år? | Nej, først efter separat compliance-forløb | Åben |
| 13 | Postgres-udbyder: PlanetScale Postgres (faktureres via Cloudflare) eller Neon? | Afgøres efter latens- og driftstest i fase 0 | Åben |
| 14 | Provision og løn: skal systemet beregne provision og eksportere til lønsystem, eller gå længere/kortere? | Beregn provision + eksportér til lønsystem (se 14) | Besluttet 5/12: provision + integration med lønsystem. Første adapter vælges efter pilotsalonernes lønsystem |
