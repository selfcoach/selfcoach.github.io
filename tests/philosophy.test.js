'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..'),read=name=>fs.readFileSync(path.join(root,name),'utf8');
const origin='https://selfcoachendurance.eu';
const pages=[['cs','/philosophy.html','Trénuj systematicky.','Náš systém'],['en','/en/philosophy.html','Train with structure.','Our System']];
test('Both fully rendered public language pages have unique canonical URLs and reciprocal alternates',()=>{
 for(const [lang,url,headline,nav] of pages){
  const html=read(url.slice(1));
  assert.ok(html.includes('<html lang="'+lang+'">'));
  assert.ok(html.includes('<link rel="canonical" href="'+origin+url+'">'));
  for(const [other,path] of pages)assert.ok(html.includes('<link rel="alternate" hreflang="'+other+'" href="'+origin+path+'">'));
  assert.ok(html.includes('hreflang="x-default" href="'+origin+'/philosophy.html"'));
  assert.equal((html.match(/<h1>/g)||[]).length,1);
  assert.equal((html.match(/<h2>/g)||[]).length,4);
  assert.ok(html.includes('<h1>'+headline));
  assert.ok(html.includes('>'+nav+'</a>'));
  assert.match(html,/<meta name="description" content="[^"]+">/);
  assert.doesNotMatch(html,/<script\b|noindex|firebase|googletagmanager|localStorage/i);
  assert.ok(html.includes('/?lang='+lang+'#guest-register'));
  assert.ok(html.includes('/?lang='+lang+'#guest-login'));
  assert.ok(html.includes('/legal.html?lang='+lang+'#soukromi'));
 }
 assert.notEqual(read('philosophy.html').match(/<title>(.*?)<\/title>/)[1],read('en/philosophy.html').match(/<title>(.*?)<\/title>/)[1]);
});
test('Guest navigation and all-user footer expose the content with static locale-aware hrefs',()=>{
 const html=read('index.html');
 assert.match(html,/<a id="philosophy-nav" href="\/philosophy.html"[^>]*>Náš systém<\/a>/);
 assert.match(html,/#header-actions:not\(\[data-guest="true"\]\) #philosophy-nav\{display:none!important\}/);
 assert.match(html,/<footer[^>]*>[\s\S]*?href="\/philosophy.html"[^>]*>Náš systém<\/a>/);
 const i18n=read('i18n.js');
 const routes=i18n.slice(i18n.indexOf('const philosophyPageHref='),i18n.indexOf('function translateAttrs('));
 const ctx=vm.createContext({language:'en',URLSearchParams});
 vm.runInContext(routes,ctx);
 assert.equal(vm.runInContext("localizedHref('/philosophy.html')",ctx),'/en/philosophy.html');
 assert.equal(vm.runInContext("localizedHref('/legal.html#soukromi')",ctx),'/legal.html?lang=en#soukromi');
 ctx.language='cs';
 assert.equal(vm.runInContext("localizedHref('/en/philosophy.html')",ctx),'/philosophy.html');
 assert.equal(require('../i18n.js').english('Náš systém'),'Our System');
});
test('Sitemap, robots and hosting builds contain both eligible static language pages',()=>{
 const sitemap=read('sitemap.xml'),robots=read('robots.txt'),config=JSON.parse(read('firebase.json'));
 assert.ok(robots.includes('Sitemap: '+origin+'/sitemap.xml'));
 for(const [lang,url] of pages){
  assert.ok(sitemap.includes('<loc>'+origin+url+'</loc>'));
  assert.equal((sitemap.match(new RegExp('hreflang="'+lang+'"','g'))||[]).length,2);
  assert.ok(config.hosting.headers.some(h=>h.source===url));
 }
 for(const script of ['scripts/prepare-live.cjs','scripts/stage-hosting.cjs'])
  for(const file of ['philosophy.html','en/philosophy.html','philosophy.css','sitemap.xml','robots.txt'])
   assert.ok(read(script).includes("'"+file+"'"));
});
