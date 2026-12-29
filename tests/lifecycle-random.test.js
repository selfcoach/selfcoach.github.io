'use strict';
// Property-based lifecycle audit: randomly sampled, legal inputs with a replayable seed.
// The test never changes the generator or uses a scenario-specific expected schedule.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {randomBytes}=require('node:crypto'),{Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8'),code=[...html.matchAll(/<script(?: [^>]*)?>([\s\S]*?)<\/script>/g)].map(x=>x[1]).find(s=>s.includes('function renderAll()'));
const groups=[['triathlon',[5,7,10,12,15,17]],['cycling_road',[5,7,10,12,15,17]],['running_endurance',[3.5,5,7,8.5,10,12]]];
const zones=['Europe/Prague','America/New_York','Pacific/Auckland','Asia/Kolkata','America/Los_Angeles','Australia/Sydney','UTC','America/Sao_Paulo'];
const add=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
function rng(seed){let a=seed>>>0;return ()=>{a=(a+0x6D2B79F5)>>>0;let t=a;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return ((t^t>>>14)>>>0)/4294967296;};}
function casesFor(seed,n){
 const r=rng(seed),int=(a,b)=>a+Math.floor(r()*(b-a+1)),pick=a=>a[int(0,a.length-1)],cases=[];
 for(let i=0;i<n;i++){
  const [sport,tiers]=pick(groups),tier=pick(tiers),targetTier=r()<.5?tier:pick(tiers),originalLength=int(42,364),start=add('2026-01-01',int(0,4*365)),mode=pick(['race','rides_peak']),timeZone=pick(zones);
  const old={startDate:start,targetDate:add(start,originalLength),tier,mode,timeZone,algorithmVersion:sport==='triathlon'?'5-periodization':'6-multisport',...(sport==='triathlon'?{}:{sportProfile:sport,currentBaselineHours:tier})};
  const reason=pick(['illness','injury','personal','postrace','offseason']),shouldReturn=!['postrace','offseason'].includes(reason)&&r()<.8;
  const days=shouldReturn?int(0,30):reason==='postrace'?pick([5,7,14,21])+int(0,200):reason==='offseason'?int(0,364):int(31,540);
  const cutoff=shouldReturn?add(start,int(0,originalLength-1)):['postrace','offseason'].includes(reason)?old.targetDate:add(start,int(0,originalLength));
  const today=add(cutoff,days),kind=days>30||['postrace','offseason'].includes(reason)||today>=old.targetDate?'chain':'return';
  const keep=kind==='return'&&r()<.52,goal=keep?old.targetDate:add(today,kind==='chain'?int(42,364):int(1,364));
  cases.push({id:i,seed:int(1,0xffffffff),old,reason:reason==='postrace'&&mode!=='race'?'offseason':reason,kind,days,cutoff,today,goal,targetTier,targetMode:kind==='return'?mode:pick(['race','rides_peak']),activity:pick(['zero','active']),manualBaseline:r()<.5?null:int(45,Math.min(2400,Math.round(tier*60*1.65))),completion:r(),repeat:r()<.22});
 }
 return cases;
}
function context(){const c=vm.createContext({console,window:{addEventListener(){}},document:{addEventListener(){}},Date,Intl,TextEncoder,localStorage:{getItem(){return null},setItem(){}}});vm.runInContext(code,c);return c;}
function execute(c,scenario){
 c.x=scenario;
 return JSON.parse(vm.runInContext(`JSON.stringify((()=>{
  let seed=x.seed;const rnd=()=>{seed=(seed+0x6D2B79F5)>>>0;let t=seed;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return ((t^t>>>14)>>>0)/4294967296;},int=(a,b)=>a+Math.floor(rnd()*(b-a+1));
  const errors=[],detail=[],fail=(condition,message)=>{if(!condition)errors.push(message);};
  const flatten=p=>p.flatMap(x=>x.weeks),total=u=>u.reduce((a,v)=>a+v.duration,0),work=w=>w.workouts.filter(u=>!u.isRace);
  function log(plan,cutoff){
   for(const w of flatten(plan))for(const u of work(w)){
    if(lcAdd(lcMonday(w.dateStart),u.day)<=cutoff&&rnd()<x.completion){
     u.completed=true;u.actualHours=rnd()<.18?null:Math.round(u.duration/60*(.35+rnd()*1.35)*100)/100;
    }
   }
  }
  function create(old,prior,pause,today,goal,tier,mode,manualBaseline,activity){
   const days=lcDiff(pause.start,today),chain=days>30||['postrace','offseason'].includes(pause.kind)||old.targetDate<=today,kind=chain?'chain':'return',baseline=lcBaseline(prior,pause.start);
   fail(lcNeedsChain(pause,today,old)===chain,'wrong pause-to-chain classification');
   // Choose the recorded average if feasible; otherwise emulate entered actual hours.
   const baselineMin=manualBaseline??(baseline.minutes>=45?baseline.minutes:Math.round(old.tier*60*(.25+rnd()*.85)));
   const progress=chain?null:lcPhaseProgress(prior,old,lcAdd(pause.start,1)),limits={};
   if(!chain&&goal===old.targetDate){
    for(const w of flatten(recommendedPlan(old)))if(w.dateEnd>=today){
     const mon=lcMonday(w.dateStart),actual=flatten(prior).find(v=>v.num===w.num);
     const used=w.dateStart<=today?(actual?.workouts.filter(u=>u.completed&&!u.isRace&&lcAdd(mon,u.day)<=today).reduce((a,u)=>a+(u.actualHours==null?u.duration:u.actualHours*60),0)||0):0;
     limits[mon]=Math.max(0,Math.floor(w.targetMin-used));
    }
   }
   if(progress){fail(progress.doneMin.every((v,i)=>v>=0&&v<=progress.plannedMin[i]),'invalid phase credit');if(old.transition?.version===2)fail(progress.doneMin.every((v,i)=>v>=old.transition.progress.doneMin[i]),'lost prior phase credit');}
   const tr={version:chain?3:2,kind,days,baselineMin,activity,health:true,limits,...(progress?{progress}:{})},settings=checkedSettings({...old,startDate:today,targetDate:goal,tier,mode:chain?mode:old.mode,transition:tr,...(old.sportProfile?{currentBaselineHours:Math.max(SC_SINGLE.minBaseline(old.sportProfile,tier),baselineMin/60)}:{})});
   state.planSettings=settings;state.life=checkedLife(null);state.plan=recommendedPlan(settings);
   const b=recommendedBundle(settings),rows=planWeeks(),restored=normalizeAccountPlan(activePlanPayload()),ids=new Set();
   fail(JSON.stringify(restored.plan)===JSON.stringify(state.plan),'roundtrip plan');fail(JSON.stringify(restored.planSettings)===JSON.stringify(settings),'roundtrip settings');
   fail(rows.length>0&&rows[0].dateStart===today&&rows.at(-1).dateEnd===goal,'goal dates');
   let last=null,lastStage=0,lastLoad=null,races=0,minutes=0,peaks=0,fallback=0;
   // Independently express the specified stage/fraction rules, rather than calling
   // lcStage, lcFraction or lcAllowed to assert their own outputs.
   const stageAt=elapsed=>chain||days>=8?(elapsed<7?1:elapsed<14?2:elapsed<21?3:4):days<=3?(elapsed<3?1:elapsed<10?2:4):(elapsed<7?1:elapsed<14?2:4);
   const fraction=s=>chain?[0,days<14?.75:.65,.90,1,1][s]:days<=3?[0,.60,.85,1,1][s]:days<=7?[0,.65,.85,1,1][s]:days<=14?[0,.50,.75,.90,1][s]:[0,.40,.60,.80,1][s];
   const retention=chain&&days<=42?(activity==='active'?.60+.40*Math.exp(-days/45):.45+.55*Math.exp(-days/28)):1;
   for(const w of rows){
    const u=work(w),sum=total(u),stage=w.recoveryStage,partial=w.activeDays.length/7,curve=b.config.weeklyCurve?.[w.num-1],s=stageAt(lcDiff(today,w.dateStart)),label='week '+w.num+' ';
    minutes+=sum;races+=w.workouts.filter(q=>q.isRace).length;peaks+=Number(w.phase==='PEAK');fallback+=Number(u.some(q=>/safe-/.test(q.id)));
    fail(stage===(b.short?1:s)&&stage>=lastStage,label+'stage sequence');lastStage=stage;
    fail(last===null||lcDiff(last,w.dateStart)===1,label+'calendar gap');last=w.dateEnd;
    fail(sum===w.targetMin&&sum<=w.continuityCap&&sum<=(limits[lcMonday(w.dateStart)]??Infinity),label+'volume cap');
    if(w.continuityCap>=90&&w.activeDays.length===7&&w.restBeforeRace==null&&w.raceDay==null)fail(sum>0,label+'unexpected empty week');
    const base=Math.min(baselineMin*retention,tier*60,chain?Infinity:(limits[lcMonday(w.dateStart)]??Infinity));
    if(stage<4){
     const max=b.short?base*.60*partial:Math.round(base*fraction(s)/5)*5*partial;
     fail(sum<=max+1e-6,label+'recovery fraction');
     for(let day=0;day<7;day++)fail(total(u.filter(q=>q.day===day))<=[0,45,75,100][stage],label+'daily recovery max');
     fail(!u.some(q=>q.zone==='Z3'||q.isBrick||q.brickId||q.zone==='Z2'&&stage<3||q.zone==='LT1'&&stage<2||q.discipline==='strength'&&(!q.isLightStrength||stage<2)),label+'prohibited intensity');
    }
    if(lastLoad!=null&&(chain&&s>=3||s>=4))fail(sum<=lastLoad*1.12*partial+1e-6,label+'ramp');
    if(!curve?.isDeload&&!curve?.isTaper&&partial===1&&s>=2&&sum>0)lastLoad=sum;
    for(const q of w.workouts){fail(!ids.has(q.id),label+'duplicate ID');ids.add(q.id);if(!q.isRace)fail(w.activeDays.includes(q.day)&&!w.lockedDays.includes(q.day)&&q.day!==w.raceDay&&q.day!==w.restBeforeRace&&q.duration>0&&q.duration%5===0,label+'workout day/duration');}
    const verdict=validateWeek(w);fail(!verdict.warnings,label+'validator '+verdict.issues.filter(v=>v.kind==='warn').map(v=>v.id).join(','));
    fail(lcGateDue(w.dateStart)===(stage>1),label+'unsafe automatic unlock');
    for(const q of u)fail(old.sportProfile==='cycling_road'?['bike','strength'].includes(q.discipline):old.sportProfile==='running_endurance'?['run','strength'].includes(q.discipline):['bike','swim','run','strength'].includes(q.discipline),label+'wrong discipline');
   }
   fail(races===Number(settings.mode==='race'),'wrong race count');
   if(b.config.scaling?.continuity?.limited)fail(!peaks,'forced peak');
   const empty=minutes===0;
   // A tiny remaining calendar or a very small existing cap can quite legitimately
   // have no permissible workouts; production refuses the preview in that case.
   if(empty&&lcDiff(today,goal)>=42&&baselineMin>=90)fail(false,'empty viable plan');
   detail.push({kind,days,baselineMin,start:today,goal,mode:settings.mode,tier,weeks:rows.length,minutes,fallback,empty});
   return {settings,plan:clone(state.plan),empty};
  }
  const old=checkedSettings(x.old),prior=recommendedPlan(old);log(prior,x.cutoff);
  let p=create(old,prior,{kind:x.reason,start:x.cutoff},x.today,x.goal,x.targetTier,x.targetMode,x.manualBaseline,x.activity);
  if(x.repeat&&!p.empty&&lcDiff(p.settings.startDate,p.settings.targetDate)>15){
   const from=p.settings.startDate,duration=lcDiff(from,p.settings.targetDate),cutoff=lcAdd(from,int(1,duration-1)),days=int(0,65),today=lcAdd(cutoff,days),chain=days>30||today>=p.settings.targetDate,goal=!chain&&rnd()<.6?p.settings.targetDate:lcAdd(today,int(chain?42:1,364));
   log(p.plan,cutoff);p=create(p.settings,p.plan,{kind:'illness',start:cutoff},today,goal,p.settings.tier,p.settings.mode,null,x.activity);
  }
  return {errors,detail};
 })())`,c));
}
if(!isMainThread){
 const c=context(),out=[];
 for(const x of workerData){try{out.push({x,...execute(c,x)});}catch(e){out.push({x,errors:[e.stack||e.message],detail:[]});}}
 parentPort.postMessage(out);
}else{
 test('Random unseen lifecycle scenarios: independent safety invariants and account round-trip',{timeout:360000},async()=>{
  const seed=process.env.SC_FUZZ_SEED?Number(process.env.SC_FUZZ_SEED)>>>0:randomBytes(4).readUInt32LE(),n=Number(process.env.SC_FUZZ_COUNT||240),cases=casesFor(seed,n),threads=Math.max(1,Math.min(6,require('node:os').availableParallelism()-1)),batches=Array.from({length:threads},()=>[]);
  console.log('LIFECYCLE_RANDOM_SEED '+seed+' count '+n);
  cases.forEach((c,i)=>batches[i%threads].push(c));
  const results=(await Promise.all(batches.map(batch=>new Promise((resolve,reject)=>{const w=new Worker(__filename,{workerData:batch});w.once('message',resolve);w.once('error',reject);w.once('exit',code=>{if(code)reject(Error('worker '+code));});})))).flat();
  const failures=results.filter(v=>v.errors.length),rows=results.flatMap(v=>v.detail),summary={seed,inputs:n,transitions:rows.length,repeat:rows.length-n,returns:rows.filter(v=>v.kind==='return').length,chains:rows.filter(v=>v.kind==='chain').length,weeks:rows.reduce((a,v)=>a+v.weeks,0),fallbackWeeks:rows.reduce((a,v)=>a+v.fallback,0),empty:rows.filter(v=>v.empty).length,failures:failures.length};
  console.log('LIFECYCLE_RANDOM '+JSON.stringify(summary));
  if(rows.some(v=>v.empty))console.log('LIFECYCLE_RANDOM_EXPECTED_REJECTIONS '+JSON.stringify(results.filter(v=>v.detail.some(d=>d.empty)).map(v=>({id:v.x.id,reason:v.x.reason,detail:v.detail.filter(d=>d.empty)}))));
  if(failures.length)console.log('LIFECYCLE_RANDOM_FAILURES '+JSON.stringify(failures.map(x=>({x:x.x,detail:x.detail,errors:x.errors}))));
  assert.equal(failures.length,0,JSON.stringify(summary));
 });
}
