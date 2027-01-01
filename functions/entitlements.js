'use strict';
const DAY=86400000;
const TRIAL_MS=7*DAY;
const PRICES={
 monthly:{amount:29900,interval:'month'},yearly:{amount:299000,interval:'year'},
 monthly_eur:{amount:1199,interval:'month',currency:'eur'},yearly_eur:{amount:11999,interval:'year',currency:'eur'},
 monthly_usd:{amount:1299,interval:'month',currency:'usd'},yearly_usd:{amount:12999,interval:'year',currency:'usd'}
};
const priceKey=(tier,currency='czk')=>['monthly','yearly'].includes(tier)&&['czk','eur','usd'].includes(currency)?tier+(currency==='czk'?'':'_'+currency):null;
const millis=x=>typeof x==='number'?x:x?.toMillis?.()??0;
function entitlement(data,now=Date.now()){
 const trialEndsAt=millis(data.trialEndsAt), paidUntil=millis(data.paidUntil);
 const subscribed=paidUntil>now;
 const active=subscribed||trialEndsAt>now;
 return {active,kind:subscribed?'paid':trialEndsAt>now?'trial':'expired',trialEndsAt,paidUntil,
  accessUntil:Math.max(trialEndsAt,paidUntil),remainingDays:Math.max(0,Math.ceil((trialEndsAt-now)/DAY)),
  hasCustomer:!!data.customerId,plan:subscribed?data.plan??null:null,cancelAtPeriodEnd:subscribed&&data.cancelAtPeriodEnd===true};
}
function validPrice(price,tier,expected=PRICES[tier]){
 return !!expected&&price?.currency===(expected.currency||'czk')&&price.unit_amount===expected.amount&&price.recurring?.interval===expected.interval&&price.recurring?.interval_count===1&&price.recurring?.usage_type==='licensed';
}
function paidEntitlement(subscriptions,customer,uid,priceIds,now=Date.now(),blockedInvoices=new Set(),legacyPrices={}){
 let best={paidUntil:0,plan:null,cancelAtPeriodEnd:false};
 for(const sub of subscriptions){
  if((typeof sub.customer==='string'?sub.customer:sub.customer?.id)!==customer||sub.metadata?.firebaseUid!==uid||sub.status!=='active'||sub.latest_invoice?.status!=='paid'||blockedInvoices.has(sub.latest_invoice.id))continue;
  for(const item of sub.items?.data??[]){
   const currentPlan=Object.keys(priceIds).find(k=>priceIds[k]===item.price?.id);
   const legacy=legacyPrices[item.price?.id];
   const plan=currentPlan?.split('_')[0]||legacy?.tier;
   if(!plan||!validPrice(item.price,plan,currentPlan?PRICES[currentPlan]:legacy)||item.quantity!==1||sub.currency&&sub.currency!==item.price.currency||sub.latest_invoice?.currency&&sub.latest_invoice.currency!==item.price.currency)continue;
   const until=1000*(item.current_period_end??sub.current_period_end??0);
   if(until>now&&until>best.paidUntil)best={paidUntil:until,plan,cancelAtPeriodEnd:!!sub.cancel_at_period_end};
  }
 }
 return best;
}
module.exports={TRIAL_MS,PRICES,priceKey,millis,entitlement,validPrice,paidEntitlement};
