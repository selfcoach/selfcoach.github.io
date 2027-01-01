'use strict';
// Hash built components, not just the previous git commit, so failed/skipped pushes
// can never cause a missed backend/rules deploy. The manifest contains no credentials.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const SITE='https://selfcoach-b0622.web.app';
const MANIFEST='__selfcoach_release.json';
function digest(parts){
 const h=crypto.createHash('sha256');
 for(const [name,value] of parts){h.update(name);h.update('\0');h.update(value);h.update('\0');}
 return h.digest('hex');
}
function manifest(dir,commit){
 if(!/^[a-f0-9]{40}$/.test(commit))throw Error('Expected Git commit SHA.');
 const read=f=>fs.readFileSync(path.join(dir,f)),cfg=JSON.parse(read('firebase.json'));
 if(cfg.functions?.codebase!=='selfcoach-live'||cfg.hosting?.site!=='selfcoach-b0622'||cfg.firestore?.rules!=='firestore.rules')throw Error('Unexpected release target.');
 // This generated .env contains public IDs/settings only, never Secret Manager payloads.
 if(!read('functions/.env.selfcoach-b0622').toString().includes('SELFCOACH_LIVE_CHECKOUT_ENABLED=true'))throw Error('Checkout must remain enabled.');
 return {schema:1,project:'selfcoach-b0622',commit,
  backend:digest([['config',JSON.stringify(cfg.functions)],...['functions/index.js','functions/entitlements.js','functions/country-policy.js','functions/country-policy.json','functions/marketing.js','functions/fx-rates.js','functions/fixed-catalog.json','functions/package.json','functions/.env.selfcoach-b0622'].map(f=>[f,read(f)])]),
  rules:digest([['firestore.rules',read('firestore.rules')]])};
}
function choose(next,previous){
 const valid=previous?.schema===1&&previous?.project===next.project&&/^[a-f0-9]{64}$/.test(previous?.backend||'')&&/^[a-f0-9]{64}$/.test(previous?.rules||'');
 return {backend:!valid||next.backend!==previous.backend,rules:!valid||next.rules!==previous.rules};
}
async function request(url){
 const r=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(20000)});
 return r;
}
async function checkHealth(){
 const r=await request(SITE+'/api/billing/health');
 if(!r.ok)throw Error('Live billing health HTTP '+r.status);
 const d=await r.json();if(d.status!=='ok'||d.liveMode!==true||d.checkoutEnabled!==true)throw Error('Live billing is not enabled. Deployment stopped.');
}
// Firebase Hosting can briefly serve the previous release after reporting success.
// Verify the exact commit, never treat a stale manifest as successful.
async function verifyPublished(commit,{get=request,pause=ms=>new Promise(resolve=>setTimeout(resolve,ms)),attempts=16,delayMs=5000,log=console.log}={}){
 if(!/^[a-f0-9]{40}$/.test(commit))throw Error('Expected Git commit SHA.');
 let reason='Release manifest is not live.';
 for(let attempt=1;attempt<=attempts;attempt++){
  try{
   const r=await get(SITE+'/'+MANIFEST+'?commit='+commit+'&check='+Date.now()+'-'+attempt);
   if(!r.ok)throw Error('Release manifest HTTP '+r.status);
   const d=await r.json();
   if(d.schema!==1||d.project!=='selfcoach-b0622')throw Error('Invalid published release manifest.');
   if(d.commit===commit)return d;
   reason='Published commit mismatch: '+(typeof d.commit==='string'&&/^[a-f0-9]{40}$/.test(d.commit)?d.commit:'unknown');
  }catch(e){reason=e.message;}
  if(attempt<attempts){log('Waiting for Firebase release ('+attempt+'/'+attempts+'): '+reason);await pause(delayMs);}
 }
 throw Error(reason+'; expected '+commit+' after '+attempts+' attempts.');
}
async function run(){
 const [command,dir,commit]=process.argv.slice(2);
 if(command==='health'){await checkHealth();console.log('Live Stripe backend: ON');return;}
 if(command==='verify'){
  await verifyPublished(commit);
  await checkHealth();console.log('Verified live deployment: '+commit);return;
 }
 if(command!=='prepare'||!dir)throw Error('Usage: ci-release.cjs prepare DIR SHA | health | verify UNUSED SHA');
 await checkHealth();
 const current=manifest(dir,commit);
 let previous=null;
 const r=await request(SITE+'/'+MANIFEST+'?time='+Date.now());
 if(r.status!==404&&r.status!==200)throw Error('Cannot read last public release: HTTP '+r.status);
 if(r.ok){try{previous=await r.json();}catch{}}
 const decision=choose(current,previous);
 // This file is deployed ONLY after successful backend and rules steps.
 fs.writeFileSync(path.join(dir,'public',MANIFEST),JSON.stringify(current,null,2)+'\n');
 console.log('Deploy backend: '+decision.backend+'; rules: '+decision.rules+'; hosting: true.');
 if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,'backend='+decision.backend+'\nrules='+decision.rules+'\n');
}
if(require.main===module)run().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={digest,manifest,choose,verifyPublished};
