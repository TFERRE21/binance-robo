'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {estimateTrade,mapMetric,feeRate,reportCsv}=require('../backend/services/robotPerformance');
const dbPath=require.resolve('../backend/services/db');require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:{}};
const {healthState,reconciliationState}=require('../backend/services/robotHealth');
const {scopeKey}=require('../backend/services/portfolioHistory');
const {reconcile}=require('../backend/services/confirmedTradeFees');
test('estimated fees apply to both sides, preserve missing/partial samples and never invent a net',()=>{
  const row={status:'CLOSED',result_usdt:10,quantity:2,buy_price:50,close_price:55};
  assert.equal(estimateTrade(row,.1).estimatedFee,.21);
  assert.equal(estimateTrade(row,.1).estimatedNet,9.79);
  assert.equal(estimateTrade({...row,close_price:null}).estimatedNet,null);
  assert.equal(estimateTrade({...row,status:'OPEN'}).estimatedNet,null);
  const m=mapMetric({closed_count:2,known_count:2,gross_pnl:20,fee_count:1,fee_volume:210,fee_pnl:10,fee_cost:100},.1);
  assert.equal(m.estimatedNet,9.79);assert.equal(m.feeUnknown,1);assert.equal(mapMetric({closed_count:2}).estimatedNet,null);
  assert.equal(feeRate(99),.1);assert.equal(feeRate(0),0);assert.match(reportCsv([row]),/Líquido|líquido/);
});
test('health never treats configured running flag alone as working; orphan and stale explicit',()=>{
  const now=Date.parse('2026-12-28T12:00:00Z');
  const row={account_active:true,running:true,observed_at:new Date(now-30000),phase:'monitor'};
  assert.equal(healthState(row,now),'observed');assert.equal(healthState({...row,observed_at:null},now),'awaiting');
  assert.equal(healthState({...row,observed_at:new Date(now-200000)},now),'stale');
  assert.equal(healthState({...row,phase:'error'},now),'attention');
  assert.equal(healthState({...row,running:false,open_count:2},now),'stopped_with_positions');
  assert.equal(healthState({...row,account_active:false},now),'api_inactive');
  assert.equal(reconciliationState('REVIEW',null,now),'review');
  assert.equal(reconciliationState('RUNNING',new Date(now-200000),now),'stale');
});
test('history is scoped to the same active accounts and credential IDs, order-independent',()=>{
  const a={id:'1',exchange:'binance',active:true,api_key_encrypted:'fake1'},b={id:'2',exchange:'bybit',active:true,credentials_encrypted:'fake2'};
  assert.equal(scopeKey([a,b]),scopeKey([b,a]));
  assert.notEqual(scopeKey([a,b]),scopeKey([a]));
  assert.notEqual(scopeKey([a,b]),scopeKey([{...a,api_key_encrypted:'changed'},b]));
});
const symbol='BTCUSDT',row={symbol,status:'CLOSED',close_reason:'TAKE_PROFIT',buy_order_id:'1',tp_order_id:'2',quantity:1,buy_price:100,close_price:110};
const buy={symbol,orderId:1,side:'BUY',status:'FILLED',executedQty:'1',cummulativeQuoteQty:'100'};
const sell={symbol,orderId:2,side:'SELL',status:'FILLED',executedQty:'1',cummulativeQuoteQty:'110'};
const bt={symbol,id:1,orderId:1,isBuyer:true,qty:'1',quoteQty:'100',commission:'0.1',commissionAsset:'USDT'};
const st={symbol,id:2,orderId:2,isBuyer:false,qty:'1',quoteQty:'110',commission:'0.11',commissionAsset:'USDT'};
test('confirmed fees only for complete matching recorded orders, including actual quote commission',()=>{
  const result=reconcile(row,buy,[bt],sell,[st]);
  assert.equal(result.netUsdt,9.79);assert.equal(result.fees.USDT,.21000000000000002);
  assert.equal(reconcile(row,buy,[bt],{...sell,status:'PARTIALLY_FILLED'},[st]),null);
  assert.equal(reconcile(row,buy,[bt],sell,[{...st,qty:'.5'}]),null);
  assert.equal(reconcile({...row,close_reason:'STOP'},buy,[bt],sell,[st]),null);
  assert.equal(reconcile({...row,quantity:2},buy,[bt],sell,[st]),null);
  assert.equal(reconcile(row,buy,[bt],sell,[{...st,commissionAsset:'BNB'}]).netUsdt,null);
});
