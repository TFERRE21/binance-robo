'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
require.cache[require.resolve('../backend/services/db')]={exports:{query(){throw Error('Unexpected DB access');}}};
const rules=require('../backend/services/pepeLabRules'),real=require('../backend/services/gridSpotReal'),paper=require('../backend/services/pepeLabPaper');
const input={currency:'BRL',initial:3000,reserve:1000,drop:5,down:12,up:8,grids:8,fee:.1,target:3,stop:5,maxAtr:2,rsiMin:30,rsiMax:70,trend:'not-bearish'};
const t=Date.parse('2026-12-28T15:00:00Z'),px=.000004;
const p={id:'PEPEUSDT',base:'PEPE',quote:'USDT',tick:'0.000000001',step:'1',minQty:'1',maxQty:'100000000000',minCost:'5',maxCost:'1000000',minPrice:'0.000000001',maxPrice:'1',limit:true,marketSell:true};
function plan(inpt=input){const body=rules.config(inpt,5),c={...real.realConfig({...body,accountId:'1',confirmation:'INICIAR GRID REAL',protectionConfirmation:'AUTORIZAR VENDA AUTOMATICA DO GRID'}),lab:body.lab};return real.plan(c,p,px,t);}
const good=time=>({at:time,rsi:50,atr:1,trend:'neutral'});
test('only configured admin can use lab; regular grid request cannot inject lab state',()=>{
 assert.equal(rules.owner('7',{ADMIN_USER_ID:'7'}),true);assert.equal(rules.owner('8',{ADMIN_USER_ID:'7'}),false);assert.equal(rules.owner('7',{}),false);assert.equal(rules.canReal('7',{ADMIN_USER_ID:'7',ADMIN_PEPE_REAL_ENABLED:'false'}),false);
 const b=rules.config(input,5);const c=real.realConfig({...b,accountId:'1',confirmation:'INICIAR GRID REAL',protectionConfirmation:'AUTORIZAR VENDA AUTOMATICA DO GRID'});assert.equal(c.lab,undefined);
});
test('allocates independent capital tranches with fee reserve, no initial purchases',()=>{
 const s=plan(),group=g=>s.slots.filter(x=>x.tranche===g).reduce((n,x)=>n+x.budget,0);
 assert.equal(s.config.capital,800);assert.ok(Math.abs(group('initial')-588)<1e-8);assert.ok(Math.abs(group('reserve')-196)<1e-8);assert.ok(Math.abs(s.reserve-16)<1e-8);assert.equal(s.buys,0);assert.equal(s.base,0);assert.ok(!s.lab.released);
 assert.throws(()=>rules.settings({...input,drop:13}));assert.throws(()=>rules.config(input,null));
});
test('reserve requires price drop AND recent compatible indicators',()=>{
 const s=plan(),x=s.slots.find(x=>x.tranche==='reserve');s.price=s.lab.trigger*.999;
 rules.update(s,{...good(t),trend:'bearish'},t);assert.equal(s.lab.released,false);assert.equal(rules.eligible(s,x),false);
 rules.update(s,good(t),t+301000);assert.equal(s.lab.released,false);
 rules.update(s,good(t+302000),t+302000);assert.equal(s.lab.released,true);assert.equal(rules.eligible(s,x),true);
 rules.update(s,{...good(t+303000),atr:5},t+303000);assert.equal(rules.eligible(s,x),false);
});
test('paper places before fill; never buys on blocked filter; a new sample can fill a prior order only',()=>{
 let s=paper.initialize(plan(),t);
 s=paper.step(s,px,t+15000,{...good(t+15000),rsi:99});assert.equal(s.slots.filter(x=>x.order).length,0);
 s=paper.step(s,px,t+30000,good(t+30000));assert.equal(s.buys,0);const order=s.slots.find(x=>x.order);assert.ok(order);assert.equal(order.tranche,'initial');
 s=paper.step(s,Number(order.buyPrice)*.999,t+45000,good(t+45000));assert.equal(s.buys,1);assert.ok(s.base>0);assert.ok(s.cash<s.config.capital);assert.equal(s.lab.released,false);
});
test('daily target is marked-equity goal and new day baseline resets',()=>{
 const s=plan();s.equity=824.01;assert.equal(rules.update(s,good(t),t),'DAILY_TARGET');
 const tomorrow=t+86400000;assert.equal(rules.update(s,good(tomorrow),tomorrow),null);assert.equal(s.lab.dayReturn,0);
});
test('forward evidence cannot be manufactured by backtest or elapsed wall time',()=>{
 const s=paper.initialize(plan(),t);s.observedMs=1800000;s.observations=120;s.buys=1;
 assert.equal(rules.qualification(s,rules.settings(input),t),true);
 assert.equal(rules.qualification(s,rules.settings({...input,reserve:2000}),t),false);
 assert.equal(rules.qualification({...s,observedMs:0},rules.settings(input),t),false);
 assert.equal(rules.qualification(s,rules.settings(input),t+86400000),false);
});
test('study requires 120 contiguous closed candles with no later data',()=>{
 const rows=Array.from({length:121},(_,i)=>({time:t/1000-120*300+i*300,open:px,high:px*1.001,low:px*.999,close:px,volume:100}));
 let a=rules.study(rows,t);assert.equal(a.rsi,50);assert.equal(a.at,t);assert.equal(a.trend,'neutral');assert.ok(a.atr>0);
 assert.throws(()=>rules.study(rows.filter((_,i)=>i!==60),t),/incompleto/);
});
test('real poll refuses reserve purchases before trigger and does not submit when blocked',async()=>{
 const old=process.env.ADMIN_USER_ID;process.env.ADMIN_USER_ID='7';
 try{
 const state=plan();state.fingerprint='same';const row={id:'lab',user_id:7,account_id:1,state};let submissions=[];
 const d={getAccount:async()=>({fingerprint:'same',client:{accountInfo:async()=>({canTrade:true,balances:[{asset:'USDT',free:'800'}]}),order:async o=>{submissions.push(o);return {symbol:o.symbol,side:o.side,clientOrderId:o.newClientOrderId,orderId:'12',status:'NEW',origQty:o.quantity,price:o.price,executedQty:'0',cummulativeQuoteQty:'0'};}}}),marketData:{market:async()=>p,ticker:async()=>({last:String(px)})},access:async()=>({access_state:'PLANO_ATIVO'}),isEnabled:async()=>true,persist:async()=>{},checkRisk:async()=>null,readStudy:async()=>({...good(Date.now()),rsi:99})};
 await real.poll(null,row,d);assert.equal(submissions.length,0);
 await real.poll(null,row,{...d,readStudy:async()=>good(Date.now())});assert.equal(submissions.length,1);assert.equal(row.state.slots.find(x=>x.order).tranche,'initial');
 }finally{if(old===undefined)delete process.env.ADMIN_USER_ID;else process.env.ADMIN_USER_ID=old;}
});

const adaptive=require('../backend/services/pepeAdaptive');
const autoInput={...input,adaptive:true,protectMin:.2};
const marketSignal=(level,time)=>({level,at:time,reason:'Teste de mercado'});
const fast=(level,time)=>({...good(time),market:marketSignal(level,time)});
test('BTC rapid decline, broad sell pressure and missing data produce explicit defense',()=>{
 const values=Object.fromEntries(adaptive.PAIRS.map(pair=>[pair,{at:t,one:0,three:0,five:0,live:0}]));
 assert.equal(adaptive.signal(values,t).level,'normal');
 values.BTCUSDT.one=-.5;assert.equal(adaptive.signal(values,t).level,'defense');
 values.BTCUSDT.one=0;values.ETHUSDT.three=-.9;values.SOLUSDT.three=-1.2;
 assert.equal(adaptive.signal(values,t).level,'defense');
 delete values.BNBUSDT;assert.equal(adaptive.signal(values,t).level,'unavailable');
 const rows=Array.from({length:8},(_,i)=>({time:t/1000-7*60+i*60,close:100+i}));
 assert.equal(adaptive.features(rows,t).price,106);assert.equal(adaptive.features(rows,t,60,0),null);
});
test('adaptive controls are opt-in; pause on stale data and hold cooldown for two minutes',()=>{
 const s=plan(autoInput);rules.update(s,fast('defense',t),t);assert.ok(s.lab.buyBlocked);
 rules.update(s,fast('normal',t+30000),t+30000);assert.equal(s.lab.defense.level,'cooldown');
 rules.update(s,fast('normal',t+120001),t+120001);assert.equal(s.lab.buyBlocked,null);
 rules.update(s,fast('normal',t),t+180000);assert.equal(s.lab.defense.level,'unavailable');
 const m=plan();rules.update(m,fast('defense',t),t);assert.equal(m.lab.defense,undefined);
 assert.equal(rules.settings({...input,adaptive:false}).adaptive,undefined);
 const proposal=adaptive.safeParams(autoInput,{atr:1.5,market:{level:'defense'}});rules.settings(proposal);
 for(const k of ['currency','initial','reserve','target','stop','fee','protectMin'])assert.equal(proposal[k],autoInput[k]);
});
test('protective limit respects cost, expected fees, price and target',()=>{
 const s=plan(autoInput),x=s.slots[0];s.price=px;rules.update(s,fast('defense',t),t);
 x.qty=10000000;x.cost=38;x.sellPrice='0.000004500';x.order={side:'SELL',price:x.sellPrice};
 const q=Number(adaptive.target(s,x,p.tick));assert.ok(q<Number(x.sellPrice)&&q<=px&&q*x.qty>38*1.004);
 s.price=.0000037;assert.equal(adaptive.target(s,x,p.tick),null);
 s.price=px;s.otherFeeValue=3;assert.equal(adaptive.target(s,x,p.tick),null);
 rules.update(s,fast('normal',t+120001),t+120001);assert.equal(adaptive.target(s,x,p.tick),null);
});
test('paper cancels buys under caution and reprices only profitable sells before a future fill',()=>{
 let s=paper.initialize(plan(autoInput),t);s=paper.step(s,px,t+15000,fast('normal',t+15000));assert.ok(s.slots.some(x=>x.order?.side==='BUY'));
 s=paper.step(s,px,t+30000,fast('caution',t+30000));assert.ok(!s.slots.some(x=>x.order));assert.equal(s.buys,0);
 const x=s.slots[0];x.qty=20000000;x.cost=72;x.cash-=72;x.phase='WAIT_SELL';x.sellPrice='0.000004500';x.originalSellPrice=x.sellPrice;x.order={side:'SELL',price:x.sellPrice,quantity:19800000,placedAt:t+30000,status:'SIMULATED_OPEN'};
 s=paper.step(s,px,t+45000,fast('defense',t+45000));assert.equal(s.slots[0].order,null);assert.equal(s.sells,0);
 s=paper.step(s,px,t+60000,fast('defense',t+60000));assert.ok(s.slots[0].order.protection);assert.equal(s.sells,0);
 s=paper.step(s,px,t+75000,fast('defense',t+75000));assert.equal(s.sells,1);assert.ok(s.realizedBreakdown.gain>0);assert.equal(s.completedGridCycles,0);
});
test('real auto defense persists cancellation, reconciles partial execution, and submits a profitable revised order only on next poll',async()=>{
 const old=process.env.ADMIN_USER_ID;process.env.ADMIN_USER_ID='7';
 try{
  const s=plan(autoInput),x=s.slots[0];s.fingerprint='same';x.qty=20000000;x.cost=72;x.cash-=72;x.phase='WAIT_SELL';x.sellPrice='0.000004500';x.originalSellPrice=x.sellPrice;
  x.order={id:'21',clientId:'cpg-test',side:'SELL',price:x.sellPrice,quantity:'19800000',status:'PARTIALLY_FILLED'};
  const row={id:'test',user_id:7,account_id:1,state:s};let canceled=false,posts=[],snapshots=[];
  const current=()=>({symbol:'PEPEUSDT',side:'SELL',orderId:'21',origQty:'19800000',price:'0.000004500',executedQty:'1000000',cummulativeQuoteQty:'4.5',status:canceled?'CANCELED':'PARTIALLY_FILLED'});
  const client={accountInfo:async()=>({canTrade:true,balances:[{asset:'PEPE',free:'20000000'},{asset:'USDT',free:'800'}]}),getOrder:async()=>current(),cancelOrder:async()=>{assert.ok(snapshots.at(-1).slots[0].order.cancelIntent);canceled=true;},myTrades:async()=>[{orderId:'21',isBuyer:false,qty:'1000000',quoteQty:'4.5',commission:'0.0045',commissionAsset:'USDT'}],order:async o=>{posts.push(o);return {symbol:o.symbol,side:o.side,clientOrderId:o.newClientOrderId,orderId:'22',status:'NEW',origQty:o.quantity,price:o.price,executedQty:'0',cummulativeQuoteQty:'0'};}};
  const deps={getAccount:async()=>({fingerprint:'same',client}),marketData:{market:async()=>p,ticker:async()=>({last:String(px)})},access:async()=>({access_state:'PLANO_ATIVO'}),isEnabled:async()=>true,persist:async(q,r,state)=>snapshots.push(structuredClone(state)),checkRisk:async()=>null,readStudy:async()=>fast('defense',Date.now())};
  await real.poll(null,row,deps);assert.ok(canceled);assert.equal(posts.length,0);assert.equal(x.qty,19000000);assert.equal(x.order,null);assert.ok(s.realizedBreakdown.gain>0);
  await real.poll(null,row,deps);assert.equal(posts.length,1);assert.equal(posts[0].side,'SELL');assert.ok(Number(posts[0].price)<=px&&Number(posts[0].price)>x.cost/x.qty);assert.ok(Number(posts[0].quantity)<x.qty);assert.ok(x.order.protection);assert.equal(s.lab.actions.at(-1).kind,'SELL_ADJUSTED');
 }finally{if(old===undefined)delete process.env.ADMIN_USER_ID;else process.env.ADMIN_USER_ID=old;}
});
test('simulation qualification cannot transfer from manual to adaptive parameters',()=>{
 const s=paper.initialize(plan(),t);s.observedMs=1800000;s.observations=120;s.buys=1;
 assert.equal(rules.qualification(s,rules.settings(autoInput),t),false);
});
