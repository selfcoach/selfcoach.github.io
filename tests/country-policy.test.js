'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {policy,validatePolicy,routeFor,modeFor,freshTotals,recordInvoice,recordSubscription,recordSession,decision,billingMismatch,scanStripe,annualCost}=require('../functions/country-policy');
const invoice=(country,total,state)=>({status:'paid',customer_address:{country,state},currency:'czk',total});
test('configuration uses explicit reviewed direct and managed markets; all other countries fail closed',()=>{
 assert.equal(validatePolicy(),policy);
 assert.equal(routeFor('CZ',policy,false,false).route,'direct-cz');
 assert.equal(routeFor('SK',policy,false,true).route,'direct-eu');
 assert.equal(routeFor('US',policy,false,false,'CA').route,'direct-us');
 for(const c of policy.euCountries){assert.equal(routeFor(c,policy,true,true).route,'direct-eu',c);assert.equal(routeFor(c,policy,true,false).mode,'blocked',c);}
 for(const c of ['AU','NZ','NO','IS','CH'])assert.equal(routeFor(c,policy,true,false).route,'direct-international',c);
 for(const c of ['GB','KR','TR','MX','CA']){assert.equal(routeFor(c,policy,true,false).route,'managed-international',c);assert.equal(routeFor(c,policy,false,false).mode,'blocked',c);}
 for(const c of policy.countryCodes.filter(c=>!Object.hasOwn(policy.countries,c)))assert.equal(routeFor(c,policy,true,true).mode,'blocked',c);
 assert.equal(routeFor('CH',{...policy,foreignDirectReviewed:false},true,false).mode,'blocked');
 assert.equal(routeFor('GB',policy,false,true).mode,'blocked');
 assert.equal(routeFor('GB',policy,true,true).route,'managed-international');
 assert.equal(routeFor('SK',{...policy,foreignDirectReviewed:false},false,true).mode,'blocked');
 assert.equal(modeFor('US',{...policy,usStateModes:{CA:'blocked'}},'CA'),'blocked');
 assert.throws(()=>validatePolicy({...policy,countries:{GB:'direct'}}));
 assert.throws(()=>validatePolicy({...policy,countries:{CL:'managed'}}));
 assert.throws(()=>validatePolicy({...policy,defaultMode:'direct'}));
});
test('EU is combined; safety warning and hard stop include new subscription forecast',()=>{
 const t=freshTotals();recordInvoice(t,invoice('SK',13000000));recordInvoice(t,invoice('DE',500000));
 recordInvoice(t,invoice('CZ',99999999));
 assert.equal(decision(t,'eu','monthly').status,'warning');
 recordInvoice(t,invoice('FR',4400000));
 assert.equal(decision(t,'eu','monthly').allow,false);
 assert.equal(t.eu.amount,17900000);
});
test('US monitoring remains informational, state-specific and never gates direct checkout',()=>{
 const t=freshTotals();for(let i=0;i<68;i++)recordInvoice(t,invoice('US',19900,'California'));
 assert.equal(decision(t,'us','monthly',policy,'CA').allow,false);
 assert.equal(decision(t,'us','monthly',policy,'NY').status,'ok');
 recordInvoice(t,invoice('US',19900,null));
 assert.equal(decision(t,'us','yearly',policy,'NY').reason,'unknown-us-state');
 assert.equal(routeFor('US',policy,true,false,'NY').route,'direct-us');
 recordInvoice(t,{...invoice('US',1000,'CA'),currency:'usd'});
 assert.equal(decision(t,'eu','monthly').allow,true);
 assert.equal(decision(t,'us','monthly',policy,'CA').allow,false);
});
test('active subscriptions use actual price and open sessions reserve a year; managed sale excluded',()=>{
 const t=freshTotals();
 recordSubscription(t,{status:'active',metadata:{tier:'yearly',billingCountry:'SK',billingRoute:'direct-eu'},items:{data:[{price:{unit_amount:19900,currency:'czk',recurring:{interval:'month',interval_count:1}},quantity:1}]}});
 recordSession(t,{mode:'subscription',metadata:{tier:'yearly',billingCountry:'SK',billingRoute:'direct-eu'}});
 recordInvoice(t,{...invoice('SK',99999),parent:{subscription_details:{metadata:{billingRoute:'managed-international',billingCountry:'SK'}}}});
 assert.equal(t.eu.amount,19900*12+annualCost('yearly').amount);
 assert.equal(t.eu.count,13);
});
test('incomplete account signals fail closed and address mismatches require review',async()=>{
 const stripe={invoices:{list:async function*(){yield {...invoice('SK',1000),currency:'eur'};}},subscriptions:{list:async function*(){}},checkout:{sessions:{list:async function*(){}}}};
 const t=await scanStripe(stripe);
 assert.equal(decision(t,'eu','monthly').allow,false);
 assert.equal(billingMismatch({billingRoute:'direct-us',billingCountry:'US',billingState:'CA'},'US','New York'),true);
 assert.equal(billingMismatch({billingRoute:'direct-us',billingCountry:'US',billingState:'CA'},'US','California'),false);
 assert.equal(billingMismatch({billingRoute:'direct-cz',billingCountry:'CZ'},'SK'),true);
});
