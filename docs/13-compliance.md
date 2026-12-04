# 13 – Compliance: bogføringsloven, kasseapparatkrav, GDPR og PCI

Dette er en teknisk fortolkning til brug for arkitekturen, ikke juridisk rådgivning. Punkterne markeret **Afklar** skal forelægges en revisor/advokat i fase 0.

## Bogføringsloven og digitale bogføringssystemer

Fakta (Erhvervsstyrelsen):
- Udbydere af **digitale standard bogføringssystemer** skal registrere systemet hos Erhvervsstyrelsen, før det markedsføres i Danmark, og systemet skal opfylde krav om bl.a. registrering af transaktioner med bilagsreference, opbevaring af bilag i 5 år, automatisk backup, IT-sikkerhed, e-faktura (OIOUBL/Peppol), SAF-T-eksport og bankdata-import.
- Kravene kan omfatte tilkøbsmoduler og tredjepartsløsninger, der bruges efter aftale med udbyderen.
- Fra 1. januar 2026 skal også personligt ejede virksomheder over omsætningsgrænsen bogføre digitalt.

Vores position:
- Platformen er et **forsystem** (salgsregistrering, kasse, booking) til et registreret bogføringssystem (e-conomic, Dinero, Billy, Uniconta). Vi markedsfører os ikke som bogføringssystem.
- **Afklar:** Om Erhvervsstyrelsen betragter et kassesystem, der opbevarer bilag og overfører posteringer, som en del af kundens bogføringssystem, og om vi derfor skal registreres eller opfylde dele af kravene. Uanset svaret designer vi efter kravene, fordi det er billigt nu og dyrt senere:
  - Alle salgsbilag (kvitteringer, kreditnotaer, Z-rapporter) opbevares uforanderligt i mindst 5 år efter regnskabsårets udløb – også efter salonen har opsagt abonnementet (med eksportmulighed og forklaret i vilkårene).
  - SAF-T-eksport (kasse-varianten) fra vores data.
  - Automatisk backup og dokumenteret IT-sikkerhed (risikovurdering; på sigt ISAE 3000/3402-erklæring eller D-mærket, som også er et salgsargument).

## Kasseapparatkrav (digitalt salgsregistreringssystem)

Fakta:
- Efter momsbekendtgørelsens § 64 skal visse brancher med omsætning under 10 mio. kr. bruge et **digitalt salgsregistreringssystem** fra 1. januar 2024: caféer/værtshuse/diskoteker, pizzeriaer/grillbarer/isbarer, købmænd/døgnkiosker og restauranter.
- **Frisører er ikke på listen** i dag, men Skattestyrelsen kan give påbud til enhver virksomhed med mangelfuld salgsregistrering, og listen kan udvides.
- Skattestyrelsen godkender eller certificerer ikke systemer; virksomheden er ansvarlig for at bruge et system, der opfylder kravene.

Kravene omfatter bl.a.: elektronisk journal over alle handlinger (inkl. annulleringer, korrektioner og skuffeåbninger), fortløbende transaktionsnummer unikt pr. CVR, start- og sluttidspunkt, betalingsform og kasse-id pr. salg, digital signering med OCES-certifikat, integrerede digitale betalinger, SAF-T-eksport og 5 års opbevaring.

Vores position: **Vi bygger kassen, så den opfylder kravene fra dag ét.** Det gør produktet sælgbart til andre brancher (fx café i salonen, barber med kiosk) og beskytter salonerne ved kontrol. Konkret:
- `electronic_journal` (append-only, hash-kædet så manipulation kan opdages, fortløbende nummer pr. CVR).
- Signering af journal-batches med OCES3-certifikat (**Afklar** hvilket certifikat – salonens eller vores – og hvordan det håndteres i en cloud-løsning).
- Kasse-id pr. enhed, X/Z-rapporter, SAF-T Cash Register-eksport.

## Moms

- Priser over for forbrugere vises inkl. moms. Moms beregnes pr. linje og afrundes efter fast regel (dokumenteret i `packages/domain/vat`).
- Gavekort: enkeltformåls- vs. flerformålsvoucher (se 07). **Afklar** med revisor.
- Drikkepenge, depositum og no-show-gebyrer: momsbehandling **Afklar** (no-show-gebyr er typisk erstatning uden moms, men det afhænger af vilkårene).

## GDPR

Se [04 – Sikkerhed](04-sikkerhed.md). Hovedpunkter: platformen er databehandler; databehandleraftale; data i EU; samtykker til markedsføring; registreredes rettigheder; opbevaringspolitikker; feltkryptering af behandlingsnoter.

**Afklar:** om enkelte behandlingsnoter (allergier, hudtilstande) er helbredsoplysninger efter art. 9, og hvilke ekstra krav det giver (vi antager ja og krypterer).

## Markedsføringsloven

- SMS/e-mail-markedsføring kræver forudgående samtykke (§ 10). Servicebeskeder (bekræftelse, påmindelse) må sendes uden.
- Afmelding i hver besked; afmelding registreres med det samme.

## PCI DSS

- Vi rører aldrig kortdata. Terminaler er udbyderens (P2PE), online bruges hostede felter/redirect. Det holder os på det letteste PCI-niveau (SAQ A for online).
- Tokeniserede kort (til no-show-garanti) opbevares hos udbyderen; vi gemmer kun token-reference.

## Forbrugerbeskyttelse (webshop og onlinebooking)

Handelsbetingelser, fortrydelsesret (gælder varer; for tjenesteydelser med fast tidspunkt gælder undtagelse – **Afklar** formulering), ordrebekræftelser, prisoplysning inkl. alle gebyrer.

## Tilgængelighed

Offentlige sider og booking følger WCAG 2.1 AA (European Accessibility Act gælder for e-handel fra juni 2025; mikrovirksomheder er delvist undtaget, men platformen bør opfylde kravet for alle).
