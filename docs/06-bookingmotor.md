# 06 – Bookingmotor

Bookingmotoren er produktets vigtigste differentiering. Den skal være korrekt (aldrig dobbeltbooking), hurtig (ledige tider på under 200 ms) og forståelig (personalet skal kunne se, hvorfor en tid ikke er ledig).

## Begreber

- **Ydelse** (`service`) består af ordnede **segmenter**. Hvert segment har varighed og angiver, hvad det **optager**:
  - `staff`: medarbejderen er optaget (aktiv tid).
  - `resource`: en ressource af en bestemt type er optaget (fx en vask, en klimazone, et behandlingsrum).
  - `client`: kunden er optaget (altid sand – kunden kan ikke være to steder).
- **Trækketid** er et segment, hvor `staff = false`. Medarbejderen er ledig for andre, men kunden (og evt. en stol) er stadig optaget.
- **Fleksibel trækketid** (valgfrit pr. segment): min/max-varighed, fx 35–50 min., så motoren kan forskyde næste aktive segment for at passe en anden kunde ind. Første version: fast varighed; fleksibilitet kommer i fase 2.
- **Kompetence**: hvilke medarbejdere må udføre hvilke ydelser (og evt. egen varighed og pris pr. medarbejder, fx elev vs. senior).
- **Ressourcer**: fysiske enheder pr. lokation med type og kapacitet.
- **Tilgængelighed**: arbejdstider (gentagne skemaer pr. lokation) minus undtagelser (ferie, sygdom, kursus) minus åbningstider/lukkedage minus eksisterende optagethed.

### Eksemplet med hårfarvning

| # | Segment | Varighed | Medarbejder | Kunde | Ressource |
|---|---|---|---|---|---|
| 1 | Påføring af farve | 30 | optaget | optaget | stol |
| 2 | Trækketid | 40 | **ledig** | optaget | stol (eller venteområde) |
| 3 | Udskylning | 15 | optaget | optaget | vask |
| 4 | Klipning | 30 | optaget | optaget | stol |

I segment 2 kan samme medarbejder tage en herreklipning på 30 minutter, både internt og via onlinebooking.

## Datamodel (kerne)

```sql
-- Konkrete optagne intervaller, én række pr. segment pr. "ting" der optages
create table booking_segments (
  tenant_id     uuid not null,
  id            uuid not null,
  booking_id    uuid not null,
  location_id   uuid not null,
  staff_id      uuid,          -- sat når segmentet optager medarbejderen
  resource_id   uuid,          -- sat når segmentet optager en ressource
  during        tstzrange not null,
  status        text not null, -- held | booked | cancelled
  primary key (tenant_id, id)
);

-- Garantien mod dobbeltbooking ligger i databasen (kræver extension btree_gist):
alter table booking_segments add constraint no_staff_overlap
  exclude using gist (tenant_id with =, staff_id with =, during with &&)
  where (staff_id is not null and status in ('held','booked'));

alter table booking_segments add constraint no_resource_overlap
  exclude using gist (tenant_id with =, resource_id with =, during with &&)
  where (resource_id is not null and status in ('held','booked'));
```

Hvis to medarbejdere (eller en onlinekunde og en receptionist) forsøger at tage samme tid samtidig, afviser Postgres den anden transaktion. API'et returnerer `409 slot_taken` med et forslag til nærmeste alternative tid. Kunde-overlap (samme kunde to steder) valideres i applikationen, fordi kunden kan være ukendt ved onlinebooking.

## Søgning efter ledige tider

Algoritmen ligger i `packages/domain/booking` og er ren TypeScript uden I/O:

1. **Input:** lokation, ønskede ydelser (en eller flere, i rækkefølge), evt. ønsket medarbejder, datointerval.
2. **Hent** (én forespørgsel pr. dag-interval): skemaer, undtagelser, åbningstider, eksisterende optagne intervaller pr. medarbejder og ressource, aktive holds.
3. **Byg ledighedsintervaller** pr. medarbejder og pr. ressource som sorterede intervallister (interval-aritmetik: forening, snit, differens).
4. **Kandidat-starttider** i lokationens tidsraster (fx hvert 5. eller 15. minut, konfigurerbart), kun hvor første segment kan begynde.
5. **For hver kandidat** placeres segmenterne sekventielt. Segmenter, der optager medarbejderen, skal ligge i medarbejderens ledige tid; segmenter, der kræver en ressource, får tildelt den første ledige ressource af den type. Trækketid tjekkes kun mod ressourcer og kunde.
6. **Rangering** (onlinebooking): foretrukken medarbejder, minimering af huller i medarbejderens dag ("smart gap filling" – en konkurrencefordel), jævn fordeling.
7. **Output:** liste af tider med en konkret, men ubindende, tildeling af medarbejder og ressourcer.

Ydeevne: én lokation har typisk < 20 medarbejdere og < 300 bookinger om dagen. Det giver små intervallister, og søgningen tager millisekunder i Workeren. Resultater caches ikke; korrektheden afgøres alligevel ved skrivning.

## Onlinebookingflow med holds

1. Kunden vælger tid → `POST /public/v1/holds` opretter `booking_segments` med status `held` og `expires_at` (fx 7 minutter). Exclusion constraint gælder også holds, så ingen andre kan tage tiden imens.
2. `LocationCalendar`-DO'en broadcaster hold'et, så personalet ser en "reserveres nu"-markering.
3. Kunden udfylder oplysninger og betaler evt. depositum.
4. `POST /public/v1/bookings` med hold-id + idempotency key konverterer holds til `booked` i én transaktion.
5. Udløbne holds ryddes af et alarm-kald i DO'en og af et periodisk oprydningsjob (dobbelt sikkerhed). Exclusion constraint-filteret ignorerer udløbne holds via et statusskift, ikke via tid, så oprydning er nødvendig – derfor begge mekanismer.

## Intern booking og drag-and-drop

- Træk-og-slip sender den foreslåede nye placering; serveren genberegner alle segmenter og validerer mod constraints.
- **Optimistisk UI**: klienten viser ændringen med det samme og ruller tilbage ved 409.
- Personalet kan **tilsidesætte** regler (fx booke uden for arbejdstid) med rettigheden `calendar.override`. Overlap på samme medarbejder kan dog aldrig tilsidesættes; i stedet kan personalet markere et segment som "dobbelt tilladt" eksplicit (fx en elev assisterer), hvilket ændrer segmentets optagethed, ikke constraint'en.
- `version`-kolonne på bookingen forhindrer, at to personer overskriver hinandens ændringer.

## Ventelister

- Kunde registrerer ønske (ydelse, medarbejder, tidsvinduer).
- Ved afbud udløser hændelsen `booking.cancelled` et job, der matcher ventelisten mod den nye ledighed og sender tilbud via SMS i prioriteret rækkefølge (først til mølle med hold, eller tilbud til én ad gangen – konfigurerbart).

## Gentagne bookinger, grupper og kurser

- Gentagne bookinger (fx hver 6. uge) gemmes som individuelle bookinger med fælles `series_id`.
- Gruppebookinger (brudefølge, kurser) i fase 3 via `capacity` på ydelsen.

## No-show og depositum

- Regler pr. ydelse/kunde: depositum, forudbetaling eller kortgaranti (tokeniseret kort, opkrævning ved no-show).
- Afbudsfrist og gebyr konfigurerbart. Kunden accepterer betingelser ved booking (gemmes).

## Tidszoner og sommertid

Alt gemmes i UTC (`timestamptz`), alle regler (arbejdstid, åbningstid) udtrykkes i lokationens lokale tid og ekspanderes med Temporal API. Tests dækker natten mellem sommertid og vintertid eksplicit.

## Tests

- Property-based tests: for tilfældige skemaer og bookinger må søgningen aldrig returnere en tid, som skrivningen afviser, og skrivningen må aldrig acceptere overlap.
- Samtidighedstest: 50 parallelle forsøg på samme tid → præcis ét lykkes.
