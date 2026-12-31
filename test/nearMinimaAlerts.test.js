const test=require('node:test'),assert=require('node:assert/strict');
const {selectTopPairs,observe,transition,payload}=require('../backend/services/nearMinimaAlerts');
const now=1700000000000;
const pair=(base,last=101,low=100)=>({id:base+'USDT',base,quote:'USDT',ticker:{last,low}});
test('strict global top 30, no stablecoin or backfill, reject stale ranking',()=>{
 const pairs=['BTC','USDC','ETH','ALT','SOL'].map(x=>pair(x));
 const ranking={status:'ok',updatedAt:now,assets:[['BTC',1],['USDC',3],['ETH',2],['ALT',31],['SOL',7]].map(([symbol,rank])=>({symbol,rank,marketCap:1e9}))};
 assert.deepEqual(selectTopPairs(pairs,ranking,now).map(p=>p.base),['BTC','ETH','SOL']);
 assert.deepEqual(selectTopPairs(pairs,{...ranking,updatedAt:now-7200001},now),[]);
});
test('independent minima and exact 1% threshold, stale and invalid prices excluded',()=>{
 const o=observe(pair('BTC'),{48:{low:100,updatedAt:now},72:{low:101,updatedAt:now-300001},168:{low:102,updatedAt:now}},now);
 assert.deepEqual(o.near.map(x=>x.hours),[24,48]);assert.equal(o.rearm,false);
 assert.equal(observe(pair('BTC',0),{},now),null);
 assert.match(payload([o]).body,/24h.*48h/);
});
test('one alert per proximity episode, rearm only with full observations and cooldown',()=>{
 const hit=observe(pair('BTC'),{},now);
 let a=transition({},[hit],now);assert.equal(a.hits.length,1);
 a=transition(a.seen,[hit],now+7*3600000);assert.equal(a.hits.length,0);
 const partial=observe(pair('BTC',105),{},now);a=transition(a.seen,[partial],now+8*3600000);assert.equal(a.seen.BTCUSDT.near,true);
 const far=observe(pair('BTC',105),Object.fromEntries([48,72,168].map(h=>[h,{low:100,updatedAt:now}])),now);
 a=transition(a.seen,[far],now+8*3600000);assert.equal(a.seen.BTCUSDT.near,false);
 a=transition(a.seen,[hit],now+8*3600000+1);assert.equal(a.hits.length,1);
});

test('test notification uses the threshold rule with a fictional quote and unambiguous label',()=>{
 const msg=require('../backend/services/nearMinimaAlerts').testPayload(now);
 assert.match(msg.title,/TESTE/);assert.match(msg.body,/fictícia/);
 assert.match(msg.body,/DEMO\/USDT.*0,50%/);
 assert.match(msg.body,/Nenhuma operação/);
 assert.equal(msg.url,'/mercado.html#smNearLowPanel');
});
