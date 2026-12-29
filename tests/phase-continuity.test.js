'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8'),code=[...html.matchAll(/<script(?: [^>]*)?>([\s\S]*?)<\/script>/g)].map(x=>x[1]).find(s=>s.includes('function renderAll()'));
const base=(sport='triathlon',start='2027-01-04',target='2027-05-23',mode='race')=>({startDate:start,targetDate:target,tier:sport==='running_endurance'?7:10,mode,timeZone:'Europe/Prague',algorithmVersion:sport==='triathlon'?'5-periodization':'6-multisport',...(sport==='triathlon'?{}:{sportProfile:sport,currentBaselineHours:sport==='running_endurance'?6:8})});
function ctx(){const c=vm.createContext({console,window:{addEventListener(){}},document:{addEventListener(){}},Date,Intl,TextEncoder,localStorage:{getItem(){return null},setItem(){}}});vm.runInContext(code,c);return x=>JSON.parse(JSON.stringify(vm.runInContext(x,c)));}
const js=JSON.stringify;
const transition=(progress,days=10,limits={})=>({version:2,kind:'return',days,baselineMin:600,activity:'zero',health:true,limits,progress});
test('Same goal and actual weekly baseline: completed base changes the phase allocation, elapsed days alone do not',()=>{
 const r=ctx(),old=base();
 const x=r(`(()=>{const o=${js(old)},p=recommendedPlan(o),cutoff=lcAdd(p[0].weeks.at(-1).dateEnd,1);const none=lcPhaseProgress(p,o,cutoff);const finished=clone(p);for(const w of finished[0].weeks)for(const u of w.workouts){u.completed=true;u.actualHours=u.duration/60;}const full=lcPhaseProgress(finished,o,cutoff);const next={...o,startDate:lcAdd(cutoff,10)};const a=recommendedBundle({...next,transition:${js(transition(null)).replace('"progress":null','"progress":none')}}),b=recommendedBundle({...next,transition:${js(transition(null)).replace('"progress":null','"progress":full')}});return {none,full,a:a.config.scaling.continuity,b:b.config.scaling.continuity,phasesA:a.config.scaling.phases,phasesB:b.config.scaling.phases,actualA:a.plan.map(p=>p.shortName),actualB:b.plan.map(p=>p.shortName),sameEnd:a.config.scaling.targetDate===b.config.scaling.targetDate};})()`);
 assert.equal(x.none.doneMin[0],0);assert.equal(x.full.doneMin[0],x.full.plannedMin[0]);assert(x.phasesA.Base_Strength>0);assert.equal(x.phasesB.Base_Strength,0);assert(x.phasesB.Build+x.phasesB.Peak_Specific+x.phasesB.Race_Prep>x.phasesA.Build+x.phasesA.Peak_Specific+x.phasesA.Race_Prep);assert.equal(x.actualB[0],'Návrat');assert(!x.actualB.includes('Aerobní základ'));assert(x.sameEnd);
});
test('Credit reflects matching completed prescriptions and actual hours, not unlogged, future, deload, or mismatched intensity',()=>{
 const r=ctx(),old=base();
 const x=r(`(()=>{const o=${js(old)},p=recommendedPlan(o),cutoff=lcAdd(p[1].weeks.at(-1).dateEnd,1);const load=p[1].weeks.find(w=>w.phase.startsWith('Build')),easy=load.workouts.find(u=>u.zone==='Z1');easy.completed=true;easy.actualHours=100;const first=lcPhaseProgress(p,o,cutoff);for(const u of load.workouts){u.completed=true;u.actualHours=u.duration/120;}const half=lcPhaseProgress(p,o,cutoff);const future=lcPhaseProgress(p,o,load.dateStart);const all=clone(p);for(const w of all[1].weeks)for(const u of w.workouts){u.completed=true;u.actualHours=u.duration/60;}const full=lcPhaseProgress(all,o,cutoff);return {first,half,future,full,loadTarget:load.targetMin};})()`);
 assert(x.first.doneMin[1]<x.loadTarget);assert(x.half.doneMin[1]>0&&x.half.doneMin[1]<x.loadTarget);assert.equal(x.future.doneMin[1],0);assert.equal(x.full.doneMin[1],x.full.plannedMin[1]);assert.equal(x.full.doneMin[0],0);
});
test('All sports: compressed and extended goals keep recovery and taper, maintain caps, serialize and validate',()=>{
 const r=ctx();
 for(const sport of ['triathlon','cycling_road','running_endurance'])for(const days of [2,6,10,25])for(const offset of [0,28]){
  const old=base(sport),x=r(`(()=>{const old=${js(old)},p=recommendedPlan(old),cutoff=lcAdd(p[0].weeks.at(-1).dateEnd,1);for(const w of p[0].weeks)for(const u of w.workouts){u.completed=true;u.actualHours=u.duration/60;}const progress=lcPhaseProgress(p,old,cutoff);const transition=${js(transition(null,days)).replace('"progress":null','"progress":progress')};const o={...old,startDate:lcAdd(cutoff,${days}),targetDate:lcAdd(old.targetDate,${offset}),transition};state.planSettings=o;state.life=checkedLife(null);state.plan=recommendedPlan();const bundle=recommendedBundle(o),restored=normalizeAccountPlan(activePlanPayload()),rows=planWeeks();return {same:JSON.stringify(restored.plan)===JSON.stringify(state.plan),settings:restored.planSettings,cont:bundle.config.scaling?.continuity,short:bundle.short,phases:bundle.config.scaling?.phases,first:rows[0].dateStart,last:rows.at(-1).dateEnd,info:rows.map(w=>({stage:w.recoveryStage,cap:w.continuityCap,target:w.targetMin,bad:w.workouts.some(u=>!u.isRace&&w.recoveryStage<4&&!lcAllowed(u,w.recoveryStage)),red:validateWeek(w).warnings,issues:validateWeek(w).issues,phase:w.phase})),ids:rows.flatMap(w=>w.workouts.map(u=>u.id))};})()`);
  const msg=sport+' '+days+' '+offset;
  assert(x.same,msg);assert.equal(x.settings.transition.version,2,msg);assert.equal(x.last,x.settings.targetDate,msg);assert.equal(x.first,x.settings.startDate,msg);assert(x.info.every(w=>w.target<=w.cap&&!w.bad&&!w.red),JSON.stringify({msg,bad:x.info.filter(w=>w.red||w.bad)}));assert.equal(new Set(x.ids).size,x.ids.length,msg);assert.equal(x.info[0].stage,1,msg);
  if(!x.short){assert(x.phases.Return>0,msg);assert(x.phases.Taper_End>=1,msg);assert.equal(x.cont.counts.reduce((a,b)=>a+b,0),x.cont.capacity,msg);if(x.cont.limited)assert(!x.info.some(w=>w.phase==='PEAK'),msg);}
 }
});
test('A later interruption preserves accumulated reference and adds only new completed phase work',()=>{
 const r=ctx(),old=base();
 const x=r(`(()=>{const old=${js(old)},p=recommendedPlan(old),cutoff=lcAdd(p[0].weeks.at(-1).dateEnd,1);for(const w of p[0].weeks)for(const u of w.workouts){u.completed=true;u.actualHours=u.duration/60;}const before=lcPhaseProgress(p,old,cutoff),settings={...old,startDate:lcAdd(cutoff,3),targetDate:lcAdd(old.targetDate,28),transition:${js(transition(null,3)).replace('"progress":null','"progress":before')}};const next=recommendedPlan(settings),week=next.flatMap(p=>p.weeks).find(w=>w.recoveryStage===4&&w.phase.startsWith('Build'));if(!week)throw Error('No build test row');for(const u of week.workouts){u.completed=true;u.actualHours=u.duration/60;}const after=lcPhaseProgress(next,settings,lcAdd(week.dateEnd,1));return {before,after};})()`);
 assert.deepEqual(x.before.rows,x.after.rows);assert.deepEqual(x.before.plannedMin,x.after.plannedMin);assert.equal(x.before.doneMin[0],x.after.doneMin[0]);assert(x.after.doneMin[1]>x.before.doneMin[1]);assert(x.after.doneMin[1]<=x.after.plannedMin[1]);
});
test('Tiny remaining time prioritizes unfinished foundations, does not force peaks, and refuses malformed credit',()=>{
 const r=ctx();
 const x=r(`(()=>{const p={rows:[400,300,300,200],plannedMin:[2400,1800,1800,1200],doneMin:[0,0,0,0],taperDays:14,peakDone:false};let bad=false;try{checkedPhaseProgress({...p,doneMin:[2401,0,0,0]});}catch{bad=true;}return {a:lcPhaseAllocate(p,1),b:lcPhaseAllocate({...p,doneMin:[2400,0,0,0]},1),bad};})()`);
 assert.deepEqual(x.a.counts,[1,0,0,0]);assert.deepEqual(x.b.counts,[0,1,0,0]);assert(x.a.limited&&x.b.limited&&x.bad);
});
test('Short initial preparation: time shortage preserves basic preparation or becomes recovery-only without peak',()=>{
 const r=ctx();
 for(const target of ['2027-03-07','2027-03-28'])for(const days of [6,14]){
  const old=base('triathlon','2027-01-04',target);
  const x=r(`(()=>{const old=${js(old)},p=recommendedPlan(old),cutoff='2027-01-18',progress=lcPhaseProgress(p,old,cutoff),settings={...old,startDate:lcAdd(cutoff,${days}),transition:${js(transition(null,days)).replace('"progress":null','"progress":progress')}};const b=recommendedBundle(settings);return {progress,short:b.short,cont:b.config.scaling?.continuity,phases:b.config.scaling?.phases,rows:b.plan.flatMap(p=>p.weeks).map(w=>({phase:w.phase,stage:w.recoveryStage,cap:w.continuityCap,target:w.targetMin}))};})()`);
  assert.equal(x.progress.doneMin[0],0);assert(x.rows.every(w=>w.target<=w.cap));assert(!x.rows.some(w=>w.phase==='PEAK'));if(x.short)assert(x.rows.every(w=>w.stage===1));else{assert(x.cont.limited);assert(x.phases.Base_Strength>=1);}
 }
});
test('Extreme triathlon tiers: post-return trimming must not introduce red layout, concentration or boundary warnings',()=>{
 const r=ctx();
 for(const tier of [5,17])for(const mode of ['race','rides_peak'])for(const days of [2,14,30]){
  const old={...base('triathlon','2027-01-03','2027-06-02',mode),tier};
  const x=r(`(()=>{const old=${js(old)},p=recommendedPlan(old),cutoff=lcAdd(p[0].weeks.at(-1).dateEnd,1);for(const w of p[0].weeks)for(const u of w.workouts){u.completed=true;u.actualHours=u.duration/60*.7;}const progress=lcPhaseProgress(p,old,cutoff),limits={};for(const w of p.flatMap(p=>p.weeks))limits[lcMonday(w.dateStart)]=w.targetMin;const settings={...old,startDate:lcAdd(cutoff,${days}),transition:{version:2,kind:'return',days:${days},baselineMin:${tier}*60*.7,activity:'zero',health:true,limits,progress}};state.planSettings=settings;state.plan=recommendedPlan(settings);const restored=normalizeAccountPlan(activePlanPayload());return {same:JSON.stringify(restored.plan)===JSON.stringify(state.plan),bad:planWeeks().filter(w=>validateWeek(w).warnings||w.targetMin>w.continuityCap).map(w=>({num:w.num,issues:validateWeek(w).issues})),nonempty:planWeeks().some(w=>w.targetMin>0)};})()`);
  assert(x.same&&x.nonempty,JSON.stringify({tier,mode,days}));assert.deepEqual(x.bad,[],JSON.stringify({tier,mode,days,bad:x.bad}));
 }
});
