'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {config,init,advance,stop,backtest}=require('../backend/services/gridSpot');
const base={mode:'paper',capital:1000,down:10,up:10,grids:4,fee:.1,stop:0,target:0,trail:0,trailStart:0};
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,a+' != '+b);
test('reject real mode, invalid ranges and uneconomic grids',()=>{
  for(const overrides of [{mode:'real'},{capital:0},{grids:2.5},{fee:1,grids:40,down:.5,up:.5},{trail:3,trailStart:0},{stop:100},{targetPrice:-1}])assert.throws(()=>config({...base,...overrides}));
});
test('initial BTC holding is funded by virtual cash, including fees',()=>{
  const s=init(config(base),100,1000);
  assert.equal(s.buys,2);close(s.cash,500);close(s.base,500/(100*1.001));assert.ok(s.equity<1000);assert.equal(s.events[0].reason,'INITIAL');assert.equal(s.gridProfit,0);
});
test('fixed grid executes a buy then sell and tracks only completed grid-cycle profit',()=>{
  const c=config(base),initial=init(c,100,1000),b=advance(initial,94,2000),a=advance(b,100,3000);
  assert.equal(b.buys,3);assert.equal(a.sells,1);assert.equal(a.completedGridCycles,1);
  const expected=250/(95*1.001)*100*.999-250;
  close(a.gridProfit,expected);close(a.realized,expected);assert.ok(a.cash>500);assert.equal(initial.buys,2);
});
test('repeated identical observation does not execute twice; gap can cross multiple levels',()=>{
  const s=init(config(base),100,1000),b=advance(s,89,2000),again=advance(b,89,2000),up=advance(again,111,3000);
  assert.deepEqual(b,again);assert.equal(b.buys,4);assert.ok(b.cash>=-1e-8);assert.equal(up.sells,4);close(up.base,0);assert.equal(up.completedGridCycles,2);
});
test('stop loss, target and price thresholds liquidate paper holdings only',()=>{
  const s=init(config({...base,stop:1}),100,1000),low=advance(s,85,2000);
  assert.equal(low.status,'STOP_LOSS');close(low.base,0);close(low.equity,low.cash);
  const hi=advance(init(config({...base,targetPrice:105}),100,1000),107,2000);
  assert.equal(hi.status,'TAKE_PROFIT');close(hi.base,0);
  assert.throws(()=>init(config({...base,stopPrice:105}),100,1000));
});
test('trailing stop activates only after profit threshold and closes with observed price',()=>{
  const c=config({...base,trail:1,trailStart:2});
  const a=advance(init(c,100,1000),106,2000);
  assert.equal(a.status,'RUNNING');assert.ok(a.roi>2);
  const b=advance(a,94,3000);assert.equal(b.status,'TRAILING_STOP');close(b.base,0);
});
test('manual stop freezes observed state and prevents future fills',()=>{
  const s=init(config(base),100,1000),t=stop(s,2000);
  assert.equal(t.status,'STOPPED');assert.equal(t.lastTime,1000);assert.equal(t.tradeCount,s.tradeCount);assert.deepEqual(advance(t,90,3000),t);
});
test('backtest uses closing prices only and reports distinct realized and marked pnl',()=>{
 const s=backtest(config(base),[{time:1,close:'100',high:'200',low:'1'},{time:2,close:'94'},{time:3,close:'100'}]);
 assert.equal(s.status,'BACKTEST_END');assert.equal(s.completedGridCycles,1);assert.equal(s.points.length,3);assert.equal(s.lastTime,3000);assert.ok(s.gridProfit>0);
});
test('absolute grid interval supports 80 levels and rejects price outside the range',()=>{
 const c=config({...base,rangeMode:'price',rangeLow:50,rangeHigh:115,grids:80});
 const s=init(c,80,1000);assert.equal(s.slots.length,80);assert.equal(s.lower,50);assert.equal(s.upper,115);
 assert.throws(()=>init(c,120,1000));assert.throws(()=>config({...base,rangeMode:'price',rangeLow:115,rangeHigh:50}));
});
test('grid UI is linked from dashboard and market, API under authenticated panel',()=>{
 const fs=require('node:fs'),path=require('node:path'),read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
 assert.match(read('publico/index.html'),/href="\/grid-spot\.html"/);
 assert.match(read('publico/mercado.html'),/href="\/grid-spot\.html"/);
 assert.match(read('backend/server.js'),/app\.use\(\["\/api\/binance", "\/api\/panel", "\/api\/robot"\], authMiddleware\)/);
 assert.match(read('backend/server.js'),/app\.use\("\/api\/panel\/grid-spot", require\("\.\/routes\/gridSpot"\)\)/);
 assert.match(read('publico/grid-spot.html'),/SIMULAÇÃO/);
 assert.match(read('publico/js/grid-spot.js'),/mode:'paper'/);
 assert.doesNotMatch(read('backend/services/gridSpotStore.js'),/decrypt|createTrader|api_secret/);
});
