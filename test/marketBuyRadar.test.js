'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {candidates,signal,createRadar}=require('../backend/services/marketBuyRadar');
const now=1800000000000,end=now/1000;
const pair=(base,volume=10000000,quote='USDT')=>({base,quote,id:base+quote,tick:'0.01',limit:true,ticker:{last:'105',volume:String(volume)}});
function candles(drift=.035){return Array.from({length:120},(_,i)=>{const c=100+i*drift+.7*Math.sin(i*1.4);return {time:end-(120-i)*900,open:c,close:c,high:c+.2,low:c-.2,volume:10000};});}
test('Radar limits public scanning to twenty liquid USDT Spot pairs, excluding cash-like and leveraged tokens',()=>{
  const good=Array.from({length:25},(_,i)=>pair('COIN'+i,10000000+i));
  const result=candidates([...good,pair('USDC',1e12),pair('BTC3L',1e12),pair('ETH',1e12,'BTC'),pair('LITTLE',1000),{...pair('DISABLED',1e12),limit:false}]);
  assert.equal(result.length,20);assert.equal(result[0].base,'COIN24');assert.ok(result.every(p=>p.base.startsWith('COIN')));
});
test('Radar uses only completed fresh contiguous candles and rejects bearish or excessively stretched momentum',()=>{
  const p=pair('BTC'),closed=candles(),a=signal(p,closed,now);
  assert.equal(a.favorable,true);assert.equal(a.closedAt,now);assert.ok(a.rsi>=45&&a.rsi<=68);
  assert.deepEqual(signal(p,[...closed,{time:end,open:500,close:500,high:500,low:500,volume:1}],now),a);
  assert.equal(signal(p,candles(-.035),now).favorable,false);
  assert.equal(signal(p,candles(1),now).favorable,false);
  assert.throws(()=>signal(p,closed.slice(0,60),now),/insuficiente/);
  assert.throws(()=>signal(p,closed,now+3600000),/desatualizado/);
});
test('Radar caches shared scans, exposes partial coverage and never manufactures signals on errors',async()=>{
  let calls=0,clock=now,max=0,active=0;
  const data={catalog:async()=>[pair('BTC',1e9),pair('ETH',2e8),pair('BAD'),pair('DOWNWARD'),...Array.from({length:8},(_,i)=>pair('TEST'+i))],
    candles:async(_ex,symbol,interval)=>{assert.equal(interval,'15m');calls++;active++;max=Math.max(max,active);await new Promise(r=>setImmediate(r));active--;if(symbol==='BADUSDT')throw Error('unavailable');return candles(symbol==='DOWNWARDUSDT'?-.035:.035);}};
  const scan=createRadar(data,{now:()=>clock}),[a,b]=await Promise.all([scan('binance'),scan('binance')]);
  assert.deepEqual(a,b);assert.equal(a.checked,12);assert.equal(a.analyzed,11);assert.equal(a.rows.length,10);assert.equal(a.rows[0].symbol,'BTCUSDT');assert.ok(max<=5);
  assert.equal(calls,12);await scan('binance');assert.equal(calls,12);
  clock+=121000;await scan('binance');assert.equal(calls,24);
  await assert.rejects(()=>scan('not-an-exchange'),/inválida/);
});
