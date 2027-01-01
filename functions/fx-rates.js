'use strict';
// Internal guard estimates, NOT a tax return or legal conversion method.
// Official CNB fixing; invoices use the last published rate on their date,
// forecasts the highest rate in the trailing two calendar years + 10% buffer.
const DAY=86400000, BASE='https://www.cnb.cz/en/financial-markets/foreign-exchange-market/central-bank-exchange-rate-fixing/central-bank-exchange-rate-fixing/year.txt?year=';
const midnight=t=>Math.floor(t/DAY)*DAY;
function parseRates(body,year){
 let cols=null;const rows=[];
 for(const raw of String(body).replace(/^\uFEFF/,'').split(/\r?\n/)){
  const fields=raw.trim().split('|');
  if(fields[0]==='Date'){
   cols=Object.fromEntries(fields.slice(1).map((field,i)=>{const m=/^(\d+) (EUR|USD)$/.exec(field);return m?[m[2].toLowerCase(),{index:i+1,unit:Number(m[1])}]:['skip',null];}));
   continue;
  }
  const m=/^(\d{2})\.(\d{2})\.(\d{4})$/.exec(fields[0]);if(!m||!cols?.eur||!cols?.usd)continue;
  const date=Date.UTC(+m[3],+m[2]-1,+m[1]);if(+m[3]!==year||new Date(date).getUTCDate()!==+m[1]||new Date(date).getUTCMonth()!==+m[2]-1)continue;
  const row={date};
  for(const c of ['eur','usd'])row[c]=Number(fields[cols[c].index])/cols[c].unit;
  if(['eur','usd'].every(c=>Number.isFinite(row[c])&&row[c]>0&&row[c]<1000))rows.push(row);
 }
 return rows.sort((a,b)=>a.date-b.date);
}
function ratesTable(rows,now){
 const sorted=rows.filter(r=>r.date<=midnight(now)).sort((a,b)=>a.date-b.date),last=sorted.at(-1),fresh=last&&midnight(now)-last.date<=7*DAY;
 return {source:'CNB',asOf:last?.date??null,toCzk(amount,currency,date=null){
  if(!Number.isSafeInteger(amount)||amount<0)return null;
  if(currency==='czk')return amount;
  if(!['eur','usd'].includes(currency)||!fresh)return null;
  let rate;
  if(date===null){const recent=sorted.filter(r=>r.date>=Date.UTC(new Date(now).getUTCFullYear()-1,0,1));rate=Math.max(...recent.map(r=>r[currency]))*1.10;}
  else {
   const d=midnight(date),row=sorted.findLast(r=>r.date<=d);
   if(!Number.isFinite(date)||date>now+DAY||!row||d-row.date>7*DAY)return null;
   // Round up even a fractional haler.
   rate=row[currency];
  }
  const result=Math.ceil(amount*rate);
  return Number.isSafeInteger(result)&&result>=0?result:null;
 }};
}
let cached=null,loading=null;
async function loadFxRates(now=Date.now(),fetchFn=fetch){
 if(cached&&cached.until>now)return cached.table;
 if(loading)return loading;
 loading=(async()=>{
  const year=new Date(now).getUTCFullYear();
  const results=await Promise.all([year-2,year-1,year].map(async y=>{
   try{const r=await fetchFn(BASE+y,{signal:AbortSignal.timeout(6000)});if(!r.ok)return [];return parseRates(await r.text(),y);}catch{return [];}
  }));
  const table=ratesTable(results.flat(),now);
  // Cache only briefly if rates are unavailable; never substitute a guessed exchange rate.
  cached={table,until:now+(table.toCzk(100,'eur')===null?5*60000:60*60000)};
  return table;
 })();
 try{return await loading;}finally{loading=null;}
}
module.exports={parseRates,ratesTable,loadFxRates};
