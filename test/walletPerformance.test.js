'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{calculate,startOf}=require('../backend/services/walletPerformance');
test('calendar week begins Monday and month and year use local start dates',()=>{
 assert.equal(startOf('week','2026-12-28'),'2026-12-28');assert.equal(startOf('week','2026-12-27'),'2026-12-21');assert.equal(startOf('month','2026-12-28'),'2026-12-01');assert.equal(startOf('year','2026-12-28'),'2026-01-01');
});
test('compares actual records, never zero for missing base, marks partial coverage',()=>{
 const rows=[{day:'2026-12-27',totalUsdt:100,totalBrl:500},{day:'2026-12-28',totalUsdt:110,totalBrl:570}];
 const r=calculate(rows,'2026-12-28','2026-12-28');assert.equal(r.delta,10);assert.equal(r.deltaBrl,70);assert.equal(r.percentBrl,14);assert.equal(r.complete,true);
 const partial=calculate(rows,'2026-12-01','2026-12-28');assert.equal(partial.complete,false);assert.equal(partial.from,'2026-12-27');
 assert.equal(calculate(rows.slice(1),'2026-12-28','2026-12-28').delta,null);
});
