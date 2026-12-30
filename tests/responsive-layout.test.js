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
   async function navTest(){
    checkVisible('header-more',false);checkVisible('plan-setup-open',true);checkVisible('account-open',true);checkVisible('lc-manage',false);checkVisible('plan-nav',false);
    fit(['header-brand','mobile-menu-toggle','plan-setup-open','account-open']);
    if(width<=1023){check(box(E('plan-setup-open')).height>=43,label()+' small touch target');check(box(E('account-open')).height>=43,label()+' small touch target')}
    E('mobile-menu-toggle').click();checkVisible('header-more',true);checkVisible('validator-nav',true);checkVisible('sync-nav',true);checkVisible('legal-nav',true);fit(['header-more']);
    E('validator-nav').click();await until(()=>visible(E('validator-page')));checkVisible('header-more',false);checkVisible('plan-nav',true);
    E('plan-nav').click();await until(()=>visible(E('plan-page')));
    w.auditState('active');checkVisible('plan-setup-open',false);checkVisible('lc-manage',true);checkVisible('plan-nav',true);checkVisible('current-week-jump',true);
    fit(['header-brand','mobile-menu-toggle','lc-manage','plan-nav','account-open']);
    check(box(E('site-header')).height<= (width<=1023?145:90),label()+' header too tall: '+box(E('site-header')).height);
    E('lc-manage').click();check(E('lc-dialog').open,label()+' manage dialog did not open');fit(['lc-dialog']);
    checkVisible('lc-menu-restart',true);checkVisible('lc-menu-pause',true);checkVisible('lc-menu-history',true);checkVisible('lc-menu-resume',false);
    for(const id of ['lc-menu-restart','lc-menu-pause','lc-menu-history'])check(box(E(id)).height>=44,label()+' dialog touch target too small');
    E('lc-menu-history').click();checkVisible('lc-back',true);E('lc-back').click();checkVisible('lc-menu-restart',true);
    E('lc-menu-restart').click();check(E('plan-setup').open,label()+' new plan dialog did not open');fit(['plan-setup']);E('plan-setup-close').click();
    E('account-open').click();check(E('account-dialog').open,label()+' account did not open');checkVisible('account-advanced',true);checkVisible('account-export',false);E('account-advanced').open=true;checkVisible('account-export',true);E('account-close').click();
    E('current-week-jump').click();checkVisible('week-planner',true);
    w.auditState('paused');checkVisible('lc-banner',true);checkVisible('week-planner',false);E('lc-manage').click();checkVisible('lc-menu-resume',true);check(E('lc-menu-restart').disabled,label()+' reset bypasses pause');E('lc-close').click();
    w.auditState('locked');checkVisible('plan-page',false);checkVisible('lc-manage',false);checkVisible('plan-setup-open',false);checkVisible('account-open',true);E('mobile-menu-toggle').click();checkVisible('validator-nav',false);checkVisible('sync-nav',true);E('mobile-menu-toggle').click();
   }
   await navTest();
   E('mobile-menu-toggle').click();E('header-more').querySelector('[data-language="en"]').click();await until(()=>d.documentElement.lang==='en');w.auditState('guest');await navTest();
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
