'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
require.cache[require.resolve('../backend/services/db')]={exports:{query(){throw Error('Unexpected DB access');}}};
const rotation=require('../backend/services/pepeRotation'),rules=require('../backend/services/pepeLabRules'),real=require('../backend/services/gridSpotReal'),paper=require('../backend/services/pepeLabPaper');
const now=Date.parse('2026-12-29T15:00:00Z'),input={symbol:'ETHUSDT',currency:'USDT',initial:750,reserve:250,drop:5,down:12,up:8,grids:8,fee:.1,target:3,stop:5,maxAtr:2,rsiMin:30,rsiMax:70,trend:'not-bearish',rotation:true,rotationMinCap:1e9};
const pair=(base)=>({id:base+'USDT',base,quote:'USDT',tick:'0.01',step:'0.001',minQty:'0.001',maxQty:'1000000',minCost:'5',maxCost:'1000000',minPrice:'0.01',maxPrice:'1000000',limit:true,marketSell:true,ticker:{last:100,high:105,low:95,change:0,volume:2e6}});
const cap=(symbol,marketCap)=>({symbol,marketCap});
const data=(time,status='ok')=>({status,updatedAt:time,assets:[cap('ETH',2e9),cap('SOL',3e9),cap('BTC',4e9),cap('LOW',9e8),cap('USDC',10e9)]});
const catalog=[pair('ETH'),pair('SOL'),pair('BTC'),pair('LOW'),pair('USDC'),pair('UNKNOWN')];
function state(){const b=rules.config(input,1),c={...real.realConfig({...b,accountId:'1',confirmation:'INICIAR GRID REAL',protectionConfirmation:'AUTORIZAR VENDA AUTOMATICA DO GRID'}),lab:b.lab};return rotation.init(paper.initialize(real.plan(c,pair('ETH'),100,now),now),now,'ETHUSDT');}
function badScan(at){const bad=catalog.map(p=>p.base==='ETH'?{...p,ticker:{...p.ticker,volume:10}}:p);return rotation.assess(bad,data(at),input,at);}
test('eligible requires verified fresh cap, actual turnover, grid favorability, USD 1bn minimum, and excludes stablecoins',()=>{
 const r=rotation.assess(catalog,data(now),input,now);assert.deepEqual(r.candidates.map(x=>x.symbol),['BTCUSDT','SOLUSDT','ETHUSDT']);assert.equal(r.result.get('LOWUSDT').eligible,false);assert.equal(r.result.get('UNKNOWNUSDT').eligible,false);
 assert.equal(rotation.assess(catalog,data(now,'stale'),input,now).candidates.length,0);assert.equal(rotation.assess(catalog,data(now-1800000),input,now).candidates.length,0);
 assert.throws(()=>rules.settings({...input,rotationMinCap:99}));assert.equal(rules.settings({...input,rotationMinCap:undefined}).rotationMinCap,1e9);
});
test('rotations require three consecutive distinct observations, cooldown, fresh data and daily cap',()=>{
 const s=state(),at=now+rotation.COOLDOWN;assert.equal(rotation.observe(s,badScan(at),at),null);assert.equal(s.rotation.pauseBuys,true);
 s.slots[0].order={side:'BUY'};s.slots[1].order={side:'SELL'};rotation.pause(s);assert.equal(s.slots[0].order,null);assert.equal(s.slots[1].order.side,'SELL');
 assert.equal(rotation.observe(s,badScan(at),at+1000),null);assert.equal(s.rotation.bad,1);
 assert.equal(rotation.observe(s,badScan(at+60000),at+60000),null);
 assert.equal(rotation.observe(s,badScan(at+120000),at+120000).symbol,'BTCUSDT');
 s.rotation.daily=3;assert.equal(rotation.observe(s,badScan(at+180000),at+180000),null);assert.equal(s.rotation.status,'cooldown');
 rotation.observe(s,rotation.assess(catalog,data(at+240000,'stale'),input,at+240000),at+240000);assert.equal(s.rotation.bad,0);assert.equal(s.rotation.pauseBuys,true);
});
test('loss on inventory blocks rotation even after completed cycle profits; positive sale preserves capital baseline and daily risk',()=>{
 const s=state(),x=s.slots[0];x.qty=1;x.cost=90;x.cash-=90;s.realized=5;s.fees=1;s.buys=1;s.tradeCount=1;
 // Simulated exit below acquisition basis cannot pass.
 assert.equal(rotation.previewExit(s,89,now+1800000).allowed,false);
 const exit=rotation.previewExit(s,100,now+1800000);assert.equal(exit.allowed,true);assert.ok(exit.pnl>0);
 const c=structuredClone(s.config),ratio=c.lab.initial/(c.lab.initial+c.lab.reserve);c.symbol='BTCUSDT';c.lab.settings.symbol='BTCUSDT';c.capital=exit.closed.equity;c.lab.initial=c.capital*ratio;c.lab.reserve=c.capital*(1-ratio);
 const next=rotation.transition(s,exit,real.plan(c,pair('BTC'),100,now+1800000),now+1800000,{symbol:'BTCUSDT',cap:4e9});
 assert.equal(next.config.symbol,'BTCUSDT');assert.equal(next.config.capital,1000);assert.equal(next.equity,exit.closed.equity);assert.ok(next.pnl>0);assert.equal(next.lab.dayStart,s.lab.dayStart);assert.equal(next.buys,1);assert.equal(next.sells,1);assert.equal(next.events.length,0);assert.equal(next.rotation.history[0].from,'ETHUSDT');assert.equal(next.rotation.total,1);assert.equal(next.base,0);assert.equal(rules.qualification({...next,observations:100,observedMs:2000000},next.config.lab.settings,now+1800000),false);
});

test('opportunity ranking favors grid conditions and excludes capitalization at the minimum',()=>{
 const candidates=[pair('BTC'),{...pair('SOL'),ticker:{last:100,high:106,low:94,change:0,volume:2e6}},pair('LOW')];
 const info={status:'ok',updatedAt:now,assets:[cap('BTC',4e9),cap('SOL',3e9),cap('LOW',1e9)]};
 const screen=rotation.assess(candidates,info,input,now);
 assert.equal(screen.candidates[0].symbol,'SOLUSDT');
 assert.equal(screen.result.get('LOWUSDT').eligible,false);
});
