'use strict';
const {onRequest}=require('firebase-functions/v2/https');
const {defineSecret,defineString,defineBoolean}=require('firebase-functions/params');
const {initializeApp,applicationDefault}=require('firebase-admin/app');
const {getAuth}=require('firebase-admin/auth');
const {getFirestore,Timestamp,FieldValue}=require('firebase-admin/firestore');
const {randomUUID}=require('node:crypto');
const Stripe=require('stripe');
const {TRIAL_MS,priceKey,millis,entitlement,validPrice,paidEntitlement}=require('./entitlements');
const ad=require('./marketing');
const {policy,validCountry,normalizeUSState,groupFor,modeFor,routeFor,currencyFor,decision,billingMismatch,scanStripe}=require('./country-policy');
const {loadFxRates}=require('./fx-rates');
const fixedCatalog=require('./fixed-catalog.json');
initializeApp();
const db=getFirestore(), auth=getAuth();
// Optional, least-privilege Meta token in Secret Manager. Missing token never interrupts billing.
// This secret is intentionally NOT mounted as a required deployment parameter.
let adTokenCache={value:null,until:0,reason:'token-unavailable'},adTokenLoading;
async function loadMetaToken(){
 if(adTokenCache.until>Date.now())return adTokenCache.value;
 if(adTokenLoading)return adTokenLoading;
 adTokenLoading=(async()=>{
  let value=null,reason='token-unavailable';
  try{
   const token=await applicationDefault().getAccessToken();
   const r=await fetch('https://secretmanager.googleapis.com/v1/projects/selfcoach-b0622/secrets/SELFCOACH_META_CAPI_TOKEN/versions/latest:access',{headers:{Authorization:'Bearer '+token.access_token},signal:AbortSignal.timeout(2500)});
   if(r.ok){const candidate=Buffer.from((await r.json()).payload.data,'base64').toString('utf8').trim();if(candidate&&candidate.length<=4096){value=candidate;reason=null;}else reason='token-invalid';}
   else{reason='token-http-'+r.status;console.warn('Meta token access HTTP '+r.status);}
  }catch{reason='token-request-failed';console.warn('Meta token access failed');}
  adTokenCache={value,reason,until:Date.now()+5*60000};return value;
 })();
 try{return await adTokenLoading;}finally{adTokenLoading=null;}
}
const adService=ad.service({db,timestamp:ms=>Timestamp.fromMillis(ms),loadToken:loadMetaToken,tokenFailure:()=>adTokenCache.reason,log:msg=>console.warn(msg)});
// Bounded anonymous click reporting. No anonymous registration/purchase endpoint.
let visitBucket=0,visitCount=0;
function allowVisit(){const bucket=Math.floor(Date.now()/60000);if(bucket!==visitBucket){visitBucket=bucket;visitCount=0;}return ++visitCount<=120;}
async function marketingVisit(req){
 if(!LIVE.value()||req.get('Origin')!==ad.ORIGIN||(req.get('Sec-Fetch-Site')&&req.get('Sec-Fetch-Site')!=='same-origin')||req.rawBody?.length>2048)return {delivery:'not-eligible'};
 if(!allowVisit())return {delivery:'pending',retryAfter:Date.now()+60000};
 const c=ad.choice(req.body?.marketing);if(!c?.allowed||!c.attribution)return {delivery:'not-eligible'};
 const at=c.attribution.clickedAt;
 // A click can be reported only for a recent visit; historical registrations need no fake PageView.
 if(Date.now()-at>24*3600000)return {delivery:'not-eligible'};
 const e=ad.acquisitionEvent('PageView',c.attribution.visitId,at,c.attribution,req.get('User-Agent'));
 return await adService.record(e);
}
// Keep short-lived marketing attribution separate from billing records so it can expire
// without deleting the user's subscription/trial. No client access to these collections.
const marketingRef=uid=>db.collection('marketingAttribution').doc(ad.accountKey(uid));
const googleRef=uid=>db.collection('marketingAttribution').doc(ad.accountKey('google:'+uid));
async function currentGoogle(uid,input){
 const ref=googleRef(uid);
 return db.runTransaction(async tx=>{
  const m=(await tx.get(ref)).data();
  if(!m||ad.googleRevoked(m,input)){
   if(m)tx.update(ref,{allowed:false,attribution:null,purchase:null,expiresAt:ts(Date.now())});
   tx.update(billingRef(uid),{googleMarketingAttributed:false});return [];
  }
  return ad.googleEvents(m,input,uid);
 });
}
async function currentMarketing(uid,input,ua){
 const ref=marketingRef(uid);
 return db.runTransaction(async tx=>{
  const old=(await tx.get(ref)).data();
  if(!old){tx.update(billingRef(uid),{marketingAttributed:false});return null;}
  const next=ad.updateMarketing(old,input,ua);
  if(!ad.allowed(next)){
   tx.update(ref,{allowed:false,attribution:null,userAgent:'',purchase:null,expiresAt:ts(Date.now())});
   tx.update(billingRef(uid),{marketingAttributed:false});return null;
  }
  if(next!==old)tx.update(ref,{userAgent:next.userAgent});
  return next;
 });
}
async function recordAccountAds(uid,m,force=false){
 if(!LIVE.value()||!ad.allowed(m)||(!force&&m.checkedAt>Date.now()-5*60000))return;
 const ref=marketingRef(uid);
 const canSend=async()=>ad.allowed((await ref.get()).data());
 const events=[];
 if(m.firstTrialAt&&Date.now()-m.firstTrialAt<=7*86400000)
  for(const name of ['CompleteRegistration','StartTrial'])events.push(ad.acquisitionEvent(name,uid,m.firstTrialAt,m.attribution,m.userAgent));
 if(m.purchase&&Date.now()-m.purchase.at<=7*86400000)
  events.push(ad.acquisitionEvent('Purchase',uid,m.purchase.at,m.attribution,m.userAgent,m.purchase));
 const outcomes=Object.fromEntries(await Promise.all(events.filter(Boolean).map(async e=>[e.name,await adService.record(e,canSend)])));
 await db.runTransaction(async tx=>{const d=(await tx.get(ref)).data();if(ad.allowed(d))tx.update(ref,{checkedAt:Date.now()});});
 return outcomes;
}
async function recordPaidAd(uid,customer,invoice,subs){
 if(!LIVE.value()||!ad.validPaidInvoice(invoice,subs,uid,customer,priceIds(),validPrice))return;
 const data=(await billingRef(uid).get()).data();
 if(!(data?.marketingAttributed||data?.googleMarketingAttributed)||!entitlement(data).active||entitlement(data).kind!=='paid')return;
 const holds=await billingRef(uid).collection('paymentReviews').where('hold','==',true).get();
 if(holds.docs.some(d=>d.data().invoiceId===invoice.id))return;
 const ref=marketingRef(uid),at=Number(invoice.status_transitions?.paid_at)*1000;
 if(data.googleMarketingAttributed){
  const gr=googleRef(uid);
  await db.runTransaction(async tx=>{
   const d=(await tx.get(gr)).data();
   if(ad.googleAllowed(d)&&!d.purchase&&Number.isFinite(at)&&at>=d.firstTrialAt&&at<=Date.now()+60000)
    tx.update(gr,{purchase:{at:Math.min(at,Date.now()),amountMinor:invoice.amount_paid,currency:invoice.currency}});
  });
 }
 if(!data.marketingAttributed)return;
 const m=await db.runTransaction(async tx=>{
  const d=(await tx.get(ref)).data();
  if(!ad.allowed(d)||!Number.isFinite(at)||at<d.firstTrialAt||at>Date.now()+60000)return null;
  if(d.purchase)return d;
  const purchase={at:Math.min(at,Date.now()),amountMinor:invoice.amount_paid,currency:invoice.currency};
  tx.update(ref,{purchase,checkedAt:0});return {...d,purchase,checkedAt:0};
 });
 if(m){
  // A signed Stripe webhook is a durable retry trigger for the first paid conversion.
  // Bypass the account-view throttle, but keep the per-event lease, cooldown and stable ID.
  const outcomes=await recordAccountAds(uid,m,true);
  if(outcomes?.Purchase?.delivery==='pending')throw new Error('Advertising purchase delivery pending');
 }
}

const KEY=defineSecret('STRIPE_SECRET_KEY'), WEBHOOK=defineSecret('STRIPE_WEBHOOK_SECRET');
const MONTH=defineString('STRIPE_MONTHLY_PRICE_ID',{default:''}), YEAR=defineString('STRIPE_YEARLY_PRICE_ID',{default:''});
// Public Stripe catalog identifiers, not credentials. Keep live and sandbox catalogs isolated.
const LIVE_CATALOG=Object.freeze({monthly:'price_1UrkWk1ddc8jlar7kKGMTYHG',yearly:'price_1UrkWn1ddc8jlar7zfkcGETJ',portal:'bpc_1UqcMP1ddc8jlar7D1dhPNVY'});
const TEST_CATALOG=Object.freeze({monthly:'price_1UrkX612c32Deb09Wde8spcp',yearly:'price_1UrkXA12c32Deb09TCdInMgM',portal:'bpc_1UqcrH12c32Deb09cZ19K0Uz'});
// Preserve already agreed recurring prices; new Checkout may use only the current catalog.
const LEGACY_LIVE=Object.freeze({'price_1UqcMd1ddc8jlar7MSL8VJ5F':{tier:'monthly',amount:19900,interval:'month'},'price_1UqcMl1ddc8jlar7oc2LYv2A':{tier:'yearly',amount:199000,interval:'year'}});
const LEGACY_TEST=Object.freeze({'price_1Uqcre12c32Deb09lE6ADluI':{tier:'monthly',amount:19900,interval:'month'},'price_1Uqcrc12c32Deb09nrpeoj4r':{tier:'yearly',amount:199000,interval:'year'}});
const PORTAL=defineString('STRIPE_PORTAL_CONFIGURATION_ID',{default:''});
const ORIGIN=defineString('SELFCOACH_ORIGIN',{default:'https://selfcoach-b0622.web.app'});
const LIVE=defineBoolean('STRIPE_LIVE_MODE',{default:false});
const TESTERS=defineString('SELFCOACH_SANDBOX_TESTERS',{default:''});
const CHECKOUT_READY=defineBoolean('SELFCOACH_LIVE_CHECKOUT_ENABLED',{default:false});
const checkoutEnabled=()=>!LIVE.value()||CHECKOUT_READY.value();
// Explicit opt-in only after production Managed Payments approval and end-to-end verification.
const MANAGED_READY=defineBoolean('SELFCOACH_MANAGED_PAYMENTS_READY',{default:false});
const managedReady=()=>MANAGED_READY.value()===true;
const activePolicy=()=>LIVE.value()?policy:{...policy,foreignDirectReviewed:true};
const SUPPORT='vlastikdesign@gmail.com';
const taxStatusRef=()=>db.collection(LIVE.value()?'billingTaxMonitoring':'billingTaxMonitoringSandbox').doc('current');
async function lockForeignGuard(){
 const ref=db.collection(LIVE.value()?'billingTaxMonitoring':'billingTaxMonitoringSandbox').doc('checkoutLock'),owner=randomUUID();
 await db.runTransaction(async tx=>{
  const d=(await tx.get(ref)).data();
  if(millis(d?.until)>Date.now())throw new HttpError(409,'Ověřuje se zahraniční platba. Zkus to za chvíli.');
  tx.set(ref,{owner,until:ts(Date.now()+95000)});
 });
 return async()=>db.runTransaction(async tx=>{
  const d=(await tx.get(ref)).data();if(d?.owner===owner)tx.set(ref,{owner:null,until:ts(0)});
 });
}
async function inspectTaxGuard(stripe,tier,state=null){
 const p=activePolicy();
 try{
  const enabled=fixedCurrenciesEnabled(),now=Date.now();
  const fx=enabled?await loadFxRates(now):null;
  const totals=await scanStripe(stripe,p,now,fx);
  const eu=decision(totals,'eu',tier,p,null,enabled?'eur':'czk',fx),usStates=Object.fromEntries(Object.keys(p.usStates).map(code=>[code,decision(totals,'us',tier,p,code,enabled?'usd':'czk',fx)])),us=state?usStates[state]:null;
  const fxStatus=enabled?{source:fx?.source||null,asOf:fx?.asOf?ts(fx.asOf):null,forecastBuffer:0.1}:null;
  await taxStatusRef().set({computedAt:ts(Date.now()),totals,eu,usStates,policyVersion:p.version,fxStatus,scanComplete:totals.uncertain.length===0&&(!enabled||Number.isSafeInteger(fx?.toCzk(100,'eur')))},{merge:true});
  if(!eu.allow||eu.status==='warning'||Object.values(usStates).some(x=>!x.allow||x.status==='warning'))console.warn('Direct foreign checkout tax safety margin requires review');
  return {eu,us};
 }catch(e){
  console.warn('Tax safety scan failed',e?.type||e?.code||e?.name||'Error');
  try{await taxStatusRef().set({computedAt:ts(Date.now()),scanComplete:false,eu:{allow:false,reason:'scan-failed'},usStates:{}},{merge:true});}catch{}
  return {eu:{allow:false,reason:'scan-failed'},us:{allow:false,reason:'scan-failed'}};
 }
}

async function sendWithdrawalMail(receipt){
 if(!LIVE.value())return true; // Sandbox never emails real addresses.
 const token=await applicationDefault().getAccessToken();
 const secret=await fetch('https://secretmanager.googleapis.com/v1/projects/selfcoach-b0622/secrets/SELFCOACH_GMAIL_APP_PASSWORD/versions/latest:access',{headers:{Authorization:'Bearer '+token.access_token},signal:AbortSignal.timeout(10000)});
 if(!secret.ok)throw Error('Mail secret unavailable');
 const pass=Buffer.from((await secret.json()).payload.data,'base64').toString('utf8').replace(/\s/g,'');
 if(!pass)throw Error('Mail secret empty');
 const transport=require('nodemailer').createTransport({host:'smtp.gmail.com',port:465,secure:true,auth:{user:SUPPORT,pass},connectionTimeout:15000,greetingTimeout:10000,socketTimeout:20000});
 const info=await transport.sendMail({from:{name:'Selfcoach',address:SUPPORT},to:receipt.email,bcc:SUPPORT,replyTo:SUPPORT,subject:(receipt.language==='en'?'Selfcoach – withdrawal acknowledgement ':'Selfcoach – potvrzení přijetí odstoupení ')+receipt.reference,text:receipt.text});
 if(!info.accepted?.some(address=>String(address).toLowerCase()===receipt.email.toLowerCase()))throw Error('Recipient not accepted');
 return true;
}
async function withdrawal(token,body){
 const field=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=max?v.trim():null;
 const name=field(body?.name,200),contract=field(body?.contract,500),id=body?.requestId,email=token.email;
 if(!name||!contract||typeof id!=='string'||!/^[a-f0-9-]{36}$/i.test(id)||body?.confirm!==true||typeof email!=='string'||!email.includes('@'))throw new HttpError(400,'Vyplň jméno, identifikaci smlouvy a potvrď odstoupení.');
 const ref=db.collection(LIVE.value()?'withdrawalRequests':'withdrawalRequestsSandbox').doc(token.uid+'_'+id);
 // Store the actual notice first. Same requestId is idempotent and safe to retry.
 const result=await db.runTransaction(async tx=>{
  const snap=await tx.get(ref);
  if(snap.exists){
   const old=snap.data();
   if(old.name!==name||old.contract!==contract||old.email!==email)throw new HttpError(409,'Toto oznámení již bylo přijato s jinými údaji.');
   return {record:old,send:!old.emailSent&&millis(old.mailLeaseUntil)<=Date.now()};
  }
  const now=Date.now(),reference=id.toUpperCase(),receivedAt=new Date(now).toISOString();
  const language=body?.language==='en'?'en':'cs';
  const text=language==='en'?['Acknowledgement of receipt of withdrawal notice – Selfcoach','Reference: '+reference,'Received at (UTC): '+receivedAt,'Name: '+name,'Email: '+email,'Contract identification: '+contract,'I hereby give notice that I withdraw from the specified contract for the Selfcoach service.','This acknowledges receipt of the notice; it is not a decision on a refund. Contact: '+SUPPORT].join('\n'):['Potvrzení přijetí oznámení o odstoupení od smlouvy – Selfcoach','Číslo: '+reference,'Přijato dne a v čase (UTC): '+receivedAt,'Jméno: '+name,'E-mail: '+email,'Identifikace smlouvy: '+contract,'Oznamuji, že odstupuji od uvedené smlouvy o službě Selfcoach.','Toto je potvrzení přijetí oznámení, nikoli rozhodnutí o vrácení peněz. Kontakt: '+SUPPORT].join('\n');
  const record={uid:token.uid,name,contract,email,reference,receivedAt,text,language,emailSent:false,reviewRequired:true,mailLeaseUntil:ts(0)};
  tx.create(ref,record);return {record,send:true};
 });
 const record=result.record;
 let emailSent=record.emailSent;
 if(result.send){
  const claimed=await db.runTransaction(async tx=>{
   const d=(await tx.get(ref)).data();
   if(d.emailSent||millis(d.mailLeaseUntil)>Date.now())return false;
   tx.update(ref,{mailLeaseUntil:ts(Date.now()+90000)});return true;
  });
  if(claimed){
   try{await sendWithdrawalMail(record);await ref.set({emailSent:true,mailLeaseUntil:ts(0)},{merge:true});emailSent=true;}
   catch{await ref.set({mailLeaseUntil:ts(0),emailDeliveryFailed:true},{merge:true});console.warn('Withdrawal email delivery pending');}
  }
 }
 return {reference:record.reference,receivedAt:record.receivedAt,text:record.text,language:record.language||'cs',emailSent};
}
// Never let test Stripe data authorize production plan writes.
const billingRef=uid=>db.collection(LIVE.value()?'billing':'billingSandbox').doc(uid), mapping=id=>db.collection(LIVE.value()?'stripeCustomers':'stripeSandboxCustomers').doc(id);
const ts=ms=>Timestamp.fromMillis(ms);
class HttpError extends Error{constructor(status,message){super(message);this.status=status;}}
function stripeClient(){
 const secret=KEY.value();
 if(!secret.startsWith(LIVE.value()?'sk_live_':'sk_test_')&&!secret.startsWith(LIVE.value()?'rk_live_':'rk_test_'))throw new Error('Stripe mode mismatch');
 return new Stripe(secret,{apiVersion:'2026-12-16.endive',maxNetworkRetries:2,timeout:15000});
}
const extraPriceKeys=['monthly_eur','yearly_eur','monthly_usd','yearly_usd'];
function extraPriceIds(){
 const ids=fixedCatalog[LIVE.value()?'live':'test'];
 if(!ids||typeof ids!=='object')throw new Error('Invalid fixed currency catalog');
 if(!Object.keys(ids).length)return {};
 if(Object.keys(ids).length!==extraPriceKeys.length||extraPriceKeys.some(k=>!/^price_[A-Za-z0-9_]+$/.test(ids[k]||''))||new Set(Object.values(ids)).size!==extraPriceKeys.length)throw new Error('Incomplete fixed currency catalog');
 const other=fixedCatalog[LIVE.value()?'test':'live']||{};
 if(Object.values(ids).some(id=>Object.values(other).includes(id)||Object.values(LIVE_CATALOG).includes(id)||Object.values(TEST_CATALOG).includes(id)))throw new Error('Fixed currency price mode mismatch');
 return ids;
}
const fixedCurrenciesEnabled=()=>Object.keys(extraPriceIds()).length===extraPriceKeys.length;
function priceIds(){
 const live=LIVE.value();
 const catalog=live?LIVE_CATALOG:TEST_CATALOG;
 const monthly=MONTH.value().trim()||catalog.monthly;
 const yearly=YEAR.value().trim()||catalog.yearly;
 if(!monthly.startsWith('price_')||!yearly.startsWith('price_')||monthly===yearly)throw new Error('Stripe price configuration missing or invalid');
 const other=live?TEST_CATALOG:LIVE_CATALOG;
 if([monthly,yearly].some(x=>x===other.monthly||x===other.yearly))throw new Error('Stripe price mode mismatch');
 const extra=extraPriceIds();if(Object.values(extra).includes(monthly)||Object.values(extra).includes(yearly))throw new Error('Duplicate price ID');
 return {monthly,yearly,...extra};
}
async function verified(req){
 const match=/^Bearer (.+)$/.exec(req.get('Authorization')||'');
 if(!match)throw new HttpError(401,'Přihlas se.');
 let token;try{token=await auth.verifyIdToken(match[1],true);}catch{throw new HttpError(401,'Přihlas se znovu.');}
 if(token.email_verified!==true)throw new HttpError(403,'Nejdřív ověř e-mail.');
 if(!LIVE.value()&&!TESTERS.value().split(',').map(x=>x.trim().toLowerCase()).filter(Boolean).includes(String(token.email||'').toLowerCase()))throw new HttpError(403,'Tento účet nemá přístup do testu předplatného.');
 return token;
}
const REGISTRATION_TERMS_VERSION='2026-12-30-v6';
async function ensureTrial(uid,marketingInput,ua,acceptedVersion,language,googleInput){
 const ref=billingRef(uid);
 return db.runTransaction(async tx=>{
  const snap=await tx.get(ref);
  if(snap.exists)return snap.data();
  if(acceptedVersion!==REGISTRATION_TERMS_VERSION)return null;
  const now=Date.now(), end=now+TRIAL_MS;
  const data={createdAt:ts(now),trialEndsAt:ts(end),paidUntil:ts(0),accessUntil:ts(end),syncVersion:0,registrationTermsVersion:REGISTRATION_TERMS_VERSION,registrationTermsAcceptedAt:ts(now),registrationTermsLanguage:language==='en'?'en':'cs'};
  const m=LIVE.value()?ad.startMarketing(marketingInput,ua,now):null;
  const g=LIVE.value()?ad.startGoogle(googleInput,now):null;
  if(g&&(!m||g.attribution.clickedAt>m.attribution.clickedAt)){data.googleMarketingAttributed=true;tx.create(googleRef(uid),{...g,expiresAt:ts(g.expiresAt)});}
  else if(m){data.marketingAttributed=true;tx.create(marketingRef(uid),{...m,expiresAt:ts(Math.min(m.expiresAt,m.attribution.clickedAt+ad.WINDOW))});}
  tx.create(ref,data);return data;
 });
}
async function lock(uid){
 const ref=billingRef(uid), owner=randomUUID();
 await db.runTransaction(async tx=>{
  const snap=await tx.get(ref), d=snap.data();
  if(!d)throw new HttpError(409,'Zkus to znovu.');
  if(millis(d.checkoutLockUntil)>Date.now())throw new HttpError(409,'Platba se právě připravuje. Zkus to za chvíli.');
  tx.update(ref,{checkoutLock:owner,checkoutLockUntil:ts(Date.now()+90000)});
 });
 return async()=>db.runTransaction(async tx=>{
  const snap=await tx.get(ref);
  if(snap.data()?.checkoutLock===owner)tx.update(ref,{checkoutLock:FieldValue.delete(),checkoutLockUntil:FieldValue.delete()});
 });
}
async function ensureCustomer(stripe,token){
 const ref=billingRef(token.uid), old=(await ref.get()).data();
 if(old?.customerId)return old.customerId;
 const c=await stripe.customers.create({email:token.email,metadata:{firebaseUid:token.uid}},{idempotencyKey:'selfcoach-customer-'+token.uid});
 await db.runTransaction(async tx=>{
  const [b,m]=await Promise.all([tx.get(ref),tx.get(mapping(c.id))]);
  if((b.data()?.customerId&&b.data().customerId!==c.id)||(m.exists&&m.data().uid!==token.uid))throw new Error('Customer ownership mismatch');
  tx.update(ref,{customerId:c.id});tx.set(mapping(c.id),{uid:token.uid});
 });
 return c.id;
}
async function listSubscriptions(stripe,customer){
 const items=[];for await(const s of stripe.subscriptions.list({customer,status:'all',limit:100,expand:['data.latest_invoice']})){items.push(s);if(items.length>1000)throw new Error('Unexpected subscription count');}return items;
}
// Refresh authoritative subscription state. A newer refresh supersedes a slower older one.
async function reconcile(stripe,uid,customer){
 const ref=billingRef(uid);
 const version=await db.runTransaction(async tx=>{
  const d=(await tx.get(ref)).data();
  if(d?.customerId!==customer)throw new Error('Customer ownership mismatch');
  const next=(d.syncVersion||0)+1;tx.update(ref,{syncVersion:next});return next;
 });
 const subs=await listSubscriptions(stripe,customer);
 const holds=await ref.collection('paymentReviews').where('hold','==',true).get();
 const blockedInvoices=new Set(holds.docs.map(d=>d.data().invoiceId));
 for(const sub of subs){
  const invoice=sub.latest_invoice,route=sub.metadata?.billingRoute,country=invoice?.customer_address?.country;
  if(invoice?.status!=='paid'||!route||!invoice.id)continue;
  const mismatch=billingMismatch(sub.metadata,country,invoice.customer_address?.state)||!!(sub.metadata.billingCurrency&&route!=='managed-international'&&invoice.currency!==sub.metadata.billingCurrency);
  if(mismatch){
   blockedInvoices.add(invoice.id);
   await ref.collection('paymentReviews').doc('billing_country_'+invoice.id).set({invoiceId:invoice.id,type:'billing_country_mismatch',hold:true,reviewRequired:true,receivedAt:ts(Date.now())},{merge:true});
  }
 }
 const paid=paidEntitlement(subs,customer,uid,priceIds(),Date.now(),blockedInvoices,LIVE.value()?LEGACY_LIVE:LEGACY_TEST);
 await db.runTransaction(async tx=>{
  const d=(await tx.get(ref)).data();
  if(d?.customerId!==customer)throw new Error('Customer ownership mismatch');
  if(d.syncVersion!==version)return;
  tx.update(ref,{paidUntil:ts(paid.paidUntil),accessUntil:ts(Math.max(millis(d.trialEndsAt),paid.paidUntil)),
   plan:paid.plan,cancelAtPeriodEnd:paid.cancelAtPeriodEnd,lastStripeCheck:ts(Date.now())});
 });
 return subs;
}
async function reviewPayment(stripe,event){
 const obj=event.data.object,rawCharge=event.type==='charge.refunded'?obj:obj.charge;
 const charge=typeof rawCharge==='string'?await stripe.charges.retrieve(rawCharge):rawCharge;
 if(!charge)return;
 const customer=typeof charge.customer==='string'?charge.customer:charge.customer?.id;
 if(!customer)return;
 const m=await mapping(customer).get();
 if(!m.exists)return; // Only Selfcoach Stripe customers, never unrelated merchant payments.
 const uid=m.data().uid,ref=billingRef(uid);
 const pi=typeof charge.payment_intent==='string'?charge.payment_intent:charge.payment_intent?.id;
 let invoiceIds=[];
 if(pi){
  for await(const p of stripe.invoicePayments.list({payment:{type:'payment_intent',payment_intent:pi},limit:100})){
   const id=typeof p.invoice==='string'?p.invoice:p.invoice?.id;if(id)invoiceIds.push(id);
  }
 }
 if(!invoiceIds.length&&charge.invoice)invoiceIds.push(typeof charge.invoice==='string'?charge.invoice:charge.invoice.id);
 for(const id of new Set(invoiceIds)){
  const invoice=await stripe.invoices.retrieve(id);
  const subscription=invoice.parent?.subscription_details?.subscription??invoice.subscription;
  if(!subscription)continue;
  const sub=await stripe.subscriptions.retrieve(typeof subscription==='string'?subscription:subscription.id);
  if(sub.metadata?.firebaseUid!==uid)continue;
  // Partial refund / early fraud warning is recorded for manual review. Full refund or dispute
  // freezes only this invoice's access; a subsequently paid, unrelated period is not blocked.
  const hold=event.type==='charge.dispute.created'||(event.type==='charge.refunded'&&charge.refunded===true);
  await ref.collection('paymentReviews').doc(event.id+'_'+id).set({eventId:event.id,type:event.type,invoiceId:id,chargeId:charge.id,hold,reviewRequired:true,receivedAt:ts(Date.now())},{merge:true});
 }
 await reconcile(stripe,uid,customer);
}
async function webhook(req,res){
 const stripe=stripeClient();let event;
 try{event=stripe.webhooks.constructEvent(req.rawBody,req.get('Stripe-Signature'),WEBHOOK.value());}
 catch{return res.status(400).send('Invalid signature');}
 if(event.livemode!==LIVE.value())return res.status(400).send('Mode mismatch');
 if(['charge.dispute.created','charge.refunded','radar.early_fraud_warning.created'].includes(event.type)){await reviewPayment(stripe,event);return res.json({received:true});}
 const types=['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed',
  'customer.subscription.created','customer.subscription.updated','customer.subscription.deleted','customer.subscription.paused','customer.subscription.resumed',
  'invoice.paid','invoice.payment_failed','invoice.voided','invoice.marked_uncollectible'];
 if(!types.includes(event.type))return res.json({received:true});
 let purchaseDeliveryPending=false;
 const c=event.data.object.customer,customer=typeof c==='string'?c:c?.id;
 if(customer){
  const m=await mapping(customer).get();
  if(m.exists){
   const uid=m.data().uid,subs=await reconcile(stripe,uid,customer);
   // Only signed, live, successfully reconciled first subscription invoices count.
   if(event.type==='invoice.paid')try{await recordPaidAd(uid,customer,event.data.object,subs);}catch{purchaseDeliveryPending=true;console.warn('Advertising purchase measurement pending; Stripe will retry');}
  }
 }
 // Every foreign/unknown paid invoice is a signal to re-evaluate the safety margin, including renewals.
 if(event.type==='invoice.paid'&&event.data.object.id&&activePolicy().foreignDirectReviewed&&(!validCountry(event.data.object.customer_address?.country)||groupFor(event.data.object.customer_address.country))){
  await inspectTaxGuard(stripe,'monthly');
 }
 // Billing was already reconciled; a retry cannot re-charge the card. Only the
 // idempotent event delivery is retried, and consent is re-checked every time.
 if(purchaseDeliveryPending)return res.status(503).json({received:false,retry:true});
 return res.json({received:true});
}
exports.billing=onRequest({region:'europe-west1',cors:['https://selfcoach.github.io'],secrets:[KEY,WEBHOOK],maxInstances:5,timeoutSeconds:90},async(req,res)=>{
 res.set('Cache-Control','no-store');
 try{
  const route=req.path.split('/').filter(Boolean).at(-1);
  if(route==='health'&&req.method==='GET')return res.json({status:'ok',liveMode:LIVE.value(),checkoutEnabled:checkoutEnabled(),managedPaymentsEnabled:managedReady(),fixedCurrenciesEnabled:fixedCurrenciesEnabled()});
  if(req.method!=='POST')throw new HttpError(405,'Použij POST.');
  if(route==='webhook')return await webhook(req,res);
  if(route==='marketing-visit'){try{return res.json(await marketingVisit(req));}catch{console.warn('Advertising visit measurement pending');return res.json({delivery:'pending',retryAfter:Date.now()+5*60000});}}
  if(!['access','checkout','portal','expire-trial','withdrawal'].includes(route)||(route==='expire-trial'&&LIVE.value()))throw new HttpError(404,'Neznámá akce.');
  // The new public domain and the existing Firebase address share the same live accounts.
  // Never use arbitrary Host, Referer, forwarded headers or request-body URLs as Stripe redirects.
  const returnOrigin=req.get('Origin')||ORIGIN.value();
  if(returnOrigin!==ORIGIN.value()&&!(LIVE.value()&&returnOrigin==='https://selfcoachendurance.eu'))throw new HttpError(403,'Nedůvěryhodný původ.');
  const token=await verified(req), uid=token.uid;
  if(route==='withdrawal')return res.json(await withdrawal(token,req.body));
  // Only consented, validated attribution at first verified sign-in; never retroactively link a previous account.
  const marketingInput=returnOrigin===ad.ORIGIN?req.body?.marketing:null,googleInput=returnOrigin===ad.ORIGIN?req.body?.googleMarketing:null;
  let data=await ensureTrial(uid,marketingInput,req.get('User-Agent'),route==='access'?req.body?.acceptedRegistrationTerms:undefined,req.body?.registrationTermsLanguage,googleInput);
  if(!data){
   if(route==='access')return res.json({active:false,termsRequired:true,termsVersion:REGISTRATION_TERMS_VERSION,serverNow:Date.now()});
   throw new HttpError(409,'Před pokračováním potvrď obchodní podmínky.');
  }
  if(data.marketingAttributed&&LIVE.value()){try{const m=await currentMarketing(uid,marketingInput,req.get('User-Agent'));if(route==='access'&&m)await recordAccountAds(uid,m);}catch{console.warn('Advertising measurement pending');}}
  if(route==='expire-trial'){
   // An allowlisted, verified test account can skip waiting 7 days. Production has no such route.
   const ref=billingRef(uid);
   data=await db.runTransaction(async tx=>{const d=(await tx.get(ref)).data(), now=Date.now()-1;const changed={trialEndsAt:ts(now),accessUntil:ts(Math.max(now,millis(d.paidUntil)))};tx.update(ref,changed);return {...d,...changed};});
   return res.json({...entitlement(data),testMode:true,serverNow:Date.now()});
  }
  if(route==='access'){
   // Stripe sends webhooks. Refresh additionally on return / at most once per fifteen minutes (manual retry is throttled).
   if(data.customerId&&Date.now()-millis(data.lastStripeCheck)>(req.body?.refresh===true?10000:900000)){
    try{await reconcile(stripeClient(),uid,data.customerId);data=(await billingRef(uid).get()).data();}
    catch{console.warn('Stripe refresh failed; using last verified expiry');}
   }
   let googleAdsEvents=[];
   if(LIVE.value()&&data.googleMarketingAttributed){try{googleAdsEvents=await currentGoogle(uid,googleInput);}catch{console.warn('Google Ads measurement pending');}}
   return res.json({ ...entitlement(data),googleAdsEvents,testMode:!LIVE.value(),checkoutEnabled:checkoutEnabled(),managedPaymentsEnabled:managedReady(),foreignDirectReviewed:activePolicy().foreignDirectReviewed,availableBillingCountries:activePolicy().countryCodes.filter(c=>routeFor(c,activePolicy(),managedReady(),true).mode!=='blocked'),fixedCurrenciesEnabled:fixedCurrenciesEnabled(),billingCurrencies:Object.fromEntries(activePolicy().countryCodes.map(c=>[c,currencyFor(c,activePolicy(),null,fixedCurrenciesEnabled())])),serverNow:Date.now()});
  }
  if(LIVE.value()&&data.googleMarketingAttributed&&googleInput?.decision==='deny'){try{await currentGoogle(uid,googleInput);}catch{console.warn('Google Ads revocation pending');}}
  if(route==='checkout'&&!checkoutEnabled())throw new HttpError(503,'Prodej předplatného ještě není aktivní.');
  const stripe=stripeClient();
  const locale=['cs','en'].includes(req.body?.language)?req.body.language:'auto';
  if(route==='portal'){
   if(!data.customerId)throw new HttpError(409,'Zatím nemáš předplatné.');
   const configuration=PORTAL.value().trim()||(LIVE.value()?LIVE_CATALOG.portal:TEST_CATALOG.portal);
   if(configuration===(LIVE.value()?TEST_CATALOG.portal:LIVE_CATALOG.portal))throw new Error('Stripe portal mode mismatch');
   const portal=await stripe.billingPortal.sessions.create({customer:data.customerId,return_url:returnOrigin+'/',configuration,locale});
   return res.json({url:portal.url});
  }
  const tier=req.body?.tier, ids=priceIds();
  if(!['monthly','yearly'].includes(tier))throw new HttpError(400,'Vyber tarif.');
  if(entitlement(data).kind==='trial')throw new HttpError(409,'Zkušební období ještě běží. Platba je možná až po jeho konci.');
  if(entitlement(data).kind==='paid')throw new HttpError(409,'Předplatné již máš. Použij správu předplatného.');
  const country=req.body?.billingCountry,p=activePolicy();
  if(!validCountry(country))throw new HttpError(400,'Vyber skutečnou fakturační zemi (případně obnov stránku).');
  const billingState=country==='US'?normalizeUSState(req.body?.billingState):'';
  if(country==='US'&&!billingState)throw new HttpError(400,'Vyber skutečný stát fakturační adresy v USA.');
  const requestedMode=modeFor(country,p,billingState);
  const billingCurrency=currencyFor(country,p,billingState,fixedCurrenciesEnabled()),catalogKey=priceKey(tier,billingCurrency),priceId=ids[catalogKey];
  if(!priceId)throw new HttpError(503,'Zvolená měna není zatím dostupná.');
  if(requestedMode==='blocked')throw new HttpError(400,'Pro tuto zemi není předplatné dostupné.');
  // Only the common EU threshold gates direct checkout. US figures remain informational.
  const guarded=requestedMode==='direct'&&p.foreignDirectReviewed&&groupFor(country)==='eu';
  const preliminary=routeFor(country,p,managedReady(),guarded,billingState);
  if(preliminary.mode==='blocked')throw new HttpError(503,'Platbu pro tuto zemi zatím nelze bezpečně zpracovat. Kontaktuj podporu.');
  const release=await lock(uid);let releaseGuard;
  try{
   if(guarded)releaseGuard=await lockForeignGuard();
   const customer=await ensureCustomer(stripe,token);
   const subs=await reconcile(stripe,uid,customer);
   if(subs.some(s=>!['canceled','incomplete_expired'].includes(s.status)))throw new HttpError(409,'Už existuje rozpracované nebo aktivní předplatné. Použij správu předplatného.');
   const price=await stripe.prices.retrieve(priceId);
   if(!price.active||price.livemode!==undefined&&price.livemode!==LIVE.value()||!validPrice(price,catalogKey)||price.tax_behavior!==undefined&&price.tax_behavior!=='inclusive')throw new Error('Price configuration mismatch');
   const sessions=await stripe.checkout.sessions.list({customer,status:'open',limit:100});
   // For guarded checkouts, expire previous links before recomputing actual + reserved exposure.
   // Other countries may reuse a session only if its exact country and mode still match current settings.
   for(const s of sessions.data){
    if(s.mode!=='subscription'||s.metadata?.firebaseUid!==uid)continue;
    if(!guarded&&s.metadata?.priceId===priceId&&(s.metadata?.billingCurrency||'czk')===billingCurrency&&(!s.currency||s.currency===billingCurrency)&&s.metadata?.tier===tier&&s.metadata?.billingRoute===preliminary.route&&s.metadata?.billingCountry===country&&(s.metadata?.billingState||'')===billingState&&(s.locale||'auto')===locale&&s.success_url===returnOrigin+'/?billing=success'&&s.cancel_url===returnOrigin+'/?billing=canceled'&&s.url)return res.json({url:s.url});
    await stripe.checkout.sessions.expire(s.id);
   }
   let allowed=false;
   if(guarded){const margins=await inspectTaxGuard(stripe,tier,billingState);allowed=margins[groupFor(country)]?.allow===true;}
   const selected=routeFor(country,p,managedReady(),allowed,billingState);
   if(selected.mode==='blocked')throw new HttpError(503,'Přímou zahraniční platbu teď nelze bezpečně zpracovat (kontrola daňového limitu nebo chybějící údaje). Kontaktuj podporu.');
   const managed=selected.mode==='managed',billingRoute=selected.route;
   const session=await stripe.checkout.sessions.create({mode:'subscription',customer,locale,integration_identifier:'selfcoach-web-kzmrqfvt',
    line_items:[{price:price.id,quantity:1}],...(!managed?{currency:billingCurrency}:{}),client_reference_id:uid,metadata:{firebaseUid:uid,tier,billingRoute,billingCountry:country,billingState,...(!managed?{billingCurrency}:{}),priceId:price.id},
    billing_address_collection:'required',customer_update:{address:'auto',name:'auto'},name_collection:{individual:{enabled:true,optional:false},business:{enabled:true,optional:true}},
    managed_payments:{enabled:managed}, // Explicit country-specific server decision.
    ...(!managed?{adaptive_pricing:{enabled:false},...(country!=='CZ'?{expires_at:Math.floor(Date.now()/1000)+2100}:{})}:{}),
    subscription_data:{billing_mode:{type:'flexible'},metadata:{firebaseUid:uid,tier,billingRoute,billingCountry:country,billingState,...(!managed?{billingCurrency}:{})}},success_url:returnOrigin+'/?billing=success',
    cancel_url:returnOrigin+'/?billing=canceled',allow_promotion_codes:false});
   return res.json({url:session.url});
  }finally{try{if(releaseGuard)await releaseGuard();}finally{await release();}}
 }catch(err){
  if(err instanceof HttpError)return res.status(err.status).json({error:err.message});
  console.error('Billing operation failed',err?.type||err?.code||err?.name||'Error');
  return res.status(500).json({error:'Předplatné právě nelze ověřit. Zkus to znovu.'});
 }
});
