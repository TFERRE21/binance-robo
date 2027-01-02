'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {historicalLowRanges}=require('../backend/services/marketLowHistory');
const H=3600000,end=Date.UTC(2027,0,2,13),now=end+12*60000;
const bars=()=>Array.from({length:168},(_,i)=>({time:(end-(168-i)*H)/1000,low:i<96?48000:i<120?48198:i<144?48874:50000}));
test('separate closed ranges do not inherit the latest low',()=>{
 const a=bars();a[155].low=46411.19;
 // An ongoing candle is excluded, as is a candle older than 7 days.
 a.push({time:end/1000,low:100},{time:(end-169*H)/1000,low:50});
 const r=historicalLowRanges(a,now);
 assert.equal(r.asOf,end);
 assert.deepEqual(r.periods.map(p=>p.low),['46411.19','48874','48198','48000']);
 assert.deepEqual(r.periods.map(p=>p.count),[24,24,24,96]);
 assert.equal(r.periods[0].lowAt,a[155].time*1000);
 assert.equal(r.observations.length,168);
 assert.equal(r.observations.some(b=>b.at>=end),false);
});
test('historical holes do not manufacture a low or invalidate unrelated ranges',()=>{
 const a=bars();a.splice(125,1);
 const r=historicalLowRanges(a,now);
 assert.equal(r.periods[1].complete,false);
 assert.equal(r.periods[1].low,null);
 assert.equal(r.periods[1].lowAt,null);
 assert.equal(r.periods[0].complete,true);
 assert.equal(r.periods[2].complete,true);
});
test('conflicting duplicate hourly bars are treated as a gap',()=>{
 const a=bars();a.push({...a[160],low:1},{...a[160],low:2});
 const r=historicalLowRanges(a,now);
 assert.equal(r.periods[0].complete,false);assert.equal(r.periods[0].low,null);
});
test('genuine coincident lows are preserved',()=>{
 const a=bars().map(b=>({...b,low:100}));
 const r=historicalLowRanges(a,now);
 assert.deepEqual(r.periods.map(p=>p.low),['100','100','100','100']);
});
