# ADR-0008: Subdomæner og egne domæner via Cloudflare for SaaS

- Status: Foreslået
- Dato: 2026-12-04

## Beslutning
- Alle saloner får `{slug}.{platformdomæne}` via wildcard.
- Egne domæner oprettes som custom hostnames via Cloudflare API med automatisk TLS. `www`-varianten er primær; apex-domæner håndteres med redirect hos kundens DNS-udbyder, fordi apex-proxying kræver Enterprise.
- Hostname → tenant/site slås op i KV.

## Konsekvenser
- 100 hostnames inkluderet, derefter $0,10/md. pr. hostname.
- Onboarding skal have gode DNS-vejledninger til danske udbydere.
