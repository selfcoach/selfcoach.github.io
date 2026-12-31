'use strict';
// Advertising attribution only. Never accept or send account names, email, plan, training,
// health, card, invoice identifiers, arbitrary URLs or free-form campaign labels.
const {createHash}=require('node:crypto');
const DAY=86400000, WINDOW=60*DAY, CONSENT_WINDOW=180*DAY;
const ORIGIN='https://selfcoachendurance.eu', PIXEL='1527817699220058';
const CLICK=/^[A-Za-z0-9_-]{10,250}$/, ID=/^\d{1,24}$/, UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const sourceNames=new Map([['fb','facebook'],['facebook','facebook'],['ig','instagram'],['instagram','instagram'],['meta','meta'],['msg','messenger'],['an','audience-network']]);
const digest=s=>createHash('sha256').update('selfcoach-ad-v1:'+s).digest('hex');
const string=x=>typeof x==='string'?x:'';
const expiry=x=>typeof x==='number'?x:(x?.toMillis?.()??0);
const accountKey=uid=>digest('account:'+uid);
function currencyDivisor(c){if(!/^[A-Z]{3}$/.test(c))return 0;try{const n=new Intl.NumberFormat('en',{style:'currency',currency:c}).resolvedOptions().maximumFractionDigits;return ['ISK','UGX'].includes(c)?100:10**n;}catch{return 0;}}
function attribution(input,now=Date.now()){
 if(!input||typeof input!=='object'||!UUID.test(string(input.visitId)))return null;
 const at=Number(input.clickedAt);
 if(!Number.isSafeInteger(at)||at<now-WINDOW||at>now+60000)return null;
 const fbclid=CLICK.test(string(input.fbclid))?input.fbclid:'';
 const source=sourceNames.get(string(input.source).toLowerCase())||(fbclid?'meta':'');
 const paid=['paid_social','cpc','paid'].includes(input.medium)&&!!source;
 if(!source||(!paid&&!fbclid))return null;
 const validId=x=>ID.test(string(x))?x:'';
 return {visitId:input.visitId.toLowerCase(),clickedAt:Math.min(at,now),source,traffic:paid?'paid':'meta-referral',campaignId:validId(input.campaignId),adSetId:validId(input.adSetId),adId:validId(input.adId),fbc:fbclid?'fb.1.'+Math.min(at,now)+'.'+fbclid:''};
}
function choice(input,now=Date.now()){
 if(!input||input.version!==1||!['allow','deny'].includes(input.decision))return null;
 const at=Number(input.decidedAt);
 if(!Number.isSafeInteger(at)||at<=0||at>now+60000||at<now-CONSENT_WINDOW)return null;
 const a=input.decision==='allow'?attribution(input.attribution,now):null;
 return {allowed:input.decision==='allow',decidedAt:Math.min(at,now),expiresAt:Math.min(at,now)+CONSENT_WINDOW,attribution:a};
}
function startMarketing(input,ua,now=Date.now()){
 const c=choice(input,now);
 if(!c?.allowed||!c.attribution)return null;
 return {...c,userAgent:string(ua).slice(0,512),firstTrialAt:now};
}
function updateMarketing(old,input,ua,now=Date.now()){
 if(!old)return null; // No retroactive acquisition attribution for existing accounts.
 const c=choice(input,now);
 if(!old.allowed||!old.attribution)return old; // Never recover a revoked / expired click.
 if(expiry(old.expiresAt)<=now||old.attribution.clickedAt+WINDOW<=now)return {allowed:false,decidedAt:now,expiresAt:now,attribution:null};
 if(c&&!c.allowed&&c.decidedAt>=old.decidedAt)return {allowed:false,decidedAt:c.decidedAt,expiresAt:c.expiresAt,attribution:null};
 if(c?.allowed&&c.decidedAt>=old.decidedAt&&string(ua)&&old.userAgent!==string(ua).slice(0,512))return {...old,userAgent:string(ua).slice(0,512)};
 return old;
}
function allowed(m,now=Date.now()){return !!(m?.allowed&&m.attribution&&expiry(m.expiresAt)>now&&m.attribution.clickedAt+WINDOW>now);}
function acquisitionEvent(name,identity,at,attr,ua,extra={}){
 if(!['PageView','CompleteRegistration','StartTrial','Purchase'].includes(name)||!attr)return null;
 const result={id:digest(name+':'+identity),name,time:Math.floor(at/1000),attribution:attr,userAgent:string(ua).slice(0,512)};
 if(name==='Purchase'){
  const value=Number(extra.amountMinor),currency=string(extra.currency).toUpperCase();
  // Stripe amounts are expressed in the currency's minor unit. No payment instrument details.
  const divisor=currencyDivisor(currency);if(!Number.isSafeInteger(value)||value<=0||value>100000000||!divisor)return null;
  result.value=value/divisor;result.currency=currency;
 }
 return result;
}
function payload(event){
 // The Meta click identifier suffices for deterministic click matching; no hashed email, IP,
 // Firebase UID, Stripe identifier, health or training attributes. URL is always canonical root.
 if(!event?.attribution?.fbc||!event.userAgent)return null;
 const p={event_name:event.name,event_time:event.time,event_id:event.id,action_source:'website',event_source_url:ORIGIN+'/',user_data:{fbc:event.attribution.fbc,client_user_agent:event.userAgent}};
 if(event.name==='Purchase')p.custom_data={value:event.value,currency:event.currency};
 return p;
}
function summary(event){const a=event.attribution;return {event:event.name,eventTime:event.time,source:a.source,traffic:a.traffic,campaignId:a.campaignId,adSetId:a.adSetId,adId:a.adId, ...(event.name==='Purchase'?{value:event.value,currency:event.currency}:{})};}
function validPaidInvoice(invoice,subs,uid,customer,prices,validPrice){
 if(invoice?.status!=='paid'||invoice.billing_reason!=='subscription_create'||!invoice.id||!Number.isSafeInteger(invoice.amount_paid)||invoice.amount_paid<=0||!currencyDivisor(string(invoice.currency).toUpperCase()))return false;
 const sid=invoice.parent?.subscription_details?.subscription??invoice.subscription;
 const s=subs.find(s=>(typeof sid==='string'?sid:sid?.id)===s.id&&s.metadata?.firebaseUid===uid&&(typeof s.customer==='string'?s.customer:s.customer?.id)===customer&&s.status==='active'&&s.latest_invoice?.id===invoice.id&&s.latest_invoice?.status==='paid');
 return !!s?.items?.data?.some(i=>i.quantity===1&&Object.keys(prices).some(k=>i.price?.id===prices[k]&&validPrice(i.price,k)));
}
// Firestore documents contain only compact campaign dimensions and opaque one-way event IDs, not click identifiers or browser user agents.
// A short lease prevents concurrent sends; Meta deduplicates all retries with the stable event_id.
function service({db,timestamp,loadToken,tokenFailure=()=>'token-unavailable',fetchFn=fetch,now=Date.now,log=()=>{}}){
 async function record(event,canSend=async()=>true){
  if(!event)return {delivery:'not-eligible'};
  const ref=db.collection('marketingEvents').doc(event.id),p=payload(event),t=now();
  const deliver=!!p&&t-event.time*1000<7*DAY;
  const claim=await db.runTransaction(async tx=>{
   const d=(await tx.get(ref)).data();
   if(d?.delivery==='sent'||d?.delivery==='not-eligible')return {delivery:d.delivery};
   if(d?.leaseUntil>t||d?.retryAfter>t)return {delivery:'pending',retryAfter:Math.max(d.leaseUntil||0,d.retryAfter||0)};
   if(!d)tx.create(ref,{...summary(event),createdAt:timestamp(t),expiresAt:timestamp(t+180*DAY),delivery:deliver?'pending':'not-eligible',leaseUntil:deliver?t+15000:0});
   else if(deliver)tx.update(ref,{leaseUntil:t+15000});
   else tx.update(ref,{delivery:'not-eligible',leaseUntil:0,deliveryError:null});
   return deliver?{claimed:true}:{delivery:'not-eligible'};
  });
  if(!claim.claimed)return claim;
  async function defer(reason){
   const retryAfter=now()+5*60000;
   log('Advertising event delivery pending: '+reason);
   try{await ref.set({delivery:'pending',leaseUntil:0,retryAfter,deliveryError:reason},{merge:true});}catch{}
   return {delivery:'pending',retryAfter};
  }
  async function ineligible(){await ref.set({delivery:'not-eligible',leaseUntil:0,deliveryError:null},{merge:true});return {delivery:'not-eligible'};}
  try{
   if(!await canSend())return await ineligible();
   const token=await loadToken();
   if(!token){const detail=tokenFailure();return await defer(/^(?:token-unavailable|token-invalid|token-request-failed|token-http-[1-5][0-9]{2})$/.test(detail)?detail:'token-unavailable');}
   if(!await canSend())return await ineligible();
   const res=await fetchFn('https://graph.facebook.com/v25.0/'+PIXEL+'/events',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({data:[p],access_token:token}),signal:AbortSignal.timeout(3500)});
   const data=await res.json();
   if(!res.ok||data.events_received!==1){
    const code=Number.isSafeInteger(data?.error?.code)?data.error.code:0,sub=Number.isSafeInteger(data?.error?.error_subcode)?data.error.error_subcode:0;
    return await defer('meta-http-'+res.status+'-code-'+code+'-subcode-'+sub);
   }
   await ref.set({delivery:'sent',leaseUntil:0,retryAfter:0,deliveryError:null,sentAt:timestamp(now())},{merge:true});
   return {delivery:'sent'};
  }catch{return await defer('transport-or-store');}
 }

 return {record};
}
// Google Ads uses only a consented, browser-bound click reference. The click ID
// is validated but never persisted on our server; the Google tag handles its own cookies.
const GOOGLE_WINDOW=30*DAY, GOOGLE_TRIAL_WINDOW=7*DAY;
function googleChoice(input,now=Date.now()){
 if(input?.version!==1||!['allow','deny'].includes(input.decision))return null;
 const at=input.decidedAt;
 if(!Number.isSafeInteger(at)||at<now-CONSENT_WINDOW||at>now+60000)return null;
 const a=input.attribution,clicked=a?.clickedAt;
 const valid=input.decision==='allow'&&UUID.test(string(a?.visitId))&&['gclid','gbraid','wbraid'].includes(a?.kind)&&CLICK.test(string(a?.clickId))&&Number.isSafeInteger(clicked)&&clicked>=now-GOOGLE_WINDOW&&clicked<=now+60000;
 return {allowed:input.decision==='allow',decidedAt:Math.min(at,now),attribution:valid?{visitId:a.visitId.toLowerCase(),clickedAt:Math.min(clicked,now)}:null};
}
function startGoogle(input,now=Date.now()){
 const c=googleChoice(input,now);
 return c?.allowed&&c.attribution&&now-c.attribution.clickedAt<=GOOGLE_TRIAL_WINDOW?{...c,firstTrialAt:now,expiresAt:Math.min(now+CONSENT_WINDOW,c.attribution.clickedAt+GOOGLE_WINDOW)}:null;
}
function googleAllowed(m,now=Date.now()){return !!(m?.allowed&&m.attribution&&expiry(m.expiresAt)>now&&m.attribution.clickedAt+GOOGLE_WINDOW>now);}
function googleRevoked(m,input,now=Date.now()){
 const c=googleChoice(input,now);
 return !googleAllowed(m,now)||!!(c&&!c.allowed&&c.decidedAt>=m.decidedAt);
}
function googleEvents(m,input,uid,now=Date.now()){
 const c=googleChoice(input,now);
 if(googleRevoked(m,input,now)||!c?.allowed||!c.attribution||c.attribution.visitId!==m.attribution.visitId)return [];
 const events=[];
 if(now-m.firstTrialAt<=GOOGLE_TRIAL_WINDOW)events.push({name:'StartTrial',id:digest('google-trial:'+uid)});
 if(m.purchase&&now-m.purchase.at<=GOOGLE_WINDOW){
  const e=acquisitionEvent('Purchase','google:'+uid,m.purchase.at,m.attribution,'',m.purchase);
  if(e)events.push({name:'FirstPurchase',id:e.id,value:e.value,currency:e.currency});
 }
 return events;
}
module.exports={GOOGLE_WINDOW,googleChoice,startGoogle,googleAllowed,googleRevoked,googleEvents,ORIGIN,PIXEL,accountKey,WINDOW,CONSENT_WINDOW,attribution,choice,startMarketing,updateMarketing,allowed,acquisitionEvent,payload,summary,validPaidInvoice,service};
