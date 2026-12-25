'use strict';
// Run only in the authorized Firebase Cloud Shell. No secret values are printed.
// Read-only Stripe price checks and a signed synthetic no-op event; not a Stripe-origin delivery.
const {execFileSync}=require('node:child_process');
const {createHmac,randomUUID}=require('node:crypto');
const project='selfcoach-b0622';
const functionUrl='https://europe-west1-selfcoach-b0622.cloudfunctions.net/billing';
function getSecret(name){
 try{return execFileSync('gcloud',['secrets','versions','access','latest','--secret='+name,'--project='+project],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();}
 catch{throw Error('Unable to access configured secret '+name+' from this Cloud Shell.');}
}
async function run(){
 const key=getSecret('STRIPE_SECRET_KEY');
 const signing=getSecret('STRIPE_WEBHOOK_SECRET');
 if(!key.startsWith('rk_live_')||!signing.startsWith('whsec_'))throw Error('Production restricted key or webhook secret format does not match.');
 for(const [id,interval,amount] of [['price_1UqcMd1ddc8jlar7MSL8VJ5F','month',19900],['price_1UqcMl1ddc8jlar7oc2LYv2A','year',199000]]){
  const res=await fetch('https://api.stripe.com/v1/prices/'+id,{headers:{Authorization:'Bearer '+key},signal:AbortSignal.timeout(15000)});
  if(!res.ok)throw Error('Stripe price lookup failed: HTTP '+res.status+'. Check restricted key permissions.');
  const p=await res.json();
  if(p.livemode!==true||p.active!==true||p.currency!=='czk'||p.unit_amount!==amount||p.recurring?.interval!==interval||p.recurring?.interval_count!==1)throw Error('Production price validation failed: '+interval);
  console.log('Live Stripe price checked: '+interval+' '+amount/100+' CZK');
 }
 const timestamp=Math.floor(Date.now()/1000);
 const body=JSON.stringify({id:'evt_selfcoach_check_'+randomUUID(),object:'event',api_version:'2026-09-30.endive',created:timestamp,livemode:true,type:'selfcoach.integration_check',data:{object:{}}});
 const signature=createHmac('sha256',signing).update(timestamp+'.'+body).digest('hex');
 const res=await fetch(functionUrl+'/webhook',{method:'POST',headers:{'Content-Type':'application/json','Stripe-Signature':'t='+timestamp+',v1='+signature},body,signal:AbortSignal.timeout(20000)});
 if(!res.ok||!(await res.json()).received)throw Error('Signed no-op webhook rejected: HTTP '+res.status+'. Check the current deployed secret.');
 console.log('Signed synthetic no-op webhook: accepted. No customer/subscription/payment was created.');
 console.log('An actual Stripe-origin delivery still needs verification in Workbench.');
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
