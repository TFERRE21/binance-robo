'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
// Tests inject all IO, never load a production database connection.
const dbMock={query(){throw Error('Unexpected database request');}};
require.cache[require.resolve('../backend/services/db')]={exports:dbMock};
const real=require('../backend/services/gridSpotReal'),paper=require('../backend/services/gridSpot');
const body={mode:'real',confirmation:'INICIAR GRID REAL',symbol:'ETHUSDT',accountId:'47',capital:200,down:10,up:10,grids:4,fee:.1,stop:0,target:0,trail:0,trailStart:0};
const pair={id:'ETHUSDT',base:'ETH',quote:'USDT',tick:'0.01',step:'0.001',minQty:'0.001',maxQty:'100000',minCost:'5',maxCost:'1000000',minPrice:'0.01',maxPrice:'10000000',limit:true};
const make=()=>{const state=real.plan(real.realConfig(body),pair,100,Date.now());state.fingerprint='finger';state.accountName='Test';return {id:'test',user_id:7,account_id:47,state};};
const deps=(client,records)=>({getAccount:async()=>({fingerprint:'finger',client:{accountInfo:async()=>({canTrade:true,balances:[{asset:'USDT',free:'200'},{asset:'ETH',free:'5'}]}),...client}}),marketData:{market:async()=>pair,ticker:async()=>({last:'100'})},access:async()=>({access_state:'PLANO_ATIVO'}),isEnabled:()=>true,persist:async(_q,_r,s)=>records.push(structuredClone(s))});
const newOrder=(p,status='NEW',id='123')=>({symbol:p.symbol,side:p.side,clientOrderId:p.newClientOrderId,orderId:id,status,origQty:p.quantity,price:p.price,executedQty:'0',cummulativeQuoteQty:'0'});
test('paper configuration uses selected pair, supports tiny fixed prices and legacy sessions',()=>{
 const c=paper.config({...body,mode:'paper',rangeMode:'price',symbol:'PEPEUSDT',rangeLow:0.000003,rangeHigh:0.000006});
 assert.equal(c.symbol,'PEPEUSDT');assert.equal(paper.init(c,.000004,1000).config.symbol,'PEPEUSDT');
 assert.equal(paper.symbol(undefined),'BTCUSDT');assert.throws(()=>paper.symbol('ETHBTC'));
});
test('real plan requires explicit confirmation, budget reserve, and starts with no synthetic fills',()=>{
 assert.throws(()=>real.realConfig({...body,confirmation:'no'}));assert.throws(()=>real.realConfig({...body,stop:5}));assert.throws(()=>real.realConfig({...body,grids:21}));
 const s=make().state;assert.equal(s.config.accountId,'47');assert.equal(s.config.symbol,'ETHUSDT');assert.equal(s.base,0);assert.equal(s.buys,0);
 assert.equal(s.reserve,4);assert.ok(s.slots.every(x=>x.phase==='WAIT_BUY'&&x.qty===0));assert.throws(()=>real.plan(real.realConfig({...body,capital:10}),pair,100,Date.now()));
});
test('journal is persisted before submission and an unconfirmed POST never triggers a second POST',async()=>{
 const row=make(),records=[];let writes=0;
 const d=deps({order:async p=>{writes++;assert.equal(records.at(-1).slots.find(x=>x.order).order.clientId,p.newClientOrderId);assert.equal(p.side,'BUY');assert.equal(p.type,'LIMIT');assert.ok(Number(p.price)<100);throw Error('timeout');},getOrder:async()=>{throw Error('unknown order');}},records);
 await assert.rejects(real.poll(null,row,d));assert.equal(writes,1);
 await assert.rejects(real.poll(null,row,d));assert.equal(writes,1);assert.equal(row.state.events.length,0);
});
test('confirmed BUY fill uses actual traded amount and fees; next order is limited to acquired asset',async()=>{
 const row=make(),records=[];let order,submitted=[];
 const d=deps({order:async p=>{submitted.push(p);order=newOrder(p,'NEW',String(submitted.length));return order;},getOrder:async()=>order,myTrades:async()=>[{orderId:'1',qty:'0.5',quoteQty:'47.5',commission:'0.0005',commissionAsset:'ETH',isBuyer:true}]},records);
 await real.poll(null,row,d);assert.equal(submitted[0].side,'BUY');
 const slot=row.state.slots.find(x=>x.order);
 // use exactly the recorded order quantity and price; smaller partial execution stays non-terminal
 order={...order,status:'PARTIALLY_FILLED',executedQty:'0.5',cummulativeQuoteQty:'47.5'};
 await real.poll(null,row,{...d,marketData:{...d.marketData,ticker:async()=>({last:'80'})}});assert.equal(row.state.buys,0);
 // Real terminal response: use a quantity from the actual plan and matching trade details.
 const qty=slot.order.quantity,quote=(Number(qty)*Number(slot.order.price)).toFixed(8);
 order={...newOrder(submitted[0],'FILLED','1'),executedQty:qty,cummulativeQuoteQty:quote};
 d.getAccount=async()=>({fingerprint:'finger',client:{accountInfo:async()=>({canTrade:true,balances:[{asset:'USDT',free:'200'},{asset:'ETH',free:'5'}]}),getOrder:async()=>order,myTrades:async()=>[{orderId:'1',qty,quoteQty:quote,commission:'0.0005',commissionAsset:'ETH',isBuyer:true}],order:async p=>{submitted.push(p);return newOrder(p,'NEW','2');}}});
 await real.poll(null,row,d);assert.equal(row.state.buys,1);assert.equal(submitted.at(-1).side,'SELL');assert.ok(Number(submitted.at(-1).quantity)<Number(qty)-.0005);
});
test('stop cancels only journaled order and does not sell any assets',async()=>{
 const row=make(),records=[];let open,submissions=0,cancellations=0;
 const d=deps({order:async p=>{submissions++;open=newOrder(p);return open;},getOrder:async()=>open,cancelOrder:async p=>{assert.equal(p.orderId,'123');cancellations++;open={...open,status:'CANCELED'};return open;}},records);
 await real.poll(null,row,d);row.state.status='STOPPING';await real.poll(null,row,d);assert.equal(cancellations,1);assert.equal(submissions,1);assert.equal(row.state.status,'STOPPED');assert.equal(row.state.tradeCount,0);
});
test('inconsistent exchange fills fail closed',()=>{
 const order={orderId:'7',side:'BUY',executedQty:'1',cummulativeQuoteQty:'100'};
 assert.throws(()=>real.summarizeTrades(order,[{orderId:'7',qty:'0.5',quoteQty:'50',commission:'0',commissionAsset:'ETH',isBuyer:true}],'ETH'),/incompleto/);
});


test('balance compatibility compares real grid limits, not the asset unit price or percentage change',()=>{
 const {capitalFor,affordability}=require('../publico/js/grid-preview');
 const market={...pair,price:'100',change:-5};
 const c={...body,grids:4,fee:.1};
 assert.equal(capitalFor('20.00999999',1000),20);
 assert.equal(capitalFor('80.01999999',40),40);
 assert.equal(capitalFor(null,40),null);
 assert.equal(capitalFor('7.99999999',40),7.99);
 assert.equal(affordability(c,market,200).status,'eligible');
 assert.equal(affordability(c,{...market,change:99},200).status,'eligible');
 assert.equal(affordability(c,market,20).status,'insufficient');
 assert.equal(affordability({...c,grids:20},market,20).status,'insufficient');
 assert.equal(affordability(c,{...market,price:null},200).status,'unknown');
 assert.equal(affordability(c,{...market,minCost:null},200).status,'unknown');
 assert.equal(affordability(c,market,7.99).status,'insufficient');
 assert.equal(affordability(c,market,null).status,'unknown');
 assert.equal(affordability({...c,rangeMode:'price',rangeLow:120,rangeHigh:140},market,200).status,'insufficient');
 assert.equal(affordability(c,{...market,limit:false},200).status,'insufficient');
});
test('every compatible fixture passes the real plan with the same capital; smallest price does not imply cheapest grid',()=>{
 const {affordability}=require('../publico/js/grid-preview');
 const markets=[
   {...pair,price:'100',minCost:'5'},
   {...pair,id:'BTCUSDT',base:'BTC',price:'50000',step:'0.00001',minQty:'0.00001'},
   {...pair,id:'PEPEUSDT',base:'PEPE',price:'0.000005',tick:'0.000000001',step:'1',minQty:'1',maxQty:'10000000000',minPrice:'0.000000001'},
   {...pair,id:'EXPUSDT',base:'EXP',price:'0.000005',tick:'0.000000001',step:'1',minQty:'1',maxQty:'10000000000',minPrice:'0.000000001',minCost:'100'}
 ];
 for(const m of markets)for(const capital of [10,20,40,50,72.60,100,500,1000])for(const grids of [2,4,8,20]){
  const settings={...body,symbol:m.id,capital,grids,fee:.1};
  const fit=affordability(settings,m,capital);
  if(fit.status==='eligible')assert.doesNotThrow(()=>real.plan(real.realConfig(settings),m,Number(m.price),Date.now()),JSON.stringify({m:m.id,capital,grids}));
 }
 assert.equal(affordability({...body,grids:4},markets[3],72.60).status,'insufficient');
});

test('real access remains opt-in, administrator-only and tied to the account credentials',async()=>{
 const env={ADMIN_USER_ID:'7'};
 assert.equal(real.canSelfEnable(7,env),true);assert.equal(real.canSelfEnable(8,env),false);
 assert.equal(real.canSelfEnable(7,{...env,GRID_SPOT_REAL_ENABLED:'false'}),false);
 assert.equal(real.canSelfEnable(7,{...env,GRID_SPOT_REAL_ENABLED:'true'}),false);
 assert.equal(real.canSelfEnable(7,{}),false);
 const previous={ADMIN_USER_ID:process.env.ADMIN_USER_ID,GRID_SPOT_REAL_ENABLED:process.env.GRID_SPOT_REAL_ENABLED},original=dbMock.query;
 try{
  process.env.ADMIN_USER_ID='7';delete process.env.GRID_SPOT_REAL_ENABLED;
  dbMock.query=async sql=>{assert.match(sql,/CREATE TABLE IF NOT EXISTS grid_spot_real_access/);return {rows:[]};};
  const grants=new Map(),q={query:async(sql,args)=>{
   if(sql.startsWith('INSERT INTO grid_spot_real_access')){grants.set(args[0]+':'+args[1],args[2]);return {rows:[]};}
   assert.match(sql,/SELECT fingerprint/);const fingerprint=grants.get(args[0]+':'+args[1]);return {rows:fingerprint?[{fingerprint}]:[]};
  }};
  let calls=0;
  const account={name:'Teste',fingerprint:'finger',client:{accountInfo:async()=>({canTrade:true,balances:[{asset:'USDT',free:'95'}]})},permissions:async()=>({enableSpotAndMarginTrading:true})};
  const d={ensureSchema:async()=>{},runLocked:async(u,fn)=>{assert.equal(u,7);return fn(q);},getAccount:async(_q,u,a)=>{calls++;assert.equal(u,7);if(a!=='47')throw Error('conta não pertence ao usuário');return account;}};
  const data={accountId:'47',confirmation:'LIBERAR GRID REAL'};
  assert.equal(await real.enabledForAccount(7,'47',account,q),false);
  await assert.rejects(real.enableAccount(8,data,d),/restrita/);assert.equal(calls,0);
  await assert.rejects(real.enableAccount(7,{...data,confirmation:'no'},d),/Confirme/);assert.equal(calls,0);
  await assert.rejects(real.enableAccount(7,{...data,accountId:'48'},d),/não pertence/);
  await assert.rejects(real.enableAccount(7,data,{...d,getAccount:async()=>({...account,permissions:async()=>({enableSpotAndMarginTrading:false})})}),/permissão/);
  assert.equal(grants.size,0);
  const result=await real.enableAccount(7,data,d);assert.equal(result.enabled,true);assert.equal(result.free,'95');assert.equal(result.fingerprint,undefined);
  assert.equal(await real.enabledForAccount(7,'47',account,q),true);
  assert.equal(await real.enabledForAccount(7,'48',account,q),false);
  assert.equal(await real.enabledForAccount(7,'47',{...account,fingerprint:'changed'},q),false);
  assert.equal(await real.enabledForAccount(8,'47',account,q),false);
  process.env.GRID_SPOT_REAL_ENABLED='false';
  assert.equal(await real.enabledForAccount(7,'47',account,q),false);await assert.rejects(real.enableAccount(7,data,d),/restrita/);
  process.env.GRID_SPOT_REAL_ENABLED='true';assert.equal(await real.enabledForAccount(8,'48',account,q),true);
 }finally{
  dbMock.query=original;
  for(const [key,value] of Object.entries(previous))if(value===undefined)delete process.env[key];else process.env[key]=value;
 }
});
test('server-side revocation stops a real session without placing new orders',async()=>{
 const row=make(),records=[];let submitted=0;
 await real.poll(null,row,{...deps({order:async()=>{submitted++;throw Error('unexpected order');}},records),isEnabled:async()=>false});
 assert.equal(submitted,0);assert.equal(row.state.status,'STOPPED');
});
