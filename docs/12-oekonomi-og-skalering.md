# 12 – Infrastrukturøkonomi og skalerbarhed

Alle tal er estimater ud fra Cloudflares og udbydernes offentlige priser pr. december 2026 og skal efterprøves med rigtige forbrugsdata i pilotfasen.

## Antagelser pr. salon (gennemsnit)

- 5 medarbejdere, 1 lokation, ca. 600 bookinger og 700 salg pr. måned.
- Admin-UI åben 10 timer/dag på 2–3 enheder (WebSocket + API-kald).
- Ca. 50.000–150.000 API-requests pr. måned inkl. offentlige sider og booking.
- Ca. 1.000 SMS pr. måned (bekræftelser, påmindelser).
- Database: < 500 MB efter flere års drift (uden billeder).

## Faste og variable omkostninger

| Post | Pris (offentlig liste) | Ved 100 saloner | Ved 1.000 saloner | Ved 5.000 saloner |
|---|---|---|---|---|
| Workers Paid (requests, CPU) | $5/md. + forbrug ($0,30 pr. mio. requests ud over inkluderet) | ~$5–10 | ~$40–80 | ~$200–400 |
| Durable Objects, Queues, Workflows, KV | Forbrugsbaseret | < $10 | ~$30–60 | ~$150–300 |
| Hyperdrive | Inkluderet i Workers Paid | $0 | $0 | $0 |
| Postgres (managed, HA, EU) | Afhænger af udbyder og størrelse | ~$50–150 | ~$300–700 | ~$1.000–2.500 (flere celler) |
| R2 + Images | $0,015/GB/md., ingen egress | < $5 | ~$20–50 | ~$100–250 |
| Cloudflare for SaaS | 100 inkluderet, $0,10/hostname/md. | $0 | ~$60–90 (ved 60–90 % med eget domæne) | ~$400–450 |
| Sentry, e-mail, overvågning | | ~$50 | ~$200 | ~$600 |
| **Infrastruktur i alt (uden SMS)** | | **~$150–250** | **~$700–1.250** | **~$2.500–4.500** |
| **Pr. salon pr. måned** | | ~$1,5–2,5 | ~$0,7–1,3 | ~$0,5–0,9 |

**SMS er den største variable omkostning** (typisk 20–30 øre pr. SMS i Danmark, dvs. ~200–300 kr. pr. salon pr. måned ved 1.000 SMS) og skal derfor prissættes særskilt eller med en inkluderet kvote. Det er den vigtigste økonomiske designbeslutning i abonnementsmodellen.

Betalingsgebyrer (terminal, MobilePay, online) betales af salonen til udbyderen – medmindre vi vælger embedded payments, hvor de bliver en indtægtskilde.

## Bruttomargin

Med en abonnementspris i niveauet 400–1.500 kr. pr. salon pr. måned udgør infrastruktur (uden SMS) under 2 % af omsætningen. Den reelle omkostning ligger i udvikling, support og onboarding – ikke i hosting. Arkitekturen skal derfor optimere for **udviklingshastighed og driftssikkerhed**, ikke for at spare på infrastruktur.

## Skaleringsgrænser og hvad vi gør ved dem

| Grænse | Hvornår rammes den | Handling |
|---|---|---|
| Én Postgres-database (skriv-throughput) | Langt over 5.000 saloner ved normal brug (en salon laver få skrivninger pr. minut) | Flere celler; tenants fordeles; store kæder får egen celle |
| Hyperdrive-forbindelser | 1.500 pr. konfiguration på Paid | Én konfiguration pr. celle; 100 konfigurationer pr. konto |
| `LocationCalendar` DO | ~1.000 req/s pr. objekt | Én pr. lokation – aldrig et problem |
| Workflows | 50.000 samtidige instanser, 300 nye/s pr. konto | Påmindelser planlægges som én Workflow pr. booking i "sleep" (tæller ikke som samtidig) eller batches pr. time |
| Queues | At-least-once, batch-størrelse | Idempotente consumers, partitionering pr. tenant ved behov |
| Rapporter på store datamængder | Kæder med mange års data | Læsereplika til rapporter; senere materialiserede aggregater/OLAP-eksport til R2 |
| Cloudflare for SaaS | 50.000 hostnames uden Enterprise | Langt fremme; Enterprise-aftale er naturlig ved den størrelse |

## Ydeevnemål (SLO)

- API p95 < 200 ms for læsning, < 400 ms for skrivning (fra Danmark).
- Ledige tider p95 < 300 ms.
- Kalender-opdatering til andre klienter < 1 s.
- Oppetid 99,9 % (kasse og booking).
- Offentlige sider: LCP < 1,5 s på 4G.
