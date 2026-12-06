# 07 – Betalings- og bogføringsarkitektur

Kæden, der skal kunne følges ende til ende:

```
booking → salg (sale) → betalingsforsøg → betaling → kvittering
       → interne posteringer (journal) → bilag i økonomisystem
       → PSP-afregning (settlement) → bankindbetaling → afstemning
```

Hvert led har en reference til det forrige og et fælles `correlation_id`. Fra et bilag i e-conomic kan man klikke tilbage til dagsopgørelsen i vores system og derfra til hvert salg, hver betaling og hver booking.

## I udkastet (december 2026)

Udkastet har en første, kørende version af kæden *betaling → postering → udbetaling*:

- **Betalingsmåder** (`packages/domain/src/accounting/ledger.ts`): onlinebetaling (online), kort på terminal og MobilePay (integreret terminal), kontant, kort på ekstern terminal og bankoverførsel (manuel). Hver betalingsmåde har sin **beholdningskonto**, hvor pengene står, indtil de er i banken: Kasse (kontanter), Tilgodehavende kortindløser, Tilgodehavende MobilePay, Tilgodehavende onlinebetalinger, Tilgodehavende ekstern terminal. Bankoverførsel går direkte til Bank.
- **Bogføring i samme øjeblik som betalingen.** Et depositum online bogføres som *Dr. tilgodehavende online / Kr. forudbetalinger fra kunder* (gæld). Ved salget flyttes depositummet fra gælden ind i salget, hver betaling debiterer sin beholdningskonto, og der krediteres salg af ydelser, udgående moms (pr. momssats) og drikkepenge (gæld til medarbejdere, ikke omsætning). En udbetaling fra indløseren (eller kontanter indsat i banken) tømmer beholdningskontoen: *Dr. bank + Dr. gebyr / Kr. beholdningskonto*.
- **Bekræftelse af hver betaling.** Et tryk på en betalingsmåde i kassen gennemfører aldrig noget direkte; der åbner altid en bekræftelse, så en trykfejl ikke bliver til et salg. Terminal: personalet trykker på terminalen, også når salonen kun har én (sidst brugte er fremhævet, optagne kan ikke vælges). MobilePay: personalet skriver kundens mobilnummer, og kunden får en betalingsanmodning i MobilePay-appen (Vipps MobilePay ePayment); salget bogføres først, når kunden har godkendt. Kontant: personalet bekræfter det modtagne beløb, og byttepenge vises. Bankoverførsel og ekstern terminal: personalet bekræfter beløbet. Delbetaling bekræftes samlet. MobilePay-anmodninger gemmes som betalingsforsøg med telefonnummer i stedet for terminal (`0004_mobilepay_requests.sql`).
- **Frivillig forudbetaling.** Kunden kan altid vælge at betale hele bookingen online, også når behandlingen ikke kræver forudbetaling (fx en forælder, der booker til sit barn). Beløbet står som forudbetaling (gæld), indtil besøget afsluttes; er der intet at betale i salonen, afsluttes besøget med ét tryk.
- **Terminalflow.** Kassen sender beløbet til en bestemt terminal (`POST /api/v1/bookings/:id/checkout` → 202 og et betalingsforsøg i status `sent_to_terminal`). Intet bogføres, før terminalen melder tilbage. Godkendt → salg, betalinger, postering og status "gennemført" i én enhed. Afvist eller annulleret → intet bogføres, og man kan prøve igen. Højst ét aktivt forsøg pr. terminal og pr. booking. Delbetaling (fx kontant + resten på kort) afsluttes samlet, når terminalen har godkendt. Kontant kan overstige beløbet; forskellen er byttepenge og bogføres ikke.
- **Database** (`0002_payments_accounting.sql`): `sales`, `sale_lines`, `payments`, `terminal_attempts`, `settlements`, `journal_entries`, `journal_lines`. En udskudt constraint-trigger afviser enhver postering, der ikke balancerer; journal og salg er append-only for app-rollen; partielle unikke indeks sikrer ét aktivt terminalforsøg pr. terminal og pr. booking.
- **Kreditering og refusion.** Et salg ændres aldrig. En kreditnota (eget kvitteringsnummer, reference til originalen, linjevis – hver linje kan kun krediteres én gang, håndhævet i databasen) modposterer salg og moms pr. momssats. Pengene går som standard samme vej tilbage, som de kom (kort/MobilePay via udbyderen med reference til den oprindelige betaling, kontant fra kassen); personalet kan vælge kontant. Refusioner trækkes fra beholdningskontoen og modregnes i næste udbetaling.
- **Udeblivelse og aflysning.** Ved udeblivelse kan et betalt depositum beholdes som udeblivelsesgebyr (gælden bliver til omsætning + moms) eller refunderes. Aflyser salonen, refunderes depositummet automatisk. Et solgt besøg kan ikke aflyses, kun krediteres.
- **Fakturaer.** Hvert salg er en faktura og hver kreditering en kreditnota i samme nummerserie (`GET /api/v1/invoices?from&to&q&kind`, `GET /api/v1/invoices/:id`). Fanen Fakturaer i admin lister dem med periode, søgning og status, og viser den enkelte faktura med sælgers navn, adresse og CVR, linjer ekskl./inkl. moms, moms pr. sats, betalinger med udbyderreference og tilknyttede kreditnotaer. Den kan printes eller gemmes som PDF fra browseren og krediteres derfra. Fakturaen kan ikke rettes; rettelser sker altid med kreditnota.
- **Forenklet:** terminalen og onlinebetalingen er testudbydere (en "testterminal" i admin simulerer den fysiske NFC-terminal). Gebyrer ved simuleret udbetaling er eksempler. Eksport til e-conomic/Dinero/Billy er kun en outbox-besked (`accounting.journal_entry_posted`). Afsendelse af faktura på e-mail/SMS, B2B-faktura med kundens CVR og betalingsfrist, kasseoptælling (Z-rapport), regler for kundens egen aflysning, tilbageførsler (chargebacks) og gavekort mangler.

## Del 1: Betalinger

### Udbyder-uafhængigt interface

```ts
interface PaymentProvider {
  readonly id: 'adyen' | 'nexi' | 'stripe' | 'vipps_mobilepay' | 'cash' | 'gift_card';
  capabilities(): ProviderCapabilities; // terminal, online, refund, partial_refund, tokenization, ...
  startTerminalPayment(req: TerminalPaymentRequest): Promise<ProviderAck>;
  getPaymentStatus(ref: ProviderReference): Promise<ProviderPaymentStatus>;
  cancelTerminalPayment(ref: ProviderReference): Promise<void>;
  createOnlinePayment(req: OnlinePaymentRequest): Promise<OnlinePaymentSession>;
  capture(ref: ProviderReference, amount: Money): Promise<ProviderAck>;
  refund(req: RefundRequest): Promise<ProviderAck>;
  parseWebhook(req: Request): Promise<NormalizedProviderEvent[]>; // verificerer signatur
  fetchSettlements(period: DateRange): Promise<Settlement[]>;
}
```

Kontant og gavekort er også "udbydere", så delbetalinger (fx 200 kr. gavekort + resten på kort) håndteres ens.

### Tilstandsmaskine for et betalingsforsøg

```
created → sent_to_terminal → (awaiting_customer) → authorized → captured
                     ↘ unknown (timeout) → [statusforespørgsel] → authorized | failed
                     ↘ failed | cancelled
captured → partially_refunded → refunded
```

Overgange er de eneste skrivninger på status og sker med `UPDATE … WHERE status = forventet_status` (compare-and-set), så to samtidige webhooks ikke kan flytte samme forsøg to gange.

### Garantier mod dobbeltbetaling

| Risiko | Forsvar |
|---|---|
| Dobbeltklik i kassen | Knappen låses i UI, **og** `Idempotency-Key` (genereret når betalingsdialogen åbnes) giver samme svar ved gentagelse. |
| To betalinger startet på samme salg | Unikt partielt indeks: højst ét forsøg pr. salg i status `created/sent_to_terminal/awaiting_customer/unknown`. |
| To salg sendt til samme terminal | `PaymentTerminal`-Durable Object pr. fysisk terminal tillader én aktiv transaktion. |
| Netværksfejl/timeout | Aldrig "prøv igen" automatisk. Status sættes til `unknown`, og systemet spørger udbyderen (fx Adyens *transaction status request* efter 150 s uden svar). Først når status er kendt, kan personalet prøve igen. |
| Gentagne webhooks | `inbox_events` med unik `(provider, event_id)`. Behandling er idempotent. |
| Webhook før API-svar (race) | Begge veje leder til samme compare-and-set-overgang; den sidste bliver en no-op. |
| Betaling uden salg (fx app crash) | Natlig afstemning mod udbyderens transaktionsliste; forældreløse betalinger rejser en sag i fejlkøen. |

### Udbydere – research og anbefaling

| Udbyder | Terminal via cloud-API | Dankort | MobilePay | Online | Vurdering |
|---|---|---|---|---|---|
| **Adyen** | Ja, Terminal API (sync og async via cloud), dokumenteret fejlhåndtering og statusforespørgsel | Ja, også i fysisk handel | Ja (online) | Ja | Teknisk bedst dokumenteret. Adyen for Platforms giver embedded payments. Kræver kommerciel aftale og KYC-onboarding af saloner. |
| **Nexi/Nets** | Connect@Cloud (terminaler forbindes til Nets' cloud; ECR-protokol via partneraftale) | Ja (markedsleder) | Via separat aftale | Ja (Nexi Checkout) | Flest danske saloner har allerede Nets-aftale. Integrationsdokumentation er ikke offentlig; kræver partnerforløb og certificering. |
| **Stripe** | Ja, Terminal i Danmark (server-driven integration) | **Ikke opført** som understøttet betalingsmetode | Ja (online) | Ja, fremragende | Ikke egnet som eneste terminal i Danmark. Brug til online/depositum og platformens abonnementer. |
| **Flatpay** (dansk, Herlev) | Ikke offentligt dokumenteret; mindst ét salonbookingsystem nævner integration med Flatpays terminaler | Skal bekræftes | Skal bekræftes | Ja | Dansk alternativ med mange små saloner som kunder. Kræver partnerdialog om cloud-API til terminalen, webhook, Dankort og afregningsrapporter. |
| **Clearhaus** (dansk indløser, Aarhus, ejet af Unzer) | Fysisk handel siden 2025 med Verifone-terminaler; partnerintegration ikke offentligt beskrevet | Skal bekræftes | – | Ja (online-indløsning) | Dansk indløser. Afklar om POS-løsningen kan styres fra vores system. |
| **Vipps MobilePay** | ePayment API med `customerInteraction: CUSTOMER_PRESENT` (push til telefonnummer eller QR) | – | Ja | Ja | Direkte integration anbefales for MobilePay i salonen. Webhooks + polling (de kan forsinkes eller mangle). Reservation og capture er separate trin. |

**Anbefaling:** Start kommercielle samtaler med **Adyen (for Platforms)** og **Nexi** parallelt nu, fordi aftaler og certificering tager måneder. Første terminaladapter bygges mod den udbyder, der giver aftale først – Adyen er teknisk hurtigst. MobilePay integreres direkte via Vipps MobilePay ePayment API. Online/depositum: samme udbyder som terminalen, hvis muligt (én afregning at afstemme), ellers Stripe.

### Refusion, kreditnota og delbetaling

- Et afsluttet salg ændres aldrig. Refusion = **kreditnota** (negativt salg med reference til originalen) + refusion på den oprindelige betalingsmetode (eller anden metode med rettighed).
- Delvis refusion pr. linje. Lager, gavekort og posteringer modposteres automatisk.
- Delbetaling: et salg kan have flere betalinger; status `partially_paid` indtil summen dækker totalen.
- Depositum: betaling knyttet til booking; overføres til salget ved afslutning; ved no-show bliver depositum til et no-show-gebyr-salg efter regler.

## Del 2: Bogføring

### Princip: vores system er et forsystem med sin egen dobbelte bogholderi

Hver økonomisk hændelse bliver omsat til **interne posteringer** (`journal_entries`/`journal_lines`) i samme transaktion som hændelsen. Journalen er append-only og balancerer altid (debet = kredit, håndhævet af en constraint-trigger). Eksporten til økonomisystemet er en **projektion** af journalen – aldrig en selvstændig beregning.

Eksempel: salg af klipning 500 kr. + produkt 200 kr., betalt med kort:

| Konto (intern) | Debet | Kredit |
|---|---|---|
| Tilgodehavende kortindløser (Adyen) | 700,00 | |
| Salg ydelser | | 400,00 |
| Salg varer | | 160,00 |
| Udgående moms | | 140,00 |
| Vareforbrug | 80,00 | |
| Varelager | | 80,00 |

Senere, når afregningen fra indløseren kommer (fx 693,00 efter gebyr):

| Konto | Debet | Kredit |
|---|---|---|
| Bank | 693,00 | |
| Gebyrer betalingsløsning | 7,00 | |
| Tilgodehavende kortindløser | | 700,00 |

### Særlige posteringer

- **Gavekort:** Momsbehandlingen afhænger af, om gavekortet er et *enkeltformålsvoucher* (moms ved salg af gavekortet) eller *flerformålsvoucher* (moms ved indløsning). Et salonsgavekort, der kun kan bruges til ydelser og varer med 25 % moms i Danmark, er typisk enkeltformål. Det gøres konfigurerbart pr. gavekorttype og valideres med revisor. Usolgte/udløbne gavekort indtægtsføres efter regler.
- **Klippekort:** Forudbetaling, der modregnes pr. klip.
- **Rabatter:** fordeles pr. linje før moms, så momsen er korrekt pr. momssats.
- **Kassedifferencer:** egen konto, med kommentar og godkendelse ved lukning.
- **Drikkepenge:** egen konto (ikke omsætning), med fordeling til medarbejdere i lønrapport.

### Kontomapping

Salonen (eller dens bogholder) mapper interne konti til økonomisystemets konti og momskoder i et guidet setup med forslag ud fra standardkontoplanen. Uden komplet mapping kan integrationen ikke aktiveres.

### Bogføringsniveau

Besluttet af produktejeren (5/12-2026): **bogføringen skal registreres med det samme**, når en betaling sker – også i salonens økonomisystem.

- **Standard: ét bilag pr. hændelse** (betaling/salg, kreditnota, refusion, udbetaling). Posteringen skrives i vores journal i samme transaktion som betalingen, og en outbox-besked sender bilaget til økonomisystemet via en Queue-consumer, typisk få sekunder efter. Kassen venter aldrig på økonomisystemet; er det nede, sendes bilaget, når det er oppe igen, uden dobbeltbogføring (se garantierne nedenfor).
- **Valgfrit pr. salon: dagsopgørelse** (Z-rapport) som ét bilag pr. lokation pr. dag med PDF-specifikation, for bogholdere der foretrækker færre bilag.
- **Fakturaer** (B2B, gavekort til virksomheder, webshop med faktura): som selvstændige bilag/fakturaer.
- **PSP-afregninger og gebyrer:** ét bilag pr. udbetaling.
- e-conomic: bilag pr. hændelse kræver en dedikeret kassekladde, der bogføres efter hver indsættelse (book-endpointet bogfører hele kladden). Dinero: ét manuelt bilag pr. hændelse, oprettet og bogført i to kald.

### Økonomisystemer – research

| System | API til *fuld* bogføring | Mekanisme | Bemærkninger |
|---|---|---|---|
| **e-conomic** | Ja | Journals API: opret kladdeposteringer i en kassekladde og bogfør via `POST /entries/draft/{journal}/book` (eller med datointerval). Bilag kan vedhæftes. | **Vigtigt:** book-endpointet bogfører *alle* kladdeposteringer i kassekladden. Vi skal derfor bruge en **dedikeret kassekladde** kun til vores integration, ellers bogfører vi også bogholderens manuelle kladder. |
| **Dinero** | Ja | Upload fil → opret manuelt bilag `POST /v1/{org}/vouchers/manuel` → bogfør `POST /v1/{org}/vouchers/manuel/{guid}/book`. Udbetalinger fra PSP bogføres på samme måde. | API kræver at kunden har Dinero Pro eller Total. |
| **Billy** | Ja (efter verifikation) | Daybook transactions og fakturaer har tilstanden `draft → approved`; godkendte kan ikke ændres. | Skal verificeres i sandbox, om posteringer kan oprettes direkte som `approved`, eller om det kræver et ekstra kald. |
| **Uniconta** | **Uafklaret** | OData-API med CRUD på fx `GLDailyJournalClient`. Bogføring (posting) af kassekladden er dokumenteret i .NET-API'et, ikke tydeligt i OData. | Kræver en teknisk afklaring med Uniconta. Hvis bogføring kun findes i .NET-SDK'et, er alternativerne en lille .NET-bro (fx Cloudflare Containers) eller kassekladde med automatisk bogføringsregel i Uniconta. |

Ingen af API'erne dokumenterer idempotency keys. Derfor skal vi selv sikre, at intet bogføres to gange.

### Garantier mod dobbeltbogføring

1. **Unik eksport:** `accounting_exports` har unik nøgle `(tenant_id, connection_id, source_type, source_id)`. Samme dagsopgørelse kan aldrig blive til to eksportopgaver.
2. **Deterministisk reference:** Hvert bilag får et deterministisk eksternt referencenummer/tekst (fx `SALON-{lokation}-{dato}-Z`), som skrives i økonomisystemets bilagsfelt.
3. **Tjek før skrivning ved usikkerhed:** Hvis et tidligere forsøg endte uden kendt resultat (timeout), søger adapteren først i økonomisystemet efter referencen. Findes den, registreres den som bogført, og der skrives ikke igen.
4. **To-faset status:** `pending → sending → booked | failed_retryable | failed_permanent | unknown`. Kun `pending` og `failed_retryable` må sendes. `unknown` løses af trin 3.
5. **Låsning af perioden i vores system:** Når en dag er eksporteret, kan dens salg ikke ændres (kun krediteres på en ny dag).
6. **Fejlkø med sikker genbehandling:** Fejl vises med menneskelæsbar årsag ("Konto 1010 findes ikke i e-conomic"). Efter rettelse trykker brugeren "Prøv igen", som genbruger samme eksportrække – aldrig en ny.

### Afstemning

- Natlig Workflow henter afregninger (settlements) fra hver PSP, matcher dem mod vores betalinger (pr. transaktions-reference) og bogfører afregningsbilaget (bank / gebyr / tilgodehavende).
- Afvigelser (betaling uden afregning efter X dage, afregning uden betaling) havner i afstemningsoversigten.
- Bankafstemning af selve bankkontoen sker i økonomisystemet (det er dets ansvar som registreret bogføringssystem), men vores bilag har de referencer, der gør automatisk match muligt.

### Kassesystem-specifikt

- **Kasse-session:** åbning med byttepenge, salg, udbetalinger, lukning med optælling pr. betalingsmiddel → X-rapport (løbende) og Z-rapport (lukning, fortløbende nummereret, kan ikke genudskrives som ny).
- **Elektronisk journal:** alle kassehandlinger (også annulleringer, skuffeåbninger, prisændringer, rabatter) logges append-only med fortløbende nummer pr. CVR. Se [13 – Compliance](13-compliance.md).
- **Kvittering:** opfylder krav til forenklet faktura; digital (SMS/e-mail) som standard, print via netværksprinter som option.
