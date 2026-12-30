'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createMarketData}=require('../backend/services/spotMarketData');
const {hourlyLows,createLowWindows,createNearLowSignals}=require('../backend/services/marketLowWindows');
const at=1800000012345;
test('Binance uses public rolling window ticker for 2d, 3d and 7d with minute bounds, rejecting invalid and stale rows',async()=>{
 const calls=[];
 const data=createMarketData({now:()=>at,fetcher:async(url,opts)=>{
   const u=new URL(url);calls.push(u);assert.equal(u.hostname,'api.binance.com');assert.equal(u.pathname,'/api/v3/ticker');assert.equal(opts.method,undefined);
   const span=Number(u.searchParams.get('windowSize').slice(0,-1))*86400000;
   const row={symbol:'BTCUSDT',lowPrice:'40000.12',lastPrice:'48000',openTime:Math.floor((at-span)/60000)*60000,closeTime:at};
   return {ok:true,status:200,json:async()=>[row,{...row,symbol:'ETHUSDT',closeTime:at-600000},{...row,symbol:'PEPEUSDT',lowPrice:'0'},{...row,symbol:'OTHERUSDT'}]};
 }});
 for(const h of [48,72,168]){
   const m=await data.rollingLows(['BTCUSDT','ETHUSDT','PEPEUSDT'],h);
   assert.deepEqual([...m], [['BTCUSDT',{low:'40000.12',updatedAt:at,source:'rolling'}]]);
 }
 assert.deepEqual(calls.map(u=>u.searchParams.get('windowSize')),['2d','3d','7d']);
 assert.ok(calls.every(u=>u.searchParams.get('type')==='MINI'&&JSON.parse(u.searchParams.get('symbols')).length===3));
});
test('hourly approximation uses the entire independent rolling window, including boundary, and refuses gaps',()=>{
 const end=Math.floor(at/3600000)*3600,rows=Array.from({length:180},(_,i)=>({time:end-(179-i)*3600,low:'100'}));
 rows[rows.length-49].low='95';rows[rows.length-73].low='90';rows[rows.length-169].low='80';rows[0].low='1';
 const lows=hourlyLows(rows,at);
 assert.equal(lows[48].low,'95');assert.equal(lows[72].low,'90');assert.equal(lows[168].low,'80');assert.equal(lows[168].source,'hourly');
 const partial=hourlyLows(rows.filter(r=>r.time!==end-60*3600),at);assert.equal(partial[48].low,'95');assert.equal(partial[72],undefined);assert.equal(partial[168],undefined);
});
test('batch caches per symbol across chart and top-30 requests; partial data never substitutes a different window',async()=>{
 let clock=at,calls=0;
 const data={catalog:async()=>['BTCUSDT','ETHUSDT','SOLUSDT'].map(id=>({id})),rollingLows:async(ids,h)=>{
   calls++;if(h===72)throw Error('unsupported');return new Map(ids.map(id=>[id,{low:'100',updatedAt:clock,source:'rolling'}]));
 }};
 const scan=createLowWindows(data,{now:()=>clock});
 const [a,b]=await Promise.all([scan('binance',['BTCUSDT','ETHUSDT']),scan('binance',['BTCUSDT'])]);
 assert.equal(calls,3);assert.equal(a.rows[0].levels[72],undefined);assert.equal(b.rows[0].levels[168].low,'100');
 await scan('binance',['ETHUSDT','BTCUSDT']);assert.equal(calls,3);
 clock+=31000;await scan('binance',['BTCUSDT']);assert.equal(calls,6);
 await assert.rejects(()=>scan('binance',['NOTLISTED']),/não está disponível/);
 await assert.rejects(()=>scan('binance',['BTCUSDT','BTCUSDT']),/distintos/);
});
test('near-low technical signals use closed 15m candles independently of liquidity rank; errors remain unavailable',async()=>{
 const now=1800000000000,end=now/1000;
 const market=id=>({id,base:id.replace('USDT',''),quote:'USDT',tick:'0.01',ticker:{last:'105',volume:'100'}});
 let calls=0;const data={catalog:async()=>['BTCUSDT','BADUSDT'].map(market),candles:async(_ex,id,interval)=>{
   assert.equal(interval,'15m');calls++;if(id==='BADUSDT')throw Error('missing');
   return Array.from({length:120},(_,i)=>{const c=100+i*.035+.7*Math.sin(i*1.4);return {time:end-(120-i)*900,open:c,close:c,high:c+.2,low:c-.2,volume:20};});
 }};
 const scan=createNearLowSignals(data,{now:()=>now}),r=await scan('binance',['BTCUSDT','BADUSDT']);
 assert.equal(r.rows.length,1);assert.equal(r.rows[0].symbol,'BTCUSDT');assert.ok(Number.isFinite(r.rows[0].rsi));assert.equal(typeof r.rows[0].reaction,'boolean');assert.equal(calls,2);
 await scan('binance',['BTCUSDT']);assert.equal(calls,2);
});
