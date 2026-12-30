'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {parseDraft,candidate,preview,finalState,submitOnce,createOpportunityEngine}=require('../backend/services/spotOpportunity');
const {createTrader}=require('../backend/services/spotMarketOrders');
const targets=[{symbol:'BTCUSDT',price:'48000'},{symbol:'XRPUSDT',price:'0.7499'}];
const input={confirmation:'ATIVAR COMPRA AUTOMATICA',budget:'750',hours:24,targets};
const market={id:'BTCUSDT',base:'BTC',quote:'USDT',limit:true,step:'0.00001',tick:'0.01',minCost:'5',minQty:'0.00001'};
test('requires explicit real consent, positive shared budget, unique targets and finite expiry',()=>{
  assert.deepEqual(parseDraft(input).targets,targets);
  for(const d of [{confirmation:''},{budget:'0'},{hours:100},{targets:[targets[0],targets[0]]},{targets:[]},{targets:[targets[0],{symbol:'ETHBTC',price:'1'}]}])assert.throws(()=>parseDraft({...input,...d}));
});
test('first observed target wins deterministically, equality eligible and decimal compares without float rounding',()=>{
  assert.equal(candidate(targets,new Map([['BTCUSDT','48000'],['XRPUSDT','0.7']])).symbol,'BTCUSDT');
  assert.equal(candidate(targets,new Map([['BTCUSDT','48000.01'],['XRPUSDT','0.7499']])).symbol,'XRPUSDT');
  assert.equal(candidate(targets,new Map([['BTCUSDT','48000.000000000000000001'],['XRPUSDT','0.75']])),undefined);
});
test('rounds down to exchange lot size, respects target price, free capital and minimum notional',()=>{
  const p=preview(market,targets[0],'750','750','47999');
  assert.equal(p.quantity,'0.01562');assert.equal(p.budget,'749.76');assert.equal(p.price,'48000');assert.equal(p.timeInForce,'IOC');
  assert.throws(()=>preview(market,targets[0],'750','749','47999'),/Saldo/);
  assert.throws(()=>preview(market,targets[0],'1','750','47999'));
  assert.throws(()=>preview(market,{...targets[0],price:'48000.001'},'750','750','47999'));
});
test('opportunity native Binance payload is IOC, regular limit remains GTC',async()=>{
  const payloads=[],trader=createTrader('binance',{key:'fake',secret:'fake'},{fetcher:async(_url,opts)=>{payloads.push(new URLSearchParams(opts.body));return {ok:true,status:200,json:async()=>({orderId:123})};}});
  const v=preview(market,targets[0],'750','750','47999'),id='cpb'+'a'.repeat(28);
  await trader.placeOpportunity(v,id);await trader.place(v,id);
  assert.equal(payloads[0].get('timeInForce'),'IOC');assert.equal(payloads[0].get('price'),'48000');assert.equal(payloads[1].get('timeInForce'),'GTC');
});
test('unknown result does not resend; rejected request stops and terminal partial is distinct',async()=>{
  let sends=0,lookups=0;
  const v={symbol:'BTCUSDT'},id='id',trader={placeOpportunity:async()=>{sends++;throw Error('timeout');},lookup:async()=>{lookups++;throw Error('unknown');}};
  assert.equal((await submitOnce(trader,v,id)).state,'UNKNOWN');assert.equal(sends,1);assert.equal(lookups,1);
  assert.equal(finalState({state:'CANCELLED',filled:'0.001'}),'PARTIAL');assert.equal(finalState({state:'CANCELLED',filled:'0'}),'NO_FILL');
  assert.equal(finalState({state:'PARTIAL',filled:'0.001'}),'UNKNOWN');
  assert.equal(finalState({state:'CANCELLED',filled:null}),'UNKNOWN');
  assert.equal(finalState({state:'FILLED'}),'FILLED');
});
test('worker durably claims and records history before sending; unknown group only reconciles, never sends again',async()=>{
  let row={id:'g',user_id:1,account_id:2,account_fingerprint:'fp',budget:'750',targets,state:'ARMED',expires_at:new Date(Date.now()+1e5)},history=false,committed=false,sends=0,lookups=0,resolve=false;
  const q={query:async(sql,args=[])=>{
    if(sql==='BEGIN'||sql==='ROLLBACK')return {rows:[]};
    if(sql==='COMMIT'){committed=true;return {rows:[]};}
    if(sql.startsWith('SELECT * FROM market_spot_opportunities'))return {rows:[{...row}]};
    if(sql.startsWith('SELECT 1 FROM market_spot_buys'))return {rowCount:0,rows:[]};
    if(sql.includes("SET state='SENDING'")){
      if(row.state!=='ARMED')return {rows:[]};
      row={...row,state:'SENDING',winner:JSON.parse(args[1]),client_id:args[2]};return {rows:[{...row}]};
    }
    if(sql.startsWith('INSERT INTO market_spot_buys')){history=true;return {rows:[]};}
    if(sql.includes('SET state=$2,filled=')){row={...row,state:args[1],filled:args[2],spent:args[3]};return {rows:[{...row}]};}
    throw Error('unexpected SQL '+sql);
  }};
  const trader={balances:async()=>({quote:'750'}),placeOpportunity:async()=>{assert.equal(row.state,'SENDING');assert.ok(history&&committed);sends++;throw Error('timeout');},lookup:async()=>{lookups++;if(!resolve)throw Error('uncertain');return {state:'FILLED',filled:'0.01562',spent:'749.76'};}};
  const engine=createOpportunityEngine({db:{},marketData:{market:async()=>market,ticker:async()=>({last:'47999'})},account:async()=>({name:'Test',fingerprint:'fp',trader}),verifyAccess:async()=>{},guard:async()=>{},locked:async(_u,_e,_a,fn)=>fn(q),ensureOrders:async()=>{},updateOrder:async()=>{}});
  const quotes=new Map([['BTCUSDT','47999'],['XRPUSDT','0.7']]);
  await engine.runGroup(row,quotes);assert.equal(sends,1);assert.equal(row.state,'UNKNOWN');
  resolve=true;await engine.runGroup(row,quotes);assert.equal(row.state,'FILLED');assert.equal(sends,1);assert.equal(lookups,2);
  await engine.runGroup(row,quotes);assert.equal(sends,1);
});

const source={symbol:'XRPUSDT',orderId:'12345',clientId:'cpb'+'b'.repeat(28),price:'0.74',quantity:'1000',filled:'0',spent:'0',status:'NEW',reserved:'740'};
test('linked order allows one alternate, but requires exact order snapshot and distinct cancellation consent',()=>{
 const d={...input,budget:'740',targets:[targets[0]],linkedOrder:source,cancelConfirmation:'AUTORIZAR CANCELAMENTO DA ORDEM VINCULADA'};
 assert.equal(parseDraft(d).linked.orderId,source.orderId);
 assert.throws(()=>parseDraft({...d,cancelConfirmation:''}),/cancelamento/);
 assert.throws(()=>parseDraft({...d,targets:[targets[1]]}),/repetidos/);
 assert.throws(()=>parseDraft({...d,linkedOrder:{symbol:'XRPUSDT',orderId:'12345'}}));
});
test('only unfilled standalone ordinary BUY limits listed; cancellation uses immutable order ID and ONLY_NEW',async()=>{
 const raw={symbol:'XRPUSDT',orderId:12345,clientOrderId:source.clientId,side:'BUY',type:'LIMIT',timeInForce:'GTC',orderListId:-1,price:'0.74',origQty:'1000',executedQty:'0',cummulativeQuoteQty:'0',status:'NEW',icebergQty:'0'};
 const calls=[];
 const trader=createTrader('binance',{key:'test',secret:'test'},{fetcher:async(url,opts)=>{
   const u=new URL(url);calls.push([opts.method,u]);
   return {ok:true,status:200,json:async()=>u.pathname.endsWith('openOrders')?[raw,{...raw,orderId:12346,side:'SELL'},{...raw,orderId:12347,orderListId:10},{...raw,orderId:12348,executedQty:'1',status:'PARTIALLY_FILLED'},{...raw,orderId:12349,icebergQty:'1'}]:raw};
 }});
 const eligible=await trader.eligibleLinkedBuys();assert.equal(eligible.length,1);assert.equal(eligible[0].reserved,'740');
 await trader.lookupLinkedBuy(source);await trader.cancelLinkedBuy(source);
 assert.equal(calls[1][1].searchParams.get('orderId'),'12345');
 assert.equal(calls[2][0],'DELETE');assert.equal(calls[2][1].searchParams.get('orderId'),'12345');assert.equal(calls[2][1].searchParams.get('cancelRestrictions'),'ONLY_NEW');
 assert.equal(calls[2][1].searchParams.get('symbol'),'XRPUSDT');
});
function switchingFixture(mode){
 let row={id:'linked-group',user_id:1,account_id:2,account_fingerprint:'fp',budget:'740',targets:[targets[0]],linked_order:source,state:mode==='recover'?'SWITCHING':'ARMED',winner:mode==='recover'?targets[0]:null,expires_at:new Date(Date.now()+1e5)};
 if(mode.startsWith('auto-')){row.linked_order=null;row.auto_link=true;}
 let linked={...source},cancelled=false,committed=false,history=false,cancelCalls=0,buyCalls=0;
 if(mode==='source-filled'){linked={...source,status:'FILLED',filled:'1000',spent:'740',reserved:'0'};}
 if(mode==='recover'){linked={...source,status:'CANCELED',clientId:'cancel-id',reserved:'0'};cancelled=true;}
 const q={query:async(sql,args=[])=>{
   if(sql==='BEGIN'||sql==='ROLLBACK')return {rows:[]};
   if(sql==='COMMIT'){committed=true;return {rows:[]};}
   if(sql.startsWith('SELECT * FROM market_spot_opportunities'))return {rows:[{...row}]};
   if(sql.startsWith('SELECT 1 FROM market_spot_buys'))return {rowCount:0,rows:[]};
   if(sql.includes("SET funding_checked_at=NOW()"))return {rows:[]};
   if(sql.includes("SET linked_order=$2")){row={...row,linked_order:JSON.parse(args[1])};return {rows:[{...row}]};}
   if(sql.includes("SET reason=$2")){row={...row,reason:args[1]};return {rows:[]};}
   if(sql.includes("SET state='SWITCHING'")){assert.equal(row.state,'ARMED');row={...row,state:'SWITCHING',winner:JSON.parse(args[1])};return {rows:[{...row}]};}
   if(sql.includes("SET state='SENDING'")){assert.equal(row.state,'SWITCHING');assert.ok(cancelled);row={...row,state:'SENDING',winner:JSON.parse(args[1]),client_id:args[2]};return {rows:[{...row}]};}
   if(sql.startsWith('INSERT INTO market_spot_buys')){history=true;return {rows:[]};}
   if(sql.startsWith('UPDATE market_spot_buys'))return {rows:[]};
   if(sql.includes('SET state=$2,winner=$3')){row={...row,state:args[1],winner:args[2]?JSON.parse(args[2]):null,filled:args[3],spent:args[4],reason:args[5]};return {rows:[{...row}]};}
   if(sql.includes('SET state=$2,filled=')){row={...row,state:args[1],filled:args[2],spent:args[3]};return {rows:[{...row}]};}
   throw Error('unexpected SQL '+sql);
 }};
 const trader={
   balances:async()=>({quote:cancelled?(mode==='no-balance'?'0':'740'):'0'}),
   openLinkedBuys:async()=>mode==='auto-multiple'?[linked,{...linked,orderId:'23456'}]:[linked],
   lookupLinkedBuy:async()=>({...linked}),
   cancelLinkedBuy:async()=>{cancelCalls++;assert.equal(row.state,'SWITCHING');
     if(mode==='partial-race'){linked={...source,status:'PARTIALLY_FILLED',filled:'1',spent:'0.74',reserved:'739.26'};throw Error('ONLY_NEW rejected');}
     linked={...source,status:'CANCELED',clientId:'cancel-id',reserved:'0'};cancelled=true;
     if(mode==='cancel-timeout')throw Error('timeout');
   },
   placeOpportunity:async(v)=>{assert.ok(cancelled&&history&&committed);assert.equal(row.state,'SENDING');assert.equal(v.price,'48000');buyCalls++;return {state:'ACCEPTED',orderId:'42'};},
   lookup:async()=>({state:'FILLED',filled:'0.01541',spent:'739.68'})
 };
 const engine=createOpportunityEngine({db:{},marketData:{market:async()=>market,ticker:async()=>({last:cancelled&&mode==='price-moved'?'48001':'47999'})},account:async()=>({name:'Test',fingerprint:'fp',trader}),verifyAccess:async()=>{},guard:async()=>{},locked:async(_u,_e,_a,fn)=>fn(q),ensureOrders:async()=>{},updateOrder:async()=>{}});
 return {run:()=>engine.runGroup(row,new Map([['BTCUSDT','47999']])),state:()=>row,calls:()=>({cancelCalls,buyCalls})};
}
test('linked reserved capital can fund alternate only after verified zero-execution cancellation and durable buy claim',async()=>{
 const f=switchingFixture('success');await f.run();assert.equal(f.state().state,'FILLED');assert.equal(f.state().winner.symbol,'BTCUSDT');assert.deepEqual(f.calls(),{cancelCalls:1,buyCalls:1});
 await f.run();assert.deepEqual(f.calls(),{cancelCalls:1,buyCalls:1});
});
test('original execution or partial fill during cancellation wins without second buy',async()=>{
 const f=switchingFixture('source-filled');await f.run();assert.equal(f.state().state,'FILLED');assert.equal(f.state().winner.source,true);assert.deepEqual(f.calls(),{cancelCalls:0,buyCalls:0});
 const g=switchingFixture('partial-race');await g.run();assert.equal(g.state().state,'PARTIAL');assert.equal(g.state().winner.source,true);assert.deepEqual(g.calls(),{cancelCalls:1,buyCalls:0});
});
test('ambiguous cancel, crash recovery, changed price or unavailable balance never submits alternate',async()=>{
 for(const mode of ['cancel-timeout','recover','price-moved','no-balance']){const f=switchingFixture(mode);await f.run();assert.equal(f.state().state,'NO_FILL',mode);assert.equal(f.calls().buyCalls,0,mode);await f.run();assert.equal(f.calls().buyCalls,0,mode);assert.equal(f.calls().cancelCalls,mode==='recover'?0:1,mode);}
});
test('arming permits one alternate with zero free balance and specifically linked locked notional, rejects changed order',async()=>{
 let current={...source},inserted,access=0;
 const q={query:async(sql,args=[])=>{
   if(sql.startsWith("SELECT 1 FROM"))return {rowCount:0,rows:[]};
   if(sql.startsWith("UPDATE market_spot_opportunities"))return {rows:[]};
   if(sql.startsWith("INSERT INTO market_spot_opportunities")){inserted=args;return {rows:[{id:args[0],account_id:args[2],budget:args[4],targets:JSON.parse(args[5]),linked_order:JSON.parse(args[7]),state:'ARMED'}]};}
   throw Error('unexpected '+sql);
 }};
 const trader={balances:async()=>({quote:'0'}),lookupLinkedBuy:async()=>current};
 const engine=createOpportunityEngine({db:{query:async()=>{}},marketData:{catalog:async()=>[{...market,ticker:{last:'47999'}},{id:'XRPUSDT',quote:'USDT',limit:true}]},account:async()=>({name:'Test',fingerprint:'fp',trader}),verifyAccess:async()=>{access++;},guard:async()=>{},locked:async(_u,_e,_a,fn)=>fn(q),ensureOrders:async()=>{},updateOrder:async()=>{}});
 const draft={...input,budget:'740',targets:[targets[0]],linkedOrder:source,cancelConfirmation:'AUTORIZAR CANCELAMENTO DA ORDEM VINCULADA'};
 const g=await engine.arm('1','2',draft);assert.equal(g.linkedOrder.orderId,source.orderId);assert.equal(inserted[4],'740');assert.ok(access>=2);
 await assert.rejects(()=>engine.arm('1','2',{...draft,budget:'741'}),/Saldo/);
 current={...source,quantity:'999'};await assert.rejects(()=>engine.arm('1','2',draft),/mudou/);
});

test('single target and more than ten distinct Spot targets are accepted with or without a linked order',()=>{
 const many=Array.from({length:100},(_,i)=>({symbol:'ASSET'+i+'USDT',price:'1'}));
 assert.equal(parseDraft({...input,targets:[targets[0]]}).targets.length,1);
 assert.equal(parseDraft({...input,targets:many}).targets.length,100);
 assert.equal(parseDraft({...input,targets:many,linkedOrder:source,cancelConfirmation:'AUTORIZAR CANCELAMENTO DA ORDEM VINCULADA'}).targets.length,100);
 assert.throws(()=>parseDraft({...input,targets:[...many,many[0]]}),/repetidos/);
});
test('extends exact ARMED group with many targets preserving priority, budget, expiry and linked source, without placing or canceling orders',async()=>{
 const expires_at=new Date(Date.now()+3600000),original={id:'g',user_id:1,account_id:2,account_fingerprint:'fp',state:'ARMED',budget:'740',targets:[targets[0]],linked_order:source,expires_at};
 let row={...original},writes=0,guarded=false,lockedAccount=false,sourceLookup=0,free='0';
 const many=Array.from({length:25},(_,i)=>({symbol:'ASSET'+i+'USDT',price:'1'}));
 const q={query:async(sql,args=[])=>{
   if(sql.startsWith('SELECT 1 FROM market_spot_buys'))return {rowCount:0};
   if(sql.startsWith('SELECT * FROM market_spot_opportunities')){assert.deepEqual(args,['1','2','g']);return {rows:row.state==='ARMED'?[row]:[]};}
   if(sql.startsWith('UPDATE market_spot_opportunities SET targets=')){assert.deepEqual(args.slice(0,3),['1','2','g']);assert.match(sql,/state='ARMED' AND expires_at>NOW/);writes++;row={...row,targets:JSON.parse(args[3])};return {rows:[row]};}
   throw Error('Unexpected SQL '+sql);
 }};
 const trader={balances:async()=>({quote:free}),lookupLinkedBuy:async()=>{sourceLookup++;return source;},placeOpportunity:async()=>assert.fail('must not place'),cancelLinkedBuy:async()=>assert.fail('must not cancel')};
 const engine=createOpportunityEngine({db:{query:async()=>{}},marketData:{catalog:async()=>many.map(t=>({...market,id:t.symbol,base:t.symbol.replace(/USDT$/,''),ticker:{last:'1'},step:'1',tick:'0.01'}))},account:async()=>({name:'Test',fingerprint:'fp',trader}),verifyAccess:async()=>{},guard:async()=>{guarded=true;},locked:async(u,_e,a,fn)=>{assert.equal(u,'1');assert.equal(a,'2');lockedAccount=true;return fn(q);},ensureOrders:async()=>{},updateOrder:async()=>{}});
 const body={confirmation:'ADICIONAR ALVOS AO GRUPO ATIVO',targets:many};
 const result=await engine.addTargets('1','2','g',body);
 assert.equal(result.targets.length,26);assert.equal(result.targets[0].symbol,targets[0].symbol);assert.equal(result.budget,'740');assert.equal(result.expiresAt,expires_at);assert.equal(result.linkedOrder.orderId,source.orderId);assert.ok(guarded&&lockedAccount&&sourceLookup);assert.equal(writes,1);
 await assert.rejects(()=>engine.addTargets('1','2','g',body),/já pertence/);
 await assert.rejects(()=>engine.addTargets('1','2','g',{...body,confirmation:''}),/Confirme/);
 await assert.rejects(()=>engine.addTargets('1','2','g',{...body,targets:[{symbol:source.symbol,price:'0.7'}]}),/já pertence/);
 row.state='SWITCHING';await assert.rejects(()=>engine.addTargets('1','2','g',{...body,targets:[{symbol:'NEWUSDT',price:'1'}]}),/não está mais/);assert.equal(writes,1);
});

test('Binance funding reads actual free, locked and total USDT exactly via signed GET',async()=>{
 const calls=[];
 const trader=createTrader('binance',{key:'test',secret:'test'},{fetcher:async(url,opts)=>{
   calls.push({url:new URL(url),method:opts.method});
   return {ok:true,status:200,json:async()=>({accountType:'SPOT',balances:[{asset:'USDT',free:'0.01675',locked:'743.38325'},{asset:'BTC',free:'9',locked:'1'}]})};
 }});
 assert.deepEqual(await trader.quoteFunding(),{free:'0.01675',locked:'743.38325',total:'743.4'});
 assert.equal(calls.length,1);assert.equal(calls[0].method,'GET');assert.equal(calls[0].url.pathname,'/api/v3/account');
});
test('eligible funding lists reserved balances separately and never reclassifies them as free or places/cancels orders',async()=>{
 const trader={eligibleLinkedBuys:async()=>[source,{...source,status:'PARTIALLY_FILLED',filled:'1'}],quoteFunding:async()=>({free:'0',locked:'740',total:'740'}),placeOpportunity:()=>assert.fail('no buy'),cancelLinkedBuy:()=>assert.fail('no cancel')};
 const engine=createOpportunityEngine({account:async(u,e,a)=>{assert.deepEqual([u,e,a],['1','binance','2']);return {trader};}});
 const f=await engine.eligible('1','2');assert.equal(f.orders.length,1);assert.equal(f.orders[0].orderId,source.orderId);assert.deepEqual(f.funding,{free:'0',locked:'740',total:'740'});
 trader.eligibleLinkedBuys=async()=>{throw Error('unavailable');};
 const partial=await engine.eligible('1','2');assert.equal(partial.ordersAvailable,false);assert.equal(partial.funding.locked,'740');
});
test('cancel one target preserves other targets, capital, validity, linked order and order of priority; last target ends group only',async()=>{
 const expires_at=new Date(Date.now()+3600000),original={id:'g',user_id:1,account_id:2,budget:'740',state:'ARMED',targets:[{symbol:'BTCUSDT',price:'48000'},{symbol:'ETHUSDT',price:'1550'},{symbol:'SOLUSDT',price:'58'}],linked_order:source,expires_at};
 let row={...original},writes=0;
 const q={query:async(sql,args=[])=>{
   assert.deepEqual(args.slice(0,3),['1','2','g']);
   if(sql.startsWith('SELECT * FROM market_spot_opportunities'))return {rows:row.state==='ARMED'?[row]:[]};
   if(sql.startsWith('UPDATE market_spot_opportunities SET targets=')){assert.match(sql,/state='ARMED' AND expires_at>NOW/);writes++;row={...row,targets:JSON.parse(args[3]),cancelled_targets:JSON.parse(args[4]),state:args[5],reason:args[6]};return {rows:[row]};}
   assert.fail('unexpected SQL '+sql);
 }};
 const engine=createOpportunityEngine({db:{query:async()=>{}},ensureOrders:async()=>{},account:async()=>assert.fail('no exchange access for internal cancellation'),locked:async(u,_ex,a,fn)=>{assert.equal(u,'1');assert.equal(a,'2');return fn(q);}});
 const g=await engine.cancelTarget('1','2','g','ETHUSDT');assert.equal(g.state,'ARMED');assert.deepEqual(g.targets.map(t=>t.symbol),['BTCUSDT','SOLUSDT']);assert.equal(g.cancelledTargets[0].symbol,'ETHUSDT');assert.equal(g.budget,'740');assert.equal(g.linkedOrder.orderId,source.orderId);assert.equal(g.expiresAt,expires_at);
 await assert.rejects(()=>engine.cancelTarget('1','2','g','XRPUSDT'),/não está mais ativo/);assert.equal(writes,1);
 await engine.cancelTarget('1','2','g','BTCUSDT');const last=await engine.cancelTarget('1','2','g','SOLUSDT');assert.equal(last.state,'CANCELLED');assert.equal(last.targets.length,0);assert.equal(last.cancelledTargets.length,3);assert.equal(last.linkedOrder.orderId,source.orderId);
 await assert.rejects(()=>engine.cancelTarget('1','2','g','SOLUSDT'),/não está mais aguardando/);assert.equal(writes,3);
});

test('automatic funding linkage needs explicit consent and adopts only one unfilled buy before cancellation',async()=>{
 const d={...input,targets:[targets[0]],autoLink:true};
 assert.throws(()=>parseDraft(d),/Confirme/);
 assert.equal(parseDraft({...d,autoCancelConfirmation:'AUTORIZAR VINCULO AUTOMATICO DE UMA COMPRA'}).autoLink,true);
 const f=switchingFixture('auto-source');await f.run();assert.equal(f.state().state,'FILLED');assert.equal(f.state().linked_order.orderId,source.orderId);assert.deepEqual(f.calls(),{cancelCalls:1,buyCalls:1});
 const g=switchingFixture('auto-multiple');await g.run();assert.equal(g.state().state,'ARMED');assert.match(g.state().reason,/mais de uma/);assert.deepEqual(g.calls(),{cancelCalls:0,buyCalls:0});
});
test('editing an active group changes only authorized capital/funding and rejects stale or executed source',async()=>{
 const expires_at=new Date(Date.now()+3600000),original={id:'g',user_id:1,account_id:2,account_fingerprint:'fp',state:'ARMED',budget:'740',targets:[targets[0]],linked_order:source,auto_link:false,expires_at};
 let row={...original},current={...source},writes=0;
 const q={query:async(sql,args=[])=>{
   if(sql.startsWith('SELECT 1 FROM market_spot_buys'))return {rowCount:0};
   if(sql.startsWith('SELECT * FROM market_spot_opportunities')){assert.deepEqual(args,['1','2','g']);return {rows:[row]};}
   if(sql.startsWith('UPDATE market_spot_opportunities SET budget=')){assert.deepEqual(args.slice(0,3),['1','2','g']);writes++;row={...row,budget:args[3],linked_order:args[4]?JSON.parse(args[4]):null,auto_link:args[5]};return {rows:[row]};}
   assert.fail('unexpected '+sql);
 }};
 const trader={balances:async()=>({quote:'10'}),lookupLinkedBuy:async()=>current,openLinkedBuys:async()=>[current],placeOpportunity:async()=>assert.fail('no trade'),cancelLinkedBuy:async()=>assert.fail('no cancellation')};
 const engine=createOpportunityEngine({db:{query:async()=>{}},marketData:{catalog:async()=>[{...market,ticker:{last:'47999'}},{...market,id:'XRPUSDT'}],market:async()=>({...market,id:'XRPUSDT'})},account:async()=>({name:'Test',fingerprint:'fp',trader}),verifyAccess:async()=>{},guard:async()=>{},locked:async(_u,_ex,_a,fn)=>fn(q),ensureOrders:async()=>{},updateOrder:async()=>{}});
 const body={budget:'750',linkedOrder:source,confirmation:'ALTERAR CAPITAL DO GRUPO ATIVO',cancelConfirmation:'AUTORIZAR CANCELAMENTO DA ORDEM VINCULADA',autoLink:true,autoCancelConfirmation:'AUTORIZAR VINCULO AUTOMATICO DE UMA COMPRA',expectedFunding:{budget:'740',autoLink:false,linkedOrderId:source.orderId,linkedSymbol:source.symbol}};
 const g=await engine.updateFunding('1','2','g',body);assert.equal(g.budget,'750');assert.deepEqual(g.targets,original.targets);assert.equal(g.expiresAt,expires_at);assert.equal(g.autoLink,true);assert.equal(g.linkedOrder.orderId,source.orderId);
 await assert.rejects(()=>engine.updateFunding('1','2','g',body),/mudou/);
 current={...source,status:'PARTIALLY_FILLED',filled:'1',spent:'0.74'};
 await assert.rejects(()=>engine.updateFunding('1','2','g',{...body,expectedFunding:{...body.expectedFunding,budget:'750',autoLink:true}}),/executou/);
 assert.equal(writes,1);
 row={...original,linked_order:null};current={...source};
 const auto=await engine.updateFunding('1','2','g',{...body,linkedOrder:null,expectedFunding:{...body.expectedFunding,linkedOrderId:null,linkedSymbol:null}});
 assert.equal(auto.linkedOrder.orderId,source.orderId);assert.equal(writes,2);
});
