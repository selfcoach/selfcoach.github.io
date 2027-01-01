'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {parseRates,ratesTable}=require('../functions/fx-rates');
test('official annual file supports changing column order, unit denominators, and decimal exchange rates',()=>{
 const raw='Date|1 EUR|1 USD|1 CAD\n29.12.2026|24.490|23.108|16.04\nDate|1 USD|1 CAD|1 EUR\n30.12.2026|23.108|16.04|24.490\n31.12.2026|23.159|16.04|24.500\n';
 const rows=parseRates(raw,2026);assert.equal(rows.length,3);assert.equal(rows.at(-1).eur,24.5);assert.equal(rows.at(-1).usd,23.159);
 const t=ratesTable(rows,Date.UTC(2027,0,1,16));
 assert.equal(t.toCzk(1199,'eur',Date.UTC(2027,0,1)),Math.ceil(1199*24.5));
 assert.equal(t.toCzk(1299,'usd',Date.UTC(2026,11,30)),Math.ceil(1299*23.108));
 assert.equal(t.toCzk(1199,'eur'),Math.ceil(1199*24.5*1.1));
 assert.equal(t.toCzk(29900,'czk'),29900);
});
test('missing, future, stale, malformed, invalid, and unsupported rates fail closed',()=>{
 const rows=parseRates('Date|1 EUR|1 USD\n31.12.2026|24.500|23.159\n31.02.2026|100|100\n',2026);
 assert.equal(rows.length,1);
 const now=Date.UTC(2027,0,1);const t=ratesTable(rows,now);
 for(const c of ['jpy','gbp',''])assert.equal(t.toCzk(100,c,now),null);
 assert.equal(t.toCzk(100,'usd',Date.UTC(2026,5,1)),null);
 assert.equal(t.toCzk(100,'usd',now+9*86400000),null);
 assert.equal(t.toCzk(-1,'eur',now),null);
 assert.equal(ratesTable(rows,Date.UTC(2027,0,15)).toCzk(100,'usd'),null);
});
