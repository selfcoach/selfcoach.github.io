'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const root=path.join(__dirname,'..');
function context(file='index.html'){
 const h=fs.readFileSync(path.join(root,file),'utf8'),code=[...h.matchAll(/<script(?: [^>]*)?>([\s\S]*?)<\/script>/g)].map(x=>x[1]).find(s=>s.includes('function renderAll()'));
 const c=vm.createContext({console,window:{addEventListener(){}},document:{addEventListener(){}},Date,Intl,TextEncoder,localStorage:{getItem(){return null},setItem(){}}});vm.runInContext(code,c);return x=>JSON.parse(vm.runInContext('JSON.stringify('+x+')',c));
}
const settings=(s,t,start,end,mode='race')=>({sportProfile:s,currentBaselineHours:Math.ceil(t*(s==='running_endurance'?.8:.75)*10-1e-8)/10,tier:t,startDate:start,targetDate:end,mode,timeZone:'Europe/Prague',algorithmVersion:'6-multisport'});
const dates=(d,n)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10);
const profiles={cycling_road:[5,7,10,12,15,17],running_endurance:[3.5,5,7,8.5,10,12]};
test('Multisport dates, tiers, concrete workouts, UI validator, volume and ramp constraints',()=>{
 const run=context();
 for(const [s,ts] of Object.entries(profiles))for(const t of ts)for(const w of [6,9,13,14,20,36,52])for(const day of [0,2,5])for(const mode of ['race','rides_peak']){
  const start=dates('2027-01-04',day),end=dates(start,Math.min(364,w*7)),o=settings(s,t,start,end,mode);
  const a=run(`(()=>{const o=${JSON.stringify(o)},b=recommendedBundle(o),cfg=b.config;state.planSettings=o;state.plan=clone(b.plan);const weeks=state.plan.flatMap(p=>p.weeks),units=weeks.flatMap(w=>w.workouts),raw=SC_SINGLE.generatePlan(cfg,o.tier);let prior=o.currentBaselineHours*60,ramps=[];const ratio=o.sportProfile===SC_SINGLE.RUN?1.2:1.3;for(const r of cfg.weeklyCurve){if(!r.isTaper&&!r.isDeload&&r.phase!=='Intro'&&weeks[r.week-1].activeDays.length===7){if(r.targetMin>prior*ratio+1e-7)ramps.push([r.week,prior,r.targetMin]);prior=r.targetMin;}}return {ready:b.ready,errors:SC_SINGLE.auditPlan(raw,cfg,o.tier),warnings:weeks.flatMap(w=>validateWeek(w).issues.filter(i=>i.kind==='warn')),first:weeks[0].dateStart,last:weeks.at(-1).dateEnd,total:weeks.reduce((a,w)=>a+w.workouts.reduce((b,u)=>b+u.duration,0),0),target:cfg.scaling.totalMin,wrong:units.filter(u=>!['strength','race',SC_SINGLE.profile(o.sportProfile).sport].includes(u.discipline)).length,empty:units.filter(u=>!u.detail).length,ramps,peak:Math.max(...cfg.weeklyCurve.map(r=>r.targetMin)),badInterval:units.filter(u=>['LT1','Z2','Z3'].includes(u.zone)&&!SC_SINGLE.parseInterval(u.detail)).length}})()`);
  const msg=JSON.stringify(o);assert(a.ready,msg);assert.deepEqual(a.errors,[],msg);assert.deepEqual(a.warnings,[],msg);assert.equal(a.total,a.target,msg);assert.equal(a.first,start,msg);assert.equal(a.last,end,msg);assert.equal(a.wrong,0,msg);assert.equal(a.empty,0,msg);assert.equal(a.badInterval,0,msg);assert.deepEqual(a.ramps,[],msg);assert(a.peak<=60*t*(s==='running_endurance'?1.27:1.486)+1e-7,msg);
 }
});
test('Custom plan preserves actual hours, edited detail, custom units, sport and reset reference',()=>{
 const run=context();
 for(const [s,t] of [['cycling_road',10],['running_endurance',7]]){
  const o=settings(s,t,'2027-01-04','2027-05-24');
  const a=run(`(()=>{const o=${JSON.stringify(o)};state.planSettings=o;state.plan=recommendedPlan(o);const w=state.plan[0].weeks[0],u=w.workouts[0],id=u.id;w.customized=true;u.duration+=5;u.detail='Vlastní rozpis';u.completed=true;u.actualHours=1.5;const type=SC_SINGLE.profile(o.sportProfile).sport+'_Z1',added=customWorkout(type,'custom_12345678-1234-4234-8234-123456789abc',u.day,35,'Vlastní Z1');w.workouts.push(added);const payload=activePlanPayload(),recovered=normalizeAccountPlan(payload),x=recovered.plan[0].weeks[0].workouts.find(q=>q.id===id);return {same:JSON.stringify(recovered.planSettings)===JSON.stringify(checkedSettings(o)),x,added:recovered.plan[0].weeks[0].workouts.some(q=>q.id===added.id),reset:recommendedPlan(o)[0].weeks[0].workouts[0].detail!=='Vlastní rozpis',allowed:Object.keys(WORKOUT_TYPES).filter(k=>allowedType(k)),rules:profileRules().map(r=>r.id)}})()`);
  assert(a.same&&a.added&&a.reset);assert.equal(a.x.detail,'Vlastní rozpis');assert.equal(a.x.actualHours,1.5);assert(a.x.completed);assert(!a.allowed.some(x=>x.includes('brick')||x.startsWith('swim')));assert(a.rules.includes('singleZoneWork'));assert.equal(a.rules.includes('runImpact'),s==='running_endurance');
 }
});
test('Manual workout options and validator detect bad layout without claiming to interpret arbitrary notes',()=>{
 const run=context();
 for(const [s,t] of Object.entries(profiles).map(([s,ts])=>[s,ts[2]])){
  const a=run(`(()=>{const s=${JSON.stringify(s)},t=${t},disc=SC_SINGLE.profile(s).sport,opts=['LT1','Z2','Z3'].map(z=>SC_SINGLE.manualPresets(s,t,WORKOUT_TYPES[disc+'_'+z],120)),strength=SC_SINGLE.manualPresets(s,t,WORKOUT_TYPES.strength_full,45);const u=(day,zone,durationMin,detail='vlastní')=>({day,zone,durationMin,detail,sport:disc}),w={num:2,targetMin:300,activeDays:[0,1,2,3,4,5,6],workouts:[u(0,'Z3',150),u(0,'Z2',150),u(1,'Z3',45)]};const prev={...w,num:1,workouts:[u(6,'Z3',50)]};const issues=SC_SINGLE.validateWeek(w,s,t,{},prev),disabled=SC_SINGLE.validateWeek(w,s,t,Object.fromEntries(issues.map(i=>[i.id,false])),prev);return {opts,strength,issues,disabled}})()`);
  assert(a.opts.every(x=>x.length===3&&x.every(y=>!y.disabled&&y.totalMin<=120)));assert.equal(a.strength.length,3);assert(a.strength.every(x=>!x.disabled));assert(a.issues.some(x=>x.id==='dayTwoHard'&&x.severity==='RED'));assert(a.issues.some(x=>x.message.startsWith('Ne → Po:')));assert(a.issues.some(x=>x.id==='intervalFit'&&x.severity==='YELLOW'));assert.deepEqual(a.disabled,[]);
 }
});
test('Existing reference triathlon plans are byte-for-byte identical to backed up release',()=>{
 const run=context(),fixtures={'4-dates':'e234cba422122f50a3d6bc0c4b9a49263424195ab297aa2e5176a847cfb4da9a','5-periodization':'2d26232e66e75c6d1751152aaebd2e1f71324e0cec339c07571e46fd96c03f50'};
 for(const [algorithmVersion,hash] of Object.entries(fixtures)){
  const o={startDate:'2027-01-01',targetDate:'2027-05-16',tier:10,mode:'race',timeZone:'Europe/Prague',algorithmVersion};
  assert.equal(crypto.createHash('sha256').update(JSON.stringify(run('recommendedPlan('+JSON.stringify(o)+')'))).digest('hex'),hash);
 }
});
test('English translation of new prescriptions, manual options and validator descriptions',()=>{
 const run=context(),i=require('../i18n.js'),texts=new Set();
 for(const [s,ts] of Object.entries(profiles))for(const t of ts){
  const o=settings(s,t,'2027-01-01','2027-05-16');
  const out=run(`(()=>{const o=${JSON.stringify(o)};state.planSettings=o;state.plan=recommendedPlan(o);return {p:state.plan.flatMap(p=>p.weeks.flatMap(w=>w.workouts.flatMap(u=>[u.title,u.detail]))),r:profileRules().flatMap(r=>[r.title,r.desc]),m:Object.values(WORKOUT_TYPES).filter(x=>x.discipline==='strength'||x.discipline===SC_SINGLE.profile(o.sportProfile).sport).flatMap(x=>SC_SINGLE.manualPresets(o.sportProfile,o.tier,x,120).flatMap(y=>[y.label,y.detail]))}})()`);
  for(const t of [...out.p,...out.r,...out.m])texts.add(t);
 }
 for(const s of texts){const en=i.english(s);assert(!/[áčďéěíňóřšťúůýž]/i.test(en),en);assert.deepEqual(en.match(/\d+/g),s.match(/\d+/g),s);}
});
