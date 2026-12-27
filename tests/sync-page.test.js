'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
const root=path.join(__dirname,'..'),src=f=>fs.readFileSync(path.join(root,f),'utf8');
test('Public sync page announces future Garmin and Strava integrations without connecting accounts',()=>{
 const html=src('sync.template.html'),i=require('../i18n.js');
 assert.match(html,/<section class="hero"[\s\S]*?<div class="integration-status" role="status">Připravujeme<\/div>\s*<h1/);
 for(const id of ['garmin-title','strava-title','sync-setup-title','provozovatel'])assert.match(html,new RegExp('id="'+id+'"'));
 assert.match(html,/href="#importovana-data"/);
 assert.match(html,/Propojení zatím nelze aktivovat/);
 assert.match(html,/bez nutnosti používat Stravu/);
 assert.doesNotMatch(html,/<(?:iframe|form|input|img)\b/i);
 assert.deepEqual([...html.matchAll(/<script\b[^>]*>/g)].map(m=>m[0]),['<script src="./i18n.js" defer>']);
 for(const cs of html.replace(/<style>[\s\S]*?<\/style>/,'').replace(/<!--.*?-->/g,'').split(/<[^>]*>/g).map(x=>x.trim()).filter(Boolean)){
  assert.doesNotMatch(i.english(cs),/[áčďéěíňóřšťúůýž]/i,cs);
 }
 assert.equal(i.english('Synchronizace'),'Sync');
 assert.equal(i.english('Synchronizace s dalšími aplikacemi'),'Sync with other apps');
 assert.equal(i.english('Více o synchronizaci'),'Learn more about sync');
});
test('Production build serves both pages with canonical terms, visible mobile navigation and common translations',()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'selfcoach-sync-test-'));
 try{
  for(const name of ['scripts/prepare-live.cjs','firebase.json','firestore.rules','index.html','i18n.js','sync.template.html','functions/index.js','functions/entitlements.js','functions/country-policy.js','functions/country-policy.json','functions/package.json']){
   const dst=path.join(tmp,name);fs.mkdirSync(path.dirname(dst),{recursive:true});fs.copyFileSync(path.join(root,name),dst);
  }
  fs.writeFileSync(path.join(tmp,'legal.html'),src('legal.template.html').replace(/__(?:MERCHANT_[A-Z_]+|SUPPORT_PHONE)__/g,'TEST FIXTURE'));
  execFileSync(process.execPath,[path.join(tmp,'scripts/prepare-live.cjs'),path.join(tmp,'out'),'access-update']);
  const built=f=>fs.readFileSync(path.join(tmp,'out','public',f),'utf8');
  const sync=built('sync.html'),legal=built('legal.html'),index=built('index.html');
  const section=s=>s.match(/<section id="importovana-data"[^>]*>[\s\S]*?<\/section>/)?.[0];
  assert.ok(section(sync)&&section(legal));
  const canonical=section(src('legal.template.html')).replace('<div class="integration-status" role="status">Připravujeme</div>','').replace('href="#soukromi"','href="/legal.html#soukromi"');
  assert.equal(section(sync),canonical);
  assert.match(legal,/href="\/sync.html"/);
  assert.match(index,/<a id="sync-nav" href="\/sync.html"/);
  assert.match(index,/#header-actions #sync-nav\{display:flex;grid-column:1\/-1/);
  assert.match(index,/guest-sync-note[\s\S]*?href="\/sync.html"/);
  assert.match(index,/<footer[\s\S]*?href="\/sync.html"/);
  const asset=s=>s.match(/src="\.\/(i18n-[a-f0-9]+\.js)"/)?.[1];
  assert.ok(asset(sync));assert.equal(asset(sync),asset(legal));assert.equal(asset(sync),asset(index));assert.ok(built(asset(sync)).includes('Sync with other apps'));
  assert.doesNotMatch(sync,/TEST FIXTURE|__MERCHANT_|SELFCOACH_IMPORT_PRIVACY/);
  assert.match(index,/href="https:\/\/selfcoachendurance\.eu\/"[^>]*>selfcoachendurance\.eu<\/a>/);
  assert.match(legal,/href="https:\/\/selfcoachendurance\.eu\/">selfcoachendurance\.eu<\/a>/);
  const backend=fs.readFileSync(path.join(tmp,'out','functions','index.js'),'utf8');
  assert.match(backend,/cors:\['https:\/\/selfcoach-b0622\.web\.app','https:\/\/selfcoachendurance\.eu'\]/);
  assert.match(backend,/return_url:returnOrigin/);
  assert.match(backend,/success_url:returnOrigin/);
  assert.match(index,/authDomain:"selfcoach-b0622\.firebaseapp\.com"/);

 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});
