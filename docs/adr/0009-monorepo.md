# ADR-0009: Monorepo med pnpm og Turborepo

- Status: Foreslået
- Dato: 2026-12-04

## Beslutning
Én repository med `apps/` (api, admin, sites, platform) og `packages/` (domain, db, contracts, payments, accounting, messaging, ui, i18n, config). pnpm workspaces og Turborepo til builds og caching. GitHub Actions til CI/CD.

## Konsekvenser
- Delte typer og kontrakter uden publicering af pakker.
- Afhængighedsregler mellem pakker håndhæves med lint.
