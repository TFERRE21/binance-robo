'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {parseDraft,candidate,preview,finalState,submitOnce,createOpportunityEngine}=require('../backend/services/spotOpportunity');
const {createTrader}=require('../backend/services/spotMarketOrders');
const targets=[{symbol:'BTCUSDT',price:'48000'},{symbol:'XRPUSDT',price:'0.7499'}];
const input={confirmation:'ATIVAR COMPRA AUTOMATICA',budget:'750',hours:24,targets};
const market={id:'BTCUSDT',base:'BTC',quote:'USDT',limit:true,step:'0.00001',tick:'0.01',minCost:'5',minQty:'0.00001'};
test('requires explicit real consent, positive shared budget, unique targets and finite expiry',()=>{
  assert.deepEqual(parseDraft(input).targets,targets);
  for(const d of [{confirmation:''},{budget:'0'},{hours:100},{targets:[targets[0],targets[0]]},{targets:[targets[0]]},{targets:[targets[0],{symbol:'ETHBTC',price:'1'}]}])assert.throws(()=>parseDraft({...input,...d}));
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
