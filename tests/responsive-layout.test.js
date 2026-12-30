'use strict';
// An actual Chromium rendering test against the *built* website. The fixture
// has no Firebase auth/database module: account data is synthetic and local.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http');
const {execFile,spawnSync}=require('node:child_process');
const root=path.join(__dirname,'..');
function chromeBinary(){
 for(const candidate of [process.env.CHROME_BIN,'google-chrome','google-chrome-stable','chromium','chromium-browser'].filter(Boolean)){
  const result=spawnSync(candidate,['--version'],{encoding:'utf8',timeout:4000});
  if(result.status===0)return candidate;
 }
}
const chrome=chromeBinary(),release=process.env.RELEASE_DIR;
test('Browser: responsive navigation and plan-management dialogs across mobile, tablet and desktop in Czech and English', {skip:!chrome||!release?'Local browser or built release unavailable':false,timeout:120000},async()=>{
 const raw=fs.readFileSync(path.join(release,'public','index.html'),'utf8');
 const moduleStart=raw.lastIndexOf('<script type="module">');assert(moduleStart>0);
 const moduleEnd=raw.indexOf('</script>',moduleStart);assert(moduleEnd>moduleStart);
 const fixture=raw.slice(0,moduleStart)+`<script>
 window.selfcoachCanViewPlan=()=>!window.auditLocked;
 window.selfcoachCanEditPlan=()=>!window.auditLocked;
 window.selfcoachCanConfigure=()=>!window.auditLocked;
 window.selfcoachCanExportPlan=()=>!window.auditLocked;
 window.selfcoachAccountIdentity=()=>1;
 window.selfcoachSave=()=>true;
 window.selfcoachLoadHistory=async()=>[];
 window.selfcoachOpenAccount=()=>{setMobileMenu(false);document.getElementById('account-advanced').open=false;document.getElementById('account-dialog').showModal();};
 document.addEventListener('DOMContentLoaded',()=>{
  const E=id=>document.getElementById(id);
  E('account-open').onclick=()=>window.selfcoachOpenAccount();
  E('account-close').onclick=()=>E('account-dialog').close();
  E('sc-ad-consent').hidden=true;
  window.auditState=kind=>{
   const t=lcToday(),s={startDate:lcAdd(t,-56),targetDate:lcAdd(t,120),tier:10,mode:'race',timeZone:'Europe/Prague',algorithmVersion:CURRENT_PLAN_ALGORITHM};
   window.auditLocked=kind==='locked';state.accountSignedIn=kind!=='guest';
   state.planSettings=kind==='guest'||kind==='locked'?null:s;
   state.plan=recommendedPlan(state.planSettings);state.life=checkedLife(kind==='paused'?{pause:{kind:'illness',start:t},confirmedStage:1}:null);
   E('header-actions').dataset.locked=String(window.auditLocked);
   E('account-open').textContent=state.accountSignedIn?'Účet':'Přihlásit se';
   E('account-guest-controls').hidden=state.accountSignedIn;E('account-advanced').hidden=!state.accountSignedIn;
   openCalendarWeek();renderAll();renderPageRoute();
  };
  window.auditWeekSelection=()=>({current:calendarWeekRef()?.week.num,selected:mobileWeekNum,phase:state.activePhaseId,currentPhase:calendarWeekRef()?.phase.id});
  window.auditSelectOtherWeek=()=>{
   const ref=calendarWeekRef(),other=state.plan.find(p=>p.id!==ref?.phase.id&&p.weeks.length)?.weeks[0];
   if(!other)throw Error('fixture needs a different phase');selectMobileWeek(other.num,false);
  };
  window.auditLocalePause=days=>{
   window.auditState('active');
   const today=lcToday(),start=lcAdd(today,-days);
   state.life=checkedLife({pause:{kind:'pause',start},confirmedStage:1});
   const eligible=planWeeks().filter(w=>w.dateEnd<start&&lcDiff(w.dateStart,w.dateEnd)===6&&!/deload|taper|race|závod|goal week|cíl|návrat|return|recovery/i.test((w.phase||'')+' '+(w.tag||''))).slice(-1);
   if(eligible.length){const u=eligible[0].workouts.find(u=>!u.isRace);if(u){u.completed=true;u.actualHours=1.5;}}
   renderAll();renderPageRoute();
  };
  window.auditState('guest');window.auditReady=true;
 });
 </script>`+raw.slice(moduleEnd+9);
 const harness=`<!doctype html><meta charset="utf-8"><style>body{margin:0}iframe{display:block;border:0}</style><pre id="result" data-status="pending">Waiting</pre><script>
 const result=document.getElementById('result'),messages=[];
 function check(ok,msg){if(!ok)throw Error(msg)}
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 async function until(fn){for(let i=0;i<100;i++){if(fn())return;await wait(50)}throw Error('fixture not ready')}
 (async()=>{
 for(const width of [320,375,390,768,1024,1440]){
   const f=document.createElement('iframe');f.style.width=width+'px';f.style.height='844px';f.src='/fixture?lang=cs';document.body.append(f);
   await until(()=>f.contentWindow.auditReady&&f.contentWindow.SelfcoachI18n);
   const w=f.contentWindow,d=f.contentDocument,E=id=>d.getElementById(id);
   const visible=n=>{if(!n||!n.getClientRects().length||w.getComputedStyle(n).visibility==='hidden')return false;const closed=n.closest('details:not([open])');return !closed||n===closed||!!n.closest('summary');};
   const box=n=>n.getBoundingClientRect();
   const label=()=>width+'px / '+d.documentElement.lang;
   const checkVisible=(id,yes)=>check(visible(E(id))===yes,label()+' visibility '+id+' expected '+yes);
   function fit(ids){const nodes=ids.map(E).filter(visible),rects=nodes.map(box);for(const r of rects)check(r.left>=-1&&r.right<=d.documentElement.clientWidth+1,label()+' control exceeds viewport');for(let i=0;i<rects.length;i++)for(let j=i+1;j<rects.length;j++){let a=rects[i],b=rects[j];check(Math.min(a.right,b.right)-Math.max(a.left,b.left)<2||Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)<2,label()+' controls overlap: '+nodes[i].id+' and '+nodes[j].id)}}
   function checkLanguageStyles(){
    for(const id of ['account-dialog','header-more']){
     const buttons=[...E(id).querySelectorAll('[data-language]')],active=buttons.find(b=>b.dataset.language===d.documentElement.lang),inactive=buttons.find(b=>b!==active);
     check(active.getAttribute('aria-pressed')==='true'&&inactive.getAttribute('aria-pressed')==='false',label()+' wrong language selection in '+id);
     check(w.getComputedStyle(active).backgroundColor==='rgb(185, 28, 28)',label()+' active language not visibly red in '+id);
     check(w.getComputedStyle(inactive).backgroundColor!==w.getComputedStyle(active).backgroundColor,label()+' language buttons indistinguishable in '+id);
    }
   }
   function checkCurrentWeek(){const s=w.auditWeekSelection();check(s.current===s.selected&&s.currentPhase===s.phase,label()+' My plan did not select the calendar week: '+JSON.stringify(s));}
   async function checkWeekOnScreen(){
    // Selection alone is not enough: verify the physical scroll and visibility of the target.
    const target=()=>width<=1023?E('week-planner'):d.querySelector('.week-row[data-week-num="'+w.auditWeekSelection().current+'"]');
    try{await until(()=>{const n=target();if(!visible(n))return false;const r=box(n),header=box(E('site-header'));return w.scrollY>50&&r.top>=Math.max(0,header.bottom)-2&&r.top<w.innerHeight-64;});}
    catch(e){const n=target();throw Error(label()+' current week did not scroll into view: '+JSON.stringify({selection:w.auditWeekSelection(),scrollY:w.scrollY,targetTop:n?box(n).top:null,headerBottom:box(E('site-header')).bottom,height:w.innerHeight,visible:visible(n)}));}
   }
   async function navTest(){
    checkVisible('header-more',false);checkVisible('plan-setup-open',true);checkVisible('account-open',true);checkVisible('lc-manage',false);checkVisible('plan-nav',false);
    fit(['header-brand','mobile-menu-toggle','plan-setup-open','account-open']);
    if(width<=1023){check(box(E('plan-setup-open')).height>=43,label()+' small touch target');check(box(E('account-open')).height>=43,label()+' small touch target')}
    E('mobile-menu-toggle').click();checkVisible('header-more',true);checkVisible('validator-nav',true);checkVisible('sync-nav',true);checkVisible('legal-nav',true);fit(['header-more']);
    E('validator-nav').click();await until(()=>visible(E('validator-page')));checkVisible('header-more',false);checkVisible('plan-nav',true);
    E('plan-nav').click();await until(()=>visible(E('plan-page')));
    w.auditState('active');checkVisible('plan-setup-open',false);checkVisible('lc-manage',true);checkVisible('plan-nav',false);checkVisible('current-week-jump',true);
    fit(['header-brand','mobile-menu-toggle','lc-manage','plan-nav','account-open']);
    check(box(E('site-header')).height<= (width<=1023?145:90),label()+' header too tall: '+box(E('site-header')).height);
    E('lc-manage').click();check(E('lc-dialog').open,label()+' manage dialog did not open');fit(['lc-dialog']);
    checkVisible('lc-menu-restart',true);checkVisible('lc-menu-pause',true);checkVisible('lc-menu-history',true);checkVisible('lc-menu-resume',false);
    for(const id of ['lc-menu-restart','lc-menu-pause','lc-menu-history'])check(box(E(id)).height>=44,label()+' dialog touch target too small');
    E('lc-menu-history').click();checkVisible('lc-back',true);E('lc-back').click();checkVisible('lc-menu-restart',true);
    E('lc-menu-restart').click();check(E('plan-setup').open,label()+' new plan dialog did not open');fit(['plan-setup']);E('plan-setup-close').click();
    E('account-open').click();check(E('account-dialog').open,label()+' account did not open');checkVisible('account-advanced',true);checkVisible('account-export',false);E('account-advanced').open=true;checkVisible('account-export',true);E('account-close').click();
    checkLanguageStyles();
    E('account-open').click();
    const oldLang=d.documentElement.lang,otherLang=oldLang==='cs'?'en':'cs';
    E('account-dialog').querySelector('[data-language="'+otherLang+'"]').click();await until(()=>d.documentElement.lang===otherLang);checkLanguageStyles();
    E('account-dialog').querySelector('[data-language="'+oldLang+'"]').click();await until(()=>d.documentElement.lang===oldLang);checkLanguageStyles();E('account-close').click();
    w.auditSelectOtherWeek();check(w.auditWeekSelection().current!==w.auditWeekSelection().selected,label()+' fixture selected current week before click');
    w.scrollTo({top:0,behavior:'instant'});E('current-week-jump').click();checkCurrentWeek();checkVisible('week-planner',true);await checkWeekOnScreen();
    // Clicking again from the overview must scroll even if the correct week was already selected.
    w.scrollTo({top:0,behavior:'instant'});E('current-week-jump').click();checkCurrentWeek();await checkWeekOnScreen();
    w.auditSelectOtherWeek();E('mobile-menu-toggle').click();E('validator-nav').click();await until(()=>visible(E('validator-page')));checkVisible('plan-nav',true);
    E('plan-nav').click();await until(()=>visible(E('plan-page')));checkCurrentWeek();checkVisible('plan-nav',false);await checkWeekOnScreen();
    w.auditState('paused');checkVisible('lc-banner',true);checkVisible('week-planner',false);checkVisible('plan-nav',false);checkVisible('current-week-jump',false);E('lc-manage').click();checkVisible('lc-menu-resume',true);check(E('lc-menu-restart').disabled,label()+' reset bypasses pause');E('lc-close').click();
    w.auditState('locked');checkVisible('plan-page',false);checkVisible('lc-manage',false);checkVisible('plan-setup-open',false);checkVisible('account-open',true);E('mobile-menu-toggle').click();checkVisible('validator-nav',false);checkVisible('sync-nav',true);E('mobile-menu-toggle').click();
   }
   await navTest();
   E('mobile-menu-toggle').click();E('header-more').querySelector('[data-language="en"]').click();await until(()=>d.documentElement.lang==='en');w.auditState('guest');await navTest();
   if(width===390){
    for(const lang of ['en','cs','en']){
     w.SelfcoachI18n.set(lang);await until(()=>d.documentElement.lang===lang);
     const en=lang==='en',txt=id=>E(id).textContent.trim(),expect=(id,value)=>check(txt(id)===value,label()+' localized '+id+': '+txt(id));
     const clean=id=>{if(en)check(!/[áčďéěíňóřšťúůýž]/i.test(E(id).innerText),label()+' untranslated text in '+id+': '+E(id).innerText)};
     w.auditLocalePause(1);await wait(5);
     expect('lc-banner-title',en?'Plan paused':'Plán přerušen');
     check(txt('lc-banner-detail').startsWith(en?'1 day ·':'1 den ·'),label()+' localized pause length');
     E('lc-banner-action').click();await wait(5);
     expect('lc-duration',en?'1 day':'1 den');
     expect('lc-resume-type',en?'Recalculate your remaining training':'Přepočet zbývající přípravy');
     check(E('lc-goal').parentElement.firstChild.textContent.trim()===(en?'Goal date':'Datum cíle'),label()+' goal date label');
     clean('lc-resume');
     E('lc-preview-btn').click();await wait(5);expect('lc-error',en?'First confirm readiness for easy activity.':'Nejdřív potvrď připravenost na lehkou zátěž.');
     E('lc-ready').checked=true;E('lc-baseline').value='6';E('lc-preview-btn').click();await wait(5);
     expect('lc-error','');check(!E('lc-commit').hidden,label()+' no valid return preview');
     check(txt('lc-preview').includes(en?'Week 1:':'Týden 1:'),label()+' localized return preview: '+txt('lc-preview'));clean('lc-preview');
     E('lc-close').click();
     w.auditLocalePause(45);await wait(5);E('lc-banner-action').click();await wait(5);
     expect('lc-resume-type',en?'New training plan':'Nový navazující plán');expect('lc-duration',en?'45 days':'45 dní');clean('lc-resume');
     expect('lc-baseline-label',en?'Easy training you can currently manage (h / week)':'Aktuálně zvládnutelný lehký objem (h / týden)');
     E('lc-close').click();w.auditState('active');E('lc-manage').click();await wait(5);clean('lc-menu');
     E('lc-menu-pause').click();await wait(5);clean('lc-pause');E('lc-back').click();
     E('lc-menu-history').click();await wait(5);expect('lc-history-list',en?'You do not have archived plans yet.':'Zatím nemáš žádné archivované plány.');E('lc-back').click();
     E('lc-menu-restart').click();await wait(5);expect('setup-title',en?'Start over':'Začít znovu');clean('plan-setup');E('plan-setup-close').click();
    }
    messages.push('390px: live pause, return preview, long break, history and restart localization; EN → CS → EN');
   }
   messages.push(width+'px: Czech and English — guest, active, pause and locked; navigation and dialogs');
   f.remove();
 }
 result.dataset.status='passed';result.textContent=messages.join(' | ');
 })().catch(e=>{result.dataset.status='failed';result.textContent=e.stack||e.message});
 </script>`;
 const server=http.createServer((req,res)=>{
  const u=new URL(req.url,'http://localhost');
  if(u.pathname==='/'){res.setHeader('content-type','text/html');return res.end(harness);}
  if(u.pathname==='/fixture'){res.setHeader('content-type','text/html');return res.end(fixture);}
  const filename=path.basename(u.pathname);
  if(/^i18n(?:-[a-f0-9]+)?\.js$/.test(filename)&&fs.existsSync(path.join(release,'public',filename))){res.setHeader('content-type','application/javascript');return res.end(fs.readFileSync(path.join(release,'public',filename)));}
  res.statusCode=404;res.end();
 });
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'selfcoach-ux-'));
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port=server.address().port;
  const output=await new Promise((resolve,reject)=>execFile(chrome,['--headless','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--no-first-run','--disable-background-networking','--disable-extensions','--user-data-dir='+temp,'--window-size=1600,1000','--virtual-time-budget=90000','--dump-dom','http://127.0.0.1:'+port+'/'],{timeout:100000,maxBuffer:2*1024*1024},(error,stdout,stderr)=>error?reject(Error(error.message+'\n'+stderr.slice(-1800))):resolve(stdout)));
  const summary=output.match(/<pre id="result" data-status="([^"]+)">([\s\S]*?)<\/pre>/);
  assert(summary,'Browser did not return the audit status');assert.equal(summary[1],'passed',summary[2]);console.log(summary[2]);
 }finally{server.close();fs.rmSync(temp,{recursive:true,force:true});}
});
