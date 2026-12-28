# Selfcoach — webové předplatné (připravená integrace)
 
**Větev subscription-web není produkční nasazení.** Stávající GitHub Pages web a Firestore pravidla ponechat beze změny, dokud není ověřen celé platební tok.
 
## Chování
- 30 dní od prvního ověřeného přihlášení po aktivaci plateb (nové i stávající účty). Čas nastavuje server. Bez karty, bez automatického stržení peněz.
- Po skončení zkušebního období 199 Kč / měsíc nebo 1 990 Kč / rok. Předplatné založí uživatel výslovně přes Stripe Checkout. Automatické obnovování a zrušení v Stripe Customer Portal; přístup do konce zaplaceného období.
- V případě expirace plán zůstane ke čtení a exportu; úpravy jsou uzamčené, Firestore zápis zamítá server podle request.time. Nemění se existující dokumenty plans ani přihlašovací účty.
- Při selhání ověření plateb není možné upravovat účet; demo je nadále volně dostupné. Zrušení platby neotevírá předplatné; potvrzená platba a aktualizace stavu přicházejí přes Stripe webhook.
- Server chrání synchronizaci, nikoliv zdrojový kód algoritmu: původní generátor je již veřejný, zůstává v klientu. Je-li požadováno zcela serverové poskytování algoritmu, jde o další refaktor, který je nezbytné otestovat na všech variantách plánu.
 
## Stripe — již vytvořeno a ověřeno v ostrém režimu
Produkt `selfcoach-subscription`, oba opakované tarify aktivní:
- Měsíční 199 Kč: `price_1UqcMd1ddc8jlar7MSL8VJ5F`.
- Roční 1 990 Kč: `price_1UqcMl1ddc8jlar7oc2LYv2A`.
- Zákaznický portál `bpc_1UqcMP1ddc8jlar7D1dhPNVY`: výpis faktur, aktualizace platební metody a fakturačních údajů, zrušení na konci období; měnění tarifu uprostřed období vypnuto.
- Účet má povolené platby a výplaty. Uživatel potvrdil, že nyní DPH neúčtuje; Stripe Tax není zapnutý pro výběr daní. Ceny jsou nastavené jako konečné (inclusive); případné budoucí povinnosti DPH, zejména přeshraniční prodej, ověřit před skutečným spuštěním.
- Live ID jsou výchozí pouze při `STRIPE_LIVE_MODE=true`; sandbox vyžaduje samostatné testovací ceny a vlastní konfiguraci portálu. Žádné klíče v repozitáři.
- Stripe Billing vytváří fakturu za každé zaplacené období. Checkout sbírá fakturační jméno a adresu; elektronické doručování potvrzení a faktur nastav v [Billing e-maily](https://dashboard.stripe.com/settings/billing/automatic) a [Email settings](https://dashboard.stripe.com/settings/emails). Na kartě faktur lze ověřit potřebné obchodní údaje. Ve Stripe neexistují zatím žádná nová předplatná vytvořená touto integrací.

## Nutné před spuštěním
1. Stripe: ověřit účet obchodníka, údaje, bankovní účet a schopnost přijímat platby. Nevkládat klíče do HTML/GitHubu. Potvrdit měsíční a roční cenu (CZK, včetně nastavení případných daní), obchodní podmínky, ochranu osobních údajů, fakturaci, informace o automatickém obnovování a zrušení.
2. Firebase: projekt selfcoach-b0622 je na Spark. Pro Functions je nutné schválit a aktivovat Blaze. Nastavit upozornění na rozpočet v Google Cloud Billing (upozornění není pevný limit), kontrolovat využití. Frontend hostovat přes Firebase Hosting; GitHub slouží pouze jako repozitář.
3. Nejdříve testovací Stripe sandbox a samostatný testovací Firebase projekt (pouze testovací účty). Při testování změnit výchozí projekt a Firebase client config v kopii index.html, nastavit odpovídající SELFCOACH_ORIGIN a STRIPE_LIVE_MODE=false. Nikdy nezapínat testovací Stripe webhook / testovací předplatné na produkčním projektu!
4. V testovacím sandboxu vytvořit odpovídající dvě testovací opakované ceny a portál. Ostré ceny a portál už byly vytvořeny a ověřeny; jsou přednastaveny v backendu pro live mode. Nastavit webhook pro billing endpoint (URL produkce: https://selfcoach-b0622.web.app/api/billing/webhook). Události: checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed, customer.subscription.created, customer.subscription.updated, customer.subscription.deleted, customer.subscription.paused, customer.subscription.resumed, invoice.paid, invoice.payment_failed, invoice.voided, invoice.marked_uncollectible, charge.dispute.created, charge.refunded, radar.early_fraud_warning.created. Rizikové události ukládá server do billing/{uid}/paymentReviews; plně vrácená platba nebo spor pozastaví přístup z dotčené faktury, částečné vrácení a varování jsou označeny ke kontrole správcem. Před spuštěním ověřit správu těchto případů a postup ručního vyřešení.
5. Udržovat Stripe restricted API key s minimálními oprávněními a webhook signing secret pouze v Google Secret Manager pomocí Firebase CLI. Nebudou součástí repozitáře. V projektu testovat a až po potvrzeném live ověření použít production secrets. 
   
## Nasazení po schválení
V checkoutu této větve, s Firebase CLI přihlášeným k ověřenému projektu:
```sh
cd functions
npm install
npm test
cd ..
firebase functions:secrets:set STRIPE_SECRET_KEY --project <ověřený-projekt>
firebase functions:secrets:set STRIPE_WEBHOOK_SECRET --project <ověřený-projekt>
firebase deploy --only functions:billing --project <ověřený-projekt>
```
Při deploy nastav SELFCOACH_ORIGIN (bez koncového lomítka) a STRIPE_LIVE_MODE. V live mode jsou obě ceny automaticky přednastavené. Pro sandbox nastav STRIPE_MONTHLY_PRICE_ID a STRIPE_YEARLY_PRICE_ID výslovně na testovací ID. Live klíče a ceny pouze v produkci. Nastavit webhookový endpoint a ověřit endpoint před zpřístupněním webu. Dále deploy Hosting a pravidel koordinovaně, aby se stávající klient neposílal na neaktivní API:
```sh
firebase deploy --only hosting,firestore:rules --project <ověřený-projekt>
```
Před produkčním přepnutím uložit aktuální pravidla a zálohu dat, otestovat přihlášení Google i e-mailem, ověření e-mailu a návrat z Checkout; přidat správné autorizované domény Firebase Authentication. Přesměrovat starý GitHub Pages web na kanonický Firebase Hosting až po kontrole funkčního nasazení. Při rollbacku zároveň obnovit stará pravidla a starý frontend.
 
## Testy
```sh
node --test tests/entitlements.test.js
node guest-audit.cjs
```
Lokální testy jsou s mockovaným Stripe/Firebase přístupem; neprokazují skutečné doručení webhooku nebo provedení platby. Před publikací otestovat v Stripe sandboxu úspěšnou/zamítnutou platbu, vypršení 30 dnů, zrušení/obnovení, opakovaný webhook, náhodný/verifikačně neplatný webhook, zákaz zápisu do billing, cizího plánu a expirovaného vlastního plánu, návrat z Checkout, mobil, zachování existujícího plánu. Spustit Firestore Emulator test pravidel. V produkci nespouštět žádné testovací platby.

### Odstoupení a oddělení fakturačních zemí
- Online tlačítko pro ověřené účty přijímá oznámení nezávisle na dostupnosti plánu. Server ukládá přesný text a čas přijetí v neveřejné kolekci `withdrawalRequests`. Opakované odeslání stejného identifikátoru nezakládá nové oznámení. Provozovatel musí vyřídit žádosti; formulář sám nevrací peníze ani neruší Stripe předplatné.
- Jednorázově nastavte Gmail pomocí `bash scripts/setup-withdrawal-mail.sh` v autorizovaném Cloud Shell. Potřebujete heslo aplikace účtu vlastikdesign@gmail.com (dvoufázové ověření). Nikdy nevkládejte heslo do chatu, repozitáře ani GitHub Actions. Cloud Functions čte tajemství za běhu; při neúspěšném doručení zůstává žádost uložená, uživatel má stažitelné potvrzení a může odeslání opakovat. Zkontrolujte skutečné doručení a evidujte žádosti v konzoli Firestore.
- Fakturační země se vybírá před přechodem na Stripe. Česká republika používá dosavadní přímý Checkout. Jiná země používá Managed Payments pouze po prověření skutečné aktivace a způsobilosti v produkčním Stripe a otestování nové cesty; do té doby zůstává zakázaná. Nikdy se nepoužije přímá platba jako záložní cesta pro deklarované zahraniční zákazníky. Checkout sám nedovoluje vynutit seznam fakturačních zemí. Nesoulad fakturační adresy u nově směrované zaplacené faktury se zaznamená do paymentReviews a vyžaduje řešení provozovatelem, bez automatického stržení další platby či vrácení peněz. Před povolením zahraničního prodeje je nutno dořešit kontrolu nesouladu před platbou a aktualizovat podmínky, informování o prodejci a fakturaci.

### Optional Meta advertising attribution (production)
Dataset ID: 2660121084810936. No Meta browser SDK or advanced matching. Attribution only for consented Meta clicks; no plan, activity, health, email, UID or payment instrument data sent. Registration and actual trial start happen after verified sign-in; Purchase only on a reconciled, positive first subscription invoice, not a renewal or free trial. First-party records are deduplicated and are private Firestore collections. Configure both TTL policies before campaigns and keep the Meta token in Secret Manager, never in the repository or browser:

```bash
gcloud firestore fields ttls update expiresAt --collection-group=marketingEvents --enable-ttl --project=selfcoach-b0622
gcloud firestore fields ttls update expiresAt --collection-group=marketingAttribution --enable-ttl --project=selfcoach-b0622
firebase functions:secrets:set SELFCOACH_META_CAPI_TOKEN --project selfcoach-b0622
gcloud secrets add-iam-policy-binding SELFCOACH_META_CAPI_TOKEN --member='serviceAccount:526911539482-compute@developer.gserviceaccount.com' --role='roles/secretmanager.secretAccessor' --project=selfcoach-b0622
```

Paste the Conversions API access token generated in the approved Meta Events Manager dataset settings directly at the hidden Firebase prompt. Wait five minutes for caching and IAM propagation. Until the token works Meta receives no server events; first-party consented events may be recorded. Verify in Events Manager before optimizing ads, and do not simulate production payments. Example Meta ad URL parameters: `utm_source={{site_source_name}}&utm_medium=paid_social&utm_campaign={{campaign.id}}&utm_term={{adset.id}}&utm_content={{ad.id}}&lang=cs` (use lang=en for English campaigns). Actual Meta click IDs are required for server delivery; first-party attribution can still record valid campaign parameters without a click ID. No payment or tax routing changes.
