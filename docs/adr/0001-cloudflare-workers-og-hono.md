# ADR-0001: Cloudflare Workers som runtime med Hono og TypeScript

- Status: Foreslået
- Dato: 2026-12-04

## Kontekst
Cloudflare Workers er et fast krav. Vi skal vælge HTTP-framework og struktur.

## Beslutning
- Al server-kode kører på Cloudflare Workers med `nodejs_compat`, skrevet i TypeScript (`strict`).
- HTTP-laget bygges med **Hono** og `@hono/zod-openapi`, så validering, typer og OpenAPI-dokumentation kommer fra samme Zod-skemaer.
- API'et er en **modulær monolit** (én Worker med domænemoduler) plus separate Workers for `sites` (SSR) og `platform` (superadmin). Workers taler sammen via service bindings.

## Alternativer
- *Mikroservices pr. domæne:* fravalgt – for meget koordinering og deploy-kompleksitet for et lille team; transaktioner på tværs af domæner (salg + lager + journal) skal være i én databasetransaktion.
- *itty-router / egen router:* mindre økosystem end Hono.

## Konsekvenser
- Én deploybar API-enhed, enkle transaktioner på tværs af moduler.
- Grænser mellem moduler skal håndhæves med lint-regler, ellers vokser monolitten sammen.
- Workers' CPU-grænser kræver, at tunge job (rapporter, eksporter) kører i Queues/Workflows.
