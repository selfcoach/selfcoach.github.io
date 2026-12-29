'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const i18n=require('../i18n.js');
test('Guest landing release notes are nested inside the guest-only hero, before the demo, and completely localized',()=>{
 const start=html.indexOf('<section id="guest-welcome"');
 const newsStart=html.indexOf('<section id="guest-news"');
 const demo=html.indexOf('<section id="plan-demo-section"');
 assert(start>=0&&newsStart>start&&demo>newsStart);
 const news=html.slice(newsStart,html.indexOf('</section>',newsStart));
 assert.equal((news.match(/<article class="guest-news-card">/g)||[]).length,3);
 assert.match(html.slice(newsStart,demo),/<\/section>\s*<\/section>/);
 for(const [,cs] of news.matchAll(/<(?:h2|h3|p)(?: [^>]*)?>([^<]+)<\/(?:h2|h3|p)>/g)){
  assert.notEqual(i18n.english(cs),cs);
  assert.doesNotMatch(i18n.english(cs),/[áčďéěíňóřšťúůýž]/i,cs);
 }
 assert.match(news,/zrušit automatické obnovování předplatného/);
 assert.match(news,/do konce zaplaceného období/);
 assert.match(news,/přepočítá zbytek přípravy/);
 assert.match(html,/@media\(max-width:720px\)\{\.guest-news[^}]+\}\.guest-news-grid\{grid-template-columns:1fr;/);
});
