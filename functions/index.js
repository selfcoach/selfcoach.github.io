'use strict';
const {onRequest}=require('firebase-functions/v2/https');
const {defineSecret,defineString,defineBoolean}=require('firebase-functions/params');
const {initializeApp}=require('firebase-admin/app');
const {getAuth}=require('firebase-admin/auth');
const {getFirestore,Timestamp,FieldValue}=require('firebase-admin/firestore');
const {randomUUID}=require('node:crypto');
const Stripe=require('stripe');
const {TRIAL_MS,millis,entitlement,validPrice,paidEntitlement}=require('./entitlements');
initializeApp();
const db=getFirestore(), auth=getAuth();
const KEY=defineSecret('STRIPE_SECRET_KEY'), WEBHOOK=defineSecret('STRIPE_WEBHOOK_SECRET');
const MONTH=defineString('STRIPE_MONTHLY_PRICE_ID'), YEAR=defineString('STRIPE_YEARLY_PRICE_ID');
const ORIGIN=defineString('SELFCOACH_ORIGIN',{default:'https://selfcoach-b0622.web.app'});
const LIVE=defineBoolean('STRIPE_LIVE_MODE',{default:false});
const billingRef=uid=>db.collection('billing').doc(uid), mapping=id=>db.collection('stripeCustomers').doc(id);
const ts=ms=>Timestamp.fromMillis(ms);
class HttpError extends Error{constructor(status,message){super(message);this.status=status;}}
function stripeClient(){
 const secret=KEY.value();
 if(!secret.startsWith(LIVE.value()?'sk_live_':'sk_test_')&&!secret.startsWith(LIVE.value()?'rk_live_':'rk_test_'))throw new Error('Stripe mode mismatch');
 return new Stripe(secret,{maxNetworkRetries:2,timeout:15000});
}
const priceIds=()=>({monthly:MONTH.value(),yearly:YEAR.value()});
async function verified(req){
 const match=/^Bearer (.+)$/.exec(req.get('Authorization')||'');
 if(!match)throw new HttpError(401,'Přihlas se.');
 let token;try{token=await auth.verifyIdToken(match[1],true);}catch{throw new HttpError(401,'Přihlas se znovu.');}
 if(token.email_verified!==true)throw new HttpError(403,'Nejdřív ověř e-mail.');
 return token;
}
async function ensureTrial(uid){
 const ref=billingRef(uid);
 return db.runTransaction(async tx=>{
  const snap=await tx.get(ref);
  if(snap.exists)return snap.data();
  const now=Date.now(), end=now+TRIAL_MS;
  const data={createdAt:ts(now),trialEndsAt:ts(end),paidUntil:ts(0),accessUntil:ts(end),syncVersion:0};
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
 const items=[];for await(const s of stripe.subscriptions.list({customer,status:'all',limit:100})){items.push(s);if(items.length>1000)throw new Error('Unexpected subscription count');}return items;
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
 const paid=paidEntitlement(subs,customer,uid,priceIds());
 await db.runTransaction(async tx=>{
  const d=(await tx.get(ref)).data();
  if(d?.customerId!==customer)throw new Error('Customer ownership mismatch');
  if(d.syncVersion!==version)return;
  tx.update(ref,{paidUntil:ts(paid.paidUntil),accessUntil:ts(Math.max(millis(d.trialEndsAt),paid.paidUntil)),
   plan:paid.plan,cancelAtPeriodEnd:paid.cancelAtPeriodEnd,lastStripeCheck:ts(Date.now())});
 });
 return subs;
}
async function webhook(req,res){
 const stripe=stripeClient();let event;
 try{event=stripe.webhooks.constructEvent(req.rawBody,req.get('Stripe-Signature'),WEBHOOK.value());}
 catch{return res.status(400).send('Invalid signature');}
 if(event.livemode!==LIVE.value())return res.status(400).send('Mode mismatch');
 const types=['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed',
  'customer.subscription.created','customer.subscription.updated','customer.subscription.deleted','customer.subscription.paused','customer.subscription.resumed',
  'invoice.paid','invoice.payment_failed','invoice.voided','invoice.marked_uncollectible'];
 if(!types.includes(event.type))return res.json({received:true});
 const c=event.data.object.customer,customer=typeof c==='string'?c:c?.id;
 if(customer){
  const m=await mapping(customer).get();
  if(m.exists)await reconcile(stripe,m.data().uid,customer);
 }
 return res.json({received:true});
}
exports.billing=onRequest({region:'europe-west1',secrets:[KEY,WEBHOOK],maxInstances:5,timeoutSeconds:90},async(req,res)=>{
 res.set('Cache-Control','no-store');
 try{
  if(req.method!=='POST')throw new HttpError(405,'Použij POST.');
  const route=req.path.split('/').filter(Boolean).at(-1);
  if(route==='webhook')return await webhook(req,res);
  if(!['access','checkout','portal'].includes(route))throw new HttpError(404,'Neznámá akce.');
  if(req.get('Origin')&&req.get('Origin')!==ORIGIN.value())throw new HttpError(403,'Nedůvěryhodný původ.');
  const token=await verified(req), uid=token.uid;
  let data=await ensureTrial(uid);
  if(route==='access'){
   // Stripe sends webhooks. Refresh additionally on return / at most once per fifteen minutes (manual retry is throttled).
   if(data.customerId&&Date.now()-millis(data.lastStripeCheck)>(req.body?.refresh===true?10000:900000)){
    try{await reconcile(stripeClient(),uid,data.customerId);data=(await billingRef(uid).get()).data();}
    catch{console.warn('Stripe refresh failed; using last verified expiry');}
   }
   return res.json({ ...entitlement(data),testMode:!LIVE.value(),serverNow:Date.now()});
  }
  const stripe=stripeClient();
  if(route==='portal'){
   if(!data.customerId)throw new HttpError(409,'Zatím nemáš předplatné.');
   const portal=await stripe.billingPortal.sessions.create({customer:data.customerId,return_url:ORIGIN.value()+'/'});
   return res.json({url:portal.url});
  }
  const tier=req.body?.tier, ids=priceIds();
  if(!Object.hasOwn(ids,tier))throw new HttpError(400,'Vyber tarif.');
  if(entitlement(data).kind==='trial')throw new HttpError(409,'Zkušební období ještě běží. Platba je možná až po jeho konci.');
  if(entitlement(data).kind==='paid')throw new HttpError(409,'Předplatné již máš. Použij správu předplatného.');
  const release=await lock(uid);
  try{
   const customer=await ensureCustomer(stripe,token);
   const subs=await reconcile(stripe,uid,customer);
   if(subs.some(s=>!['canceled','incomplete_expired'].includes(s.status)))throw new HttpError(409,'Už existuje rozpracované nebo aktivní předplatné. Použij správu předplatného.');
   const price=await stripe.prices.retrieve(ids[tier]);
   if(!price.active||!validPrice(price,tier))throw new Error('Price configuration mismatch');
   const sessions=await stripe.checkout.sessions.list({customer,status:'open',limit:100});
   for(const s of sessions.data){
    if(s.mode==='subscription'&&s.metadata?.firebaseUid===uid&&s.metadata?.tier===tier&&s.url)return res.json({url:s.url});
    if(s.mode==='subscription'&&s.metadata?.firebaseUid===uid)await stripe.checkout.sessions.expire(s.id);
   }
   const session=await stripe.checkout.sessions.create({mode:'subscription',customer,payment_method_types:['card'],
    line_items:[{price:price.id,quantity:1}],client_reference_id:uid,metadata:{firebaseUid:uid,tier},
    subscription_data:{metadata:{firebaseUid:uid,tier}},success_url:ORIGIN.value()+'/?billing=success',
    cancel_url:ORIGIN.value()+'/?billing=canceled',allow_promotion_codes:false});
   return res.json({url:session.url});
  }finally{await release();}
 }catch(err){
  if(err instanceof HttpError)return res.status(err.status).json({error:err.message});
  console.error('Billing operation failed',err?.type||err?.code||err?.name||'Error');
  return res.status(500).json({error:'Předplatné právě nelze ověřit. Zkus to znovu.'});
 }
});
