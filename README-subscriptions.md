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
- Live ID jsou výchozí pouze při `STRIPE_LIVE_MODE=true`. Samostatný sandbox **selfcoach test** byl autorizován; testovací ceny a portál jsou přednastaveny pro `STRIPE_LIVE_MODE=false`. Žádné klíče v repozitáři.
- Stripe Billing vytváří fakturu za každé zaplacené období. Checkout sbírá fakturační jméno a adresu; elektronické doručování potvrzení a faktur nastav v [Billing e-maily](https://dashboard.stripe.com/settings/billing/automatic) a [Email settings](https://dashboard.stripe.com/settings/emails). Na kartě faktur lze ověřit potřebné obchodní údaje. Ve Stripe neexistují zatím žádná nová předplatná vytvořená touto integrací.

## Stripe sandbox — ověřeno 25. 12. 2026\n\n- Účet selfcoach test: `acct_1Uqcr012c32Deb09` (livemode=false).\n- Měsíční 199 Kč: `price_1Uqcre12c32Deb09lE6ADluI`.\n- Roční 1 990 Kč: `price_1Uqcrc12c32Deb09nrpeoj4r`.\n- Portál: `bpc_1UqcrH12c32Deb09cZ19K0Uz`, historie faktur, platební metody, aktualizace údajů, zrušení na konci období.\n- Reálný požadavek na vytvoření testovací Checkout Session vrátil chybu kvůli výchozím Stripe Managed Payments (merchant-of-record); přidáno `managed_payments: {enabled:false}` pro dohodnutý přímý prodej. Opakování požadavku úspěšně vytvořilo a otevřelo testovací Checkout na 199 Kč. Firestore přístup a skutečné doručování webhooků zatím nenasazeno.\n\n## Nutné před spuštěním
1. Stripe: ověřit účet obchodníka, údaje, bankovní účet a schopnost přijímat platby. Nevkládat klíče do HTML/GitHubu. Potvrdit měsíční a roční cenu (CZK, včetně nastavení případných daní), obchodní podmínky, ochranu osobních údajů, fakturaci, informace o automatickém obnovování a zrušení.
2. Firebase: projekt selfcoach-b0622 je na Blaze. Dne 25. 12. 2026 byl v konzoli vytvořen a potvrzen spend cap 200 Kč měsíčně pro Cloud Run Functions. Jde o omezení této konkrétní služby, nikoli pevný strop všech nákladů projektu; zastavení může mít zpoždění. Celkový rozpočet projektu v Google Cloud Billing dosud nebylo možné ověřit ani upravit. Ostrý frontend zůstává na https://selfcoach.github.io, odkud volá přímo ověřenou Firebase HTTP funkci s CORS výhradně pro selfcoach.github.io. Firebase Hosting se používá pouze pro izolovanou testovací stránku.
3. Pro kompletní staging Firebase doporučuje samostatný projekt. Pro omezený test plateb bez vytváření dalšího fakturovaného projektu je připravena izolovaná funkce billingSandbox, vlastní Hosting site, test-only secret names, povinný seznam ověřených testovacích e-mailů a samostatné Firestore kolekce billingSandbox a stripeSandboxCustomers. Nemění se produkční plány ani pravidla. Sandbox build je vynuceně test mode (nelze ho přepnout do live mode).
4. V testovacím sandboxu jsou již ověřené odpovídající dvě testovací opakované ceny a portál. Ostré ceny a portál už byly vytvořeny a ověřeny; jsou přednastaveny v backendu pro live mode. Nastavit webhook pro billing endpoint (plánovaná URL produkce: https://europe-west1-selfcoach-b0622.cloudfunctions.net/billing/webhook; ověřit přesnou URL po nasazení funkce). Události: checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed, customer.subscription.created, customer.subscription.updated, customer.subscription.deleted, customer.subscription.paused, customer.subscription.resumed, invoice.paid, invoice.payment_failed, invoice.voided, invoice.marked_uncollectible, charge.dispute.created, charge.refunded, radar.early_fraud_warning.created. Rizikové události ukládá server do billing/{uid}/paymentReviews; plně vrácená platba nebo spor pozastaví přístup z dotčené faktury, částečné vrácení a varování jsou označeny ke kontrole správcem. Před spuštěním ověřit správu těchto případů a postup ručního vyřešení.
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
Při deploy nastav SELFCOACH_ORIGIN (bez koncového lomítka) a STRIPE_LIVE_MODE. V live mode jsou obě ceny automaticky přednastavené. Stripe Managed Payments je záměrně vypnuté; provozovatel zůstává prodejcem. Pro autorizovaný sandbox jsou ceny a portál přednastavené podle výše uvedených testovacích ID. Pro jiný sandbox je přepiš pomocí STRIPE_MONTHLY_PRICE_ID, STRIPE_YEARLY_PRICE_ID a STRIPE_PORTAL_CONFIGURATION_ID. Live klíče a ceny pouze v produkci. Nastavit webhookový endpoint a ověřit endpoint před zpřístupněním webu. Dále deploy Hosting a pravidel koordinovaně, aby se stávající klient neposílal na neaktivní API:
```sh
firebase deploy --only hosting,firestore:rules --project <ověřený-projekt>
```
Před produkčním přepnutím uložit aktuální pravidla a zálohu dat, otestovat přihlášení Google i e-mailem, ověření e-mailu a návrat z Checkout; přidat správné autorizované domény Firebase Authentication. Nový GitHub Pages index publikovat až po nasazení a ověření platebního backendu, stávající doména zůstává zachována. Při rollbacku zároveň obnovit stará pravidla a starý frontend.
 
## Testy
```sh
node --test tests/*.test.js
node guest-audit.cjs
```
Dne 25. 12. 2026 prošlo všech 13 lokálních testů, včetně ověření HTTP tras, trialu, opakovaného Checkout a simulovaného webhooku. Lokální testy jsou s mockovaným Stripe/Firebase přístupem; neprokazují skutečné doručení webhooku nebo provedení platby. Před publikací otestovat v Stripe sandboxu úspěšnou/zamítnutou platbu, vypršení 30 dnů, zrušení/obnovení, opakovaný webhook, náhodný/verifikačně neplatný webhook, zákaz zápisu do billing, cizího plánu a expirovaného vlastního plánu, návrat z Checkout, mobil, zachování existujícího plánu. Spustit Firestore Emulator test pravidel. V produkci nespouštět žádné testovací platby.
\n
## Jednorázové testovací nasazení v existujícím projektu

Firebase Hosting site `selfcoach-b0622-stripe-test` byla vytvořena 25. 12. 2026. Dosud čeká na první release. Kód nesmí být deploynut jako produkční web. Větev subscription-web obsahuje samostatnou testovací stránku, generator a deployment script. Skript lokálně ověřen (syntaxe, explicitní Hosting target, izolovaná funkce a kolekce; **skutečné CLI nasazení dosud neprovedeno**).

Z bezpečně přihlášeného terminálu s oficiálním Firebase CLI, Node.js a Git:
```sh
git clone --branch subscription-web --single-branch https://github.com/selfcoach/selfcoach.github.io.git selfcoach-billing-test
cd selfcoach-billing-test
bash scripts/deploy-sandbox.sh
```

Skript vyžaduje ověřený e-mail Firebase testera a omezený Stripe sandbox API klíč. Vkládat pouze do zabezpečeného promptu Firebase CLI, nikdy do chatu nebo zdrojového kódu. První fáze nasadí izolovanou funkci s dočasným náhodným webhook signing secretem, který nemůže ověřit reálné Stripe webhooky. Až po ověření přesné URL nasazeného endpointu vytvořit Stripe sandbox webhook s událostmi výše, zadat jeho skutečný signing secret do Firebase CLI a znovu nasadit pouze testovací funkci. Skript nepublikuje Firestore rules ani hlavní Hosting site. Upozorňujeme, že stejný Firebase projekt znamená sdílenou fakturaci a Auth (pro test je nutné povolené ověřené přihlášení).

Sandbox API smoke test: měsíční Checkout se vykreslil se Sandbox označením a cenou 199 Kč; samostatná roční simulovaná úhrada na testovací kartu 1 990 Kč vytvořila aktivní předplatné a uhrazenou fakturu (livemode=false), zrušení na konci období a Customer Portal fungují. Přímá odpověď Stripe prošla serverovou funkcí paidEntitlement. Nejde o end-to-end ověření Firebase webhooku; ten zatím není nasazen.

## Zjednodušené ostré nasazení (zachování selfcoach.github.io)

Na přání provozovatele je připravena jednodušší cesta naostro. Testovací hosting není podmínkou pro bootstrap ostré funkce. V ostrém Stripe byly ověřeny oba aktivní tarify i portál. Reálné platby nespouštěj před funkčním podpisovým webhookem a zveřejněním obchodních a provozovatelských informací.

Z přihlášeného terminálu s oficiálním Firebase CLI, Node.js a Git (klíče zadávat výhradně do zabezpečeného Firebase CLI promptu):

```sh
git clone --branch subscription-web --single-branch https://github.com/selfcoach/selfcoach.github.io.git selfcoach-live
cd selfcoach-live
bash scripts/deploy-live.sh bootstrap
```

Bootstrap nasazuje výhradně ostrou funkci s `SELFCOACH_LIVE_CHECKOUT_ENABLED=false`, žádný Hosting ani Firestore pravidla. Používá CORS jen pro původní doménu GitHub Pages. Po potvrzení, že skutečný HTTP endpoint běží, vytvořit webhook v LIVE Stripe s událostmi z tohoto README, bezpečně nastavit reálný signing secret a:

```sh
bash scripts/deploy-live.sh enable
```

Skript vyžaduje výslovné potvrzení reálných předplatných a hotových zákaznických informací. Teprve po úspěšné kontrole backendu a webhooku publikovat `index.html` z subscription-web na main, ověřit zachování stávajících dat a přihlášení. Po zveřejnění a ověření frontendové verze:

```sh
bash scripts/deploy-live.sh rules
```

Poslední krok před aktualizací pravidel zkontroluje dostupnost a live režim funkce, že Checkout je povolený, a že veřejný HTML obsahuje marker nové verze. Vyžaduje vlastní potvrzení. Nadále zachovat možnost rollbacku původního frontendu a pravidel. Poznámka: kód algoritmu je ve veřejném statickém klientu; serverová omezení chrání účty a synchronizaci, nikoliv zdrojový kód algoritmu.
