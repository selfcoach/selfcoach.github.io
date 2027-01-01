'use strict';
const defaults=require('./country-policy.json');
const {PRICES,priceKey}=require('./entitlements');
const MODES=new Set(['direct','managed','blocked']);
const COUNTRIES=new Set(defaults.countryCodes),EU=new Set(defaults.euCountries),RESTRICTED=new Set(defaults.restrictedCountries);
const validCountry=c=>typeof c==='string'&&COUNTRIES.has(c);
function normalizeUSState(s){
 if(typeof s!=='string')return null;const normalized=s.trim().toUpperCase();
 if(Object.hasOwn(defaults.usStates,normalized))return normalized;
 return Object.keys(defaults.usStates).find(x=>defaults.usStates[x].toUpperCase()===normalized)||null;
}
const groupFor=c=>EU.has(c)?'eu':c==='US'?'us':null;
// Reviewed low-volume markets outside the EU. No implicit direct fallback.
const DIRECT_NON_EU=new Set(['US','AU','NZ','NO','IS','CH']);
const MANAGED_TAX_COVERED=new Set(['GB','KR','TR','MX','CA']);
const groupForInvoice=c=>groupFor(c);
function modeFor(country,policy=defaults,state=null){
 if(!validCountry(country)||RESTRICTED.has(country))return 'blocked';
 const mode=country==='US'&&state&&Object.hasOwn(policy.usStateModes,state)?policy.usStateModes[state]:Object.hasOwn(policy.countries,country)?policy.countries[country]:policy.defaultMode;
 return MODES.has(mode)?mode:'blocked';
}
// Settings are version-controlled, edited in GitHub and deployed by CI.
// A missing, unsupported or unreviewed direct jurisdiction is never silently billed directly.
function validatePolicy(policy=defaults){
 if(policy.version!==1||typeof policy.managedPaymentsApproved!=='boolean'||typeof policy.foreignDirectReviewed!=='boolean'||policy.defaultMode!=='blocked')throw Error('Invalid billing policy');
 for(const [country,mode] of Object.entries(policy.countries)){
  if(!validCountry(country)||!MODES.has(mode)||mode==='direct'&&(RESTRICTED.has(country)||country!=='CZ'&&!EU.has(country)&&!DIRECT_NON_EU.has(country))||mode==='managed'&&!MANAGED_TAX_COVERED.has(country))throw Error('Unsupported or invalid direct billing country '+country);
 }
 for(const [state,mode] of Object.entries(policy.usStateModes)){if(!normalizeUSState(state)||!['direct','blocked'].includes(mode))throw Error('Invalid US state rule');}
 for(const g of ['eu','us']){
  const val=policy.guard[g];
  if(!Number.isSafeInteger(val.amountCzkMinor)||val.amountCzkMinor<=0||val.transactionCount!==null&&(!Number.isSafeInteger(val.transactionCount)||val.transactionCount<=0))throw Error('Invalid tax check safety cap');
 }
 if(!(policy.guard.warningFraction>0&&policy.guard.warningFraction<1))throw Error('Invalid warning threshold');
 for(const x of ['maxInvoiceScan','maxSubscriptionScan','maxSessionScan'])if(!Number.isSafeInteger(policy.guard[x])||policy.guard[x]<1)throw Error('Invalid scan cap');
 return policy;
}
function routeFor(country,policy=defaults,managedReady=false,guardAllowed=false,state=null){
 const mode=modeFor(country,policy,state);
 if(mode==='blocked')return {mode:'blocked',reason:'country-unavailable'};
 if(mode==='direct'&&country==='CZ')return {mode:'direct',route:'direct-cz'};
 if(mode==='direct'){
  if(!policy.foreignDirectReviewed)return {mode:'blocked',reason:'direct-review-required'};
  if(EU.has(country))return guardAllowed?{mode:'direct',route:'direct-eu'}:{mode:'blocked',reason:'direct-review-or-cap'};
  if(DIRECT_NON_EU.has(country))return {mode:'direct',route:country==='US'?'direct-us':'direct-international'};
  return {mode:'blocked',reason:'country-unavailable'};
 }
 return managedReady&&MANAGED_TAX_COVERED.has(country)?{mode:'managed',route:'managed-international'}:{mode:'blocked',reason:'managed-not-ready'};
}
function currencyFor(country,policy=defaults,state=null,enabled=true){
 if(!enabled||modeFor(country,policy,state)!=='direct'||country==='CZ')return 'czk';
 return EU.has(country)?'eur':'usd';
}
const convert=(amount,currency,fx,date=null)=>currency==='czk'?amount:fx?.toCzk(amount,currency,date)??null;
function freshTotals(){
 return {eu:{amount:0,count:0,perCountry:{}},us:{amount:0,count:0,perState:{}},uncertain:[],usUncertain:[]};
}
function uncertain(t,why,group=null){const target=group==='us'?t.usUncertain:t.uncertain;if(!target.includes(why))target.push(why);}
function add(t,country,amount,count=1,state=null){
 const group=groupForInvoice(country);if(!group)return;
 if(!Number.isSafeInteger(amount)||amount<0||!Number.isSafeInteger(count)||count<0){uncertain(t,'invalid-amount',group);return;}
 const g=t[group];if(!Number.isSafeInteger(g.amount+amount)||!Number.isSafeInteger(g.count+count)){uncertain(t,'aggregate-overflow',group);return;}g.amount+=amount;g.count+=count;
 const bucket=group==='us'?g.perState:g.perCountry,key=group==='us'?(normalizeUSState(state)||'UNKNOWN'):country;
 // Only short state codes are retained; no PII, free text or addresses.
 const k=/^[A-Z]{2}$/.test(key)?key:'UNKNOWN';
 bucket[k]??={amount:0,count:0};bucket[k].amount+=amount;bucket[k].count+=count;
}
function invoiceMetadata(invoice){return invoice.parent?.subscription_details?.metadata||invoice.subscription_details?.metadata||{};}
function isManaged(meta){return meta.billingRoute==='managed-international';}
function recordInvoice(t,invoice,fx=null){
 if(invoice.status==='void'||invoice.status==='draft'&&invoice.total===0)return;
 const total=invoice.total??invoice.amount_due??invoice.amount_paid;
 if(total===0)return;
 const country=invoice.customer_address?.country;
 if(!validCountry(country)){uncertain(t,'invoice-country-unknown');return;}
 if(!groupFor(country))return;
 if(!Number.isSafeInteger(total)||total<0){uncertain(t,'invoice-total-unknown',groupFor(country));return;}
 const meta=invoiceMetadata(invoice);
 if(isManaged(meta)&&meta.billingCountry===country)return; // explicitly routed MoR sale; unknowns conservatively included
 const date=invoice.status_transitions?.finalized_at??invoice.created;
 const amount=invoice.currency==='czk'?total:Number.isSafeInteger(date)&&date>0?convert(total,invoice.currency,fx,date*1000):null;
 if(amount===null){uncertain(t,'foreign-currency-invoice',groupFor(country));return;}
 add(t,country,amount,1,invoice.customer_address?.state);
}
function annualCost(tier,currency='czk',fx=null){
 const p=PRICES[priceKey(tier,currency)];if(!p)return null;
 const n=tier==='monthly'?12:1;
 const amount=convert(p.amount*n,currency,fx);return amount===null?null:{amount,count:n};
}
function recordForecast(t,meta,country,state=null,actualCost=undefined,fx=null){
 if(!validCountry(country)){uncertain(t,'active-country-unknown');return;}
 if(!groupFor(country))return;
 if(isManaged(meta)&&meta.billingCountry===country)return;
 const cost=actualCost===undefined?annualCost(meta.tier,meta.billingCurrency||'czk',fx):actualCost;
 if(!cost){uncertain(t,'active-tier-unknown',groupFor(country));return;}
 add(t,country,cost.amount,cost.count,state);
}
function subscriptionCost(sub,fx=null){
 const items=sub.items?.data;
 if(!Array.isArray(items)||!items.length||sub.items.has_more)return null;
 let amount=0,count=0;
 for(const item of items){
  const price=item.price,interval=price?.recurring?.interval,n=interval==='month'?12:interval==='year'?1:0;
  if(!n||!['czk','eur','usd'].includes(price.currency)||sub.currency&&sub.currency!==price.currency||price.recurring.interval_count!==1||!Number.isSafeInteger(price.unit_amount)||price.unit_amount<0||!Number.isSafeInteger(item.quantity)||item.quantity<1)return null;
  const converted=convert(price.unit_amount*item.quantity*n,price.currency,fx);if(converted===null)return null;
  amount+=converted;count+=n;
 }
 return Number.isSafeInteger(amount)&&Number.isSafeInteger(count)?{amount,count}:null;
}
function recordSubscription(t,sub,fx=null){
 if(['canceled','incomplete_expired'].includes(sub.status))return;
 const meta=sub.metadata||{},address=sub.latest_invoice?.customer_address;
 const country=address?.country||meta.billingCountry;
 // Count the intended group AND actual group if they differ. Unclear destination blocks direct issuance.
 if(meta.billingCountry&&address?.country&&meta.billingCountry!==address.country)uncertain(t,'subscription-country-mismatch');
 if(country==='US'&&meta.billingState&&address?.state&&normalizeUSState(address.state)!==meta.billingState)uncertain(t,'subscription-state-mismatch','us');
 recordForecast(t,meta,country,address?.state||meta.billingState,subscriptionCost(sub,fx),fx);
}
function recordSession(t,s,fx=null){
 if(s.mode!=='subscription')return;
 const meta=s.metadata||{};
 if(!meta.billingCountry){
  // Earlier Czech-only sessions did not record ISO billing country. Do not ignore other sessions.
  if(meta.billingRoute==='direct-cz')return;
  uncertain(t,'open-session-country-unknown');return;
 }
 if(s.currency&&s.currency!==(meta.billingCurrency||'czk')&&!isManaged(meta)){uncertain(t,'checkout-currency-mismatch',groupFor(meta.billingCountry));return;}
 recordForecast(t,meta,meta.billingCountry,meta.billingState,undefined,fx);
}
function decision(t,group,tier,policy=defaults,state=null,currency='czk',fx=null){
 const limit=policy.guard[group],candidate=annualCost(tier,currency,fx);
 if(group==='us'&&(!normalizeUSState(state)||t.us.perState.UNKNOWN?.count))return {allow:false,reason:'unknown-us-state'};
 const sum=group==='us'?t.us.perState[normalizeUSState(state)]||{amount:0,count:0}:t[group];
 if(!limit||!candidate||t.uncertain.length||group==='us'&&t.usUncertain.length)return {allow:false,reason:'incomplete-data'};
 const amount=sum.amount+candidate.amount,count=sum.count+candidate.count;
 const status=amount>=limit.amountCzkMinor||limit.transactionCount!==null&&count>=limit.transactionCount?'blocked':amount>=limit.amountCzkMinor*policy.guard.warningFraction||limit.transactionCount!==null&&count>=limit.transactionCount*policy.guard.warningFraction?'warning':'ok';
 return {allow:status!=='blocked',status,amount,count};
}
function billingMismatch(meta,actual,state=null){
 const route=meta?.billingRoute;if(!route)return false; // legacy subscription unaffected
 if(!validCountry(actual))return true;
 if(meta.billingCountry)return meta.billingCountry!==actual||RESTRICTED.has(actual)||actual==='US'&&!!meta.billingState&&normalizeUSState(state)!==meta.billingState;
 return route==='direct-cz'?actual!=='CZ':route==='managed-international'?actual==='CZ':true;
}
async function scanStripe(stripe,policy=defaults,now=Date.now(),fx=null){
 const totals=freshTotals(),year=new Date(now).getUTCFullYear();
 // Two calendar years combined, deliberately conservative. Start a day earlier for timezone differences.
 const start=Math.floor(Date.UTC(year-1,0,1)/1000)-86400;
 let n=0;
 for await(const invoice of stripe.invoices.list({created:{gte:start},limit:100})){
  if(++n>policy.guard.maxInvoiceScan){uncertain(totals,'invoice-scan-limit');break;}
  recordInvoice(totals,invoice,fx);
 }
 n=0;
 for await(const sub of stripe.subscriptions.list({status:'all',limit:100,expand:['data.latest_invoice']})){
  if(++n>policy.guard.maxSubscriptionScan){uncertain(totals,'subscription-scan-limit');break;}
  recordSubscription(totals,sub,fx);
 }
 n=0;
 for await(const session of stripe.checkout.sessions.list({status:'open',limit:100})){
  if(++n>policy.guard.maxSessionScan){uncertain(totals,'checkout-scan-limit');break;}
  recordSession(totals,session,fx);
 }
 return totals;
}
validatePolicy();
module.exports={policy:defaults,currencyFor,validCountry,normalizeUSState,groupFor,modeFor,routeFor,validatePolicy,annualCost,freshTotals,recordInvoice,recordSubscription,recordSession,decision,billingMismatch,scanStripe};
