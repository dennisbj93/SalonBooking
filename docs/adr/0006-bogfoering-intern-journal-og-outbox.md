# ADR-0006: Bogføring via intern journal og outbox

- Status: Foreslået
- Dato: 2026-12-04

## Beslutning
- Alle økonomiske hændelser posteres i en intern, append-only dobbelt bogholderi (`journal_entries`/`journal_lines`) i samme transaktion som hændelsen. Balance håndhæves i databasen.
- Eksport til økonomisystemer er en projektion af journalen via kontomapping, udført af en outbox/Queue/Workflow.
- Standard er én dagsopgørelse pr. lokation pr. dag, plus separate bilag for fakturaer og PSP-afregninger.
- Dobbeltbogføring forhindres af: unik eksportnøgle pr. kilde, deterministisk ekstern reference, "søg før skriv" ved ukendt udfald, og låsning af eksporterede perioder.
- Adaptere: e-conomic (Journals API, dedikeret kassekladde + book), Dinero (manuelle bilag + book), Billy (approved state), Uniconta (afventer teknisk afklaring).

## Konsekvenser
- Samme sandhed i vores rapporter og i økonomisystemet.
- Kontomapping skal være komplet, før integrationen kan aktiveres.
- Ingen af de eksterne API'er tilbyder idempotency keys; vores egne garantier er derfor kritiske og skal testes mod sandboxes.
