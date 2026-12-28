const test=require('node:test');
const assert=require('node:assert/strict');
const {TRIAL_MS,entitlement,validPrice,paidEntitlement}=require('../functions/entitlements');
const now=Date.parse('2027-01-01T10:00:00Z');
const ids={monthly:'price_month',yearly:'price_year'};
const price=(id=ids.monthly)=>({id,currency:'czk',unit_amount:id===ids.monthly?29900:299000,recurring:{interval:id===ids.monthly?'month':'year',interval_count:1,usage_type:'licensed'}});
const sub=(over={})=>({customer:'cus_owner',metadata:{firebaseUid:'owner'},status:'active',latest_invoice:{id:'in_paid',status:'paid'},items:{data:[{price:price(),quantity:1,current_period_end:(now+86400000)/1000}]},...over});
test('exactly 7 days, expiry is exclusive, no renewal without payment',()=>{
 const d={trialEndsAt:now+TRIAL_MS,paidUntil:0};
 assert.equal(entitlement(d,now).kind,'trial');
 assert.equal(entitlement(d,now).remainingDays,7);
 assert.equal(entitlement(d,now+TRIAL_MS-1).active,true);
 assert.equal(entitlement(d,now+TRIAL_MS).active,false);
});
test('existing plan access expires and renew extends access',()=>{
 const d={trialEndsAt:now-1,paidUntil:now+86400000,plan:'monthly',cancelAtPeriodEnd:true};
 assert.equal(entitlement(d,now).kind,'paid');
 assert.equal(entitlement(d,now).cancelAtPeriodEnd,true);
 assert.equal(entitlement(d,now+86400000).active,false);
});
test('wrong price or wrong currency cannot grant access',()=>{
 assert.equal(validPrice(price(),'monthly'),true);
 assert.equal(validPrice(price(ids.yearly),'yearly'),true);
 assert.equal(validPrice({...price(),currency:'usd'},'monthly'),false);
 assert.equal(validPrice({...price(),unit_amount:100},'monthly'),false);
 const x=sub({items:{data:[{price:{...price(),unit_amount:1},quantity:1,current_period_end:(now+86400000)/1000}]}});
 assert.equal(paidEntitlement([x],'cus_owner','owner',ids,now).paidUntil,0);
});
test('subscription identity, customer and status are validated',()=>{
 const wrongUid=sub({metadata:{firebaseUid:'attacker'}}), wrongCustomer=sub({customer:'cus_other'});
 for(const s of [wrongUid,wrongCustomer,...['canceled','incomplete','unpaid','past_due','paused'].map(status=>sub({status}))]){
  assert.equal(paidEntitlement([s],'cus_owner','owner',ids,now).paidUntil,0);
 }
 assert.equal(paidEntitlement([sub()],'cus_owner','owner',ids,now).paidUntil,now+86400000);
});
test('item-level billing period, expired item, cancellation and legacy API',()=>{
 const s=sub({cancel_at_period_end:true});
 assert.equal(paidEntitlement([s],'cus_owner','owner',ids,now).cancelAtPeriodEnd,true);
 assert.equal(paidEntitlement([s],'cus_owner','owner',ids,now+86400000).paidUntil,0);
 delete s.items.data[0].current_period_end;s.current_period_end=(now+86400000)/1000;
 assert.equal(paidEntitlement([s],'cus_owner','owner',ids,now).paidUntil,now+86400000);
});
test('an active annual subscription wins over an older month',()=>{
 const annual=sub({items:{data:[{price:price(ids.yearly),quantity:1,current_period_end:(now+365*86400000)/1000}]}});
 assert.equal(paidEntitlement([sub(),annual],'cus_owner','owner',ids,now).plan,'yearly');
});

test('async payment, unpaid invoice or refund hold cannot grant access',()=>{
 assert.equal(paidEntitlement([sub({latest_invoice:{id:'in_open',status:'open'}})],'cus_owner','owner',ids,now).paidUntil,0);
 assert.equal(paidEntitlement([sub()],'cus_owner','owner',ids,now,new Set(['in_paid'])).paidUntil,0);
});
test('legacy catalog grants exactly the previously agreed paid price, never a new checkout price',()=>{
 const legacy={price_old:{tier:'monthly',amount:19900,interval:'month'}};
 const old={...price(),id:'price_old',unit_amount:19900};
 const s=sub({items:{data:[{price:old,quantity:1,current_period_end:(now+86400000)/1000}]}});
 assert.equal(validPrice(old,'monthly'),false);
 assert.equal(paidEntitlement([s],'cus_owner','owner',ids,now,new Set(),legacy).paidUntil,now+86400000);
 assert.equal(paidEntitlement([s],'cus_owner','owner',ids,now).paidUntil,0);
});
