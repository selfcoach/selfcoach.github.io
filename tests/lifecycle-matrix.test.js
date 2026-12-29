'use strict';
// Deterministic covering matrix on actual browser planning code (isolated VM, no production data).
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8'),code=[...html.matchAll(/<script(?: [^>]*)?>([\s\S]*?)<\/script>/g)].map(x=>x[1]).find(s=>s.includes('function renderAll()'));
const groups=[['triathlon',[5,7,10,12,15,17]],['cycling_road',[5,7,10,12,15,17]],['running_endurance',[3.5,5,7,8.5,10,12]]];
const add=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
function makeCases(){
 const result=[];
 for(const [sport,tiers] of groups)for(const [i,tier] of tiers.entries()){
  const orig={startDate:add('2027-01-03',i),targetDate:add('2027-06-02',i),tier,mode:i%2?'rides_peak':'race',timeZone:['Europe/Prague','America/New_York','Pacific/Auckland'][i%3],algorithmVersion:sport==='triathlon'?'5-periodization':'6-multisport',...(sport==='triathlon'?{}:{sportProfile:sport,currentBaselineHours:tier})};
  // Every sport & tier: boundary durations, early/mid/late phases, missing/partial/full records,
  // keep, shorten and move goal, low/reference/higher actual training volumes.
  const ret=[
   [0,0,0,0,.7], [1,8,.50,0,.35], [3,20,1,14,1], [4,35,.70,0,.7],
   [7,55,0,0,.5], [8,70,.85,0,1.15], [14,100,1,21,.7], [15,112,.25,0,.5],
   [21,120,.5,0,.7], [30,45,1,0,1]
  ];
  for(const [days,when,logged,shift,ratio] of ret){const cutoff=add(orig.startDate,when),startDate=add(cutoff,days),targetDate=add(orig.targetDate,shift);result.push({kind:'return',orig,days,cutoff,startDate,targetDate,logged,baselineMin:Math.round(tier*60*ratio),activity:'zero'});}
  // New plans after race & extended illness/time off; all four post-race intervals,
  // both activity levels, minimum-to-long planning horizons, current/low volume, DST.
  const chains=[[5,42,.35,'zero'],[7,49,.7,'active'],[14,56,1,'zero'],[21,70,1.1,'active'],[31,98,.7,'zero'],[42,119,.4,'active'],[90,140,.4,'zero'],[365,182,.3,'active']];
  for(const [days,length,ratio,activity] of chains){const startDate=add('2027-03-26',i+days%7),targetDate=add(startDate,length);result.push({kind:'chain',orig,days,startDate,targetDate,baselineMin:Math.round(tier*60*ratio),activity,mode:orig.mode});}
  // Change the requested hours as well as the goal, shorten the original deadline,
  // and test maximum supported planning length across the 42/43-day baseline boundary.
  let cutoff=add(orig.startDate,60),startDate=add(cutoff,10);
  result.push({kind:'return',orig,days:10,cutoff,startDate,targetDate:add(startDate,75),logged:.5,baselineMin:Math.round(tier*60*.5),activity:'zero',targetTier:tiers[(i+3)%tiers.length]});
  for(const days of [42,43]){
   const startDate=add('2027-01-03',i),targetDate=add(startDate,364);
   result.push({kind:'chain',orig,days,startDate,targetDate,baselineMin:Math.round(tier*60*.65),activity:'active',targetTier:tiers[5-i]});
  }
  // Initially very short preparation; interrupted in the first week, before any phase can be earned.
  const shortOrig={...orig,targetDate:add(orig.startDate,42)};cutoff=add(orig.startDate,4);startDate=add(cutoff,4);
  result.push({kind:'return',orig:shortOrig,days:4,cutoff,startDate,targetDate:shortOrig.targetDate,logged:0,baselineMin:Math.round(tier*60*.5),activity:'zero'});

 }
 // additional goal boundary rows: every weekday of return, near race, year/DST change, max plan length.
 for(const [sport,tiers] of groups)for(let i=0;i<7;i++){
  const tier=tiers[i%tiers.length],startDate=add('2027-10-25',i),orig={startDate:'2027-08-15',targetDate:add(startDate,8+i),tier,mode:'race',timeZone:'Europe/Prague',algorithmVersion:sport==='triathlon'?'5-periodization':'6-multisport',...(sport==='triathlon'?{}:{sportProfile:sport,currentBaselineHours:tier})};
  result.push({kind:'return',orig,days:i+1,cutoff:add(startDate,-i-1),startDate,targetDate:orig.targetDate,logged:.7,baselineMin:Math.round(tier*60*.7),activity:'active'});
 }
 return result;
}
function vmContext(){const c=vm.createContext({console,window:{addEventListener(){}},document:{addEventListener(){}},Date,Intl,TextEncoder,localStorage:{getItem(){return null},setItem(){}}});vm.runInContext(code,c);return c;}
function execute(c,scenario){
 c.scenario=scenario;
 return JSON.parse(vm.runInContext(`JSON.stringify((()=>{
  const x=scenario,o=x.orig,errors=[],fail=(condition,message)=>{if(!condition)errors.push(message);};
  let progress,limits={},settings;
  if(x.kind==='return'){
   const prior=recommendedPlan(o);
   for(const w of prior.flatMap(p=>p.weeks))for(const u of w.workouts)if(!u.isRace&&lcAdd(lcMonday(w.dateStart),u.day)<x.cutoff&&x.logged>0){u.completed=true;u.actualHours=u.duration/60*x.logged;}
   progress=lcPhaseProgress(prior,o,x.cutoff);
   if(x.targetDate===o.targetDate)for(const w of prior.flatMap(p=>p.weeks))if(w.dateEnd>=x.startDate){const mon=lcMonday(w.dateStart),before=w.workouts.filter(u=>u.completed&&!u.isRace&&lcAdd(mon,u.day)<x.startDate).reduce((a,u)=>a+(u.actualHours==null?u.duration:u.actualHours*60),0);limits[mon]=Math.max(0,Math.floor(w.targetMin-before));}
  }
  const transition={version:x.kind==='return'?2:3,kind:x.kind,days:x.days,baselineMin:x.baselineMin,activity:x.activity,health:true,limits,...(progress?{progress}:{})};
  settings=checkedSettings({...o,startDate:x.startDate,targetDate:x.targetDate,tier:x.targetTier??o.tier,...(o.sportProfile?{currentBaselineHours:Math.max(SC_SINGLE.minBaseline(o.sportProfile,x.targetTier??o.tier),x.baselineMin/60)}:{}),transition});
  state.planSettings=settings;state.life=checkedLife(null);state.plan=recommendedPlan(settings);const b=recommendedBundle(settings),rows=planWeeks();
  const restored=normalizeAccountPlan(activePlanPayload()),ids=new Set();let minutes=0,previousEnd=null,lastStage=0,lastLoad=null;
  fail(JSON.stringify(restored.plan)===JSON.stringify(state.plan),'serialization changed plan');
  fail(JSON.stringify(restored.planSettings)===JSON.stringify(settings),'serialization changed settings');
  fail(rows[0].dateStart===x.startDate&&rows.at(-1).dateEnd===x.targetDate,'goal dates');
  fail(rows[0].recoveryStage===1,'first stage');
  fail(planBytes(state.plan)<MAX_PLAN_BYTES,'payload size');
  let race=0,peak=0;
  for(const w of rows){
   const u=w.workouts.filter(u=>!u.isRace),sum=u.reduce((a,v)=>a+v.duration,0),stage=w.recoveryStage,partial=w.activeDays.length/7;
   minutes+=sum;race+=w.workouts.filter(u=>u.isRace).length;peak+=Number(w.phase==='PEAK');
   fail(sum===w.targetMin&&sum<=w.continuityCap,'week '+w.num+' total/cap');
   if(w.continuityCap>=90&&w.activeDays.length===7&&w.restBeforeRace==null&&w.raceDay==null)fail(sum>0,'week '+w.num+' unexpectedly empty despite capacity');
   fail(sum<=(limits[lcMonday(w.dateStart)]??Infinity),'week '+w.num+' old cap');
   fail(!previousEnd||lcDiff(previousEnd,w.dateStart)===1,'calendar gap');
   fail(stage>=lastStage&&stage<=4,'stage order');previousEnd=w.dateEnd;lastStage=stage;
   fail(!u.some(v=>!w.activeDays.includes(v.day)||w.lockedDays.includes(v.day)||v.day===w.raceDay||v.day===w.restBeforeRace||v.duration<=0||v.duration%5),'week '+w.num+' day/minutes');
   fail(!u.some(v=>stage<4&&!lcAllowed(v,stage)),'week '+w.num+' prohibited recovery work');
   const expectedStage=b.short?1:lcStage(settings.transition,lcDiff(settings.startDate,w.dateStart));
   fail(stage===expectedStage,'wrong stage');
   if(stage<4){
    const effective=x.kind==='chain'&&x.days<=42?x.baselineMin*lcRetention(x.days,x.activity):x.baselineMin;
    const base=Math.min(effective,settings.tier*60,x.kind==='return'?(limits[lcMonday(w.dateStart)]??Infinity):Infinity);
    const fraction=lcFraction(transition,lcStage(transition,lcDiff(settings.startDate,w.dateStart)));
    fail(sum<=Math.round(base*fraction/5)*5*partial+0.001||stage===1&&b.short,'week '+w.num+' recovery fraction');
    fail(w.workouts.filter(u=>!u.isRace).every(v=>v.zone!=='Z3'),'Z3 recovery');
   }
   const curve=b.config.weeklyCurve?.[w.num-1];
   if(lastLoad!=null&&(x.kind==='chain'&&stage>=3||stage>=4))fail(sum<=lastLoad*1.12*partial+0.001,'week '+w.num+' ramp');
   if(!curve?.isDeload&&!curve?.isTaper&&partial===1&&stage>=2&&sum>0)lastLoad=sum;
   for(const v of w.workouts){fail(!ids.has(v.id),'duplicate ID');ids.add(v.id);}
   const validation=validateWeek(w);if(validation.warnings)errors.push('week '+w.num+' validator: '+validation.issues.filter(i=>i.kind==='warn').map(i=>i.id).join(','));
   fail(lcGateDue(w.dateStart)===(stage>1),'stage gate'); 
  }
  fail(race===Number(settings.mode==='race'),'race count');
  if(b.config.scaling?.continuity?.limited)fail(peak===0,'forced peak');
  if(b.short)fail(rows.every(w=>w.recoveryStage===1),'short plan intensity');
  fail(minutes>0,'empty plan');
  return {errors,weeks:rows.length,minutes,kind:x.kind,short:!!b.short};})())`,c));
}
if(!isMainThread){
 const c=vmContext(),out=[];
 for(const x of workerData){try{out.push({x,...execute(c,x)});}catch(e){out.push({x,errors:[e.message]});}}
 parentPort.postMessage(out);
}else{
 test('Lifecycle covering matrix: actual dates, phase credit, retention, recovery, caps, validation and round-trip for every sport/tier',{timeout:240000},async()=>{
  const cases=makeCases(),threads=Math.max(1,Math.min(6,require('node:os').availableParallelism()-1)),batches=Array.from({length:threads},()=>[]);
  cases.forEach((c,i)=>batches[i%threads].push(c));
  const results=(await Promise.all(batches.map(batch=>new Promise((resolve,reject)=>{const w=new Worker(__filename,{workerData:batch});w.once('message',resolve);w.once('error',reject);w.once('exit',code=>{if(code)reject(Error('worker '+code));});})))).flat();
  const failures=results.filter(x=>x.errors.length),summary={scenarios:cases.length,returns:results.filter(x=>x.x.kind==='return').length,chains:results.filter(x=>x.x.kind==='chain').length,weeks:results.reduce((a,x)=>a+(x.weeks||0),0),failures:failures.length};
  console.log('LIFECYCLE_MATRIX '+JSON.stringify(summary)); 
  if(failures.length)console.log('LIFECYCLE_FAILURES '+JSON.stringify(failures.map(x=>({kind:x.x.kind,sport:x.x.orig.sportProfile||'triathlon',tier:x.x.orig.tier,targetTier:x.x.targetTier,mode:x.x.orig.mode,days:x.x.days,start:x.x.startDate,target:x.x.targetDate,baseline:x.x.baselineMin,errors:x.errors}))));
  assert.equal(failures.length,0,JSON.stringify(summary));
 });
}
