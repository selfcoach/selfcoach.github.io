'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const ad=require('../functions/marketing');
test('Meta sends only to the new Selfcoach business dataset',()=>assert.equal(ad.PIXEL,'1527817699220058'));
const now=Date.now(),a={visitId:'a1234567-1234-1234-1234-123456789abc',clickedAt:now,source:'ig',medium:'paid_social',campaignId:'1234',adSetId:'456',adId:'789',fbclid:'AbCdEf_0123456789'};
const opt={version:1,decision:'allow',decidedAt:now,attribution:a};
test('explicit consent and validated attribution required; old or unknown inputs fail closed',()=>{
 assert.equal(ad.startMarketing({},'agent',now),null);
 assert.equal(ad.startMarketing({...opt,decision:'deny'},'agent',now),null);
 assert.equal(ad.startMarketing({...opt,attribution:{...a,source:'unknown',fbclid:''}},'agent',now),null);
 assert.equal(ad.startMarketing({...opt,attribution:{...a,clickedAt:now-ad.WINDOW-1}},'agent',now),null);
 assert.equal(ad.startMarketing(opt,'agent',now).attribution.source,'instagram');
 assert.equal(ad.updateMarketing(null,opt,'agent',now),null);
});
test('revocation and expiry suppress further attribution',()=>{
 const m=ad.startMarketing(opt,'agent',now);
 assert.equal(ad.allowed(m,now),true);
 assert.equal(ad.allowed({...m,expiresAt:{toMillis:()=>m.expiresAt}},now),true);
 const denied=ad.updateMarketing(m,{...opt,decision:'deny',decidedAt:now+1},'agent',now+1);
 assert.equal(ad.allowed(denied,now+1),false);
 assert.equal(ad.updateMarketing(denied,opt,'agent',now+2),denied);
 assert.equal(ad.allowed(m,now+ad.WINDOW+1),false);
});
test('no account, training, payment instrument or arbitrary URL data in event; stable IDs; currency correct',()=>{
 const m=ad.startMarketing({...opt,attribution:{...a,campaignId:'name@example.test',email:'secret@example.test',health:'private'}},'browser',now);
 const e=ad.acquisitionEvent('Purchase','private-account-id',now,m.attribution,m.userAgent,{amountMinor:29900,currency:'czk',email:'private@example.test'});
 const p=ad.payload(e);
 assert.deepEqual(p.custom_data,{value:299,currency:'CZK'});
 assert.equal(p.event_source_url,ad.ORIGIN+'/');assert.deepEqual(Object.keys(p.user_data).sort(),['client_user_agent','fbc']);
 assert.equal(e.id,ad.acquisitionEvent('Purchase','private-account-id',now,m.attribution,'other',{amountMinor:299000,currency:'czk'}).id);
 assert.doesNotMatch(JSON.stringify(p),/private-account-id|private@example.test|secret@example.test|health/);
 assert.equal(ad.payload({...e,attribution:{...m.attribution,fbc:''}}),null);
 assert.equal(ad.acquisitionEvent('Purchase','u',now,m.attribution,'browser',{amountMinor:0,currency:'CZK'}),null);
 assert.equal(ad.acquisitionEvent('Purchase','u',now,m.attribution,'browser',{amountMinor:1000,currency:'JPY'}).value,1000);
 assert.equal(ad.acquisitionEvent('Purchase','u',now,m.attribution,'browser',{amountMinor:999,currency:'EUR'}).value,9.99);
 assert.equal(ad.summary(e).campaignId,'');
 assert.doesNotMatch(JSON.stringify(ad.summary(e)),/browser|AbCdEf|private-account-id/);
});
test('only actual positive paid first invoice for reconciled active subscription and correct price is eligible',()=>{
 const invoice={id:'in_1',status:'paid',billing_reason:'subscription_create',amount_paid:29900,currency:'czk',subscription:'sub_1'};
 const subs=[{id:'sub_1',customer:'cus_1',status:'active',metadata:{firebaseUid:'u'},latest_invoice:{id:'in_1',status:'paid'},items:{data:[{quantity:1,price:{id:'price_1'}}]}}];
 const valid=i=>ad.validPaidInvoice(i,subs,'u','cus_1',{monthly:'price_1'},()=>true);
 assert.equal(valid(invoice),true);
 for(const change of [{amount_paid:0},{billing_reason:'subscription_cycle'},{status:'open'},{subscription:'wrong'},{id:'other'}])assert.equal(valid({...invoice,...change}),false);
});
test('server deduplicates events, does not deliver revoked consent or missing click ID, never exposes token in summaries',async()=>{
 const rows=new Map(),ref=id=>({id,set:async d=>rows.set(id,{...rows.get(id),...d})});
 const db={collection:()=>({doc:ref}),runTransaction:async fn=>fn({get:async r=>({data:()=>rows.get(r.id)}),create:(r,d)=>{assert(!rows.has(r.id));rows.set(r.id,d)},update:(r,d)=>rows.set(r.id,{...rows.get(r.id),...d})})};
 let calls=0;
 const m=ad.startMarketing(opt,'browser',now);
 const svc=ad.service({db,timestamp:n=>n,loadToken:async()=>'private-token',now:()=>now,fetchFn:async(_url,params)=>{calls++;assert.equal(JSON.parse(params.body).access_token,'private-token');return {ok:true,json:async()=>({events_received:1})}}});
 const e=ad.acquisitionEvent('StartTrial','uid',now,m.attribution,'browser');
 await svc.record(e);await svc.record(e);assert.equal(calls,1);assert.equal(rows.get(e.id).delivery,'sent');assert.doesNotMatch(JSON.stringify(rows.get(e.id)),/private-token|AbCdEf|browser/);
 await svc.record(ad.acquisitionEvent('CompleteRegistration','uid',now,m.attribution,'browser'),async()=>false);assert.equal(calls,1);
});
test('pending delivery is retried only after the cooldown; confirmed delivery is terminal',async()=>{
 const rows=new Map(),ref=id=>({id,set:async d=>rows.set(id,{...rows.get(id),...d})});
 const db={collection:()=>({doc:ref}),runTransaction:async fn=>fn({get:async r=>({data:()=>rows.get(r.id)}),create:(r,d)=>rows.set(r.id,d),update:(r,d)=>rows.set(r.id,{...rows.get(r.id),...d})})};
 let t=now,token=null,calls=0;
 const m=ad.startMarketing(opt,'browser',now),e=ad.acquisitionEvent('PageView',a.visitId,now,m.attribution,m.userAgent);
 const svc=ad.service({db,timestamp:n=>n,loadToken:async()=>token,now:()=>t,fetchFn:async()=>{calls++;return {ok:true,json:async()=>({events_received:1})}}});
 const first=await svc.record(e);assert.equal(first.delivery,'pending');assert.equal(first.retryAfter,t+300000);assert.equal(rows.get(e.id).deliveryError,'token-unavailable');
 token='mock';assert.equal((await svc.record(e)).delivery,'pending');assert.equal(calls,0);
 t+=300001;assert.equal((await svc.record(e)).delivery,'sent');assert.equal(calls,1);assert.equal(rows.get(e.id).deliveryError,null);
 assert.equal((await svc.record(e)).delivery,'sent');assert.equal(calls,1);
});
const g={version:1,decision:'allow',decidedAt:now,attribution:{visitId:a.visitId,clickedAt:now,kind:'gclid',clickId:'GoogleMock_0123456789'}};
test('Google requires explicit opt-in and valid recent paid click; no raw identifier or account in persisted attribution',()=>{
 const m=ad.startGoogle(g,now);assert.ok(m);assert.doesNotMatch(JSON.stringify(m),/GoogleMock/);
 for(const bad of [{...g,decision:'deny'},{...g,version:0},{...g,attribution:null},{...g,attribution:{...g.attribution,kind:'fbclid'}},{...g,attribution:{...g.attribution,clickId:'invalid'}},{...g,attribution:{...g.attribution,clickedAt:now-8*86400000}}])assert.equal(ad.startGoogle(bad,now),null);
 assert.equal(ad.googleEvents(m,null,'private-account',now).length,0);
 assert.equal(ad.googleEvents(m,{...g,attribution:{...g.attribution,visitId:'a1234567-1234-1234-1234-123456789abd'}},'private-account',now).length,0);
 const e=ad.googleEvents(m,g,'private-account',now);assert.equal(e.length,1);assert.equal(e[0].name,'StartTrial');assert.match(e[0].id,/^[a-f0-9]{64}$/);assert.doesNotMatch(JSON.stringify(e),/private-account|GoogleMock/);
 assert.deepEqual(ad.googleEvents(m,g,'private-account',now),e);
 assert.equal(ad.googleEvents(m,{...g,decision:'deny'},'private-account',now).length,0);
 assert.equal(ad.googleEvents(m,g,'private-account',now+ad.GOOGLE_WINDOW+1).length,0);
 const p=ad.googleEvents({...m,purchase:{amountMinor:29900,currency:'czk',at:now}},g,'private-account',now);assert.equal(p[1].name,'FirstPurchase');assert.equal(p[1].value,299);assert.equal(p[1].currency,'CZK');
});
