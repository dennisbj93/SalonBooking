# Dokumentation – LightBook

Status: **Udkast v0.1 (4. december 2026)** – til gennemsyn hos produktejeren før kodning starter.

| # | Dokument | Indhold |
|---|---|---|
| 00 | [Vision, scope og kritik](00-vision-og-scope.md) | Produktvision, hvor planen afviger fra det oprindelige ønske og hvorfor |
| 01 | [Systemarkitektur](01-systemarkitektur.md) | Overblik, komponenter, dataflow |
| 02 | [Teknologistack](02-teknologistack.md) | Valg af sprog, frameworks og biblioteker |
| 03 | [Databasestruktur](03-database.md) | D1 vs. Postgres, skema, domæner, migrationer |
| 04 | [Sikkerhed og tenant-isolation](04-sikkerhed.md) | Auth, RBAC, RLS, kryptering, GDPR |
| 05 | [Cloudflare-infrastruktur](05-cloudflare-infrastruktur.md) | Hvilke Cloudflare-produkter bruges til hvad |
| 06 | [Bookingmotor](06-bookingmotor.md) | Segmenter, trækketid, ressourcer, dobbeltbooking |
| 07 | [Betaling og bogføring](07-betaling-og-bogfoering.md) | Terminaler, idempotency, intern journal, økonomisystemer |
| 08 | [Abonnementsmotor](08-abonnementer.md) | SaaS-pakker, prøveperiode, fakturering, superadmin |
| 09 | [Websiteplatform](09-websiteplatform.md) | Hjemmesidebygger, domæner, webshop |
| 10 | [Repository-struktur](10-repository.md) | Monorepo, CI/CD, miljøer |
| 11 | [Udviklingsfaser](11-faser.md) | Faseplan og MVP |
| 12 | [Økonomi og skalerbarhed](12-oekonomi-og-skalering.md) | Infrastrukturomkostninger og skaleringsgrænser |
| 13 | [Compliance](13-compliance.md) | Bogføringsloven, kasseapparatkrav, GDPR, PCI |
| 14 | [Provision og løn](14-provision-og-loen.md) | Provisionsregler, lønperioder, eksport til lønsystem |
| 15 | [Deploy til Cloudflare](15-deploy.md) | Workers, miljøer, secrets, GitHub Actions, hvad Dennis skal gøre |
| – | [Åbne spørgsmål](aabne-spoergsmaal.md) | Beslutninger der venter på produktejeren |
| – | [ADR'er](adr/) | Arkitekturbeslutninger |
| – | [Kilder](kilder.md) | Officiel dokumentation brugt i researchen |
