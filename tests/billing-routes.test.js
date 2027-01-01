'use strict';
// Local contract tests for the HTTP handler. No network, credentials, or real charges.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../functions/index.js'),'utf8');
const {TRIAL_MS}=require('../functions/entitlements');
const ad=require('../functions/marketing');
function fixture(liveMode=false,managedReady=false,checkoutReady=false,fixed=false){
 const db=new Map(), deleted=Symbol('deleted'), ts=n=>({toMillis:()=>n});
 let event, subs=[], customerCalls=0, checkoutCalls=0, sessions=[],accountInvoices=[],scanFail=false,lastCheckout=null,lastPortal=null,fxUnavailable=false;
 const sentEvents=[];let failPurchase=false;
 const origin='https://selfcoach-b0622.web.app';
 const conf={STRIPE_LIVE_MODE:liveMode,SELFCOACH_LIVE_CHECKOUT_ENABLED:checkoutReady,STRIPE_SECRET_KEY:liveMode?'sk_live_mock':'sk_test_mock',STRIPE_WEBHOOK_SECRET:'whsec_mock',STRIPE_MONTHLY_PRICE_ID:'price_month',STRIPE_YEARLY_PRICE_ID:'price_year',SELFCOACH_SANDBOX_TESTERS:'owner@example.test,other@example.test',SELFCOACH_MANAGED_PAYMENTS_READY:managedReady};
 const snapshot=path=>({exists:db.has(path),data:()=>db.has(path)?{...db.get(path)}:undefined});
 function write(path,fields){const d={...db.get(path)};for(const [k,v] of Object.entries(fields)){if(v===deleted)delete d[k];else d[k]=v;}db.set(path,d);}
 function ref(path){return {path,get:async()=>snapshot(path),collection:name=>collection(path+'/'+name),set:async fields=>write(path,fields)};}
 function collection(path){return {doc:id=>ref(path+'/'+id),where:(key,op,value)=>({get:async()=>({docs:[...db.keys()].filter(k=>k.startsWith(path+'/')&&db.get(k)[key]===value).map(snapshot)})})};}
 const store={collection,runTransaction:async callback=>callback({get:r=>r.get(),create:(r,d)=>{assert.equal(db.has(r.path),false);write(r.path,d);},update:(r,d)=>write(r.path,d),set:(r,d)=>write(r.path,d)})};
 const catalog=Object.fromEntries(['monthly_eur','yearly_eur','monthly_usd','yearly_usd'].map(key=>[key,'price_'+key]));
 const {PRICES}=require('../functions/entitlements');
 const price=id=>{const key=Object.keys(catalog).find(k=>catalog[k]===id)||(id==='price_month'?'monthly':'yearly'),p=PRICES[key];return {id,active:true,currency:p.currency||'czk',unit_amount:p.amount,recurring:{interval:p.interval,interval_count:1,usage_type:'licensed'},tax_behavior:'inclusive'};};
 const listSessions=opts=>{const rows=opts.customer?sessions.filter(s=>s.metadata.firebaseUid==='owner'):sessions;const p=Promise.resolve({data:rows});p[Symbol.asyncIterator]=async function*(){yield* rows;};return p;};
 const stripe={
  invoices:{list:async function*(){if(scanFail)throw Error('scan inaccessible');yield* accountInvoices;}},
  customers:{create:async()=>{customerCalls++;return {id:'cus_mock'};}},
  subscriptions:{list:async function*(){yield* subs;}},
  prices:{retrieve:async id=>price(id)},
  checkout:{sessions:{list:listSessions,expire:async id=>{sessions=sessions.filter(s=>s.id!==id);},create:async opts=>{assert.equal(opts.managed_payments?.enabled,opts.metadata.billingRoute==='managed-international');checkoutCalls++;lastCheckout=opts;const s={id:'cs_'+checkoutCalls,url:'https://example.test/checkout/'+checkoutCalls,mode:opts.mode,metadata:opts.metadata,locale:opts.locale,success_url:opts.success_url,cancel_url:opts.cancel_url};sessions.push(s);return s;}}},
  billingPortal:{sessions:{create:async opts=>{lastPortal=opts;return {url:'https://example.test/portal/'+opts.customer}}}},
  webhooks:{constructEvent:(_body,signature)=>{if(signature!=='mock-valid')throw new Error('Invalid signature');return event;}}
 };
 const mocks={
  'firebase-functions/v2/https':{onRequest:(_options,handler)=>handler},
  'firebase-functions/params':Object.fromEntries(['defineSecret','defineString','defineBoolean'].map(name=>[name,(key,opts)=>({value:()=>conf[key]??opts?.default})])),
  'firebase-admin/app':{initializeApp:()=>{}},
  'firebase-admin/auth':{getAuth:()=>({verifyIdToken:async token=>{if(token==='invalid')throw new Error();return {uid:token,email:token+'@example.test',email_verified:token!=='unverified'};}})},
  'firebase-admin/firestore':{getFirestore:()=>store,Timestamp:{fromMillis:ts},FieldValue:{delete:()=>deleted}},
  stripe:function Stripe(){return stripe;},
  './entitlements':require('../functions/entitlements'),
  './marketing':{...ad,service:opts=>ad.service({...opts,loadToken:async()=>'mock-only-token',fetchFn:async(url,params)=>{assert.match(url,/1527817699220058\/events$/);const body=JSON.parse(params.body);assert.equal(body.access_token,'mock-only-token');if(failPurchase&&body.data.some(e=>e.event_name==='Purchase'))return {ok:false,status:503,json:async()=>({error:{code:2}})};sentEvents.push(...body.data);return {ok:true,json:async()=>({events_received:1})};}})},
  './country-policy':require('../functions/country-policy'),
  './fixed-catalog.json':fixed?{live:liveMode?catalog:{},test:liveMode?{}:catalog}:{live:{},test:{}},
  './fx-rates':{loadFxRates:async()=>({source:'CNB',asOf:Date.now(),toCzk:(n,c)=>fxUnavailable?null:Math.ceil(n*({eur:27,usd:26,czk:1}[c]||NaN))})}
 };
 const exports={};
 vm.runInNewContext(source,{require:name=>mocks[name]??require(name),exports,console});
 async function request(route,opts={}){
  const headers={Origin:origin,Authorization:'Bearer owner',...opts.headers};
  const req={method:opts.method??'POST',path:'/api/billing/'+route,get:key=>headers[key],body:{...(route==='access'&&!opts.noTerms?{acceptedRegistrationTerms:'2026-12-30-v6',registrationTermsLanguage:'cs'}:{}),...opts.body},rawBody:Buffer.from('{}')};
  const result={status:200};
  const res={set:()=>{},status:n=>{result.status=n;return res;},json:d=>{result.body=d;return res;},send:d=>{result.body=d;return res;}};
  await exports.billing(req,res);return result;
 }
 const expire=()=>write((liveMode?'billing':'billingSandbox')+'/owner',{trialEndsAt:ts(Date.now()-1000),accessUntil:ts(Date.now()-1000)});
 const paid=(over={})=>({customer:'cus_mock',metadata:{firebaseUid:'owner'},status:'active',latest_invoice:{id:'in_mock',status:'paid'},items:{data:[{price:price('price_month'),quantity:1,current_period_end:Math.floor(Date.now()/1000)+86400}]},...over});
 const hook=async(type='invoice.paid',livemode=false,signature='mock-valid',invoice={})=>{event={type,livemode,data:{object:{customer:'cus_mock',...invoice}}};return request('webhook',{headers:{'Stripe-Signature':signature}});};
 return {request,expire,paid,hook,db,sentEvents,failPurchase:v=>{failPurchase=v;},counts:()=>({customerCalls,checkoutCalls}),setSubs:v=>{subs=v;},setInvoices:v=>{accountInvoices=v;},failScan:()=>{scanFail=true;},lastCheckout:()=>lastCheckout,lastPortal:()=>lastPortal,failFx:()=>{fxUnavailable=true;},price};
}
test('routing rejects unauthenticated, unverified, wrong origin and non-POST requests',async()=>{
 const f=fixture();
 for(const [opts,status] of [[{headers:{Authorization:''}},401],[{headers:{Authorization:'Bearer invalid'}},401],[{headers:{Authorization:'Bearer unverified'}},403],[{headers:{Authorization:'Bearer unauthorized'}},403],[{headers:{Origin:'https://other.example.test'}},403],[{method:'GET'},405]])assert.equal((await f.request('access',opts)).status,status);
 assert.equal(f.db.size,0);
});
test('trial starts once per verified user, never creates Stripe customer or Checkout during trial',async()=>{
 const f=fixture(), first=await f.request('access'), later=await f.request('access');
 assert.equal(first.status,200);assert.equal(first.body.kind,'trial');assert.equal(first.body.remainingDays,7);
 assert.equal(first.body.trialEndsAt,later.body.trialEndsAt);assert.equal(first.body.testMode,true);
 const other=await f.request('access',{headers:{Authorization:'Bearer other'}});assert.equal(other.body.kind,'trial');assert.equal(f.db.size,2);assert.equal(f.db.has('billing/owner'),false);
 assert.equal((await f.request('checkout',{body:{tier:'monthly',billingCountry:'CZ'}})).status,409);
 assert.equal(f.counts().customerCalls,0);assert.equal(f.counts().checkoutCalls,0);
});
test('expired trial creates one customer, reuses same Checkout session, changes tier without enabling access',async()=>{
 const f=fixture();await f.request('access');f.expire();
 const a=await f.request('checkout',{body:{tier:'monthly',billingCountry:'CZ'}}),b=await f.request('checkout',{body:{tier:'monthly',billingCountry:'CZ'}});
 assert.equal(a.status,200);assert.equal(a.body.url,b.body.url);assert.equal(f.counts().checkoutCalls,1);assert.equal(f.counts().customerCalls,1);
 const c=await f.request('checkout',{body:{tier:'yearly',billingCountry:'CZ'}});assert.equal(c.status,200);assert.notEqual(c.body.url,a.body.url);assert.equal(f.counts().checkoutCalls,2);
 assert.equal((await f.request('access')).body.kind,'expired');
 assert.equal((await f.request('portal')).body.url,'https://example.test/portal/cus_mock');
});
test('invalid signature and live event do not unlock; authentic mock paid webhook unlocks, repeat is safe, unpaid invoice revokes',async()=>{
 const f=fixture();await f.request('access');f.expire();await f.request('checkout',{body:{tier:'monthly',billingCountry:'CZ'}});
 f.setSubs([f.paid()]);
 assert.equal((await f.hook('invoice.paid',false,'wrong')).status,400);
 assert.equal((await f.hook('invoice.paid',true)).status,400);
 assert.equal((await f.request('access')).body.kind,'expired');
 assert.equal((await f.hook()).status,200);assert.equal((await f.request('access')).body.kind,'paid');
 await f.hook();assert.equal((await f.request('access')).body.kind,'paid');
 assert.equal((await f.request('checkout',{body:{tier:'monthly',billingCountry:'CZ'}})).status,409);
 f.setSubs([f.paid({latest_invoice:{id:'in_mock',status:'open'}})]);
 await f.hook('invoice.payment_failed');assert.equal((await f.request('access')).body.kind,'expired');
});

test('sandbox-only trial expiration cannot alter production billing or an unrelated account',async()=>{
 const f=fixture();await f.request('access');f.db.set('billing/owner',{accessUntil:'production'});await f.request('access',{headers:{Authorization:'Bearer other'}});
 const other=f.db.get('billingSandbox/other').trialEndsAt.toMillis();
 const expired=await f.request('expire-trial');assert.equal(expired.status,200);assert.equal(expired.body.kind,'expired');
 assert.equal(f.db.get('billing/owner').accessUntil,'production');
 assert.equal(f.db.get('billingSandbox/other').trialEndsAt.toMillis(),other);
 assert.equal((await f.request('expire-trial',{headers:{Authorization:'Bearer unauthorized'}})).status,403);
});

test('production does not expose sandbox expiration or test flags',async()=>{
 const f=fixture(true);const a=await f.request('access');assert.equal(a.body.testMode,false);assert.equal(a.body.checkoutEnabled,false);
 assert.equal(f.db.has('billing/owner'),true);assert.equal(f.db.has('billingSandbox/owner'),false);
 assert.equal((await f.request('expire-trial')).status,404);assert.equal((await f.request('checkout',{body:{tier:'monthly',billingCountry:'CZ'}})).status,503);
 const health=await f.request('health',{method:'GET'});assert.equal(health.body.liveMode,true);assert.equal(health.body.checkoutEnabled,false);
});

test('billing country is mandatory; foreign checkout fails closed before approval and uses managed only when enabled',async()=>{
 const f=fixture();await f.request('access');f.expire();
 assert.equal((await f.request('checkout',{body:{tier:'monthly'}})).status,400);
 assert.equal((await f.request('checkout',{body:{tier:'monthly',billingCountry:'GB'}})).status,503);
 assert.equal(f.counts().checkoutCalls,0);
 const enabled=fixture(false,true);await enabled.request('access');enabled.expire();
 const a=await enabled.request('checkout',{body:{tier:'monthly',billingCountry:'GB'}});
 const b=await enabled.request('checkout',{body:{tier:'monthly',billingCountry:'CZ'}});
 assert.equal(a.status,200);assert.equal(b.status,200);assert.notEqual(a.body.url,b.body.url);
 assert.equal(enabled.counts().checkoutCalls,2);
});
test('new direct subscription with a foreign invoice goes to review; valid Czech invoice unlocks',async()=>{
 const f=fixture();await f.request('access');f.expire();await f.request('checkout',{body:{tier:'monthly',billingCountry:'CZ'}});
 f.setSubs([f.paid({metadata:{firebaseUid:'owner',billingRoute:'direct-cz'},latest_invoice:{id:'in_foreign',status:'paid',customer_address:{country:'DE'}}})]);
 await f.hook();assert.equal((await f.request('access')).body.kind,'expired');
 assert.equal(f.db.get('billingSandbox/owner/paymentReviews/billing_country_in_foreign').hold,true);
 f.setSubs([f.paid({metadata:{firebaseUid:'owner',billingRoute:'direct-cz'},latest_invoice:{id:'in_cz',status:'paid',customer_address:{country:'CZ'}}})]);
 await f.hook();assert.equal((await f.request('access')).body.kind,'paid');
});
test('withdrawal accepts verified notice without a trial or Stripe, stores receipt, ignores repeated submissions, rejects altered replay',async()=>{
 const f=fixture(),body={name:'Test User',contract:'Selfcoach test contract',requestId:'ecbedcb9-9b30-485b-ad76-70589f9cdf8f',confirm:true};
 assert.equal((await f.request('withdrawal',{body:{...body,confirm:false}})).status,400);
 const a=await f.request('withdrawal',{body});assert.equal(a.status,200);assert.equal(a.body.emailSent,true);assert.match(a.body.text,/Test User/);
 const b=await f.request('withdrawal',{body});assert.equal(a.body.receivedAt,b.body.receivedAt);
 assert.equal(f.db.size,1);assert.equal((await f.request('withdrawal',{body:{...body,name:'Different'}})).status,409);
 assert.equal(f.counts().customerCalls,0);assert.equal((await f.request('withdrawal',{headers:{Authorization:'Bearer unverified'},body})).status,403);
});

test('Slovakia direct route scans invoices and reserves projected future payments',async()=>{
 const f=fixture();await f.request('access');f.expire();
 const r=await f.request('checkout',{body:{tier:'monthly',billingCountry:'SK'}});
 assert.equal(r.status,200);assert.equal(f.lastCheckout().metadata.billingRoute,'direct-eu');
 assert.equal(f.lastCheckout().adaptive_pricing.enabled,false);
 assert.equal(f.db.get('billingTaxMonitoringSandbox/current').scanComplete,true);
});
test('US needs state, direct route tracks state without running the EU guard',async()=>{
 const f=fixture();await f.request('access');f.expire();
 const body={tier:'monthly',billingCountry:'US'};
 assert.equal((await f.request('checkout',{body})).status,400);
 assert.equal((await f.request('checkout',{body:{...body,billingState:'NY'}})).status,200);
 assert.equal(f.lastCheckout().metadata.billingState,'NY');
 assert.equal(f.lastCheckout().metadata.billingRoute,'direct-us');
 f.failScan();assert.equal((await f.request('checkout',{body:{...body,billingState:'CA'}})).status,200);
 assert.equal(f.lastCheckout().managed_payments.enabled,false);
});
test('EU group cap blocks new direct sessions even when managed payments are enabled',async()=>{
 for(const managed of [false,true]){
  const f=fixture(false,managed);await f.request('access');f.expire();
  f.setInvoices([{status:'paid',customer_address:{country:'DE'},currency:'czk',total:17900000}]);
  const r=await f.request('checkout',{body:{tier:'monthly',billingCountry:'SK'}});
  assert.equal(r.status,503);
  assert.equal(f.counts().checkoutCalls,0);
 }
});

test('checkout and portal receive the selected locale without changing the product, price or country routing',async()=>{
 const f=fixture();await f.request('access');f.expire();
 const body={tier:'monthly',billingCountry:'CZ'};
 const en=await f.request('checkout',{body:{...body,language:'en'}});
 assert.equal(en.status,200);assert.equal(f.lastCheckout().locale,'en');assert.equal(f.lastCheckout().metadata.billingRoute,'direct-cz');
 const again=await f.request('checkout',{body:{...body,language:'en'}});
 assert.equal(again.body.url,en.body.url);assert.equal(f.counts().checkoutCalls,1);
 const cs=await f.request('checkout',{body:{...body,language:'cs'}});
 assert.equal(cs.status,200);assert.notEqual(cs.body.url,en.body.url);assert.equal(f.lastCheckout().locale,'cs');
 assert.equal(f.lastCheckout().line_items[0].price,'price_month');
 const portal=await f.request('portal',{body:{language:'en'}});assert.equal(portal.status,200);assert.equal(f.lastPortal().locale,'en');
 const fallback=await f.request('portal',{body:{language:'unsupported'}});assert.equal(fallback.status,200);assert.equal(f.lastPortal().locale,'auto');
});
test('withdrawal acknowledgement uses the selected notice language and leaves submitted data unchanged',async()=>{
 const f=fixture(),body={name:'Jan Těžký',contract:'Měsíční tarif, 1. 1. 2027',requestId:'ecbedcb9-9b30-485b-ad76-70589f9cdf8f',confirm:true,language:'en'};
 const en=await f.request('withdrawal',{body});assert.equal(en.status,200);assert.equal(en.body.language,'en');assert.match(en.body.text,/Acknowledgement of receipt of withdrawal notice/);assert.match(en.body.text,/Name: Jan Těžký/);assert.match(en.body.text,/Contract identification: Měsíční tarif, 1\. 1\. 2027/);
 const retry=await f.request('withdrawal',{body:{...body,language:'cs'}});assert.equal(retry.body.text,en.body.text);assert.equal(retry.body.language,'en');
 const cs=await f.request('withdrawal',{body:{...body,language:'cs',requestId:'bcbedcb9-9b30-485b-ad76-70589f9cdf8f'}});assert.equal(cs.status,200);assert.equal(cs.body.language,'cs');assert.match(cs.body.text,/Potvrzení přijetí oznámení/);
 assert.equal(f.counts().customerCalls,0);assert.equal(f.counts().checkoutCalls,0);
});

test('New production origin shares accounts, preserves checkout and portal return URLs, rejects lookalike domains and sandbox access',async()=>{
 const live=fixture(true,false,true),domain='https://selfcoachendurance.eu',old='https://selfcoach-b0622.web.app';
 const a=await live.request('access',{headers:{Origin:domain}}),b=await live.request('access',{headers:{Origin:old}});
 assert.equal(a.status,200);assert.equal(b.status,200);assert.equal(a.body.trialEndsAt,b.body.trialEndsAt);assert.equal(live.db.has('billing/owner'),true);
 for(const origin of [domain+'.evil.test','http://selfcoachendurance.eu','https://www.selfcoachendurance.eu','null'])assert.equal((await live.request('access',{headers:{Origin:origin}})).status,403);
 assert.equal((await fixture().request('access',{headers:{Origin:domain}})).status,403);
 const d=live.db.get('billing/owner'),expired={toMillis:()=>Date.now()-10000};live.db.set('billing/owner',{...d,trialEndsAt:expired,accessUntil:expired});
 const checkout=async origin=>live.request('checkout',{headers:{Origin:origin},body:{tier:'monthly',billingCountry:'CZ',returnUrl:'https://evil.test'}});
 const first=await checkout(domain);assert.equal(first.status,200,JSON.stringify(first.body));assert.equal(live.lastCheckout().success_url,domain+'/?billing=success');assert.equal(live.lastCheckout().cancel_url,domain+'/?billing=canceled');
 assert.equal((await checkout(domain)).body.url,first.body.url);
 assert.notEqual((await checkout(old)).body.url,first.body.url);assert.equal(live.lastCheckout().success_url,old+'/?billing=success');
 assert.equal((await live.request('portal',{headers:{Origin:domain}})).status,200);assert.equal(live.lastPortal().return_url,domain+'/');
 assert.equal((await live.request('portal',{headers:{Origin:old}})).status,200);assert.equal(live.lastPortal().return_url,old+'/');
});

function marketingConsent(decision='allow'){
 const now=Date.now();
 return {version:1,decision,decidedAt:now,attribution:{visitId:'a1234567-1234-1234-1234-123456789abc',clickedAt:now,source:'fb',medium:'paid_social',campaignId:'1234',adSetId:'456',adId:'789',fbclid:'MockClickId_0123456789'}};
}
test('consented first verified sign-in starts trial and emits registration and StartTrial exactly once; real invoice flow emits first Purchase with exact price',async()=>{
 const f=fixture(true,false,true),marketing=marketingConsent();
 const headers={Origin:ad.ORIGIN,'User-Agent':'mock-browser'},body={marketing};
 const first=await f.request('access',{headers,body});
 assert.equal(first.status,200);assert.equal(first.body.kind,'trial');assert.equal(first.body.remainingDays,7);
 assert.deepEqual(f.sentEvents.map(e=>e.event_name).sort(),['CompleteRegistration','StartTrial']);
 const trial=f.sentEvents.find(e=>e.event_name==='StartTrial');assert.equal(trial.action_source,'website');assert.equal(trial.event_source_url,ad.ORIGIN+'/');assert.equal(trial.custom_data,undefined);
 const again=await f.request('access',{headers,body});assert.equal(again.body.trialEndsAt,first.body.trialEndsAt);
 assert.equal(f.sentEvents.length,2);
 // Simulate seven elapsed days in the isolated mock only. No live account or external calls.
 const key='marketingAttribution/'+ad.accountKey('owner'),d=f.db.get(key);
 f.db.set(key,{...d,firstTrialAt:Date.now()-TRIAL_MS-10000,checkedAt:0});
 f.expire();
 const checkout=await f.request('checkout',{headers,body:{...body,tier:'monthly',billingCountry:'CZ'}});
 assert.equal(checkout.status,200);assert.equal(f.sentEvents.length,2,'Opening Checkout must not report a purchase');
 const inv={id:'in_mock',status:'paid',billing_reason:'subscription_create',amount_paid:29900,currency:'czk',customer_address:{country:'CZ'},subscription:'sub_mock',status_transitions:{paid_at:Math.floor(Date.now()/1000)}};
 f.setSubs([f.paid({id:'sub_mock',metadata:{firebaseUid:'owner',billingRoute:'direct-cz'},latest_invoice:inv})]);
 await f.hook('invoice.paid',true,'bad-signature',inv);assert.equal(f.sentEvents.length,2);
 await f.hook('invoice.paid',false,'mock-valid',inv);assert.equal(f.sentEvents.length,2);
 await f.hook('invoice.paid',true,'mock-valid',{...inv,billing_reason:'subscription_cycle'});assert.equal(f.sentEvents.length,2);
 await f.hook('invoice.paid',true,'mock-valid',{...inv,amount_paid:0});assert.equal(f.sentEvents.length,2);
 f.failPurchase(true);
 const firstAttempt=await f.hook('invoice.paid',true,'mock-valid',inv);assert.equal(firstAttempt.status,503);
 assert.equal(f.sentEvents.length,2);
 assert.equal((await f.request('access',{headers,body})).body.kind,'paid','Payment access must remain unlocked during CAPI failure');
 const pendingKey=[...f.db.keys()].find(k=>k.startsWith('marketingEvents/')&&f.db.get(k).event==='Purchase');
 assert.equal(f.db.get(pendingKey).delivery,'pending');
 f.failPurchase(false);
 const coolingDown=await f.hook('invoice.paid',true,'mock-valid',inv);assert.equal(coolingDown.status,503);
 assert.equal(f.sentEvents.length,2,'A retry during cooldown must not duplicate the Meta request');
 f.db.set(pendingKey,{...f.db.get(pendingKey),retryAfter:0});
 const paid=await f.hook('invoice.paid',true,'mock-valid',inv);assert.equal(paid.status,200);
 assert.equal(f.sentEvents.length,3);const purchase=f.sentEvents[2];assert.equal(purchase.event_name,'Purchase');assert.deepEqual(purchase.custom_data,{value:299,currency:'CZK'});
 await f.hook('invoice.paid',true,'mock-valid',inv);assert.equal(f.sentEvents.length,3,'Duplicated webhook must not double count');
});
test('unverified sign-in, declined consent, pre-existing accounts and test-mode trial never send Meta trial events',async()=>{
 const headers={Origin:ad.ORIGIN,'User-Agent':'mock-browser'};
 const f=fixture(true,false,true);
 await f.request('access',{headers:{...headers,Authorization:'Bearer unverified'},body:{marketing:marketingConsent()}});
 await f.request('access',{headers,body:{marketing:marketingConsent('deny')}});
 await f.request('access',{headers,body:{marketing:marketingConsent()}});
 assert.equal(f.sentEvents.length,0);
 const sandbox=fixture();
 await sandbox.request('access',{body:{marketing:marketingConsent()},headers:{'User-Agent':'mock-browser'}});
 assert.equal(sandbox.sentEvents.length,0);
});

test('every configured paid market is routed explicitly; unreviewed and unsupported markets stay unavailable',async()=>{
 const p=require('../functions/country-policy').policy;
 for(const country of p.countryCodes){
  const f=fixture(false,true);const access=await f.request('access');f.expire();
  const expected=p.countries[country]||'blocked';
  assert.equal(access.body.availableBillingCountries.includes(country),expected!=='blocked',country);
  const r=await f.request('checkout',{body:{tier:'monthly',billingCountry:country,billingState:country==='US'?'CA':undefined}});
  assert.equal(r.status,expected==='blocked'?400:200,country+': '+JSON.stringify(r.body));
  if(expected!=='blocked'){
   assert.equal(f.lastCheckout().managed_payments.enabled,expected==='managed',country);
   assert.equal(f.lastCheckout().metadata.billingCountry,country);
   assert.equal(f.lastCheckout().line_items[0].price,'price_month');
   if(expected==='direct'&&country!=='CZ')assert.equal(f.lastCheckout().adaptive_pricing.enabled,false,country);
  }else assert.equal(f.counts().checkoutCalls,0,country);
 }
});
test('failed EU guard never unexpectedly adds managed fees; verified low-volume markets still work',async()=>{
 const f=fixture(false,true);await f.request('access');f.expire();f.failScan();
 assert.equal((await f.request('checkout',{body:{tier:'monthly',billingCountry:'DE'}})).status,503);
 assert.equal((await f.request('checkout',{body:{tier:'yearly',billingCountry:'AU'}})).status,200);
 assert.equal(f.lastCheckout().metadata.billingRoute,'direct-international');
 assert.equal(f.lastCheckout().managed_payments.enabled,false);
});


test('new verified accounts must explicitly accept the current registration terms before trial, plan access or ad events; existing records remain valid',async()=>{
 const f=fixture(true,false,true),headers={Origin:ad.ORIGIN,'User-Agent':'mock-browser'},marketing=marketingConsent();
 for(const body of [{marketing},{marketing,acceptedRegistrationTerms:'old'}]){const r=await f.request('access',{headers,body,noTerms:true});assert.equal(r.status,200);assert.equal(r.body.termsRequired,true);assert.equal(r.body.active,false);assert.equal(f.db.has('billing/owner'),false);assert.equal(f.sentEvents.length,0);}
 const bypass=await f.request('checkout',{headers,body:{tier:'monthly',billingCountry:'CZ',acceptedRegistrationTerms:'2026-12-30-v6'}});assert.equal(bypass.status,409);assert.equal(f.db.has('billing/owner'),false);
 const r=await f.request('access',{headers,body:{marketing,registrationTermsLanguage:'en'}});assert.equal(r.body.kind,'trial');const record=f.db.get('billing/owner');assert.equal(record.registrationTermsVersion,'2026-12-30-v6');assert.equal(record.registrationTermsLanguage,'en');assert.ok(record.registrationTermsAcceptedAt.toMillis()>0);assert.equal(f.sentEvents.length,2);
 const again=await f.request('access',{headers,noTerms:true,body:{marketing}});assert.equal(again.body.trialEndsAt,r.body.trialEndsAt);assert.equal(f.db.get('billing/owner').registrationTermsAcceptedAt.toMillis(),record.registrationTermsAcceptedAt.toMillis());assert.equal(f.sentEvents.length,2);
 const existing=fixture(true);existing.db.set('billing/owner',{createdAt:{toMillis:()=>1},trialEndsAt:{toMillis:()=>Date.now()+86400000},paidUntil:{toMillis:()=>0},accessUntil:{toMillis:()=>Date.now()+86400000},syncVersion:0});const old=await existing.request('access',{noTerms:true});assert.equal(old.body.active,true);assert.equal(existing.db.get('billing/owner').registrationTermsVersion,undefined);
});
function googleConsent(decision='allow'){
 const now=Date.now();
 return {version:1,decision,decidedAt:now,attribution:{visitId:'a1234567-1234-1234-1234-123456789abc',clickedAt:now,kind:'gclid',clickId:'TestGoogleClick_0123456789'}};
}
test('Google emits only actual first verified trial; same visit and stable event, exclusive of Meta',async()=>{
 const f=fixture(true,false,true),headers={Origin:ad.ORIGIN,'User-Agent':'mock-browser'},googleMarketing=googleConsent(),body={googleMarketing};
 assert.equal((await f.request('access',{headers:{...headers,Authorization:'Bearer unverified'},body})).status,403);
 assert.equal((await f.request('access',{headers,body,noTerms:true})).body.termsRequired,true);
 const first=await f.request('access',{headers,body});assert.equal(first.body.kind,'trial');assert.equal(first.body.googleAdsEvents.length,1);assert.equal(first.body.googleAdsEvents[0].name,'StartTrial');
 const again=await f.request('access',{headers,body});assert.equal(again.body.trialEndsAt,first.body.trialEndsAt);assert.equal(again.body.googleAdsEvents[0].id,first.body.googleAdsEvents[0].id);
 assert.equal(f.sentEvents.length,0);assert.doesNotMatch(JSON.stringify(f.db.get('marketingAttribution/'+ad.accountKey('google:owner'))),/TestGoogleClick/);
 assert.equal((await f.request('access',{headers,body:{googleMarketing:{...googleMarketing,attribution:{...googleMarketing.attribution,visitId:'a1234567-1234-1234-1234-123456789abd'}}}})).body.googleAdsEvents.length,0);
 assert.equal((await f.request('access',{headers,body:{googleMarketing:googleConsent('deny')}})).body.googleAdsEvents.length,0);
 assert.equal((await f.request('access',{headers,body})).body.googleAdsEvents.length,0);
});
test('Google never credits sandbox, existing accounts, noncanonical origin or declined consent',async()=>{
 const headers={Origin:ad.ORIGIN},body={googleMarketing:googleConsent()};
 const s=fixture();assert.equal((await s.request('access',{body})).body.googleAdsEvents.length,0);
 const old=fixture(true);await old.request('access',{headers});assert.equal((await old.request('access',{headers,body})).body.googleAdsEvents.length,0);
 const wrong=fixture(true);assert.equal((await wrong.request('access',{body})).body.googleAdsEvents.length,0);
 const declined=fixture(true);assert.equal((await declined.request('access',{headers,body:{googleMarketing:googleConsent('deny')}})).body.googleAdsEvents.length,0);
 const both=fixture(true),m=marketingConsent(),g=googleConsent();m.attribution.clickedAt=g.attribution.clickedAt-1000;
 assert.equal((await both.request('access',{headers,body:{marketing:m,googleMarketing:g}})).body.googleAdsEvents.length,1);assert.equal(both.sentEvents.length,0);
});
test('Google first paid conversion requires real verified invoice, excludes checkout, renewal, zero and duplicate webhook',async()=>{
 const f=fixture(true,false,true),headers={Origin:ad.ORIGIN},googleMarketing=googleConsent(),body={googleMarketing};
 await f.request('access',{headers,body});
 const key='marketingAttribution/'+ad.accountKey('google:owner'),d=f.db.get(key);
 f.db.set(key,{...d,firstTrialAt:Date.now()-TRIAL_MS-10000});
 f.expire();assert.equal((await f.request('checkout',{headers,body:{...body,tier:'monthly',billingCountry:'CZ'}})).status,200);
 assert.equal((await f.request('access',{headers,body})).body.googleAdsEvents.length,0);
 const inv={id:'in_mock',status:'paid',billing_reason:'subscription_create',amount_paid:29900,currency:'czk',customer_address:{country:'CZ'},subscription:'sub_mock',status_transitions:{paid_at:Math.floor(Date.now()/1000)}};
 f.setSubs([f.paid({id:'sub_mock',metadata:{firebaseUid:'owner',billingRoute:'direct-cz'},latest_invoice:inv})]);
 await f.hook('invoice.paid',true,'bad-signature',inv);
 await f.hook('invoice.paid',false,'mock-valid',inv);
 await f.hook('invoice.paid',true,'mock-valid',{...inv,billing_reason:'subscription_cycle'});
 await f.hook('invoice.paid',true,'mock-valid',{...inv,amount_paid:0});
 assert.equal((await f.request('access',{headers,body})).body.googleAdsEvents.length,0);
 assert.equal((await f.hook('invoice.paid',true,'mock-valid',inv)).status,200);
 const paid=(await f.request('access',{headers,body})).body;assert.equal(paid.kind,'paid');assert.equal(paid.googleAdsEvents.length,1);assert.equal(paid.googleAdsEvents[0].name,'FirstPurchase');assert.equal(paid.googleAdsEvents[0].value,299);assert.equal(paid.googleAdsEvents[0].currency,'CZK');
 await f.hook('invoice.paid',true,'mock-valid',inv);
 assert.equal((await f.request('access',{headers,body})).body.googleAdsEvents[0].id,paid.googleAdsEvents[0].id);assert.equal(f.sentEvents.length,0);
});

test('fixed-price checkout assigns currency by real billing country, both tiers, explicit selection and no Adaptive Pricing for direct routes',async()=>{
 for(const [country,state,currency,group] of [['CZ','','czk','direct-cz'],['SK','','eur','direct-eu'],['DE','','eur','direct-eu'],['PL','','eur','direct-eu'],['US','CA','usd','direct-us'],['CH','','usd','direct-international']]){
  for(const tier of ['monthly','yearly']){
   const f=fixture(false,true,true,true);const a=await f.request('access');f.expire();
   assert.equal(a.body.fixedCurrenciesEnabled,true);assert.equal(a.body.billingCurrencies[country],currency);
   const r=await f.request('checkout',{body:{tier,billingCountry:country,billingState:state,currency:'jpy'}});
   assert.equal(r.status,200,country+' '+tier);
   const c=f.lastCheckout();assert.equal(c.currency,currency);assert.equal(c.adaptive_pricing.enabled,false);
   assert.equal(c.metadata.billingRoute,group);assert.equal(c.metadata.billingCurrency,currency);
   const p=f.price(c.line_items[0].price);assert.equal(p.currency,currency);assert.equal(p.unit_amount,({czk:[29900,299000],eur:[1199,11999],usd:[1299,12999]})[currency][tier==='monthly'?0:1]);
   assert.equal(c.subscription_data.metadata.billingCurrency,currency);
   assert.equal((await f.request('checkout',{body:{tier:'monthly_usd',billingCountry:'CZ'}})).status,400);
  }
 }
});
test('fixed EU checkout fails closed when official exchange rates are unavailable or combined EUR/CZK exposure is high',async()=>{
 const f=fixture(false,true,true,true);await f.request('access');f.expire();f.failFx();
 assert.equal((await f.request('checkout',{body:{tier:'monthly',billingCountry:'DE'}})).status,503);
 assert.equal(f.counts().checkoutCalls,0);
 const g=fixture(false,true,true,true);await g.request('access');g.expire();
 g.setInvoices([{status:'paid',currency:'eur',total:660000,created:Math.floor(Date.now()/1000),customer_address:{country:'SK'}}]);
 assert.equal((await g.request('checkout',{body:{tier:'monthly',billingCountry:'DE'}})).status,503);
 assert.equal(g.counts().checkoutCalls,0);
 assert.equal((await g.request('checkout',{body:{tier:'monthly',billingCountry:'US',billingState:'CA'}})).status,200);
});
test('fixed or historical price grants the same entitlement with a paid invoice and USD/EUR amount, wrong currency holds access',async()=>{
 for(const [country,state,currency] of [['US','NY','usd'],['DE','','eur'],['CZ','','czk']]){
  const f=fixture(false,true,true,true);await f.request('access');f.expire();
  const r=await f.request('checkout',{body:{tier:'monthly',billingCountry:country,billingState:state}});
  assert.equal(r.status,200);
  const c=f.lastCheckout(),p=f.price(c.line_items[0].price),invoice={id:'in_fixed',status:'paid',currency,customer_address:{country,state}};
  const sub=f.paid({metadata:c.subscription_data.metadata,currency,latest_invoice:invoice,items:{data:[{price:p,quantity:1,current_period_end:Math.floor(Date.now()/1000)+86400}]}});
  f.setSubs([sub]);await f.hook();assert.equal((await f.request('access')).body.kind,'paid');
  f.setSubs([{...sub,latest_invoice:{...invoice,id:'in_wrong_currency',currency:currency==='czk'?'usd':'czk'}}]);await f.hook();
  assert.equal((await f.request('access')).body.kind,'expired');
 }
});

test('fixed native currency purchases are reported once to Google or Meta with original amount and currency, never from checkout or renewals',async()=>{
 for(const [country,state,currency,amount] of [['CZ','','czk',29900],['DE','','eur',1199],['US','CA','usd',1299]]){
  for(const source of ['meta','google']){
   const f=fixture(true,false,true,true),headers={Origin:ad.ORIGIN,'User-Agent':'mock-browser'},body=source==='meta'?{marketing:marketingConsent()}:{googleMarketing:googleConsent()};
   await f.request('access',{headers,body});
   const key='marketingAttribution/'+ad.accountKey(source==='google'?'google:owner':'owner'),d=f.db.get(key);
   f.db.set(key,{...d,firstTrialAt:Date.now()-TRIAL_MS-10000,checkedAt:0});f.expire();
   assert.equal((await f.request('checkout',{headers,body:{...body,tier:'monthly',billingCountry:country,billingState:state}})).status,200);
   const c=f.lastCheckout(),p=f.price(c.line_items[0].price),inv={id:'in_fixed',status:'paid',billing_reason:'subscription_create',amount_paid:amount,currency,customer_address:{country,state},subscription:'sub_fixed',status_transitions:{paid_at:Math.floor(Date.now()/1000)}};
   f.setSubs([f.paid({id:'sub_fixed',metadata:c.subscription_data.metadata,currency,latest_invoice:inv,items:{data:[{price:p,quantity:1,current_period_end:Math.floor(Date.now()/1000)+86400}]}})]);
   await f.hook('invoice.paid',true,'mock-valid',{...inv,billing_reason:'subscription_cycle'});
   assert.equal(f.sentEvents.filter(e=>e.event_name==='Purchase').length,0);
   await f.hook('invoice.paid',true,'mock-valid',inv);await f.hook('invoice.paid',true,'mock-valid',inv);
   if(source==='meta'){
    const purchases=f.sentEvents.filter(e=>e.event_name==='Purchase');assert.equal(purchases.length,1);assert.deepEqual(purchases[0].custom_data,{value:amount/100,currency:currency.toUpperCase()});
   }else{
    const access=await f.request('access',{headers,body});const first=access.body.googleAdsEvents.find(e=>e.name==='FirstPurchase');
    assert.equal(first?.value,amount/100);assert.equal(first?.currency,currency.toUpperCase());assert.equal(f.sentEvents.length,0);
   }
  }
 }
});
