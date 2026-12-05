# 14 – Provision og løn

Status: **forslag** (afventer Dennis' valg af ambitionsniveau, se åbne spørgsmål #14).

## Ambition

Systemet **beregner provision og samler løngrundlaget** pr. medarbejder pr. lønperiode og **eksporterer det til salonens lønsystem**. Selve lønkørslen (A-skat, AM-bidrag, ATP, feriepenge, eIndkomst) foretages af lønsystemet. Det holder os ude af at blive lønudbyder og passer med det, saloner og bogholdere allerede bruger.

## Hvorfor det hører hjemme i salonsystemet

- Provisionen afhænger af data, kun vi har: hvem udførte hvilken ydelse, hvem solgte hvilket produkt, rabatter, refusioner og drikkepenge.
- Medarbejdere vil se deres egen omsætning og forventede provision løbende – en stærk grund til at vælge systemet.

## Begreber

- **Lønperiode** pr. virksomhed (typisk månedlig, evt. 14-dages). Lukkes og låses; efterfølgende ændringer (fx refusion) går i næste periode som regulering.
- **Provisionsgrundlag** pr. salgslinje: beløb **ekskl. moms og efter rabat**, tilskrevet den medarbejder, der udførte ydelsen eller solgte varen (`sale_lines.staff_id`). En linje kan deles mellem flere medarbejdere (fx elev + senior) med procentfordeling.
- **Provisionsregel** pr. medarbejder (eller rolle/løngruppe), med gyldighedsperiode så historikken bevares:
  - sats for ydelser og sats for varesalg (forskellige),
  - valgfrit **minimumsgrundlag** (provision kun af omsætning over en tærskel, fx en garantiløn ganget med en faktor),
  - valgfri **trappe** (fx 10 % op til X kr., 15 % derover),
  - valgfrit **fradrag for produktforbrug** på behandlinger (kræver lagermodulet).
- **Drikkepenge** registreres i kassen pr. medarbejder (eller puljes og fordeles) og føres på egen konto, ikke som omsætning (se 07).
- **Timer**: fra vagtplan/tidsregistrering (fase 4) eller kalenderens arbejdstid som udgangspunkt.

## Beregning

Ren logik i `packages/domain/payroll` (ingen I/O), beregnet ud fra den uforanderlige salgsjournal:

1. Saml provisionsgrundlag pr. medarbejder for perioden fra afsluttede salg minus refusioner/kreditnotaer.
2. Anvend reglen, der var gældende på salgsdatoen.
3. Resultatet gemmes som en **låst lønperiode-opgørelse** (`payroll_runs`, `payroll_lines`), der aldrig ændres – kun reguleres i næste periode. Samme princip som bogføringen (ADR-0006).

Penge i øre, procenter i basispoint, afrunding pr. medarbejder pr. periode (ikke pr. linje) – dokumenteres i en ADR, når reglerne er bekræftet.

## Eksport til lønsystem

- Outbox-baseret som bogføringen: `PayrollProvider`-interface med adaptere.
- Første version: **CSV/fil i lønsystemets importformat** + PDF-lønbilag pr. medarbejder. Senere: API-integration til de mest brugte danske lønsystemer (fx Danløn, Dataløn, Salary, Zenegy – afklares med pilotsalonerne).
- Lønartsmapping pr. virksomhed (provision, drikkepenge, timer → lønsystemets lønarter), ligesom kontomapping i bogføringen.

## Rettigheder og privatliv

- `payroll.view_all`, `payroll.manage_rules`, `payroll.close_period` (ejer/bogholder).
- Medarbejdere ser **kun egne** tal (`payroll.view_own`). Løndata er persondata og indgår i audit log.

## Datamodel (udkast)

`commission_rules`, `commission_rule_tiers`, `sale_line_staff_splits`, `tips`, `payroll_periods`, `payroll_runs`, `payroll_lines`, `payroll_wage_type_mappings`, `payroll_exports` (outbox).

## Fase

- **Fase 1 (pilot):** tilskrivning af medarbejder på hver salgslinje, provisionsrapport pr. periode (satser for ydelser og varer, minimumsgrundlag), drikkepenge pr. medarbejder, CSV-eksport. Medarbejderens egen omsætning på dashboardet.
- **Fase 2:** trapper, delte linjer, fradrag for produktforbrug, låste lønperioder med regulering, første API-integration til lønsystem.
- **Fase 4:** timer fra vagtplan/tidsregistrering ind i samme eksport.

## Åbne spørgsmål

- Hvilke provisionsmodeller bruger pilotsalonerne konkret (overenskomst vs. individuelle aftaler)?
- Hvilke lønsystemer bruger de?
- Skal provision kunne beregnes af **booket** omsætning (forventet) eller kun af **betalt** (endelig)? Forslag: forventet til visning, betalt til løn.
