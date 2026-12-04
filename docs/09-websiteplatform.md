# 09 – Websiteplatform og webshop

## Mål

Hver salon får en professionel, hurtig og mobile-first hjemmeside uden WordPress eller webhotel, hvor ydelser, priser, medarbejdere, åbningstider, lokationer og booking kommer direkte fra systemet. Indhold vedligeholdes ét sted.

## Arkitektur

- `apps/sites` er én Astro-applikation, der kører SSR på Workers og serverer **alle** saloners sider.
- Request → hostname → KV (`hostname → site_id, tenant_id`) → hent site-konfiguration og sideindhold → render med valgt skabelon → cache.
- **Caching:** renderet HTML caches i Cloudflares cache med tags (`site:{id}`, `services:{tenant}`). Når salonen ændrer en pris eller udgiver en side, purges relevante tags. Ledige tider hentes altid live fra API'et (klient-ø).
- **Indholdsmodel:** en side er en ordnet liste af **sektioner** (`hero`, `services`, `team`, `opening_hours`, `gallery`, `reviews`, `text`, `cta_booking`, `blog_list`, `map`, `faq`, `products`). Hver sektionstype har et Zod-skema, en editor-formular og en render-komponent pr. skabelon. Dynamiske sektioner (ydelser, team, åbningstider) har ingen kopi af data – de refererer til systemets data.
- **Skabeloner** er kuraterede designs (typografi, farver, layout pr. sektionstype). Salonen vælger skabelon, farver inden for et harmonisk palet-system, logo og billeder. Det sikrer et eksklusivt udtryk uanset brugerens designevner.
- **Editor** i admin: forhåndsvisning side om side, træk sektioner op/ned, kladde og udgiv, versionshistorik og fortryd.
- **SEO:** titel/beskrivelse pr. side, Open Graph, `sitemap.xml`, `robots.txt`, kanoniske URL'er, strukturerede data (`HairSalon`/`LocalBusiness`, `Service`, `Offer`, `Review`), hurtige Core Web Vitals (statisk HTML, billeder via Images).
- **Blog** og **anmeldelser** (indsamlet automatisk efter besøg via SMS/e-mail, moderation, visning på siden med strukturerede data).
- **Cookie-samtykke:** ingen tredjeparts-trackere som standard; hvis salonen tilføjer analytics/pixel, vises samtykkebanner.

## Domæner

1. **Automatisk subdomæne:** `{slug}.{platformdomæne}` (wildcard-DNS og -certifikat).
2. **Eget domæne via Cloudflare for SaaS:**
   - Salonen indtaster domæne i admin. API'et opretter et *custom hostname* via Cloudflare API.
   - Salonen får en DNS-vejledning (CNAME til vores fallback-origin). Status opdateres automatisk via polling/Workflow, og TLS-certifikat udstedes automatisk.
   - **Apex-domæne** (`salon.dk`): Cloudflare for SaaS understøtter kun apex-proxying på Enterprise. Løsning: `www.salon.dk` er det primære hostname, og vi guider salonen til at lave redirect fra `salon.dk` hos deres DNS-udbyder (eller bruge en udbyder med CNAME-flattening). Det skal være en del af onboarding-guiden med vejledninger til de mest brugte danske udbydere (fx One.com, Simply, GoDaddy).
   - Pris: 100 hostnames inkluderet, derefter $0,10/md. pr. hostname.
3. **E-mail på eget domæne** er ikke en del af platformen; vi sender transaktionelle mails fra salonens domæne, hvis de verificerer SPF/DKIM, ellers fra vores domæne med salonens navn.

## Onlinebooking

- Indbygget i hjemmesiden og som selvstændig side (`/book`) samt et **indlejrbart widget** (script/iframe) til saloner, der beholder en eksisterende hjemmeside.
- Mobile-first flow: ydelse → (medarbejder) → tid → oplysninger → (betaling) → bekræftelse, maks. 4 skærme. Bekræftelse via SMS/e-mail, kalenderfil, link til ombooking/afbud.
- Deep links fra Google (Reserve with Google er en mulig senere integration).

## Webshop

- Samme produktkartotek, lager pr. lokation, betalingsmodul og bogføring som kassen. En webshop-ordre bliver til et `sale` med kanal `web` og leveringsmåde (afhentning i salon / forsendelse).
- Lagerreservation ved checkout (kort hold), endelig lagerbevægelse ved betaling.
- Fragt: faste satser i første version; fragtintegrationer (fx Shipmondo) senere.
- Forbrugerkrav: handelsbetingelser, 14 dages fortrydelsesret, tydelige priser inkl. moms og fragt, ordrebekræftelse. Leveres som skabeloner salonen udfylder.
- Gavekort kan sælges online (digitalt leveret).
