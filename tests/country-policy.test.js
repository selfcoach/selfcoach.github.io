'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {policy,validatePolicy,routeFor,modeFor,freshTotals,recordInvoice,recordSubscription,recordSession,decision,billingMismatch,scanStripe,annualCost}=require('../functions/country-policy');
const invoice=(country,total,state)=>({status:'paid',customer_address:{country,state},currency:'czk',total});
test('configuration allows CZ, reviewed EU or US, defaults to managed and refuses unapproved checkout',()=>{
 assert.equal(validatePolicy(),policy);
 assert.equal(routeFor('CZ',policy,false,false).route,'direct-cz');
 assert.equal(routeFor('SK',policy,false,true).route,'direct-eu');
 assert.equal(routeFor('US',policy,false,true,'CA').route,'direct-us');
 assert.equal(routeFor('GB',policy,false,true).mode,'blocked');
 assert.equal(routeFor('GB',policy,true,true).route,'managed-international');
 assert.equal(routeFor('SK',{...policy,foreignDirectReviewed:false},false,true).mode,'blocked');
 assert.equal(modeFor('US',{...policy,usStateModes:{CA:'blocked'}},'CA'),'blocked');
 assert.throws(()=>validatePolicy({...policy,countries:{GB:'direct'}}));
});
test('EU is combined; safety warning and hard stop include new subscription forecast',()=>{
 const t=freshTotals();recordInvoice(t,invoice('SK',13000000));recordInvoice(t,invoice('DE',500000));
 recordInvoice(t,invoice('CZ',99999999));
 assert.equal(decision(t,'eu','monthly').status,'warning');
 recordInvoice(t,invoice('FR',4400000));
 assert.equal(decision(t,'eu','monthly').allow,false);
 assert.equal(t.eu.amount,17900000);
});
test('US threshold only applies to relevant state and unallocated state blocks direct',()=>{
 const t=freshTotals();for(let i=0;i<68;i++)recordInvoice(t,invoice('US',19900,'California'));
 assert.equal(decision(t,'us','monthly',policy,'CA').allow,false);
 assert.equal(decision(t,'us','monthly',policy,'NY').status,'ok');
 recordInvoice(t,invoice('US',19900,null));
 assert.equal(decision(t,'us','yearly',policy,'NY').reason,'unknown-us-state');
});
test('active subscriptions use actual price and open sessions reserve a year; managed sale excluded',()=>{
 const t=freshTotals();
 recordSubscription(t,{status:'active',metadata:{tier:'yearly',billingCountry:'SK',billingRoute:'direct-eu'},items:{data:[{price:{unit_amount:19900,currency:'czk',recurring:{interval:'month',interval_count:1}},quantity:1}]}});
 recordSession(t,{mode:'subscription',metadata:{tier:'yearly',billingCountry:'SK',billingRoute:'direct-eu'}});
 recordInvoice(t,{...invoice('SK',99999),parent:{subscription_details:{metadata:{billingRoute:'managed-international',billingCountry:'SK'}}}});
 assert.equal(t.eu.amount,annualCost('monthly').amount+annualCost('yearly').amount);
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
