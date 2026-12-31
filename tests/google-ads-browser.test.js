'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto');
const html=fs.readFileSync(require.resolve('../index.html'),'utf8'),start=html.indexOf("const ORIGIN='https://selfcoachendurance.eu', KEY='selfcoach:ads-consent:v1'");
const source=html.slice(html.lastIndexOf('<script>',start)+8,html.indexOf('</script>',start));
const KEY='selfcoach:ads-consent:v1',G='selfcoach:google-ads-consent:v1',ORIGIN='https://selfcoachendurance.eu';
function browser(search='',initial={},origin=ORIGIN){
 const store=new Map(Object.entries(initial)),nodes=new Map(),scripts=[],calls=[];let cookie='';
 const by=id=>{if(!nodes.has(id))nodes.set(id,{hidden:true,focus(){},textContent:''});return nodes.get(id);};
 const document={readyState:'complete',documentElement:{lang:'en'},get cookie(){return cookie},set cookie(x){cookie=x},getElementById:by,createElement:()=>({remove(){}}),head:{appendChild:x=>{scripts.push(x.src);x.onload();}}};
 const s={document,location:{origin,search},URLSearchParams,crypto:{randomUUID:crypto.randomUUID},localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},setTimeout:()=>1,clearTimeout(){},addEventListener(){},dispatchEvent(){},CustomEvent:class{},fetch:async(_url,params)=>{calls.push(JSON.parse(params.body));return {ok:true,json:async()=>({delivery:'sent'})}},console};
 s.window=s;vm.runInNewContext(source,s);return {s,by,scripts,calls,store,click:which=>by('sc-ad-'+which).onclick()};
}
const click='?utm_source=google&utm_medium=cpc&gclid=TestClick_123456789';
const event={name:'StartTrial',id:'a'.repeat(64)};
test('Google tag is not loaded on an ordinary visit, without consent, with Meta-only consent, or when declined',async()=>{
 const b=browser(click);assert.equal(b.scripts.length,0);assert.equal(b.by('sc-ad-consent').hidden,false);b.click('deny');assert.equal(b.scripts.length,0);await b.s.SelfcoachMarketing.googleEvents([event]);assert.equal(b.scripts.length,0);
 const old=browser(click,{[KEY]:JSON.stringify({version:1,decision:'allow',decidedAt:Date.now()})});assert.equal(old.by('sc-ad-consent').hidden,false);assert.equal(old.scripts.length,0);
 const ordinary=browser();ordinary.click('allow');assert.equal(ordinary.scripts.length,0);
 const wrong=browser(click,{},'https://selfcoach-b0622.web.app');assert.equal(wrong.scripts.length,0);assert.equal(wrong.s.SelfcoachMarketing,undefined);
});
test('Google only sends allowlisted conversion labels after consent and backend event; dedup and withdrawal',async()=>{
 const b=browser(click);b.click('allow');assert.equal(b.scripts.length,1);assert.match(b.scripts[0],/AW-18666347846$/);
 assert.equal(b.s.SelfcoachMarketing.googleInput().attribution.kind,'gclid');assert.equal(b.calls.length,0);
 await b.s.SelfcoachMarketing.googleEvents([{name:'Unknown',id:'b'.repeat(64)},event]);
 let events=b.s.dataLayer.filter(x=>x[0]==='event');assert.equal(events.length,1);assert.equal(events[0][2].send_to,'AW-18666347846/hI5dCKfRnNkdEMa658RF');assert.equal(events[0][2].transaction_id,event.id);assert.equal(events[0][2].page_location,ORIGIN+'/');events[0][2].event_callback();
 await b.s.SelfcoachMarketing.googleEvents([event]);assert.equal(b.s.dataLayer.filter(x=>x[0]==='event').length,1);
 const visit=b.s.SelfcoachMarketing.googleInput().attribution.visitId;b.click('allow');assert.equal(b.s.SelfcoachMarketing.googleInput().attribution.visitId,visit);
 await b.s.SelfcoachMarketing.googleEvents([{name:'FirstPurchase',id:'b'.repeat(64),value:299,currency:'CZK'}]);events=b.s.dataLayer.filter(x=>x[0]==='event');assert.equal(events.length,2);assert.equal(events[1][2].send_to,'AW-18666347846/qg-fCKrRnNkdEMa658RF');assert.equal(events[1][2].value,299);
 b.click('deny');assert.equal(b.s.SelfcoachMarketing.googleInput().decision,'deny');
 await b.s.SelfcoachMarketing.googleEvents([{...event,id:'c'.repeat(64)}]);assert.equal(b.s.dataLayer.filter(x=>x[0]==='event').length,2);
});
test('inherited Google consent never loads tag on a sensitive callback',()=>{
 const first=browser(click);first.click('allow');
 const callback=browser('?mode=verifyEmail&oobCode=private',{[KEY]:first.store.get(KEY),[G]:first.store.get(G)});assert.equal(callback.scripts.length,0);
});
