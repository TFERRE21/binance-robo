'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {makeCalendar,dayKey}=require('../backend/services/walletCalendarRules');
const now=Date.parse('2026-12-28T14:00:00Z');
const sample=(day,totalUsdt,totalBrl,source='observed')=>({day,totalUsdt,totalBrl,source,observedAt:day+'T20:00:00Z'});
test('daily variation uses adjacent days only and correct currency denominators',()=>{
 const rows=[sample('2026-11-30',100,500),sample('2026-12-01',110,550),sample('2026-12-02',108,567),sample('2026-12-04',120,600)];
 const d=makeCalendar('2026-12',rows,[],now);
 assert.equal(d.daily[0].change,10);assert.equal(d.daily[0].changeBrl,50);assert.equal(d.daily[0].percent,10);
 assert.equal(d.daily[1].change,-2);assert.equal(d.daily[1].changeBrl,17);assert.ok(d.daily[1].percentBrl>0);assert.ok(d.daily[1].percent<0);
 assert.equal(d.daily[2].change,null);assert.equal(d.monthChange,20);assert.equal(d.monthChangeBrl,100);assert.equal(d.completeThroughLatest,false);
 assert.equal(d.todayEntry,null);
});
test('first observation is not profit; missing currency does not become zero',()=>{
 const d=makeCalendar('2026-12',[sample('2026-12-10',100,null)],[],now);
 assert.equal(d.monthChange,null);assert.equal(d.daily[0].change,null);assert.equal(d.daily[0].changeBrl,null);
 const x=makeCalendar('2026-12',[sample('2026-12-10',0,0),sample('2026-12-11',10,50)],[],now);
 assert.equal(x.daily[1].change,10);assert.equal(x.daily[1].percent,null);
});
test('confirmed net flows only apply to matching closed-day observations',()=>{
 const a=sample('2026-11-30',100,500),b=sample('2026-12-01',125,625);
 const flow={day:b.day,startAt:a.observedAt,endAt:b.observedAt,netUsdt:20};
 const d=makeCalendar('2026-12',[a,b],[flow],now);
 assert.equal(d.daily[0].adjusted,5);assert.equal(d.monthAdjusted,5);assert.equal(d.completeThroughLatest,true);
 assert.equal(makeCalendar('2026-12',[a,b],[{...flow,endAt:'2026-12-01T19:00:00Z'}],now).daily[0].adjusted,null);
});
test('day boundaries use Brasília and current day remains partial',()=>{
 assert.equal(dayKey(Date.parse('2026-12-28T02:59:59Z')),'2026-12-27');
 assert.equal(dayKey(Date.parse('2026-12-28T03:00:00Z')),'2026-12-28');
 const a=sample('2026-12-27',100,500),b={...sample('2026-12-28',130,650),observedAt:'2026-12-28T13:00:00Z'};
 assert.equal(makeCalendar('2026-12',[a,b],[{day:b.day,startAt:a.observedAt,endAt:b.observedAt,netUsdt:20}],now).todayEntry.adjusted,null);
});
const dbPath=require.resolve('../backend/services/db'),readerPath=require.resolve('../backend/services/portfolioReader');
let calls=[];
require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:{query:async(sql,args)=>{calls.push({sql,args});return {rows:[],rowCount:0};}}};
require.cache[readerPath]={id:readerPath,filename:readerPath,loaded:true,exports:{}};
const history=require('../backend/services/portfolioHistory'),wallet=require('../backend/services/walletCalendar');
test('individual histories survive another account failing; keys identify account sets',async()=>{
 const a={id:'1',exchange:'binance',active:true,api_key_encrypted:'example-a'},b={id:'external:1',exchange:'okx',active:true,credentials_encrypted:'example-b'};
 assert.notEqual(history.scopeKey([a]),history.scopeKey([b]));assert.equal(history.scopeKey([a,b]),history.scopeKey([b,a]));
 calls=[];await history.saveAndRead(9,{complete:false,activeCount:2,generatedAt:'2026-12-28T13:00:00Z',accounts:[{...a,read:true,complete:true,totalUsdt:100,totalBrl:500},{...b,read:false,complete:false,totalUsdt:null}]},[a,b]);
 const ins=calls.filter(c=>c.sql.includes('INSERT INTO cp_portfolio_history'));assert.equal(ins.length,1);
 assert.deepEqual(JSON.parse(ins[0].args[2]),[{scope:history.scopeKey([a]),usdt:100,brl:500}]);assert.equal(ins[0].args[0],9);
});
test('Binance historical data requires a prior valid hourly quote and never assumes a missing quote',()=>{
 const time=Date.parse('2026-12-25T23:59:59.999Z'),snap=wallet.snapshots({code:200,snapshotVos:[{type:'spot',updateTime:time,data:{totalAssetOfBtc:'0.01'}},{type:'future',updateTime:time,data:{totalAssetOfBtc:'20'}}]},now);
 assert.equal(snap.length,1);const k=(close,price)=>[0,0,0,0,price,0,close];
 assert.equal(wallet.quoteAt([k(time+1,100000),k(time-100,50000)],time),50000);
 assert.deepEqual(wallet.historicalSamples(snap,[],[]),[]);
 const r=wallet.historicalSamples(snap,[k(time-100,50000)],[k(time-100,5)]);
 assert.equal(r[0].usdt,500);assert.equal(r[0].brl,2500);assert.equal(r[0].day,'2026-12-25');
});
test('old spot and consolidated histories use distinct keys; partial consolidated never saves as total',async()=>{
 const a={id:'1',exchange:'binance',active:true,api_key_encrypted:'example-a'};
 const legacy=history.scopeKey([a],{legacySpot:true}),consolidated=history.scopeKey([a]);assert.notEqual(legacy,consolidated);
 const crypto=require('node:crypto');const oldIdentity=[[a.exchange,a.id,crypto.createHash('sha256').update(a.api_key_encrypted).digest('hex')]];assert.equal(legacy,crypto.createHash('sha256').update(JSON.stringify(oldIdentity)).digest('hex'));
 calls=[];await history.saveAndRead(9,{complete:false,activeCount:1,generatedAt:'2026-12-31T13:00:00Z',totalUsdt:null,brlRate:5.72,accounts:[{...a,read:true,complete:false,totalUsdt:null,spotComplete:true,spotTotalUsdt:667.35}]},[a]);
 const ins=calls.filter(c=>c.sql.includes('INSERT INTO cp_portfolio_history'));assert.equal(ins.length,1);assert.equal(JSON.parse(ins[0].args[2])[0].scope,legacy);
});
