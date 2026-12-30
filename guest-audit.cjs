const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||__dirname+'/index.html','utf8');
class Element{
 click(){this.fire('click');} constructor(){this.value='';this.listeners={};this.hidden=false;this.open=false;this.children=[];this.dataset={};this.style={};this.classList={add(){},remove(){},toggle(){}};this._html='';this.textContent='';this.attributes={};this.map=new Map();}
 set innerHTML(v){this._html=v;this.children=[];} get innerHTML(){return this._html;} getAttribute(k){return this.attributes[k]??null;} scrollIntoView(){this.scrolled=true;} appendChild(e){this.children.push(e);return e;} append(...els){this.children.push(...els);} replaceChildren(...e){this.children=e;} get valueAsNumber(){return this.value===''?NaN:Number(this.value);} set valueAsNumber(x){this.value=String(x);} addEventListener(event,fn){(this.listeners[event]??=[]).push(fn);} fire(event){for(const fn of this.listeners[event]||[])fn({currentTarget:this,target:this,preventDefault(){}});} setAttribute(k,v){this.attributes[k]=v;} removeAttribute(k){delete this.attributes[k];} querySelector(id){if(id==='.week-days'){const days=this.children.find(c=>c.className==='week-days');if(days)return days;}if(!this.map.has(id))this.map.set(id,new Element);return this.map.get(id);} querySelectorAll(){return [];} showModal(){this.open=true;} close(){this.open=false;} reportValidity(){return true;} focus(){}
}
let downloads=0,clock=0,planReads=0;
const els=new Map(),storage=new Map(),callbacks={};
const doc={getElementById(id){if(!els.has(id))els.set(id,new Element);return els.get(id)},querySelectorAll(q){return q==='.week-row'?(els.get('weeks-container')?.children||[]):[]},createElement(){return new Element},addEventListener(e,fn){callbacks[e]=fn}};
const sandbox={document:doc,console,URLSearchParams,TextEncoder,crypto:require('node:crypto').webcrypto,localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},setTimeout(){},clearTimeout(){},setInterval(){},performance:{now:()=>clock},Blob:class{},URL:{createObjectURL:()=>{downloads++;return 'blob:test';},revokeObjectURL:()=>{}},fetch:async()=>({ok:true,json:async()=>({active:true,kind:"trial",trialEndsAt:Date.now()+2592000000,accessUntil:Date.now()+2592000000,serverNow:Date.now(),testMode:true})}),confirm:()=>true,window:{addEventListener(){},scrollTo(){},matchMedia(q){return {matches:q.includes('max-width')&&sandbox.width<=1023}}},width:390,location:{hash:''},requestAnimationFrame:f=>f(),Date,Intl};
const ctx=vm.createContext(sandbox);const run=code=>vm.runInContext(code,ctx);
const scripts=[...html.matchAll(/<script(?: [^>]*)?>([\s\S]*?)<\/script>/g)].map(x=>x[1]);const sc=scripts.find(x=>x.includes('function renderAll()'));assert(sc);run(sc);


const el=id=>doc.getElementById(id);
callbacks.DOMContentLoaded();
assert.equal(el('guest-welcome').hidden,false);
assert.equal(el('guest-demo-label').hidden,false);
assert.equal(el('guest-demo-note').hidden,false);
assert.match(el('guest-demo-note').textContent,/pouze interaktivní ukázka/);
assert.equal(el('plan-setup-open').textContent,'Vytvořit účet');
assert.equal(el('account-open').textContent,'Přihlásit se');
assert.equal(el('header-actions').dataset.guest,'true');
const legacy=JSON.parse(run("JSON.stringify(activePlanPayload())"));
const settings={startDate:'2026-12-24',targetDate:'2027-05-16',tier:10,mode:'rides_peak',timeZone:'Europe/Prague',algorithmVersion:'5-periodization'};
const actual=JSON.parse(run("(()=>{const settings="+JSON.stringify(settings)+";const plan=recommendedPlan(settings);plan[0].weeks[0].workouts[0].completed=true;return JSON.stringify(activePlanPayload(plan,'p1',DEFAULT_RULES,settings))})()"));
const docs=new Map([['old',{payload:JSON.stringify(actual),revision:2}]]);
sandbox.stubApi={
 doc:(db,...parts)=>parts.length===2?parts[1]:parts.join('/'),
 collection:(db,...parts)=>parts.join('/'),
 getDocsFromServer:async key=>({docs:[...docs].filter(([k])=>k.startsWith(key+'/')).map(([id,value])=>({id:id.split('/').at(-1),data:()=>value}))}),
 getDocFromServer:async key=>{planReads++;return {exists:()=>docs.has(key),data:()=>docs.get(key)};},
 onSnapshot:()=>()=>{},
 serverTimestamp:()=>0,
 runTransaction:async(db,fn)=>fn({get:async key=>({exists:()=>docs.has(key),data:()=>docs.get(key)}),set:(key,val)=>docs.set(key,val)})
};
sandbox.localStorage.removeItem=k=>storage.delete(k);
const mod=scripts.find(x=>x.includes('window.selfcoachCanViewPlan=')&&x.includes('const el = id =>'));assert(mod);
run('(()=>{'+mod.slice(0,mod.indexOf("try{\n const root='https://www.gstatic.com/firebasejs/"))+'\napi=stubApi;authApi={getIdToken:async()=>"test-token"};window.testLoadAccount=loadAccount;window.testFlush=flush;window.testRenderBilling=renderBilling;window.testRefreshBilling=refreshBilling;window.testRememberRegistrationTerms=rememberRegistrationTerms;window.testEnableAuth=()=>{auth={};authSettled=true;};})();');
const signed=id=>({uid:id,email:id+'@example.invalid',emailVerified:true});
(async()=>{
 el('guest-register').onclick();
 assert(el('account-dialog').open);
 assert.equal(el('account-mode-register').getAttribute('aria-pressed'),'true');
 assert.equal(el('account-dialog-title').textContent,'Vytvořit účet');
 assert.equal(el('account-confirm-wrap').hidden,false);
 assert.equal(el('account-register-terms').hidden,false);assert.equal(el('account-accept-registration').checked,false);assert.equal(el('account-accept-registration').required,true);
 el('account-email-form').fire('submit');assert.match(el('account-auth-message').textContent,/potvrď obchodní podmínky/);
 el('account-dialog').close();
 el('guest-login').onclick();
 assert(el('account-dialog').open);
 assert.equal(el('account-mode-login').getAttribute('aria-pressed'),'true');
 assert.equal(el('account-dialog-title').textContent,'Přihlásit se');
 assert.equal(el('account-confirm-wrap').hidden,true);assert.equal(el('account-register-terms').hidden,true);assert.equal(el('account-accept-registration').required,false);
 el('account-dialog').close();
 el('plan-setup-open').onclick();
 assert(el('account-dialog').open);assert(!el('plan-setup').open);
 assert.equal(el('account-mode-register').getAttribute('aria-pressed'),'true');
 el('account-dialog').close();
 el('account-open').onclick();assert(el('account-dialog').open);
 assert.equal(el('account-mode-login').getAttribute('aria-pressed'),'true');el('account-dialog').close();
 el('guest-demo-link').onclick();assert(el('plan-demo-section').scrolled);
 // A verified Google / cross-device signup must explicitly accept before any plan read.
 const originalFetch=sandbox.fetch,readsBeforeTerms=planReads;let termsAccepted=false;
 sandbox.fetch=async(_url,options)=>{const body=JSON.parse(options.body);if(body.acceptedRegistrationTerms==='2026-12-30-v6')termsAccepted=true;return termsAccepted?originalFetch():{ok:true,json:async()=>({active:false,termsRequired:true,termsVersion:'2026-12-30-v6',serverNow:Date.now()})};};
 await sandbox.window.testLoadAccount(signed('terms-new'));assert.equal(el('account-terms-required').hidden,false);assert.equal(el('account-accept-verified').checked,false);assert(el('account-dialog').open);assert.equal(planReads,readsBeforeTerms);assert.equal(el('billing-monthly').hidden,true);assert.equal(sandbox.window.selfcoachCanViewPlan(),false);
 el('account-finish-registration').onclick();assert.equal(termsAccepted,false);assert.match(el('account-auth-message').textContent,/potvrď obchodní podmínky/);
 sandbox.window.testEnableAuth();el('account-accept-verified').checked=true;await el('account-finish-registration').onclick();assert.equal(termsAccepted,true);assert(el('account-terms-required').hidden);assert.equal(sandbox.window.selfcoachCanViewPlan(),true);assert(el('plan-setup').open);assert.equal(storage.has('selfcoach:terms:terms-new'),false);
 await sandbox.window.testLoadAccount(null);sandbox.fetch=originalFetch;
 // A previously accepted email signup carries its confirmation only for its own UID.
 sandbox.window.testRememberRegistrationTerms('email-new','en');assert(storage.has('selfcoach:terms:email-new'));assert(!storage.has('selfcoach:terms:other'));
 await sandbox.window.testLoadAccount(signed('email-new'));assert(storage.has('selfcoach:terms:email-new')===false);
 await sandbox.window.testLoadAccount(null);
 // Existing account stays in its own plan.
 await sandbox.window.testLoadAccount(signed('old'));
 assert(el('guest-welcome').hidden&&el('guest-demo-label').hidden&&el('guest-demo-note').hidden);
 assert.equal(sandbox.window.selfcoachCanViewPlan(),true);
 assert.equal(sandbox.window.selfcoachCanExportPlan(),false);
 assert.equal(el('btn-export').disabled,true);
 assert.equal(el('account-export').disabled,true);
 assert.equal(el('setup-backup').disabled,true);
 el('btn-export').fire('click');assert.equal(downloads,0);
 assert.equal(el('plan-hero-title').textContent,'Tvůj tréninkový plán');
 assert.equal(el('plan-setup-open').textContent,'Začít znovu');
 assert.equal(run('state.plan[0].weeks[0].workouts[0].completed'),true);
 // Sign out restores demo, then a new account should open setup even if someone tried the demo.
 await sandbox.window.testLoadAccount(null);assert(!el('guest-welcome').hidden);
 storage.set(run('STORAGE_KEY'),JSON.stringify(legacy));
 sandbox.confirm=()=>{throw Error('Demo must not prompt to migrate');};
 await sandbox.window.testLoadAccount(signed('new'));
 assert(el('plan-setup').open);assert(!el('account-dialog').open);assert(el('setup-restart-note').hidden);assert.equal(el('setup-title').textContent,'Nastav si vlastní plán');
 assert(el('guest-welcome').hidden);assert.equal(run('state.planSettings'),null);
 // Existing real locally-generated custom plan still migrates on explicit approval.
 await sandbox.window.testLoadAccount(null);
 storage.set(run('STORAGE_KEY'),JSON.stringify(actual));
 let prompts=0;sandbox.confirm=()=>{prompts++;return true;};
 await sandbox.window.testLoadAccount(signed('new-custom'));
 assert.equal(prompts,1);assert.equal(run('state.planSettings.targetDate'),settings.targetDate);
 assert(el('guest-welcome').hidden);
 // Expiration locks all views and export, without reading or writing user plan.
 const paidSource=docs.get('old').payload;
 sandbox.fetch=async()=>({ok:true,json:async()=>({active:false,kind:'expired',trialEndsAt:Date.now()-1000,accessUntil:Date.now()-1000,serverNow:Date.now(),testMode:true,hasCustomer:false})});
 const select=el('billing-country');
 select.options=['','CZ','DE','US','GB','CL','XX'].map(value=>({value,disabled:false,hidden:false}));
 Object.defineProperty(select,'selectedOptions',{get:()=>select.options.filter(o=>o.value===select.value)});
 sandbox.fetch=async()=>({ok:true,json:async()=>({active:false,kind:'expired',trialEndsAt:Date.now()-1000,accessUntil:Date.now()-1000,serverNow:Date.now(),testMode:true,hasCustomer:false,availableBillingCountries:['CZ','DE','US','GB']})});
 const readsBeforeLock=planReads;
 await sandbox.window.testLoadAccount(signed('old'));
 assert.deepEqual(select.options.filter(o=>!o.disabled).map(o=>o.value),['','CZ','DE','US','GB']);
 select.value='CL';sandbox.window.testRenderBilling();assert.equal(select.value,'');
 assert.equal(planReads,readsBeforeLock);
 assert.equal(sandbox.window.selfcoachCanViewPlan(),false);
 assert.equal(sandbox.window.selfcoachCanExportPlan(),false);
 assert(el('plan-page').hidden&&el('validator-page').hidden&&!el('billing-locked-note').hidden);
 sandbox.location.hash='#validator';run('renderPageRoute()');assert(el('validator-page').hidden);sandbox.location.hash='';
 el('btn-export').fire('click');assert.equal(downloads,0);
 assert.equal(sandbox.window.selfcoachCanEditPlan(),false);
 assert.equal(el('billing-monthly').hidden,false);
 assert.equal(el('billing-yearly').hidden,false);
 assert.match(el('billing-title').textContent,/skončilo/);
 assert.equal(el('plan-setup-open').disabled,true);
 assert.equal(run('state.planSettings'),null);
 assert.equal(run('resetWeek(1)'),false);
 assert.equal(run('deleteWorkout(state.plan[0].weeks[0].workouts[0].id)'),false);
 await sandbox.window.testFlush();
 assert.equal(docs.get('old').payload,paidSource);
 // Renewal unlocks the same account data.
 sandbox.fetch=async()=>({ok:true,json:async()=>({active:true,kind:'paid',plan:'monthly',paidUntil:Date.now()+2592000000,accessUntil:Date.now()+2592000000,serverNow:Date.now(),testMode:true,hasCustomer:true})});
 await sandbox.window.testRefreshBilling();
 assert.equal(sandbox.window.selfcoachCanEditPlan(),true);
 assert.equal(sandbox.window.selfcoachCanExportPlan(),true);
 assert.equal(el('plan-page').hidden,false);
 assert.equal(el('billing-locked-note').hidden,true);
 assert.equal(el('btn-export').disabled,false);
 el('btn-export').fire('click');assert.equal(downloads,1);
 assert.equal(el('billing-monthly').hidden,true);
 assert.equal(el('billing-portal').hidden,false);
 assert.equal(run('state.plan[0].weeks[0].workouts[0].completed'),true);
 assert.equal(el('plan-setup-open').disabled,false);
 // Local expiry while page is open must erase view and lock re-navigation.
 clock+=2592001000;sandbox.window.testRenderBilling();
 assert.equal(sandbox.window.selfcoachCanViewPlan(),false);
 assert.equal(sandbox.window.selfcoachCanExportPlan(),false);
 assert(el('plan-page').hidden&&el('validator-page').hidden);
 assert.equal(run('state.planSettings'),null);
 assert.equal(docs.get('old').payload,paidSource);
 console.log('PASS guest / trial export blocked / expired plan never read / renew enables export / open-page expiry / data preserved');
 // Lifecycle integration with the existing account transaction, entitlement gate and reload.
 const lifePayload=run(`(()=>{const t=lcToday(),s={startDate:lcAdd(t,-70),targetDate:lcAdd(t,100),tier:10,mode:'race',timeZone:'Europe/Prague',algorithmVersion:'5-periodization'},p=recommendedPlan(s);for(const w of p.flatMap(x=>x.weeks).filter(w=>w.dateEnd<t).slice(-6))for(const u of w.workouts.filter(u=>!u.isRace)){u.completed=true;u.actualHours=u.duration/60;}return JSON.stringify(activePlanPayload(p,'p1',DEFAULT_RULES,s,null));})()`);
 docs.set('life-test',{payload:lifePayload,revision:1});
 await sandbox.window.testLoadAccount(signed('life-test'));
 assert(!el('lc-manage').hidden);
 el('lc-manage').onclick();el('lc-menu-pause').onclick();el('lc-reason').value='illness';el('lc-pause-confirm').onclick();
 assert.equal(run('state.life.pause.kind'),'pause');assert.equal(el('plan-demo-section').style.display,'none');assert.equal(el('lc-banner').hidden,false);assert.equal(el('lc-banner-billing').hidden,false);assert.equal(el('plan-page').dataset.lifePaused,'true');
 run(`state.life.pause.start=lcAdd(lcToday(),-10);saveState();renderAll();`);await sandbox.window.testFlush();
 const savedPause=docs.get('life-test').payload;assert.equal(JSON.parse(savedPause).life.pause.kind,'pause');
 await sandbox.window.testLoadAccount(null);await sandbox.window.testLoadAccount(signed('life-test'));assert.equal(run('state.life.pause.kind'),'pause');assert.equal(el('plan-demo-section').style.display,'none');
 // A canceled/expired account must never fetch the paused data. Renewal restores the exact state.
 sandbox.fetch=async()=>({ok:true,json:async()=>({active:false,kind:'expired',trialEndsAt:Date.now()-1,accessUntil:Date.now()-1,serverNow:Date.now(),testMode:true,hasCustomer:true})});
 const pauseReads=planReads;await sandbox.window.testLoadAccount(signed('life-test'));assert.equal(planReads,pauseReads);assert.equal(docs.get('life-test').payload,savedPause);assert.equal(run('state.life.pause'),null);
 sandbox.fetch=async()=>({ok:true,json:async()=>({active:true,kind:'paid',plan:'monthly',paidUntil:Date.now()+2592000000,accessUntil:Date.now()+2592000000,serverNow:Date.now(),testMode:true,hasCustomer:true})});
 await sandbox.window.testRefreshBilling();assert.equal(run('state.life.pause.kind'),'pause');assert.equal(el('lc-banner').hidden,false);
 el('lc-banner-action').onclick();el('lc-ready').checked=true;el('lc-baseline').value='10';el('lc-activity').value='zero';el('lc-preview-btn').onclick();assert.equal(el('lc-error').textContent,'');assert.equal(el('lc-commit').hidden,false);
 el('lc-commit').onclick();assert.equal(run('state.life.pause'),null);assert.equal(el('plan-page').dataset.lifePaused,'false');assert.equal(run('state.planSettings.transition.days'),10);await sandbox.window.testFlush();
 const archives=[...docs].filter(([k])=>k.startsWith('plans/life-test/history/'));assert.equal(archives.length,1);assert.equal(JSON.parse(archives[0][1].payload).plan[0].weeks[0].workouts[0].id,JSON.parse(lifePayload).plan[0].weeks[0].workouts[0].id);assert.equal(JSON.parse(docs.get('life-test').payload).planSettings.transition.days,10);assert.equal(JSON.parse(docs.get('life-test').payload).planSettings.transition.version,2);assert(JSON.parse(docs.get('life-test').payload).planSettings.transition.progress.doneMin.some(n=>n>0));
 await sandbox.window.testLoadAccount(signed('life-test'));assert.equal(run('state.planSettings.transition.days'),10);assert.equal(run('state.planSettings.transition.version'),2);assert.equal(run('JSON.stringify(state.planSettings.transition.progress)'),JSON.stringify(JSON.parse(docs.get('life-test').payload).planSettings.transition.progress));assert.equal((await sandbox.window.selfcoachLoadHistory()).length,1);
 console.log('PASS lifecycle pause / paid-period lock / renewed pause / preview / transaction archive / reload');
 const finishedPayload=run(`(()=>{const t=lcToday(),s={startDate:lcAdd(t,-100),targetDate:lcAdd(t,-1),tier:10,mode:'race',timeZone:'Europe/Prague',algorithmVersion:'5-periodization'},p=recommendedPlan(s);return JSON.stringify(activePlanPayload(p,'p1',DEFAULT_RULES,s,null));})()`);
 docs.set('race-test',{payload:finishedPayload,revision:1});await sandbox.window.testLoadAccount(signed('race-test'));
 assert.equal(el('lc-banner-title').textContent,'Cílové období skončilo');el('lc-banner-action').onclick();el('lc-race-category').value='LONG';el('lc-finish-race').onclick();assert.equal(run('lcDiff(state.life.pause.start,state.life.pause.recoveryUntil)'),14);assert.equal(el('lc-banner-action').disabled,true);
 run(`state.life.pause.start=lcAdd(lcToday(),-16);state.life.pause.recoveryUntil=lcAdd(lcToday(),-2);renderAll();`);assert.equal(el('lc-banner-action').disabled,false);assert.equal(el('lc-banner-title').textContent,'Regenerace dokončena – posezónní volno');assert.equal(run('state.life.pause.kind'),'postrace');
 el('lc-banner-action').onclick();el('lc-ready').checked=true;el('lc-baseline').value='10';el('lc-activity').value='active';el('lc-preview-btn').onclick();assert.equal(el('lc-error').textContent,'');assert.equal(el('lc-commit').hidden,false);el('lc-commit').onclick();assert.equal(run('state.planSettings.transition.kind'),'chain');assert.equal(run('state.planSettings.transition.days'),16);await sandbox.window.testFlush();assert.equal((await sandbox.window.selfcoachLoadHistory()).length,1);
 console.log('PASS race confirmation / recommended recovery / no automatic restart / off-season / chained plan');
 // Every race category: explicit completion, lock until exact day, no auto-start,
 // no commit with stale inputs, fresh chain and history (mock persisted account).
 for(const [category,duration] of Object.entries({SHORT:5,MEDIUM:7,LONG:14,ULTRA_OR_STAGE:21})){
   const uid='race-'+category;docs.set(uid,{payload:finishedPayload,revision:1});await sandbox.window.testLoadAccount(signed(uid));
   el('lc-banner-action').onclick();el('lc-race-category').value=category;el('lc-finish-race').onclick();
   assert.equal(run('lcDiff(state.life.pause.start,state.life.pause.recoveryUntil)'),duration,category);
   assert(el('lc-banner-action').disabled,category);
   run("lcOpen('resume')");el('lc-ready').checked=true;el('lc-baseline').value='5';el('lc-preview-btn').onclick();
   assert.match(el('lc-error').textContent,/regenerace ještě neskončila/);assert(el('lc-commit').hidden);el('lc-dialog').close();
   run(`state.life.pause.start=lcAdd(lcToday(),-${duration});state.life.pause.recoveryUntil=lcToday();renderAll();`);
   assert(!el('lc-banner-action').disabled);assert.equal(run('state.life.pause.kind'),'postrace');
   el('lc-banner-action').onclick();assert.equal(el('lc-resume-type').textContent,'Nový navazující plán');assert(!el('lc-ready').checked);
   el('lc-baseline').value='5';el('lc-preview-btn').onclick();assert.match(el('lc-error').textContent,/potvrď připravenost/);
   el('lc-ready').checked=true;el('lc-goal').value=run('lcAdd(lcToday(),41)');el('lc-preview-btn').onclick();assert.match(el('lc-error').textContent,/6 týdnů/);
   el('lc-goal').value=run('lcAdd(lcToday(),98)');el('lc-preview-btn').onclick();assert.equal(el('lc-error').textContent,'');assert(!el('lc-commit').hidden);
   // No relying exclusively on DOM change events: stale preview is also checked on commit.
   el('lc-baseline').value='4';el('lc-commit').onclick();assert(el('lc-commit').hidden);assert.match(el('lc-error').textContent,/změnily/);assert.equal(run('state.life.pause.kind'),'postrace');
   el('lc-preview-btn').onclick();assert(!el('lc-commit').hidden);
   run('var auditToday=lcToday;lcToday=()=>lcAdd(auditToday(),1)');el('lc-commit').onclick();assert(el('lc-commit').hidden);assert.equal(run('state.life.pause.kind'),'postrace');run('lcToday=auditToday');
   el('lc-preview-btn').onclick();el('lc-commit').onclick();assert.equal(run('state.planSettings.transition.version'),3);assert.equal(run('state.planSettings.transition.days'),duration);assert.equal(run('state.planSettings.transition.baselineMin'),240);
   await sandbox.window.testFlush();await sandbox.window.testLoadAccount(signed(uid));assert.equal(run('state.planSettings.transition.kind'),'chain');assert.equal((await sandbox.window.selfcoachLoadHistory()).length,1);
 }
 console.log('PASS all four race load categories / exact recovery boundary / readiness / invalid goal / stale input and date / persisted v3');
 // Season recovery without a completed race, after failed/abandoned race or expired form goal.
 docs.set('offseason-test',{payload:finishedPayload,revision:1});await sandbox.window.testLoadAccount(signed('offseason-test'));
 el('lc-banner-action').onclick();el('lc-finish-other').onclick();assert.equal(run('state.life.pause.kind'),'offseason');assert(!el('lc-banner-action').disabled);
 run('state.life.pause.start=lcAdd(lcToday(),-90);renderAll()');el('lc-banner-action').onclick();assert.equal(el('lc-baseline').value,'');assert.match(el('lc-baseline-label').textContent,/Aktuálně zvládnutelný/);assert.match(el('lc-baseline-note').textContent,/Nepoužívej automaticky/);
 el('lc-ready').checked=true;el('lc-preview-btn').onclick();assert(el('lc-commit').hidden);
 el('lc-baseline').value='3';el('lc-mode').value='rides_peak';el('lc-goal').value=run('lcAdd(lcToday(),100)');el('lc-preview-btn').onclick();assert.equal(el('lc-error').textContent,'');el('lc-commit').onclick();
 assert.equal(run('state.planSettings.transition.days'),90);assert.equal(run('state.planSettings.mode'),'rides_peak');assert.equal(run('state.planSettings.transition.baselineMin'),180);
 await sandbox.window.testFlush();assert.equal((await sandbox.window.selfcoachLoadHistory()).length,1);
 // Repeat interruption of an already chained plan. Incomplete recovery is not auto-unlocked.
 el('lc-manage').onclick();el('lc-menu-pause').onclick();el('lc-reason').value='injury';el('lc-pause-confirm').onclick();assert.equal(run('state.life.pause.kind'),'pause');
 run('state.life.pause.start=lcAdd(lcToday(),-30);renderAll()');el('lc-banner-action').onclick();assert.equal(el('lc-resume-type').textContent,'Přepočet zbývající přípravy');el('lc-dialog').close();
 run('state.life.pause.start=lcAdd(lcToday(),-31);renderAll()');el('lc-banner-action').onclick();assert.equal(el('lc-resume-type').textContent,'Nový navazující plán');el('lc-ready').checked=true;el('lc-baseline').value='3';el('lc-preview-btn').onclick();assert(!el('lc-commit').hidden);el('lc-commit').onclick();
 await sandbox.window.testFlush();assert.equal((await sandbox.window.selfcoachLoadHistory()).length,2);assert.equal(run('state.planSettings.transition.days'),31);
 console.log('PASS offseason / long-break baseline / season goal / recurrent pause / 30-to-31 day boundary / two archives');
 // User can complete a workout and pause later that same calendar day. Its actual load
 // belongs to the archive and the same-week cap, despite a zero-day interruption.
 docs.set('same-day-test',{payload:lifePayload,revision:1});await sandbox.window.testLoadAccount(signed('same-day-test'));
 const sameDay=run(`(()=>{const w=planWeeks().find(w=>w.phase.startsWith('Base')&&w.workouts.some(u=>!u.isRace)),u=w.workouts.find(u=>!u.isRace);u.completed=true;u.actualHours=u.duration/60;return {day:lcAdd(lcMonday(w.dateStart),u.day),id:u.id,min:u.duration,week:w.num};})()`);
 run(`var realAuditToday=lcToday;lcToday=()=>${JSON.stringify(sameDay.day)};renderAll()`);
 el('lc-manage').onclick();el('lc-menu-pause').onclick();el('lc-reason').value='personal';el('lc-pause-confirm').onclick();el('lc-banner-action').onclick();assert.equal(el('lc-duration').textContent,'0 dní');
 el('lc-baseline').value='10';el('lc-ready').checked=true;
 el('lc-goal').value=run('lcAdd(lcToday(),1)');el('lc-preview-btn').onclick();assert(el('lc-commit').hidden);assert.match(el('lc-error').textContent,/není dostupná/);
 el('lc-goal').value=run('state.planSettings.targetDate');el('lc-preview-btn').onclick();assert.equal(el('lc-error').textContent,'');assert(!el('lc-commit').hidden);
 assert(run('lcPreview.settings.transition.progress.doneMin[0]')>=sameDay.min);
 const remaining=run(`(()=>{const day=lcToday(),mon=lcMonday(day),w=planWeeks().find(w=>w.num===${sameDay.week}),completed=w.workouts.filter(u=>u.completed&&!u.isRace&&lcAdd(mon,u.day)<=day).reduce((a,u)=>a+(u.actualHours==null?u.duration:u.actualHours*60),0);return Math.max(0,Math.floor(w.targetMin-completed));})()`);
 assert.equal(run('lcPreview.settings.transition.limits[lcMonday(lcToday())]'),remaining);
 el('lc-commit').onclick();await sandbox.window.testFlush();assert.equal((await sandbox.window.selfcoachLoadHistory()).length,1);run('lcToday=realAuditToday');
 console.log('PASS same-day completed load / zero-day interruption / impossible near-race goal / history');
 // Explicit plan restart is separate from pause/continuation. Use the same account
 // transaction and normal generator, while retaining the exact historical payload.
 const restartUid='restart-test';docs.set(restartUid,{payload:lifePayload,revision:1});await sandbox.window.testLoadAccount(signed(restartUid));
 assert.equal(el('plan-setup-open').textContent,'Začít znovu');
 // Enable just the setup submit's yield; retain the mock's manual sync queue.
 sandbox.setTimeout=(fn,ms)=>{if(ms===30)queueMicrotask(fn);};
 const submitSetup=()=>el('plan-setup-form').onsubmit({preventDefault(){},currentTarget:el('plan-setup-form')});
 const openRestart=()=>{el('lc-manage').onclick();assert(!el('lc-menu-restart').disabled);el('lc-menu-restart').onclick();assert(el('plan-setup').open);assert(!el('lc-dialog').open);assert(!el('setup-restart-note').hidden);assert.equal(el('setup-title').textContent,'Začít znovu');assert.equal(el('setup-submit').textContent,'Vytvořit nový plán');};
 const original=docs.get(restartUid).payload,trainingData=raw=>{const p=JSON.parse(raw);delete p.activePhaseId;return JSON.stringify(p);};
 openRestart();assert.equal(el('setup-goal').value,JSON.parse(original).planSettings.targetDate);assert.equal(el('setup-tier').value,'10');assert.equal(el('setup-sport').value,'triathlon');
 el('plan-setup-close').onclick();await sandbox.window.testFlush();assert.equal(docs.get(restartUid).payload,original);assert.equal((await sandbox.window.selfcoachLoadHistory()).length,0);
 openRestart();sandbox.confirm=()=>false;
 el('setup-goal').value=run('lcAdd(setupStart,120)');el('setup-goal').onchange();await submitSetup();
 assert(el('plan-setup').open);assert.equal(docs.get(restartUid).payload,original);assert.equal((await sandbox.window.selfcoachLoadHistory()).length,0);sandbox.confirm=()=>true;
 // Invalid baseline after changing discipline must not archive or replace anything.
 el('setup-sport').value='running_endurance';el('setup-sport').onchange();assert.equal(el('setup-baseline').value,'');assert(el('setup-submit').disabled);
 await submitSetup();assert(el('plan-setup').open);assert.equal(docs.get(restartUid).payload,original);assert.equal((await sandbox.window.selfcoachLoadHistory()).length,0);
 el('setup-baseline').value='5.5';el('setup-baseline').oninput();el('setup-tier').value='5';el('setup-tier').onchange();el('setup-mode').value='rides_peak';el('setup-mode').onchange();assert(!el('setup-submit').disabled);
 // Closing while the submit yields must cancel without creating an archive.
 const canceled=submitSetup();el('plan-setup-close').onclick();await canceled;assert.equal((await sandbox.window.selfcoachLoadHistory()).length,0);assert.equal(docs.get(restartUid).payload,original);
 openRestart();
 el('setup-sport').value='running_endurance';el('setup-sport').onchange();el('setup-baseline').value='5.5';el('setup-baseline').oninput();el('setup-tier').value='5';el('setup-tier').onchange();el('setup-mode').value='rides_peak';el('setup-mode').onchange();el('setup-goal').value=run('lcAdd(setupStart,120)');el('setup-goal').onchange();
 await submitSetup();assert(!el('plan-setup').open);assert.equal(run('state.planSettings.sportProfile'),'running_endurance');assert.equal(run('state.planSettings.tier'),5);assert.equal(run('state.planSettings.mode'),'rides_peak');assert.equal(run('state.planSettings.startDate'),run('setupStart'));assert.equal(run('state.planSettings.transition'),undefined);assert.equal(run('state.life.pause'),null);assert(run('planWeeks().every(w=>!w.workouts.some(u=>u.completed))'));
 await sandbox.window.testFlush();let history=await sandbox.window.selfcoachLoadHistory();assert.equal(history.length,1);assert.equal(trainingData(history[0].payload),trainingData(original));const newPayload=docs.get(restartUid).payload;
 await sandbox.window.testLoadAccount(signed(restartUid));assert.equal(run('state.planSettings.sportProfile'),'running_endurance');assert.equal((await sandbox.window.selfcoachLoadHistory()).length,1);assert.equal(docs.get(restartUid).payload,newPayload);
 // Header and menu use the same restart flow; repeated restart retains both originals.
 el('plan-setup-open').onclick();assert(el('plan-setup').open);assert.equal(el('setup-sport').value,'running_endurance');
 el('setup-sport').value='cycling_road';el('setup-sport').onchange();el('setup-baseline').value='8';el('setup-baseline').oninput();el('setup-tier').value='7';el('setup-tier').onchange();el('setup-mode').value='race';el('setup-mode').onchange();el('setup-goal').value=run('lcAdd(setupStart,95)');el('setup-goal').onchange();await submitSetup();
 assert.equal(run('state.planSettings.sportProfile'),'cycling_road');assert.equal(run('state.planSettings.tier'),7);assert.equal(run('state.planSettings.mode'),'race');await sandbox.window.testFlush();
 history=await sandbox.window.selfcoachLoadHistory();assert.equal(history.length,2);assert(history.some(r=>trainingData(r.payload)===trainingData(newPayload)));assert(history.some(r=>trainingData(r.payload)===trainingData(original)));
 // A restart is not a way to skip the acute pause or unconfirmed recovery stages.
 el('lc-manage').onclick();el('lc-menu-pause').onclick();el('lc-reason').value='illness';el('lc-pause-confirm').onclick();
 el('lc-manage').onclick();assert(el('lc-menu-restart').disabled);assert(!el('lc-restart-note').hidden);el('lc-menu-restart').onclick();assert(!el('plan-setup').open);el('lc-dialog').close();
 run('openPlanSetup(false)');assert(!el('plan-setup').open);
 await sandbox.window.testLoadAccount(signed('life-test'));assert.equal(run('state.life.confirmedStage'),1);
 el('lc-manage').onclick();assert(el('lc-menu-restart').disabled);el('lc-menu-restart').onclick();assert(!el('plan-setup').open);el('lc-dialog').close();
 console.log('PASS fresh restart / cancel and invalid settings / discipline and volume / no inherited completion / atomic archives / reload / recovery guard');
 // Verify the ordinary first-plan path still works, and existing trial users
 // can restart without enabling export or changing the subscription.
 sandbox.fetch=async()=>({ok:true,json:async()=>({active:true,kind:'trial',trialEndsAt:Date.now()+604800000,accessUntil:Date.now()+604800000,serverNow:Date.now(),testMode:true,hasCustomer:false})});
 storage.delete(run('STORAGE_KEY'));await sandbox.window.testLoadAccount(signed('first-plan-audit'));
 assert(el('plan-setup').open);assert(el('setup-restart-note').hidden);assert.equal(el('setup-submit').textContent,'Vytvořit tréninkový plán');
 el('setup-mode').value='race';el('setup-mode').onchange();el('setup-goal').value=run('lcAdd(setupStart,84)');el('setup-goal').onchange();el('setup-tier').value='5';el('setup-tier').onchange();
 await submitSetup();assert(!el('plan-setup').open);assert.equal(run('state.planSettings.tier'),5);assert.equal(run('state.planSettings.transition'),undefined);await sandbox.window.testFlush();assert.equal((await sandbox.window.selfcoachLoadHistory()).length,0);
 assert.equal(sandbox.window.selfcoachCanExportPlan(),false);
 openRestart();el('setup-tier').value='7';el('setup-tier').onchange();el('setup-goal').value=run('lcAdd(setupStart,100)');el('setup-goal').onchange();await submitSetup();await sandbox.window.testFlush();
 assert.equal(run('state.planSettings.tier'),7);assert.equal((await sandbox.window.selfcoachLoadHistory()).length,1);assert.equal(sandbox.window.selfcoachCanExportPlan(),false);
 // If the account changes with a populated form open, it must never commit to the new account.
 openRestart();let before=docs.get('first-plan-audit').payload;await sandbox.window.testLoadAccount(signed('restart-test'));assert(!el('plan-setup').open);await submitSetup();await sandbox.window.testFlush();assert.equal(docs.get('first-plan-audit').payload,before);assert.equal((await sandbox.window.selfcoachLoadHistory()).length,2);
 console.log('PASS first-plan setup / existing trial restart / export remains locked / stale account guard');
 // Independently vary a single field while actively in the middle of a plan.
 // Include both directions of all discipline changes and a near-goal restart.
 sandbox.fetch=async()=>({ok:true,json:async()=>({active:true,kind:'paid',plan:'monthly',paidUntil:Date.now()+2592000000,accessUntil:Date.now()+2592000000,serverNow:Date.now(),testMode:true,hasCustomer:true})});
 const situations=[
  ['triathlon','triathlon',10,10,140,42,'date only / shorten'],
  ['triathlon','triathlon',10,10,140,364,'date only / extend'],
  ['triathlon','triathlon',10,5,140,140,'volume only / decrease'],
  ['triathlon','triathlon',5,12,140,140,'volume only / increase'],
  ['cycling_road','running_endurance',5,5,120,120,'bike to run'],
  ['running_endurance','cycling_road',5,5,120,120,'run to bike'],
  ['cycling_road','triathlon',5,5,120,120,'bike to triathlon'],
  ['running_endurance','triathlon',5,5,120,120,'run to triathlon'],
  ['triathlon','cycling_road',5,5,120,120,'triathlon to bike'],
  ['triathlon','running_endurance',5,5,120,120,'triathlon to run'],
  ['triathlon','triathlon',10,7,10,90,'near goal / explicit new date']
 ];
 for(const [from,to,oldTier,tier,oldDays,days,label] of situations){
  const uid='midplan-'+situations.findIndex(r=>r[6]===label);
  const old=run(`(()=>{const t=lcToday(),sport=${JSON.stringify(from)},s={startDate:lcAdd(t,-84),targetDate:lcAdd(t,${oldDays}),tier:${oldTier},mode:'race',timeZone:'Europe/Prague',algorithmVersion:sport==='triathlon'?CURRENT_PLAN_ALGORITHM:MULTISPORT_PLAN_ALGORITHM,...(sport==='triathlon'?{}:{sportProfile:sport,currentBaselineHours:8})},p=recommendedPlan(s);const weeks=p.flatMap(x=>x.weeks);for(const w of weeks.filter(w=>w.dateEnd<t).slice(-5))for(const u of w.workouts.filter(u=>!u.isRace)){u.completed=true;u.actualHours=u.duration/60;}const w=weeks.find(w=>w.dateEnd<t&&w.workouts.some(u=>!u.isRace&&!u.brickId));const u=w.workouts.find(u=>!u.isRace&&!u.brickId);w.customized=true;u.completed=true;u.actualHours=1.37;u.detail='Mid-plan custom detail';return JSON.stringify(activePlanPayload(p,'p1',DEFAULT_RULES,s,null));})()`);
  docs.set(uid,{payload:old,revision:1});await sandbox.window.testLoadAccount(signed(uid));
  assert.equal(el('header-actions').dataset.hasPlan,'true');assert.equal(el('account-open').textContent,'Účet');assert.equal(el('btn-reset-all').hidden,true);
  const source=run('JSON.stringify(activePlanPayload())');
  openRestart();assert.equal(el('setup-goal').value,oldDays>=42?run('state.planSettings.targetDate'):'',label);
  if(oldDays<42){assert(!el('setup-date-note').hidden);assert(el('setup-submit').disabled);await submitSetup();assert.equal(docs.get(uid).payload,old);}
  if(from!==to){el('setup-sport').value=to;el('setup-sport').onchange();if(to!=='triathlon'){assert(el('setup-submit').disabled);el('setup-baseline').value='8';el('setup-baseline').oninput();}}
  el('setup-goal').value=run('lcAdd(setupStart,'+days+')');el('setup-goal').onchange();
  el('setup-tier').value=String(tier);el('setup-tier').onchange();assert(!el('setup-submit').disabled,label);
  await submitSetup();assert(!el('plan-setup').open,label);
  assert.equal(run('activeSport()'),to,label);assert.equal(run('state.planSettings.tier'),tier,label);assert.equal(run('lcDiff(state.planSettings.startDate,state.planSettings.targetDate)'),days,label);
  assert.equal(run('state.planSettings.mode'),'race');assert.equal(run('state.planSettings.startDate'),run('lcToday()'));
  assert.equal(run('state.planSettings.transition'),undefined);assert(run('planWeeks().every(w=>!w.workouts.some(u=>u.completed||u.actualHours!=null))'),label);
  assert.equal(run('mobileWeekNum'),run('calendarWeekRef().week.num'));await sandbox.window.testFlush();
  const archived=await sandbox.window.selfcoachLoadHistory();assert.equal(archived.length,1,label);assert.equal(trainingData(archived[0].payload),trainingData(source),label);
  assert(archived[0].payload.includes('Mid-plan custom detail'));assert(archived[0].payload.includes('1.37'));
  const current=docs.get(uid).payload;await sandbox.window.testLoadAccount(null);await sandbox.window.testLoadAccount(signed(uid));assert.equal(docs.get(uid).payload,current,label);assert.equal(run('activeSport()'),to,label);assert.equal((await sandbox.window.selfcoachLoadHistory()).length,1,label);
 }
 console.log('PASS 11 independent mid-plan change scenarios / exact custom history / actual hours / reload / explicit near-goal date');
 // Accessible settings disclosure and account separation.
 el('mobile-menu-toggle').onclick();assert(!el('header-more').hidden);assert.equal(el('mobile-menu-toggle').getAttribute('aria-expanded'),'true');
 el('lc-manage').onclick();assert(el('header-more').hidden);assert(el('lc-dialog').open);
 el('lc-menu-history').onclick();assert(!el('lc-back').hidden);el('lc-back').onclick();assert(!el('lc-menu').hidden&&el('lc-back').hidden);el('lc-close').onclick();
 el('account-advanced').open=true;el('account-open').onclick();assert(!el('account-advanced').open);el('account-dialog').close();
 el('current-week-jump').onclick();assert(el('week-planner').scrolled);assert.equal(run('mobileWeekNum'),run('calendarWeekRef().week.num'));
 console.log('PASS separated menu / back navigation / current-week shortcut');







})().catch(err=>{console.error(err);process.exitCode=1;});
