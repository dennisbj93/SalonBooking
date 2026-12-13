#!/usr/bin/env bash
# Deploy LightBook to Cloudflare: pnpm deploy:staging | pnpm deploy:production
# Needs CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID in the environment, or `npx wrangler login` first.
# Order matters: admin and sites bind to the api Worker, so api goes first.
set -euo pipefail
env="${1:?usage: tools/deploy.sh staging|production}"
case "$env" in staging|production) ;; *) echo "unknown environment: $env" >&2; exit 1 ;; esac

cd "$(dirname "$0")/.."
pnpm turbo run build --filter=@lightbook/admin --filter=@lightbook/sites
for app in api sites admin; do
  echo "→ deploying $app ($env)"
  pnpm --filter "@lightbook/$app" "deploy:$env"
done
echo "Done. Admin: lightbook-admin-$env, onlinebooking: lightbook-sites-$env (see the URLs printed above)."
