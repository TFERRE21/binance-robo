'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
require.cache[require.resolve('../backend/services/db')]={exports:{query(){throw Error('No production database');}}};
const p=require('../backend/services/gridPortfolio'),real=require('../backend/services/gridSpotReal'),ui=require('../publico/js/grid-portfolio'),lab=require('../backend/services/pepeLabRules'),adaptive=require('../backend/services/pepeAdaptive'),range=require('../backend/services/pepeRange');
const config={mode:'real',confirmation:'INICIAR GRID REAL',symbol:'ETHUSDT',accountId:'1',capital:100,down:10,up:10,grids:4,fee:.1,stop:0,target:0,trail:0,trailStart:0};
const market=symbol=>({id:symbol,base:symbol.slice(0,-4),quote:'USDT',tick:'0.01',step:'0.001',minQty:'0.001',maxQty:'100000',minCost:'5',maxCost:'1000000',minPrice:'0.01',maxPrice:'10000000',limit:true,marketSell:true});
const row=(symbol='ETHUSDT',id='1',finger='same')=>({id,account_id:id,state:{...real.plan(real.realConfig({...config,symbol,accountId:id}),market(symbol),100,1000),fingerprint:finger}});
test('unsubmitted capital, reserve, sale proceeds and uncertain orders remain reserved; only matching confirmed locks are deducted',()=>{
 const r=row(),s=r.state,slot=s.slots[0];slot.order={side:'BUY',id:'3',price:'90',quantity:'.2',status:'SENDING'};
 assert.equal(p.commitment(s,[]),100);
 const order={side:'BUY',orderId:'3',symbol:'ETHUSDT',status:'NEW',price:'90',origQty:'0.2',executedQty:'0'};
 assert.equal(p.commitment(s,[order]),82);
 assert.equal(p.commitment(s,[{...order,symbol:'BTCUSDT'}]),100);
 assert.equal(p.commitment(s,[{...order,status:'CANCELED'}]),100);
 assert.equal(p.commitment(s,[{...order,origQty:'0.3'}]),100);
 assert.equal(p.commitment(s,[{...order,status:'PARTIALLY_FILLED',executedQty:'.1'}]),91);
 // No optimistic deduction of an unreconciled partial fill.
 s.exit={cash:4};assert.equal(p.commitment(s,[]),104);
});
test('allocation reserves each wallet separately, catches credential aliases and known wallet UID, rejects unknown capital',()=>{
 const a=row(),b=row('BTCUSDT','2','other'),c=row('SOLUSDT','3','same');b.state.walletUid='123';a.state.walletUid='123';
 let alloc=p.allocation([a,b,c],'1','same','123',350,[]);assert.equal(alloc.available,50);assert.equal(alloc.reserved,300);assert.equal(alloc.capital,300);
 alloc=p.allocation([a,b,c],'2','other',null,120,[]);assert.equal(alloc.available,20);
 assert.throws(()=>p.assertStart([a,b,c],alloc,'BTCUSDT',10),/Já existe/);
 assert.throws(()=>p.assertStart([a,b,c],alloc,'SOLUSDT',30),/insuficiente/);
 assert.doesNotThrow(()=>p.assertStart([a,b,c],alloc,'XRPUSDT',10));
 assert.throws(()=>p.assertStart([a,b,c,a,b],alloc,'XRPUSDT',10),/Limite/);
 a.state.slots[0].cash=null;assert.throws(()=>p.allocation([a],'1','same',null,500,[]),/identificado/);
});
test('server registers two distinct grids with separate capital, blocks duplicate symbols, oversubscription and preserves sessions on other accounts',async()=>{
 const old=process.env.GRID_SPOT_REAL_ENABLED;process.env.GRID_SPOT_REAL_ENABLED='true';
 try{
 const rows=[],q={query:async(sql,v)=>{assert.match(sql,/^INSERT INTO/);rows.push({id:v[0],account_id:v[2],state:JSON.parse(v[3])});return {rowCount:1};}};
 const deps={ensureSchema:async()=>{},getAccess:async()=>({access_state:'PLANO_ATIVO'}),readActive:async()=>rows,runLocked:async(_u,fn)=>fn(q),readUsage:async()=>({activeRobotIds:[],engineRunning:false,openPositions:0}),checkEnabled:async()=>true,
 getAccount:async(_q,_u,id)=>({name:'Conta '+id,fingerprint:'finger'+id,permissions:async()=>({enableSpotAndMarginTrading:true}),client:{accountInfo:async()=>({canTrade:true,balances:[{asset:'USDT',free:'250'}]}),openOrders:async()=>[],order(){throw Error('Never submit live orders in registration tests');}}}),
 marketData:{market:async(_exchange,s)=>market(s),ticker:async()=>({last:'100'})}};
 const first=await real.start(7,config,deps);const second=await real.start(7,{...config,symbol:'BTCUSDT'},deps);
 assert.notEqual(first.id,second.id);assert.equal(rows.length,2);
 await assert.rejects(real.start(7,config,deps),/Já existe/);
 await assert.rejects(real.start(7,{...config,symbol:'SOLUSDT'},deps),/insuficiente/);
 await real.start(7,{...config,accountId:'2'},deps);assert.equal(rows.length,3);
 }finally{if(old===undefined)delete process.env.GRID_SPOT_REAL_ENABLED;else process.env.GRID_SPOT_REAL_ENABLED=old;}
});
test('worker pauses a new buy when other grids have rights to free balance and passes aggregate capital to risk checks',async()=>{
 const r=row(),peer=row('BTCUSDT','1','same');peer.id='peer';let posts=0,checked=0,free=100;
 const deps={readActive:async()=>[peer],getAccount:async()=>({fingerprint:'same',client:{accountInfo:async()=>({canTrade:true,balances:[{asset:'USDT',free:String(free)}]}),openOrders:async()=>[],order:async o=>{posts++;return {symbol:o.symbol,side:o.side,clientOrderId:o.newClientOrderId,orderId:'9',status:'NEW',price:o.price,origQty:o.quantity,executedQty:'0'};}}}),marketData:{market:async()=>market('ETHUSDT'),ticker:async()=>({last:'100'})},access:async()=>({access_state:'PLANO_ATIVO'}),isEnabled:async()=>true,persist:async()=>{},checkRisk:async(_u,_k,_id,_amount,opts)=>{checked=opts.gridCapital;return null;}};
 r.user_id=7;
 await real.poll({},r,deps);assert.equal(posts,0);assert.match(r.state.note,/reservado por outros/);
 free=250;await real.poll({},r,deps);assert.equal(posts,1);assert.equal(checked,200);
});
test('lab qualification, dynamic candles and market defense are bound to the selected asset, with legacy PEPE support',async()=>{
 const input={currency:'USDT',initial:300,reserve:100,drop:5,down:12,up:8,grids:8,fee:.1,target:3,stop:5,maxAtr:2,rsiMin:30,rsiMax:70,trend:'not-bearish'};
 const b=lab.config({...input,symbol:'ETHUSDT'},null);
 const c={...real.realConfig({...b,accountId:'1',confirmation:'INICIAR GRID REAL',protectionConfirmation:'AUTORIZAR VENDA AUTOMATICA DO GRID'}),lab:b.lab};
 const s=require('../backend/services/pepeLabPaper').initialize(real.plan(c,market('ETHUSDT'),100,1000),1000);
 s.observations=120;s.observedMs=1800000;s.buys=1;
 assert.equal(lab.qualification(s,lab.settings({...input,symbol:'ETHUSDT'}),1000),true);
 assert.equal(lab.qualification(s,lab.settings(input),1000),false);assert.equal(lab.settings(input).symbol,'PEPEUSDT');
 assert.throws(()=>lab.settings({...input,symbol:'ETHBTC'}));
 const names=adaptive.pairsFor('ETHUSDT');assert.equal(names[0],'ETHUSDT');assert.equal(new Set(names).size,names.length);
 const f=Object.fromEntries(names.map(k=>[k,{one:0,three:0,five:0,live:0,at:1000}]));f.ETHUSDT.one=-3;
 assert.match(adaptive.signal(f,1000,60,'ETHUSDT').reason,/ETH em queda/);
 let args;await range.history({binanceHistory:async(...a)=>{args=a;return [];}},'5m',48,'ETHUSDT');assert.deepEqual(args,['ETHUSDT','5m',48]);
});
test('overview only sums active strategies, ROI weighted by capital, no real/paper mixing at caller',()=>{
 const a={config:{capital:100,mode:'real'},status:'RUNNING',pnl:10,realized:8},b={config:{capital:300,mode:'real'},status:'REVIEW',pnl:-12,realized:-3},c={config:{capital:1000,mode:'real'},status:'STOPPED',pnl:20,realized:20};
 assert.deepEqual(ui.totals([a,b,c]),{count:2,capital:400,pnl:-2,realized:5,roi:-.5});assert.equal(ui.active({...a,config:{mode:'paper'},status:'REVIEW'}),false);
});
