'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..'),source=f=>fs.readFileSync(path.join(root,f),'utf8');
test('English UI and workout terminology, with no change to IDs or durations',()=>{
 const i=require('../i18n.js');
 assert.equal(i.english('Trénuj podle sebe.'),'Train your way.');
 assert.equal(i.english('Ukázkový tréninkový plán'),'Sample training plan');
 assert.equal(i.english('Rozšířené nastavení validátoru'),'Advanced validator settings');
 assert.equal(i.english('Z1 – horní mez LT1'),'Z1 – upper LT1 boundary');
 assert.match(i.english('4 cviky (2 nohy + 2 ruce) × 3 série = 12 sérií, 10–12 op., 1–2 op. před selháním, pauza 2–3 min.'),/12 sets/);
 assert.equal(i.english('w-123-45'), 'w-123-45');
 assert.match(i.english('Kolo Z2 – práh'),/Bike/);
});
test('Guest first visit, browser persistence and reversible display translation',()=>{
 const local=new Map(), listeners={}, buttons=['cs','en'].map(lang=>({dataset:{language:lang},setAttribute(k,v){this[k]=v}}));
 const dialog={open:false,showModal(){this.open=true},close(){this.open=false},addEventListener(){}};
 const node={nodeType:3,data:'Ukázkový tréninkový plán',parentElement:{closest:()=>null}};
 const doc={documentElement:{nodeType:9,childNodes:[node]},querySelectorAll:()=>buttons,getElementById:id=>id==='language-dialog'?dialog:null,addEventListener:(e,fn)=>listeners[e]=fn};
 const env={document:doc,navigator:{language:'en-GB'},localStorage:{getItem:k=>local.get(k),setItem:(k,v)=>local.set(k,v)},MutationObserver:class{disconnect(){} observe(){}}};
 vm.runInNewContext(source('i18n.js'),env);listeners.DOMContentLoaded();
 assert.equal(dialog.open,true);assert.equal(node.data,'Sample training plan');
 listeners.click({target:{closest:()=>buttons[0]}});
 assert.equal(dialog.open,false);assert.equal(doc.documentElement.lang,'cs');assert.equal(node.data,'Ukázkový tréninkový plán');
 assert.equal(local.get('selfcoach:language:v1'),'cs');assert.equal(buttons[0]['aria-pressed'],'true');
 listeners.click({target:{closest:()=>buttons[1]}});
 assert.equal(doc.documentElement.lang,'en');assert.equal(node.data,'Sample training plan');
 vm.runInNewContext(source('i18n.js'),env);listeners.DOMContentLoaded();
 assert.equal(dialog.open,false);assert.equal(doc.documentElement.lang,'en');
});
test('A direct language link survives navigation, language switches and reloads without losing query parameters',()=>{
 const local=new Map(), listeners={}, buttons=['cs','en'].map(lang=>({dataset:{language:lang},setAttribute(k,v){this[k]=v}}));
 const link=href=>({nodeType:1,tagName:'A',childNodes:[],href,matches:()=>false,closest:()=>null,getAttribute(k){return k==='href'?this.href:null},setAttribute(k,v){if(k==='href')this.href=v}});
 const legal=link('/legal.html#platby'),sync=link('/sync.html'),withdraw=link('/?withdraw=1'),ads=link('/?ads=settings'),external=link('https://support.link.com/');
 const dialog={open:false,showModal(){this.open=true},close(){this.open=false},addEventListener(){}};
 const doc={documentElement:{nodeType:9,childNodes:[legal,sync,withdraw,ads,external]},querySelectorAll:()=>buttons,getElementById:id=>id==='language-dialog'?dialog:null,addEventListener:(e,fn)=>listeners[e]=fn};
 const env={document:doc,navigator:{language:'cs-CZ'},location:new URL('https://selfcoachendurance.eu/?utm_source=ig&lang=en#plan'),URL,URLSearchParams,localStorage:{getItem:k=>local.get(k),setItem:(k,v)=>local.set(k,v)},MutationObserver:class{disconnect(){} observe(){}}};
 env.history={state:{},replaceState(state,title,url){env.location=new URL(url)}};
 vm.runInNewContext(source('i18n.js'),env);listeners.DOMContentLoaded();
 assert.equal(doc.documentElement.lang,'en');assert.equal(local.get('selfcoach:language:v1'),'en');assert.equal(dialog.open,false);
 assert.equal(legal.href,'/legal.html?lang=en#platby');assert.equal(sync.href,'/sync.html?lang=en');assert.equal(withdraw.href,'/?withdraw=1&lang=en');assert.equal(ads.href,'/?ads=settings&lang=en');assert.equal(external.href,'https://support.link.com/');
 listeners.click({target:{closest:()=>buttons[0]}});
 assert.equal(doc.documentElement.lang,'cs');assert.equal(env.location.searchParams.get('lang'),'cs');assert.equal(env.location.searchParams.get('utm_source'),'ig');assert.equal(env.location.hash,'#plan');assert.equal(legal.href,'/legal.html?lang=cs#platby');
 listeners.click({target:{closest:()=>buttons[1]}});
 assert.equal(env.location.searchParams.get('lang'),'en');assert.equal(legal.href,'/legal.html?lang=en#platby');
 env.location=new URL('https://selfcoachendurance.eu'+legal.href);vm.runInNewContext(source('i18n.js'),env);listeners.DOMContentLoaded();
 assert.equal(doc.documentElement.lang,'en');assert.equal(dialog.open,false);
});
test('Multisport landing copy and search description are completely translated',()=>{
 const i=require('../i18n.js'),html=source('index.html');
 const description=html.match(/<meta name="description" content="([^"]+)"/)[1];
 const sentence=html.match(/<p>(Vyber disciplínu, svůj cíl a průměrný týdenní objem\.[^<]+)<\/p>/)[1];
 for(const s of [description,sentence])assert.doesNotMatch(i.english(s),/[áčďéěíňóřšťúůýž]/i);
 assert.match(i.english(description),/triathlon, cycling and running.*7 days free\./);
 assert.match(i.english(sentence),/Choose your sport.*Selfcoach builds a structured training plan/);
});
test('Independent account preferences work without a paid entitlement',async()=>{
 const html=source('index.html');
 const code=html.slice(html.indexOf('let languageAccountVersion=0,'),html.indexOf('let billingAccess=null,'));
 const local=new Map(),docs=new Map([['first',{language:'cs'}]]),status={hidden:true};
 const storage={getItem:k=>local.get(k),setItem:(k,v)=>local.set(k,v),removeItem:k=>local.delete(k)};
 const i={language:'en',generation:0,supported:l=>['cs','en'].includes(l),set(l){this.language=l;this.generation++}};
 const ctx={el:()=>status,window:{SelfcoachI18n:i},auth:{},db:{},localStorage:storage,sessionStorage:storage,user:null,
  api:{doc:(db,col,uid)=>{assert.equal(col,'preferences');return uid},setDoc:async(uid,data)=>docs.set(uid,data),getDocFromServer:async uid=>({exists:()=>docs.has(uid),data:()=>docs.get(uid)})}};
 vm.createContext(ctx);
 vm.runInContext(code,ctx);
 const run=expr=>vm.runInContext(expr,ctx);
 ctx.user={uid:'first',emailVerified:true};await run('loadAccountLanguage(user)');
 assert.equal(i.language,'cs');assert.equal(ctx.auth.languageCode,'cs');
 await run("saveAccountLanguage('en')");
 assert.equal(docs.get('first').language,'en');
 ctx.user={uid:'second',emailVerified:true};i.set('cs');await run('loadAccountLanguage(user)');
 assert.equal(docs.get('second').language,'cs');assert.equal(docs.get('first').language,'en');
 ctx.user={uid:'first',emailVerified:true};await run('loadAccountLanguage(user)');
 assert.equal(i.language,'en');
 ctx.user={uid:'unverified',emailVerified:false};await run("saveAccountLanguage('en')");
 assert.equal(docs.has('unverified'),false);
 const rules=source('firestore.rules');
 assert.match(rules,/match \/preferences\/\{uid\} \{\s*allow get: if owner\(uid\);\s*allow create, update: if owner\(uid\)/);
 assert.match(rules,/hasOnly\(\['language'\]\)[\s\S]*language in \['cs','en'\]/);
});
test('Both pages load shared language module, both hosting packages include it',()=>{
 for(const file of ['index.html','legal.template.html'])assert.match(source(file),/src="\.\/i18n\.js"/);
 for(const file of ['scripts/prepare-live.cjs','scripts/stage-hosting.cjs'])assert.match(source(file),/i18n\.js/);
});
test('Translated dates, dynamic chart summaries, validator collisions and numbered exercise presets',()=>{
 const i=require('../i18n.js');
 for(const [cs,en] of [
  ['1. 1. – 31. 1. 2027','1 Jan – 31 Jan 2027'],
  ['1. Dřepový základ (min. 15 min)','1. Squat foundation (min. 15 min)'],
  ['2. Záda + střed','2. Back & core'],
  ['Rozšířené nastavení validátoru | selfcoach','Advanced validator settings | selfcoach'],
  ['Ne → Po: Po dlouhém bloku / bricku následuje těžká síla nohou nebo Z3.','Sun → Mon: Heavy leg strength or Z3 follows a long session or brick.'],
  ['Kolo 1 h + běh 30 min = 1h 30m','Bike 1 h + 30 min run = 1h 30m'],
  ['Roční tarif · přístup do 26. 12. 2027 · automatické obnovení.','Annual plan · access until 26 Dec 2027 · automatic renewal.'],
  ['Po: >45 % týdne.','Mon: >45 % of weekly volume.'],
  ['Příprava musí trvat alespoň 6 týdnů (42 dní do cíle).','Preparation must last at least 6 weeks (42 days until your goal).']
 ])assert.equal(i.english(cs),en);
 assert.match(i.english('T2 (4. 1. – 10. 1.): 0 / 8.5 h · 0 % splněno · plán 100 % doporučení · Tipy: 1'),/planned 100 % of recommendation/);
});
test('Every customer-facing billing error has an English translation',()=>{
 const i=require('../i18n.js');
 const errors=[...source('functions/index.js').matchAll(/(?:HttpError\(\d+,|error:)\s*'([^']+)'/g)].map(m=>m[1]);
 assert.ok(errors.length>=24);
 for(const cs of errors){const en=i.english(cs);assert.notEqual(cs,en,cs);assert.doesNotMatch(en,/[áčďéěíňóřšťúůýž]/i,cs);}
});
test('Generated training and manual variants preserve all numbers during translation',()=>{
 const i=require('../i18n.js'),html=source('index.html');
 const script=[...html.matchAll(/<script(?: [^>]*)?>([\s\S]*?)<\/script>/g)].map(m=>m[1]).find(s=>s.includes('function renderAll()'));
 const ctx=vm.createContext({console,window:{addEventListener(){}},document:{addEventListener(){}},Date,Intl,TextEncoder,localStorage:{getItem(){return null},setItem(){}}});
 vm.runInContext(script,ctx);
 const run=expr=>JSON.parse(vm.runInContext('JSON.stringify('+expr+')',ctx));
 const checked=new Set(run('createDefaultPlan()').flatMap(p=>[p.title,p.desc,p.shortName,...p.weeks.flatMap(w=>w.workouts.flatMap(x=>[x.title,x.detail,x.note]))]));
 for(const tier of [5,7,10,12,15,17])for(const mode of ['race','rides_peak']){
  const settings={startDate:'2027-01-04',targetDate:'2027-05-24',tier,mode,timeZone:'Europe/Prague',algorithmVersion:'5-periodization'};
  const plan=run('recommendedPlan('+JSON.stringify(settings)+')');
  for(const p of plan){for(const x of [p.title,p.shortName,p.desc,...p.weeks.flatMap(w=>w.workouts.flatMap(u=>[u.title,u.detail,u.note]))])checked.add(x);}
 }
 for(const v of run('Object.values(WORKOUT_TYPES).flatMap(w=>[15,20,30,45,60,90,120,240].flatMap(d=>workoutPresets(w,d,1).flatMap((p,j)=>[(j+1)+". "+p.label+(p.disabled?" (min. "+p.min+" min)":""),p.detail])))'))checked.add(v);
 const numeric=s=>[...s.matchAll(/\d+(?:[,.]\d+)?/g)].map(m=>m[0].replace(',','.')).sort();
 for(const cs of checked){if(!cs)continue;const en=i.english(cs);assert.doesNotMatch(en,/[áčďéěíňóřšťúůýž]/i,cs);assert.deepEqual(numeric(en),numeric(cs),cs);}
});

test('Guest landing page highlights the monthly price, keeps annual alternative and translates both',()=>{
 const i=require('../i18n.js'),html=source('index.html');
 const panel=html.slice(html.indexOf('<div class="guest-auth-panel">'),html.indexOf('<div class="guest-principles"'));
 assert.match(panel,/<p class="guest-price"><strong>299 Kč<\/strong><span>\/ měsíc<\/span><\/p>/);
 assert.match(panel,/Roční tarif: 2 990 Kč \(cca 249 Kč\/měsíc\)\./);
 for(const [cs,en] of [["Strukturovaná příprava","Structured training"],["299 Kč","US$12.99"],["/ měsíc","/ month"],["Roční tarif: 2 990 Kč (cca 249 Kč/měsíc).","US$129.99/year. EU: €11.99/month or €119.99/year. Czechia: CZK 299/month or CZK 2,990/year."],["Roční předplatné ušetří 598 Kč oproti dvanácti měsíčním platbám.","Annual billing saves approximately two months. The currency depends on your billing country."]])assert.equal(i.english(cs),en);
});

test('Cross-week controls, validator and workout move confirmations are completely localized',()=>{
 const i=require('../i18n.js');
 const pairs=[
  ['Přesunout na jiný den','Move to another day'],
  ['Pondělí následujícího týdne','Monday of the following week'],
  ['Neděle předchozího týdne','Sunday of the previous week'],
  ['Přesun mezi týdny: zkontroluj rozložení tréninků a plánovaný objem hodin v obou týdnech.','Cross-week move: review the training schedule and planned hours in both weeks.'],
  ['Před resetem vrať přesunuté původní tréninky do jejich týdne.','Before resetting, return moved original workouts to their original week.'],
  ['Na tento den nelze trénink přesunout.','The workout cannot be moved to this day.'],
  ['Plán je příliš velký.','The plan is too large.'],
  ['Tipy: 1','Tips: 1'],
  ['299 Kč / měsíc','CZK 299 / month'],
  ['2 990 Kč / rok','CZK 2,990 / year'],
  ['12,99 USD / měsíc','US$12.99 / month'],
  ['129,99 USD / rok','US$129.99 / year'],
  ['11,99 EUR / měsíc','€11.99 / month'],
  ['119,99 EUR / rok','€119.99 / year'],
  ['Vyzkoušet 7 dní zdarma','Try 7 days free'],
  ['Celý plán na 7 dní zdarma, bez platební karty. Po týdnu se plán uzamkne až do zaplacení předplatného.','Explore your entire plan free for 7 days, no card required. After a week, the plan is locked until you pay for a subscription.']
 ];
 for(const [cs,en] of pairs)assert.equal(i.english(cs),en);
 for(const [cs,en] of [['Pondělí','Monday'],['Úterý','Tuesday'],['Středa','Wednesday'],['Čtvrtek','Thursday'],['Pátek','Friday'],['Sobota','Saturday'],['Neděle','Sunday']]) {
  assert.equal(i.english('Přesunuto na '+cs+'.'),'Moved to '+en+'.');
  assert.equal(i.english('Brick přesunut na '+cs+'.'),'Brick moved to '+en+'.');
 }
 assert.match(source('index.html'),/>Přesunout na jiný den<\/div>/);
});

test('Long-break baseline guidance and invalidated return preview are translated',()=>{
 const i=require('../i18n.js');
 const pairs=[['Aktuálně zvládnutelný lehký objem (h / týden)','Easy training you can currently manage (h / week)'],['Po dlouhé pauze zadej realistický týdenní objem lehké zátěže, který nyní zvládneš. Nepoužívej automaticky objem před pauzou.','After a long break, enter the realistic weekly easy volume you can manage now. Do not automatically use your pre-break volume.'],['Doporučená regenerace ještě neskončila.','The recommended recovery period has not ended yet.'],['Údaje nebo datum se změnily. Připrav nový náhled.','The inputs or date have changed. Generate a new preview.']];
 for(const [cs,en] of pairs)assert.equal(i.english(cs),en);
});

test('Fresh plan restart labels, guidance and guard are bilingual',()=>{
 const i=require('../i18n.js');
 const pairs=[['Začít znovu','Start over'],['Vytvořit nový plán','Create new plan'],['Změň disciplínu, termín nebo týdenní objem. Nová příprava začne od dneška, bez přenosu splnění; dosavadní plán zůstane v historii.','Change your discipline, goal date or weekly volume. Your new plan starts today with no carry-over of completed workouts; your previous plan remains in your history.'],['Nejdřív dokonči postupný návrat nebo ukonči přerušení.','First complete your gradual return or end the pause.'],['Účet, plán nebo datum se změnily. Otevři nastavení znovu.','Your account, plan or date changed. Open the settings again.']];
 for(const [cs,en] of pairs)assert.equal(i.english(cs),en);
});

test('Compact navigation, lifecycle actions and near-goal date warning are bilingual',()=>{
 const i=require('../i18n.js');
 for(const [cs,en] of [
  ['Můj plán','My plan'],['Aktuální týden','Current week'],['Zálohy a přenos plánu','Backups and plan transfer'],
  ['Obnovit výchozí rozpis','Restore default schedule'],['Další možnosti předplatného','More subscription options'],
  ['Původní cílové datum není v rozmezí 6–52 týdnů od dneška. Pro nový plán zvol nové datum.','Your previous goal date is outside the 6–52 week range from today. Choose a new date for the new plan.']
 ])assert.equal(i.english(cs),en);
});

test('Lifecycle localization includes dynamic lengths, previews, errors and account status',()=>{
 const i=require('../i18n.js');
 const pairs=[
  ['Datum cíle','Goal date'],
  ['Plán neprošel kontrolou.','The plan did not pass validation.'],
  ['Počkej na synchronizaci účtu.','Wait for your account to finish syncing.'],
  ['Regenerace dokončena – posezónní volno','Recovery period complete – off-season'],
  ['Posezónní volno','Off-season'],
  ['1 den','1 day'],['2 dny','2 days'],['31 dní','31 days'],
  ['1 týden','1 week'],['3 týdny','3 weeks'],['6 týdnů','6 weeks'],
  ['Zaznamenaný průměr: 5.25 h / týden (1 týden). Evidence je neúplná. Potvrď nebo uprav podle skutečnosti.','Recorded weekly average: 5.25 h / week (1 week). Your training records are incomplete. Confirm or adjust to match actual training.'],
  ['Plán: 3 týdny · 6.50 h / týden. Týden 1: 2.00 h · Týden 2: 3.00 h','Plan: 3 weeks · 6.50 h / week. Week 1: 2.00 h · Week 2: 3.00 h'],
  ['Účet – Změny čekají na uložení…','Account – Changes waiting to be saved…'],
  ['Účet – Uloženo v cloudu • example@example.com','Account – Saved to cloud • example@example.com']
 ];
 for(const [cs,en] of pairs)assert.equal(i.english(cs),en,cs);
 const banner='1 den · Doporučená regenerace do 3. 1. 2027. Dopřej si odpočinek, bez strukturované intenzity. Až budeš připraven na lehkou zátěž, zahaj postupný návrat. Vynechané tréninky nedoháníš.';
 assert.match(i.english(banner),/^1 day · Recommended recovery until 3 Jan 2027\./);
 assert.doesNotMatch(i.english(banner),/[áčďéěíňóřšťúůýž]/i);
 const html=source('index.html');
 // Every fixed text and accessible label in the new plan-management dialog is localized.
 const dialog=html.slice(html.indexOf('<dialog id="lc-dialog"'),html.indexOf('</dialog>',html.indexOf('<dialog id="lc-dialog"')));
 const strings=[...dialog.matchAll(/>([^<>]+)</g),...dialog.matchAll(/(?:aria-label|placeholder|title)="([^"]+)"/g)].map(m=>m[1].trim()).filter(s=>/[áčďéěíňóřšťúůýž]/i.test(s));
 assert.ok(strings.length>=30);
 for(const cs of strings)assert.doesNotMatch(i.english(cs),/[áčďéěíňóřšťúůýž]/i,cs);
});
