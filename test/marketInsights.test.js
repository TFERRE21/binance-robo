'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {buildRates}=require('../backend/services/marketBrl');
const {calculate,createExplainer}=require('../backend/services/marketTechnicalAnalysis');
const {indexList,indexCaps,resolveAsset}=require('../backend/services/marketAssetInfo');
const {createTrader}=require('../backend/services/spotMarketOrders');
const pair=(base,quote,last)=>({base,quote,ticker:{last}});
test('BRL conversion uses actual direct/inverse pairs and cross exchange quotes (never assumes USDT=USD)',()=>{
 const r=buildRates([pair('BTC','USDT',50000),pair('USDC','USDT',0.99),pair('USD','USDT',1.002),pair('ETH','BRL',20000)],[pair('USDT','BRL',5.6)],'bybit');
 assert.equal(r.BRL.rate,1);assert.equal(r.USDT.rate,5.6);assert.equal(r.BTC.rate,280000);assert.equal(r.USDC.rate,5.544);assert.equal(r.USD.rate,5.6*1.002);assert.equal(r.ETH.rate,20000);assert.equal(r.UNKNOWN,undefined);
 assert.equal(buildRates([pair('BRL','USDT',0.2)]).USDT.rate,5);assert.equal(buildRates([pair('USDT','BRL',null)]).USDT,undefined);
});
test('asset metadata resolves known symbols and does not assign ambiguous symbols a fake cap',()=>{
 const names=indexList([{id:'bitcoin',symbol:'btc',name:'Bitcoin'},{id:'abc',symbol:'abc',name:'ABC'},{id:'other',symbol:'abc',name:'Other'}]);
 const caps=indexCaps([{id:'bitcoin',symbol:'btc',market_cap:123,market_cap_rank:1},{id:'abc',symbol:'abc',market_cap:10,market_cap_rank:30}]);
 assert.deepEqual(resolveAsset('BTC',names,caps),{symbol:'BTC',name:'Bitcoin',marketCap:123,rank:1});assert.equal(resolveAsset('ABC',names,caps).marketCap,null);assert.equal(resolveAsset('ETH',names,null).name,'Ethereum');
});
const now=1800000000000,sec=now/1000,rows=Array.from({length:121},(_,i)=>({time:sec-(120-i)*60,open:100+i/10,close:100.05+i/10,high:100.4+i/10,low:99.7+i/10,volume:'100'}));
test('analysis uses closed, contiguous candles; valid ordered hypothetical levels; no future candle',()=>{
 const a=calculate(rows,'1m','0.01',now);
 assert.equal(a.closedAt,now);assert.equal(a.trend,'Altista');assert.equal(a.rsi,100);assert.ok(Math.abs(a.last-111.95)<1e-9);assert.ok(a.scenario.entry>a.last);assert.ok(a.scenario.stop<a.scenario.entry);assert.ok(a.scenario.target>a.scenario.entry);assert.ok(a.scenario.rewardRisk>=2-1e-8);assert.throws(()=>calculate(rows.slice(-40),'1m','0.01',now),/insuficiente/);
 assert.throws(()=>calculate(rows.filter((_,i)=>i!==80),'1m','0.01',now),/insuficiente/);assert.throws(()=>calculate(rows,'1m','0.01',now+600000),/desatualizado/);
});
test('OpenAI explanation is optional and independent of computed numeric levels',async()=>{
 const a=calculate(rows,'1m','0.01',now);
 assert.equal((await createExplainer({key:''})('binance','BTCUSDT',a)).mode,'technical');
 let calls=0;const explain=createExplainer({key:'mock',fetcher:async(url,opts)=>{calls++;assert.equal(url,'https://api.openai.com/v1/chat/completions');const b=JSON.parse(opts.body);assert.match(b.messages[1].content,/BTCUSDT/);assert.doesNotMatch(b.messages[1].content,/accountId|apiSecret/);return {ok:true,json:async()=>({choices:[{message:{content:'Cenário condicional.'}}]})};}});
 const results=await Promise.all([explain('binance','BTCUSDT',a),explain('binance','BTCUSDT',a)]);assert.equal(calls,1);assert.equal(results[0].mode,'ai');assert.deepEqual(results[0],results[1]);
});
test('Binance verifies key Spot permission, not deprecated empty account permissions array; no order sent',async()=>{
 for(const allowed of [true,false]){
  const paths=[],trader=createTrader('binance',{key:'mock',secret:'mock'},{fetcher:async(url,opts)=>{assert.equal(opts.method,'GET');const p=new URL(url).pathname;paths.push(p);return {ok:true,json:async()=>p.endsWith('apiRestrictions')?{enableSpotAndMarginTrading:allowed}:{canTrade:true,accountType:'SPOT',permissions:[],balances:[{asset:'USDT',free:'30'}]}};}});
  if(allowed)assert.deepEqual(await trader.balances({base:'BTC',quote:'USDT'}),{base:'0',quote:'30'});else await assert.rejects(()=>trader.balances({base:'BTC',quote:'USDT'}),/sem permissão/);
  assert.equal(paths.length,2);
 }
});
