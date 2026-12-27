'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const src=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
test('Prospective imported-data terms start with coming soon, are navigable and bilingual',()=>{
 const legal=src('legal.template.html');
 const section=legal.match(/<section id="importovana-data"[^>]*>([\s\S]*?)<\/section>/)?.[1];
 assert(section);
 assert.match(section,/^\s*<div class="integration-status"[^>]*>Připravujeme<\/div>/);
 assert.match(section,/zatím není aktivní ani schválené/);
 assert.match(legal,/href="#importovana-data"/);
 assert.match(src('scripts/prepare-live.cjs'),/href="\/legal.html#importovana-data"/);
 assert.match(section,/bez podmínky placeného tarifu Selfcoach/);
 assert.match(section,/nejdéle 7 dní/);
 assert.match(section,/do 48 hodin/);
 assert.match(section,/do 30 dnů/);
 assert.match(section,/https:\/\/www\.garmin\.com\/privacy\/connect/);
 assert.match(section,/https:\/\/www\.strava\.com\/legal\/api_policy/);
 assert.match(section,/mailto:vlastikdesign@gmail\.com/);
 assert.doesNotMatch(section,/<(?:script|iframe|form|input|img)\b/i);
 const i=require('../i18n.js');
 const textNodes=section.split(/<[^>]*>/g).map(s=>s.trim()).filter(Boolean);
 for(const cs of textNodes){
  assert.doesNotMatch(i.english(cs),/[áčďéěíňóřšťúůýž]/i,cs);
 }
 assert.equal(i.english('Připravujeme'),'Coming soon');
 assert.equal(i.english('Podmínky zpracování importovaných dat (další aplikace)'),'Terms for processing imported data (third-party apps)');
});
