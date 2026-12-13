# 15 – Deploy til Cloudflare

Sådan kommer LightBook ud på Cloudflare. Arkitekturen står i [01](01-systemarkitektur.md) og [05](05-cloudflare-infrastruktur.md); her er den praktiske del.

## Hvad bliver deployet

| Worker | Mappe | Indhold | Adresse (før domæne) |
|---|---|---|---|
| `lightbook-api-<miljø>` | `apps/api` | Hono-API. Med `DATA_BACKEND=memory` kører det hele i én Durable Object (`DemoBackend`), så admin og onlinebooking deler samme demodata. | Ingen offentlig adresse. Kun via service binding. |
| `lightbook-admin-<miljø>` | `apps/admin` | Admin-SPA som static assets + `worker.ts`, der sender `/api`, `/public` og `/health` videre til api. | `https://lightbook-admin-<miljø>.<konto>.workers.dev` |
| `lightbook-sites-<miljø>` | `apps/sites` | Onlinebooking, samme opbygning. Bliver Astro SSR senere (docs/02). | `https://lightbook-sites-<miljø>.<konto>.workers.dev` |

`platform` (superadmin) findes ikke i koden endnu og kommer med, når den bygges.

Fordi browseren kun taler med sin egen adresse, kræver det hverken CORS eller et API-domæne. Det virker på `workers.dev` fra dag ét.

## Miljøer

- **Top-niveau** i `wrangler.jsonc` = lokal udvikling (`wrangler dev`).
- **`staging`**: deployes automatisk ved hvert push til `main`.
- **`production`**: deployes manuelt fra GitHub (Actions → *Deploy to Cloudflare* → *Run workflow* → `production`).

Bindings arves ikke af miljøer i wrangler, så hvert miljø gentager dem.

## Det, Dennis skal gøre én gang

1. **Cloudflare-konto** på dash.cloudflare.com. Gratis-planen rækker til demoen; Workers Paid ($5/md.) først når Postgres/Hyperdrive, Queues og Workflows kommer i brug.
2. Åbn **Workers & Pages** én gang, så kontoen får sit `workers.dev`-subdomæne.
3. **API-token**: My Profile → API Tokens → Create Token → skabelonen **"Edit Cloudflare Workers"** → vælg kontoen → Create. Kopiér tokenet.
4. **Account ID**: står i højre side på kontoens forside (eller under Workers & Pages).
5. I GitHub-repoet: Settings → Secrets and variables → Actions → *New repository secret*:
   - `CLOUDFLARE_API_TOKEN`
   - `CLOUDFLARE_ACCOUNT_ID`
6. Kør workflowet *Deploy to Cloudflare* (eller merge til `main`).

Uden de to secrets springer workflowet deploy over med en advarsel i stedet for at fejle.

## Secrets og variabler

| Navn | Hvor | Worker | Status |
|---|---|---|---|
| `CLOUDFLARE_API_TOKEN` | GitHub Actions secret | – | **Kræves** for deploy |
| `CLOUDFLARE_ACCOUNT_ID` | GitHub Actions secret | – | **Kræves** for deploy |
| `DEMO_PASSWORD` | Cloudflare secret | admin, sites | Valgfri. Sætter hele appen bag en adgangskode i browseren, så længe der ikke er login. `npx wrangler secret put DEMO_PASSWORD --env staging` i `apps/admin` (og `apps/sites`). |
| `DATA_BACKEND` | `vars` i wrangler.jsonc | api | `memory` nu, `postgres` når databasen findes |
| `ENVIRONMENT` | `vars` i wrangler.jsonc | api | Sat pr. miljø, vises på `/health` |

Kommer senere (ingen kode endnu): `HYPERDRIVE_CELL_1` (binding), `BETTER_AUTH_SECRET`, Stripe-nøgler, betalingsudbyder (Adyen), SMS/e-mail, bogføringsintegrationer. De sættes som Cloudflare secrets pr. miljø, aldrig i repoet.

## Kommandoer

```bash
pnpm deploy:staging        # build + deploy api, sites, admin til staging
pnpm deploy:production     # samme til production
```

Lokalt kræver det `npx wrangler login` eller `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` i miljøet. Rækkefølgen er api → sites → admin, fordi de to sidste binder til api.

Kør hele stakken lokalt som på Cloudflare (efter `pnpm build`):

```bash
npx wrangler dev -c apps/admin/wrangler.jsonc -c apps/api/wrangler.jsonc
```

## Når domænet er valgt

Fjern kommentaren ved `routes` i hvert `wrangler.jsonc` (`app.<domæne>`, `booking.<domæne>`, evt. `api.<domæne>`), og flyt domænets DNS til Cloudflare. Wildcard `<salon>.<domæne>` og salonernes egne domæner (Cloudflare for SaaS) kommer med `sites`-Workeren som Astro SSR, se [09](09-websiteplatform.md).

## Når Postgres er klar

1. Opret databasen (Neon/Supabase i EU, se [03](03-database.md)) og én Hyperdrive-konfiguration pr. miljø: `npx wrangler hyperdrive create lightbook-staging --connection-string=...`.
2. Indsæt id'et i `hyperdrive` under miljøet i `apps/api/wrangler.jsonc`, slå `placement: smart` til, og sæt `DATA_BACKEND` til `postgres`.
3. Migrationer køres fra CI før deploy (kommer sammen med Postgres-repositoryet).

## Begrænsninger i demo-tilstand

- Demodata nulstilles, når `DemoBackend`-objektet har været inaktivt et stykke tid. Ingen rigtige data må ligge der.
- Der er intet login: alle med adressen er "ejer" af Frisør Linding. Brug `DEMO_PASSWORD`, hvis adressen deles bredt.
