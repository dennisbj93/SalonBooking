# 00 – Vision, scope og kritik af antagelserne

## Vision

Det komplette digitale operativsystem for frisør- og behandlingsbranchen: virksomheden driver hele forretningen fra én platform og har kun et eksternt økonomisystem ved siden af. Salg, betaling og bogføring hænger sammen fra booking til afstemt bankindbetaling.

## Hvor planen bevidst afviger fra det oprindelige ønske

Produktejeren bad om kritik. Her er de punkter, hvor jeg anbefaler noget andet end det oprindelige oplæg, med begrundelse. De er samtidig opført i [åbne spørgsmål](aabne-spoergsmaal.md).

### 1. "Separat database pr. virksomhed" – målet er isolation, ikke antallet af databaser

Kravet er reelt et middel til tre mål: **ingen data kan lække mellem virksomheder**, **en virksomheds data kan eksporteres og slettes samlet**, og **én kunde kan ikke gøre systemet langsomt for andre**. Alle tre kan opnås stærkere og billigere på andre måder. Se [03 – Database](03-database.md) og [ADR-0002](adr/0002-database-postgres-via-hyperdrive.md). Kort fortalt:

- **D1 pr. tenant frarådes** til forretningsdata: D1 har ingen interaktive transaktioner (kun `batch()`), hver database er enkelttrådet, en Worker kan kun binde ca. 5.000 databaser, og nye bindinger kræver en ny deploy. Migrationer over tusindvis af databaser, rapportering på tværs og superadmin-overblik bliver alle markant sværere.
- **Anbefaling:** PostgreSQL via Hyperdrive med `tenant_id` på alle rækker, Row Level Security som håndhævelse i databasen, og "celle"-routing fra dag ét, så en stor kæde kan flyttes til sin egen dedikerede database uden kodeændringer. Det giver "egen database" som en betalt Enterprise-mulighed i stedet for som standard.

### 2. Scope: 22 moduler er ikke en MVP

Listen svarer til 3–5 års udvikling hos etablerede konkurrenter. Hvis alt skal være færdigt før første kunde, kommer produktet aldrig på markedet. Vi bygger **fundamentet til det hele** (datamodel, betaling, bogføring, tenancy), men lancerer en smal, skarp kerne til pilotsaloner og udvider derfra. Se [11 – Faser](11-faser.md).

Den skarpe kerne er det, en frisør ikke kan undvære en mandag morgen: **kalender + onlinebooking + kunder + kasse med terminal og MobilePay + automatisk bogføring + SMS-påmindelser**. Hjemmesidebygger, webshop, marketing automation og vagtplan kommer efter, og de bliver bedre af at bygge på en kerne, der allerede kører hos rigtige kunder.

### 3. Betalinger: Dankort er afgørende, og det udelukker Stripe som terminal-udbyder

Stripe Terminal findes i Danmark, men Stripes egen oversigt over understøttede betalingsmetoder nævner ikke Dankort. Dankort er stadig det mest brugte betalingskort i danske butikker. En salon kan ikke afvise rene Dankort. Derfor:

- Første terminaludbyder bør være en med **Dankort og cloud-API**: Adyen (dokumenteret cloud Terminal API og Dankort ved fysisk betaling) eller Nexi/Nets (Connect@Cloud, markedsleder i Danmark, men integration kræver partneraftale).
- Stripe bruges til **onlinebetaling/depositum** og til **platformens egne abonnementer**.
- **Forretningsmulighed:** Embedded payments (fx Adyen for Platforms) lader platformen tjene en andel af transaktionsgebyret. Hos internationale konkurrenter er det en stor del af omsætningen. Det bør afklares kommercielt tidligt, fordi det påvirker onboarding (KYC) og arkitektur.

### 4. "Fuld automatisk bogføring" – ja, men på dagsniveau, ikke pr. kvittering

Alle fire økonomisystemer har API'er, der kan bogføre (ikke kun lægge i kassekladde) – med forbehold for Uniconta, der skal verificeres. Men at bogføre hver enkelt kvittering for 25 kr. som et bilag giver et uoverskueligt regnskab. Branchestandarden er en **dagsopgørelse pr. lokation** (Z-rapport) som ét bilag med fuld specifikation vedhæftet, plus separate bilag for fakturaer, afregninger fra betalingsudbydere og gebyrer. Sporbarheden fra booking til bilag ligger i vores system, og bilaget i økonomisystemet linker tilbage. Pr.-kvittering-bogføring kan tilbydes som indstilling. Se [07](07-betaling-og-bogfoering.md).

### 5. "Andre behandlingsvirksomheder" kan betyde sundhedsdata

Frisører og kosmetiske behandlinger er almindelige persondata (med forsigtighed omkring fx allergier). Klinikker, fysioterapeuter og autoriserede sundhedspersoner er underlagt journalføringskrav og behandler helbredsoplysninger (GDPR art. 9). Det er en anden regulatorisk klasse. Vi designer datamodellen, så den kan udvides (feltkryptering, adgangslog pr. journal), men lover ikke sundhedsbranchen noget i de første faser.

### 6. Hjemmesidebygger: begræns friheden bevidst

En fri "drag-anything"-editor (à la Wix) er et produkt i sig selv. Vi bygger en **sektionsbaseret** bygger med kuraterede skabeloner, hvor indholdet (ydelser, priser, medarbejdere, åbningstider) kommer automatisk fra systemet. Det er hurtigere at bygge, ser altid professionelt ud og passer til det skandinaviske, eksklusive udtryk.

### 7. Egne domæner: apex-domæner kræver en omvej

Cloudflare for SaaS understøtter custom hostnames (100 inkluderet, derefter $0,10 pr. stk.), men proxying af apex-domæner (`salon.dk` uden `www`) kræver Enterprise-plan. Standardløsningen er `www.salon.dk` som custom hostname og en redirect fra `salon.dk`, eller at kunden flytter DNS til en udbyder, der understøtter CNAME-flattening. Det skal designes ind i onboarding.

## Målgruppe for første version

Danske frisørsaloner med 1–15 stole og 1–5 lokationer. Kæder og franchise er næste segment. Andre brancher (negle, vipper, hudpleje, barber, massage) kommer via branchekonfiguration, ikke separate kodebaser.

## Ikke-mål (indtil videre)

- Egen bogføring/regnskab (vi er forsystem til et registreret bogføringssystem).
- Lønkørsel (skat, ATP, eIndkomst). Systemet beregner provision og eksporterer løngrundlag til lønsystemet, se [14](14-provision-og-loen.md).
- Native mobilapps (PWA først; native når der er en tydelig grund).
- Sundhedsjournaler for autoriserede sundhedspersoner.
