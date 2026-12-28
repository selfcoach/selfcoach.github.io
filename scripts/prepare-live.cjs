'use strict';
// Build the production release without putting customer data or secrets in the bundle.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),[out,mode]=process.argv.slice(2);
if(!out||!['bootstrap','hosting','enable','rules','hosting-update','access-update'].includes(mode))throw Error('Use bootstrap, hosting, enable, rules, hosting-update or access-update.');
const dir=path.resolve(out);
const origin='https://selfcoach-b0622.web.app';
const publicOrigin='https://selfcoachendurance.eu';
if(fs.existsSync(path.join(dir,'firebase.json')))throw Error('Use a fresh output directory.');
fs.mkdirSync(path.join(dir,'functions'),{recursive:true});
function replaceOne(s,from,to){if(!s.includes(from)||s.indexOf(from)!==s.lastIndexOf(from))throw Error('Unexpected source; review before launch: '+from);return s.replace(from,to);}
let code=fs.readFileSync(path.join(root,'functions','index.js'),'utf8');
code=replaceOne(code,"const LIVE=defineBoolean('STRIPE_LIVE_MODE',{default:false});",'const LIVE=Object.freeze({value:()=>true});');
code=replaceOne(code,"cors:['https://selfcoach.github.io']","cors:['https://selfcoach-b0622.web.app','https://selfcoachendurance.eu']");
// The authenticated account must explicitly accept the published terms before a paid checkout.
code=replaceOne(code,"const tier=req.body?.tier, ids=priceIds();","if(req.body?.acceptedTerms!=='2026-12-28-v5')throw new HttpError(400,'Před pokračováním potvrď obchodní podmínky.');\n  const tier=req.body?.tier, ids=priceIds();");
code=code.replaceAll("metadata:{firebaseUid:uid,tier,billingRoute,billingCountry:country,billingState,priceId:price.id}","metadata:{firebaseUid:uid,tier,billingRoute,billingCountry:country,billingState,priceId:price.id,termsVersion:'2026-12-28-v5'}");
code=code.replaceAll("metadata:{firebaseUid:uid,tier,billingRoute,billingCountry:country,billingState}","metadata:{firebaseUid:uid,tier,billingRoute,billingCountry:country,billingState,termsVersion:'2026-12-28-v5'}");

fs.writeFileSync(path.join(dir,'functions','index.js'),code);
for(const f of ['entitlements.js','country-policy.js','country-policy.json','marketing.js'])fs.copyFileSync(path.join(root,'functions',f),path.join(dir,'functions',f));
const policy=require('../functions/country-policy').policy;
const pkg=JSON.parse(fs.readFileSync(path.join(root,'functions','package.json'),'utf8'));delete pkg.scripts;
fs.writeFileSync(path.join(dir,'functions','package.json'),JSON.stringify(pkg,null,2)+'\n');
fs.writeFileSync(path.join(dir,'functions','.env.selfcoach-b0622'),[
 'SELFCOACH_ORIGIN='+origin,
 'SELFCOACH_LIVE_CHECKOUT_ENABLED='+(['enable','hosting-update','access-update'].includes(mode)?'true':'false'),
 'STRIPE_MONTHLY_PRICE_ID=price_1UrkWk1ddc8jlar7kKGMTYHG',
 'STRIPE_YEARLY_PRICE_ID=price_1UrkWn1ddc8jlar7zfkcGETJ',
 'STRIPE_PORTAL_CONFIGURATION_ID=bpc_1UqcMP1ddc8jlar7D1dhPNVY',
 'SELFCOACH_MANAGED_PAYMENTS_READY='+String(policy.managedPaymentsApproved),
 'SELFCOACH_SANDBOX_TESTERS=disabled',''
].join('\n'),{mode:0o600});
fs.copyFileSync(path.join(root,'firestore.rules'),path.join(dir,'firestore.rules'));
const cfg={functions:{source:'functions',runtime:'nodejs22',codebase:'selfcoach-live'},firestore:{rules:'firestore.rules'}};
const hc=JSON.parse(fs.readFileSync(path.join(root,'firebase.json'),'utf8')).hosting;
if(hc.rewrites?.[0]?.function?.functionId!=='billing')throw Error('Hosting API rewrite mismatch');
delete hc.predeploy;
hc.site='selfcoach-b0622';
hc.headers.unshift({source:'/sync.html',headers:[{key:'Cache-Control',value:'no-cache'}]});
cfg.hosting=hc;
fs.mkdirSync(path.join(dir,'public'),{recursive:true});
const translations=fs.readFileSync(path.join(root,'i18n.js'));
const translationAsset='i18n-'+crypto.createHash('sha256').update(translations).digest('hex').slice(0,16)+'.js';
const versionTranslations=s=>replaceOne(s,'src="./i18n.js"','src="./'+translationAsset+'"');
let html=versionTranslations(fs.readFileSync(path.join(root,'index.html'),'utf8'));
html=html.replaceAll('https://selfcoach.github.io/',publicOrigin+'/').replaceAll('>selfcoach.github.io<','>selfcoachendurance.eu<');
html=replaceOne(html,"const billingBase=location.origin==='https://selfcoach.github.io'?SELFCOACH_LIVE_BILLING_V1:'/api/billing';","const billingBase='/api/billing';");
html=replaceOne(html,'<head>','<head>\n<script>if(location.hostname==="selfcoach-b0622.firebaseapp.com"&&location.pathname==="/"){location.replace("https://selfcoach-b0622.web.app"+location.pathname+location.search+location.hash);}</script>');
// A legal page is supplied after the owner confirms the actual public merchant identity.
const legalPath=path.join(root,'legal.html');
if(fs.existsSync(legalPath)){
 const legal=fs.readFileSync(legalPath,'utf8').replaceAll(origin+'/',publicOrigin+'/').replaceAll('>selfcoach-b0622.web.app<','>selfcoachendurance.eu<');
 if(!legal.includes('SELFCOACH_PUBLIC_TERMS_V1')||!legal.includes('SELFCOACH_TERMS_PAID_PLAN_V2')||/__(MERCHANT_[A-Z_]+|SUPPORT_PHONE)__/.test(legal)||/\[DOPLNIT[^\]]*\]/i.test(legal))throw Error('Incomplete merchant terms; do not activate.');
 // Keep the approved imported-data policy exclusively on the legal page.
 const importedPolicy=legal.match(/<section id="importovana-data"[^>]*>[\s\S]*?<\/section>/)?.[0];
 if(!importedPolicy)throw Error('Missing canonical imported-data policy.');
 const sync=fs.readFileSync(path.join(root,'sync.template.html'),'utf8');
 if(sync.includes('id="importovana-data"')||!sync.includes('href="/legal.html#importovana-data"'))throw Error('Sync page must link to the canonical legal policy, not reproduce it.');
 fs.writeFileSync(path.join(dir,'public','sync.html'),versionTranslations(sync));
 const linkedLegal=replaceOne(legal,'<h2 id="importovana-data-title">Podmínky zpracování importovaných dat (další aplikace)</h2>','<h2 id="importovana-data-title">Podmínky zpracování importovaných dat (další aplikace)</h2><p><a href="/sync.html">Synchronizace s dalšími aplikacemi</a></p>');
 fs.writeFileSync(path.join(dir,'public','legal.html'),versionTranslations(linkedLegal));
 html=replaceOne(html,'<footer class="border-t border-white/10 py-6 text-center text-xs text-doksy-muted">','<footer class="border-t border-white/10 py-6 text-center text-xs text-doksy-muted"><p class="mb-3 text-sm"><a class="font-semibold text-white underline hover:text-doksy-red" href="/sync.html">Synchronizace s dalšími aplikacemi</a></p><nav aria-label="Právní informace" class="mb-3 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 px-4 text-sm text-doksy-secondary"><a class="underline hover:text-white" href="/legal.html#podminky">Obchodní podmínky</a><a class="underline hover:text-white" href="/legal.html#platby">Platby a předplatné</a><a class="underline hover:text-white" href="/legal.html#odstoupeni">Odstoupení a reklamace</a><a class="underline hover:text-white" href="/legal.html#soukromi">Soukromí</a><a class="underline hover:text-white" href="/legal.html#cookies">Cookies</a><a class="underline hover:text-white" href="/legal.html#provozovatel">Kontakt</a></nav>');
 html=replaceOne(html,'#header-actions[data-expanded="true"]>*{','#header-actions #sync-nav{display:flex;grid-column:1/-1;align-items:center;justify-content:center;text-align:center;min-height:44px;gap:8px;padding:8px 6px}\n      #header-actions[data-expanded="true"]>*{');
 html=replaceOne(html,'<a id="validator-nav"','<a id="sync-nav" href="/sync.html" class="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-doksy-panel px-3 py-1.5 text-xs font-semibold text-white transition hover:border-doksy-red/60">Synchronizace<span class="rounded bg-amber-400/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">Připravujeme</span></a><a id="validator-nav"');
 html=replaceOne(html,'My pohlídáme týdenní objem a rozložení tréninků.</p>','My pohlídáme týdenní objem a rozložení tréninků.</p><div class="guest-sync-note mt-5 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-doksy-secondary"><span class="font-bold text-amber-200">Připravujeme</span><span>Propojení s Garmin Connect a Stravou.</span><a class="font-semibold text-white underline underline-offset-4" href="/sync.html">Více o synchronizaci</a></div>');
 html=replaceOne(html,'<a id="validator-nav"','<a id="legal-nav" href="/legal.html" class="rounded-lg border border-white/15 bg-doksy-panel px-3 py-1.5 text-xs font-semibold text-doksy-secondary transition hover:border-doksy-red/60 hover:text-white">Právní informace</a><a id="validator-nav"');
 html=replaceOne(html,'Platba se provádí bezpečně přes Stripe.','<a class="underline" href="/legal.html">Obchodní podmínky</a> · Platba se provádí bezpečně přes Stripe.');
 html=replaceOne(html,'<p id="billing-payment-note" hidden class="w-full text-xs text-doksy-secondary">','<p id="billing-payment-note" hidden class="w-full text-xs text-doksy-secondary"><label class="flex items-start gap-2 mb-2 text-sm"><input id="billing-accept-terms" type="checkbox" class="mt-1 h-4 w-4"><span>Souhlasím s <a class="underline" href="/legal.html" target="_blank" rel="noopener">obchodními podmínkami</a> a pravidelným obnovováním zvoleného tarifu.</span></label>');
 html=replaceOne(html,"if(billingBusy||!user?.emailVerified)return;","if(billingBusy||!user?.emailVerified)return;\n if(tier!=='portal'&&!el('billing-accept-terms').checked){billingError='Před pokračováním potvrď obchodní podmínky.';renderBilling();return;}");
 html=replaceOne(html,"tier==='portal'?{}:{tier,billingCountry:el('billing-country').value,billingState:el('billing-us-state').value}","tier==='portal'?{}:{tier,billingCountry:el('billing-country').value,billingState:el('billing-us-state').value,acceptedTerms:'2026-12-28-v5'}");
 html=replaceOne(html,"const token=++epoch;el('billing-country').value='';","const token=++epoch;el('billing-accept-terms').checked=false;el('billing-country').value='';");
 html=replaceOne(html,'<button id="guest-login"','<p class="text-xs text-doksy-secondary"><a class="underline" href="/legal.html#soukromi">Informace o ochraně soukromí</a> · <a class="underline" href="/legal.html#platby">Podmínky zkušební doby</a></p><button id="guest-login"');

}else if(['hosting','enable','rules','hosting-update','access-update'].includes(mode))throw Error('Before public hosting/activation, add approved legal.html with actual seller identity, consumer terms and privacy information.');
fs.writeFileSync(path.join(dir,'public','index.html'),html);
fs.writeFileSync(path.join(dir,'public','i18n.js'),translations);
fs.writeFileSync(path.join(dir,'public',translationAsset),translations);
if(mode==='hosting-update'){delete cfg.functions;delete cfg.firestore;fs.rmSync(path.join(dir,'functions'),{recursive:true,force:true});fs.rmSync(path.join(dir,'firestore.rules'),{force:true});}
fs.writeFileSync(path.join(dir,'firebase.json'),JSON.stringify(cfg,null,2)+'\n');
fs.writeFileSync(path.join(dir,'.firebaserc'),JSON.stringify({projects:{default:'selfcoach-b0622'}},null,2)+'\n');
console.log('Prepared production Firebase release: '+mode+'; canonical origin '+origin);
