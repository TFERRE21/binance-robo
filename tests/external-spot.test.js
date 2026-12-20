const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {createSpot,orderRequest,normalizeOrder,signed,decimal}=require('../backend/services/externalSpot');
const {validateConfig,budget,settleBuy,settleSell}=require('../backend/services/externalRobotPolicy');
const id='abc123456789',symbol='BTCUSDT',key={key:'test-key',secret:'test-secret',passphrase:'test-pass'};
const exchanges=['bybit','okx','kucoin','bitget'];
const payloads={
 bybit:{retCode:0,result:{orderId:'1'}},
 okx:{code:'0',data:[{ordId:'1',sCode:'0'}]},
 kucoin:{code:'200000',data:{orderId:'1'}},
 bitget:{code:'00000',data:{orderId:'1'}}
};
test('all 4 market buys spend USDT; sells use base quantity and no leverage or withdrawals',()=>{
 const amounts=exchanges.map(e=>orderRequest(e,{symbol,side:'BUY',amount:'12.50',id})[1]);
 assert.equal(amounts[0].marketUnit,'quoteCoin');assert.equal(amounts[0].isLeverage,0);
 assert.equal(amounts[1].tdMode,'cash');assert.equal(amounts[1].tgtCcy,'quote_ccy');assert.equal(amounts[1].banAmend,true);
 assert.equal(amounts[2].funds,'12.50');assert(!amounts[2].size);assert.equal(amounts[3].size,'12.50');
 for(const e of exchanges){
  const [path,b]=orderRequest(e,{symbol,side:'SELL',type:'LIMIT',price:'51000',amount:'.0002',id});
  assert.match(path,/order/);assert(!/withdraw|transfer|margin/i.test(path));
  assert.equal(b.price||b.px,'51000');assert.equal(b.qty||b.sz||b.size,'.0002');
  assert.throws(()=>orderRequest(e,{symbol:'BTCUSDC',side:'BUY',amount:20,id}));
 }
 assert.equal(orderRequest('bybit',{symbol,side:'SELL',amount:1,id})[1].marketUnit,'baseCoin');
 assert.equal(orderRequest('okx',{symbol,side:'SELL',amount:1,id})[1].tgtCcy,'base_ccy');
});
test('all POST signatures include the exact JSON payload, host fixed and redirects blocked',()=>{
 const stamp=1700000000123;
 const h=(v,e='base64')=>crypto.createHmac('sha256',key.secret).update(v).digest(e);
 for(const e of exchanges){
  const [path,body]=orderRequest(e,{symbol,side:'BUY',amount:'10',id}),r=signed(e,key,path,'POST',body,stamp),p=JSON.stringify(body);
  assert.equal(r.options.body,p);assert.equal(r.options.redirect,'error');assert(!r.url.includes(key.secret));
  if(e==='bybit')assert.equal(r.options.headers['X-BAPI-SIGN'],h(stamp+key.key+'5000'+p,'hex'));
  if(e==='okx')assert.equal(r.options.headers['OK-ACCESS-SIGN'],h(new Date(stamp).toISOString()+'POST'+path+p));
  if(e==='kucoin')assert.equal(r.options.headers['KC-API-SIGN'],h(stamp+'POST'+path+p));
  if(e==='bitget')assert.equal(r.options.headers['ACCESS-SIGN'],h(stamp+'POST'+path+p));
 }
});
test('all four submit, and an ambiguous POST is not retried by adapter',async()=>{
 for(const e of exchanges){
  const requests=[],client=createSpot(e,key,{fetcher:async(url,opts)=>{requests.push({url,opts});return {ok:true,json:async()=>payloads[e]};}});
  await client.order({symbol,side:'BUY',amount:'10',id});
  assert.equal(requests.length,1);assert.equal(requests[0].opts.method,'POST');
  let calls=0;const bad=createSpot(e,key,{fetcher:async()=>{calls++;throw Error(key.secret);}});
  await assert.rejects(bad.order({symbol,side:'BUY',amount:'10',id}),err=>err.safe&&!err.message.includes(key.secret));assert.equal(calls,1);
 }
});
const filled={
 bybit:{orderId:'1',orderLinkId:id,symbol,side:'Buy',orderStatus:'Filled',cumExecQty:'1',cumExecValue:'100',cumFeeDetail:{BTC:'0.001'}},
 okx:{ordId:'1',clOrdId:id,instId:'BTC-USDT',side:'buy',state:'filled',accFillSz:'1',avgPx:'100',fee:'-0.001',feeCcy:'BTC'},
 kucoin:{id:'1',clientOid:id,symbol:'BTC-USDT',side:'buy',active:false,dealSize:'1',dealFunds:'100',fee:'0.001',feeCurrency:'BTC'},
 bitget:{orderId:'1',clientOid:id,symbol,side:'buy',status:'filled',baseVolume:'1',quoteVolume:'100',feeDetail:JSON.stringify({newFees:{r:-.001}})}
};
test('confirmed fills use actual quantity and fees on every exchange',()=>{
 for(const e of exchanges){
  const f=normalizeOrder(e,filled[e],symbol,'BUY',id);
  assert.equal(f.qty,1);assert.equal(f.cost,100);assert.equal(f.baseFee,.001);assert.equal(settleBuy(f).quantity,.999);
  assert.throws(()=>normalizeOrder(e,filled[e],symbol,'SELL',id));assert.throws(()=>normalizeOrder(e,filled[e],symbol,'BUY','another123456'));
 }
});
test('partial cancellation and fees reconcile against purchased quantity only',()=>{
 const f=settleSell({state:'cancelled',qty:.4,cost:44,baseFee:0,quoteFee:.04},{remaining:.999,proceeds:0});
 assert(Math.abs(f.remaining-.599)<1e-12);assert.equal(f.proceeds,43.96);
 assert.equal(settleSell({state:'open',qty:.1},{remaining:1,proceeds:0}),null);
 assert.throws(()=>settleSell({state:'filled',qty:2,cost:200,baseFee:0,quoteFee:0},{remaining:1,proceeds:0}));
 assert.equal(settleBuy({state:'cancelled',qty:0,cost:0,baseFee:0,quoteFee:0}).status,'REJECTED');
});
test('permission checks reject withdrawal or transfer-enabled and read-only keys',async()=>{
 const ok={
  bybit:{retCode:0,result:{readOnly:0,userID:'1',permissions:{Spot:['SpotTrade'],Wallet:[]}}},
  okx:{code:'0',data:[{uid:'1',perm:'read_only,trade',acctLv:'1'}]},
  kucoin:{code:'200000',data:{uid:'1',permission:'General,Spot'}},
  bitget:{code:'00000',data:{userId:'1',authorities:['stor','stow']}}
 };
 const bad=JSON.parse(JSON.stringify(ok));bad.bybit.result.permissions.Wallet=['Withdraw'];bad.okx.data[0].perm='trade,withdraw';bad.kucoin.data.permission='General,Spot,InnerTransfer';bad.bitget.data.authorities.push('wwow');
 for(const e of exchanges){
  const make=d=>createSpot(e,key,{fetcher:async()=>({ok:true,json:async()=>d})});
  assert.equal(await make(ok[e]).permissions(),'1');await assert.rejects(make(bad[e]).permissions(),/sem permissão/);
 }
});
test('configuration enforces plan, explicit mode, capital and quantization',()=>{
 const plan={maxRobots:1,strategyLevel:1,maxOperations:1,maxCoins:20,stopLoss:false};
 const cfg={mode:'paper',capital:100,entryPercent:50,takeProfit:2,stopLoss:0,maxCoins:20,maxOperations:1,interval:'15m'};
 assert.equal(validateConfig(cfg,plan,1).mode,'paper');assert.throws(()=>validateConfig({...cfg,maxOperations:2},plan,1));
 assert.throws(()=>validateConfig({...cfg,stopLoss:2},plan,1));
 assert.throws(()=>validateConfig({...cfg,entryPercent:101},plan,1));
 assert.throws(()=>validateConfig({...cfg,strategy:'rapido'},plan,1));
 assert.equal(decimal(12.349,.01),'12.34');assert.equal(decimal(.12345678,.00001),'0.12345');assert.equal(decimal(1.23,.05),'1.20');
 assert(budget(100,60,1000,100,1)<40);assert.equal(budget(100,100,1000,100,1),0);
});
