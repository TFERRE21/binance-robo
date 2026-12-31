'use strict';
const crypto=require('node:crypto');
const {HOSTS,validExchange,safe}=require('./spotMarketData');
const {signed,createSpot}=require('./externalSpot');
const SCALE=10n**18n;
function decimal(v,label='Valor'){
  const s=String(v??'').trim().replace(',','.');
  if(!/^\d{1,30}(?:\.\d{1,18})?$/.test(s))throw safe(label+' inválido (use número decimal positivo).');
  const [a,b='']=s.split('.');return BigInt(a)*SCALE+BigInt(b.padEnd(18,'0'));
}
function text(n){const f=(n%SCALE).toString().padStart(18,'0').replace(/0+$/,'');return String(n/SCALE)+(f?'.'+f:'');}
function plainNumber(v){
  if(!Number.isFinite(Number(v))||Number(v)<0)throw safe('Saldo Spot inválido.');
  const s=String(v);if(!/e/i.test(s))return s;
  const [mantissa,power]=s.toLowerCase().split('e'),[a,b='']=mantissa.split('.'),digits=a+b,pos=a.length+Number(power);
  return pos<=0?'0.'+'0'.repeat(-pos)+digits:pos>=digits.length?digits+'0'.repeat(pos-digits.length):digits.slice(0,pos)+'.'+digits.slice(pos);
}
function positive(v,l){const x=decimal(v,l);if(x<=0n)throw safe(l+' deve ser maior que zero.');return x;}
function bound(n,min,max,label){if(min&&decimal(min,label)>0n&&n<decimal(min,label))throw safe(label+' mínimo: '+min+'.');if(max&&decimal(max,label)>0n&&n>decimal(max,label))throw safe(label+' máximo: '+max+'.');}
function step(n,t,label){if(t&&decimal(t,label)>0n&&n%decimal(t,label)!==0n)throw safe(label+' deve respeitar o incremento de '+t+'.');}
function validateBuy(m,input,balance,ticker){
  if(!m||!input||!['MARKET','LIMIT'].includes(input.type))throw safe('Selecione um tipo de ordem Spot válido.');
  const last=positive(ticker,'Cotação'),free=decimal(balance,'Saldo livre');
  const limit=input.type==='LIMIT';
  if(limit&&!m.limit||!limit&&!m.market)throw safe('Tipo de ordem indisponível neste par.');
  let price,qty,cost;
  if(limit){
    price=positive(input.price,'Preço limite');qty=positive(input.quantity,'Quantidade');
    step(price,m.tick,'Preço');bound(price,m.minPrice,m.maxPrice,'Preço');
    step(qty,m.step,'Quantidade');bound(qty,m.minQty,m.maxQty,'Quantidade');
    cost=(qty*price+SCALE-1n)/SCALE;bound(cost,m.minCost,m.maxCost,'Valor da ordem');
  }else{
    cost=positive(input.budget,'Valor da compra');step(cost,m.quoteStep,'Valor da compra');
    bound(cost,m.minMarketCost,m.maxMarketCost,'Valor da compra');
    qty=cost*SCALE/last;const quantum=decimal(m.step,'Incremento');if(quantum>0n)qty-=qty%quantum;
    // Estimate only. The venue applies its actual market quantity/notional filters at execution.
    if(qty<=0n)throw safe('Valor abaixo de uma unidade negociável.');
    bound(qty,m.marketMinQty||m.minQty,m.marketMaxQty,'Quantidade estimada');
  }
  if(cost>free)throw safe('Saldo livre de '+m.quote+' insuficiente. Nenhuma ordem enviada.');
  return {type:input.type,side:'BUY',symbol:m.id,base:m.base,quote:m.quote,budget:text(cost),quantity:text(qty),price:limit?text(price):null,last:text(last)};
}
function orderPayload(ex,v,id){
  if(!validExchange(ex)||!/^cpb[a-f0-9]{28}$/.test(id)||!v||v.side!=='BUY'||!['MARKET','LIMIT'].includes(v.type))throw safe('Ordem inválida.');
  const l=v.type==='LIMIT',symbol=v.symbol,q=l?v.quantity:v.budget;
  if(ex==='binance')return ['/api/v3/order',{symbol,side:'BUY',type:v.type,newClientOrderId:id,newOrderRespType:'ACK',...(l?{quantity:q,price:v.price,timeInForce:'GTC'}:{quoteOrderQty:q})}];
  if(ex==='bybit')return ['/v5/order/create',{category:'spot',symbol,side:'Buy',orderType:l?'Limit':'Market',qty:q,isLeverage:0,orderLinkId:id,...(l?{price:v.price,timeInForce:'GTC'}:{marketUnit:'quoteCoin',slippageToleranceType:'Percent',slippageTolerance:'0.5'})}];
  if(ex==='okx')return ['/api/v5/trade/order',{instId:symbol,tdMode:'cash',side:'buy',ordType:l?'limit':'market',sz:q,clOrdId:id,...(l?{px:v.price}:{tgtCcy:'quote_ccy',banAmend:true})}];
  if(ex==='kucoin')return ['/api/v1/hf/orders',{symbol,side:'buy',type:l?'limit':'market',clientOid:id,...(l?{size:q,price:v.price,timeInForce:'GTC'}:{funds:q})}];
  return ['/api/v2/spot/trade/place-order',{symbol,side:'buy',orderType:l?'limit':'market',force:'gtc',size:q,clientOid:id,...(l?{price:v.price}:{})}];
}
function signedBinance(creds,path,method,params,now){
  const q=new URLSearchParams({...params,timestamp:String(now),recvWindow:'5000'}).toString();
  const data=q+'&signature='+crypto.createHmac('sha256',creds.secret).update(q).digest('hex');
  return {url:HOSTS.binance+path+(method==='POST'?'':'?'+data),options:{method,headers:{Accept:'application/json','X-MBX-APIKEY':creds.key,...(method==='POST'?{'Content-Type':'application/x-www-form-urlencoded'}:{})},...(method==='POST'?{body:data}:{}),redirect:'error',signal:AbortSignal.timeout(12000)}};
}
const unknown=()=>Object.assign(new Error('Envio sem confirmação. Consulte a ordem pelo identificador; não houve reenvio.'),{safe:true,status:502,unknown:true});
function normalizeStatus(ex,d,id,symbol){
  if(!d)return null;
  let client,market,side,oid,state,filled,spent;
  if(ex==='binance'){({clientOrderId:client,symbol:market,side,orderId:oid,status:state,executedQty:filled,cummulativeQuoteQty:spent}=d);state=({NEW:'OPEN',PARTIALLY_FILLED:'PARTIAL',FILLED:'FILLED',CANCELED:'CANCELLED',EXPIRED:'CANCELLED',EXPIRED_IN_MATCH:'CANCELLED',REJECTED:'REJECTED',PENDING_CANCEL:'OPEN'})[state];}
  else if(ex==='bybit'){({orderLinkId:client,symbol:market,side,orderId:oid,orderStatus:state,cumExecQty:filled,cumExecValue:spent}=d);state=({New:'OPEN',PartiallyFilled:'PARTIAL',Filled:'FILLED',Cancelled:'CANCELLED',PartiallyFilledCanceled:'CANCELLED',Rejected:'REJECTED',Deactivated:'CANCELLED'})[state];}
  else if(ex==='okx'){({clOrdId:client,instId:market,side,ordId:oid,state,accFillSz:filled}=d);spent=Number(filled)>0?String(Number(filled)*Number(d.avgPx)):filled==='0'?'0':null;state=({live:'OPEN',partially_filled:'PARTIAL',filled:'FILLED',canceled:'CANCELLED',mmp_canceled:'CANCELLED'})[state];}
  else if(ex==='kucoin'){({clientOid:client,symbol:market,side,id:oid,dealSize:filled,dealFunds:spent}=d);state=d.active===true||d.isActive===true?(Number(filled)>0?'PARTIAL':'OPEN'):d.active===false||d.isActive===false||d.inOrderBook===false&&d.status==='done'?(d.cancelExist?'CANCELLED':'FILLED'):null;}
  else{({clientOid:client,symbol:market,side,orderId:oid,status:state,baseVolume:filled,quoteVolume:spent}=d);state=({live:'OPEN',partially_filled:'PARTIAL',filled:'FILLED',cancelled:'CANCELLED'})[state];}
  if(String(client)!==id||market!==symbol||String(side).toUpperCase()!=='BUY'||!oid||!state)return null;
  const value=x=>x!==null&&x!==undefined&&x!==''&&Number.isFinite(Number(x))&&Number(x)>=0?String(x):null;
  return {orderId:String(oid),state,filled:value(filled),spent:value(spent)};
}
// The exchange-reported cumulative quote and gross executed quantity give
// the actual weighted execution price, never the requested limit or the
// fee-adjusted cost per net coin.
function executionAverageFromTotals(filled,spent){
  try{const qty=positive(filled,'Quantidade executada'),value=positive(spent,'Valor executado'),avg=value*SCALE/qty;return avg>0n?text(avg):null;}
  catch(_){return null;}
}
// Shared read-only cost basis for Mercado Spot and Posições abertas.
// Use real executions and exact decimal arithmetic. The legacy position view
// allowed a difference of at most 1%; expose that estimate explicitly instead
// of silently treating the discrepant quantity as a fully reconciled balance.
function normalizeBinancePosition(m,balance,raw){
  const free=decimal(balance.free,'Saldo livre'),locked=decimal(balance.locked,'Saldo bloqueado'),total=free+locked;
  const position={free:text(free),locked:text(locked),quantity:text(total),averageEntry:null,executionAverage:null,invested:null,thirdAssetFees:false,historyLimited:false,costStatus:total===0n?'EMPTY':'UNAVAILABLE'};
  if(total===0n)return position;
  if(!Array.isArray(raw)||!raw.length)return position;
  position.historyLimited=raw.length>=1000;
  let qty=0n,cost=0n,executionGross=0n,executionNotional=0n,thirdAssetFees=false,priorCycleIncomplete=false;
  try{
    const seen=new Set();
    const trades=raw.map(t=>{
      const id=typeof t?.id==='string'?t.id:Number.isSafeInteger(t?.id)?String(t.id):'';
      if(t?.symbol!==m.id||!/^\d{1,30}$/.test(id)||typeof t.isBuyer!=='boolean'||!Number.isSafeInteger(t.time)||t.time<=0||typeof t.commissionAsset!=='string')throw Error('invalid trade');
      const canonical=BigInt(id).toString();
      if(seen.has(canonical))throw Error('duplicate trade');seen.add(canonical);
      const orderId=typeof t.orderId==='string'?t.orderId:Number.isSafeInteger(t.orderId)?String(t.orderId):'';
      const qty=positive(t.qty,'Quantidade executada'),quote=positive(t.quoteQty,'Valor executado');
      // A reported fill price is exact, including when quoteQty is rounded.
      // The actual quote/quantity ratio is a fallback for older trade records.
      const executionNotional=t.price!=null?positive(t.price,'Preço executado')*qty:quote*SCALE;
      return {id:BigInt(id),orderId:/^\d{1,30}$/.test(orderId)?orderId:null,time:t.time,buyer:t.isBuyer,qty,quote,executionNotional,fee:decimal(t.commission,'Taxa'),feeAsset:t.commissionAsset};
    }).sort((a,b)=>a.time-b.time||(a.id<b.id?-1:a.id>b.id?1:0));
    for(const t of trades){
      const baseFee=t.feeAsset===m.base?t.fee:0n,quoteFee=t.feeAsset===m.quote?t.fee:0n;
      if(t.buyer){
        if(t.qty<=baseFee)throw Error('invalid fee');
        qty+=t.qty-baseFee;cost+=t.quote+quoteFee;executionGross+=t.qty;executionNotional+=t.executionNotional;
        if(t.fee>0n&&t.feeAsset!==m.base&&t.feeAsset!==m.quote)thirdAssetFees=true;
      }else{
        const sold=t.qty+baseFee;
        // A sale of older inventory can precede the latest complete buy cycle
        // (e.g. a deposit or truncated history). Do not carry its unknown
        // cost forward; start again and require the reconstructed balance to
        // agree with the actual balance before displaying a cost estimate.
        if(sold>=qty){
          if(sold>qty)priorCycleIncomplete=true;
          qty=0n;cost=0n;executionGross=0n;executionNotional=0n;thirdAssetFees=false;
        }else{
          cost-=cost*sold/qty;
          // Remove the same fraction of the gross acquisition inventory.
          // Keep its actual weighted fill price separate from the net cost.
          const remainingGross=executionGross*(qty-sold)/qty;
          executionNotional=executionGross>0n?executionNotional*remainingGross/executionGross:0n;
          executionGross=remainingGross;qty-=sold;
        }
      }
    }
    const difference=qty>total?qty-total:total-qty;
    // Find the latest actual buy, including all fills from that order. A
    // contiguous final BUY order whose net quantity exactly matches the Spot
    // balance is useful even when older inventory movements cannot be traced.
    // This is explicitly a latest-buy estimate, not proof of the entire basis.
    const latest=[...trades].reverse().find(t=>t.buyer);
    let lastPurchase=null;
    if(latest){
      const fills=latest.orderId?trades.filter(t=>t.buyer&&t.orderId===latest.orderId):[latest];
      let received=0n,spent=0n,gross=0n,executionValue=0n,otherFees=false;
      for(const t of fills){
        const baseFee=t.feeAsset===m.base?t.fee:0n,quoteFee=t.feeAsset===m.quote?t.fee:0n;
        if(t.qty<=baseFee)throw Error('invalid fee');
        received+=t.qty-baseFee;spent+=t.quote+quoteFee;gross+=t.qty;executionValue+=t.executionNotional;
        if(t.fee>0n&&t.feeAsset!==m.quote&&t.feeAsset!==m.base)otherFees=true;
      }
      if(received>0n&&spent>0n){
        lastPurchase={quantity:text(received),executedQuantity:text(gross),executionAverage:text(executionValue/gross),averageEntry:text(spent*SCALE/received),invested:text(spent),time:Math.max(...fills.map(t=>t.time)),thirdAssetFees:otherFees};
        // A real order ID is necessary; no interleaved or subsequent trade.
        const completeLatestBuy=!!latest.orderId&&trades.slice(-fills.length).every(t=>t.buyer&&t.orderId===latest.orderId);
        if(difference!==0n&&completeLatestBuy&&received===total&&spent*SCALE/received>0n){
          return {...position,averageEntry:lastPurchase.averageEntry,executionAverage:lastPurchase.executionAverage,invested:lastPurchase.invested,thirdAssetFees:otherFees,costStatus:'ESTIMATED',costMethod:'LATEST_BUY_MATCH',reconstructedQuantity:text(received),differencePct:'0',historyDifferencePct:text(difference*100n*SCALE/total),priorCycleIncomplete};
        }
      }
    }
    if(qty>0n&&cost>0n&&difference*100n<=total){
      const average=cost*SCALE/qty;
      // Apply the reconciled execution average to the ACTUAL held quantity,
      // exactly as the existing position screen did for small differences.
      const invested=difference===0n?cost:cost*total/qty;
      if(average>0n&&invested>0n){
        const result={...position,averageEntry:text(average),executionAverage:executionGross>0n?text(executionNotional/executionGross):null,invested:text(invested),thirdAssetFees,costStatus:'ESTIMATED'};
        if(priorCycleIncomplete||difference!==0n){
          result.costMethod=difference===0n?'RECENT_CYCLE':'NEAR_MATCH';
          result.reconstructedQuantity=text(qty);
          result.differencePct=text(difference*100n*SCALE/total);
          result.priorCycleIncomplete=priorCycleIncomplete;
        }
        return result;
      }
    }
    // Even if the entire balance has no reliable cost basis, the most recent
    // confirmed buy is useful as a separate reference. Never use this reference
    // as the cost of all holdings or to compute portfolio P/L.
    if(lastPurchase)position.lastPurchase=lastPurchase;
    position.reconstructedQuantity=text(qty);
    position.differencePct=text(difference*100n*SCALE/total);
    return position;
  }catch(_){return {...position,historyError:true};}
}
async function readBinancePositionCost(m,balance,readTrades){
  const empty=normalizeBinancePosition(m,balance,null);
  if(empty.costStatus==='EMPTY')return empty;
  try{return normalizeBinancePosition(m,balance,await readTrades(m.id));}
  catch(_){return {...empty,historyError:true};}
}
// Binance user trades are executions, not open/accepted order records.
function normalizeBinanceFills(raw,symbol){
  if(!Array.isArray(raw))throw safe('Histórico de execuções inválido.',503);
  const byId=new Map();let partial=false;
  for(const row of raw){
    try{
      const id=typeof row?.id==='string'?row.id:Number.isSafeInteger(row?.id)?String(row.id):'';
      if(row?.symbol!==symbol||!/^\d{1,30}$/.test(id)||typeof row.isBuyer!=='boolean'||!Number.isSafeInteger(row.time)||row.time<=0)throw Error();
      positive(row.price,'Preço executado');positive(row.qty,'Quantidade executada');
      byId.set(id,{id,time:row.time,side:row.isBuyer?'BUY':'SELL',price:String(row.price),quantity:String(row.qty)});
    }catch(_){partial=true;}
  }
  return {fills:[...byId.values()].sort((a,b)=>a.time-b.time||a.id.localeCompare(b.id)),limited:raw.length>=1000,partial};
}
// Open limit buys are separate from fills and from locally saved previews.
function normalizeBinanceOpenBuys(raw,symbol,side="BUY"){
  if(!Array.isArray(raw))throw safe('Ordens abertas indisponíveis.',503);
  const byId=new Map();let partial=false;
  for(const row of raw){
    if(row?.symbol!==symbol){partial=true;continue;}
    if(row.side!==side||!['LIMIT','LIMIT_MAKER'].includes(row.type)||!['NEW','PARTIALLY_FILLED'].includes(row.status))continue;
    try{
      const id=typeof row.orderId==='string'?row.orderId:Number.isSafeInteger(row.orderId)?String(row.orderId):'';
      if(!/^\d{1,30}$/.test(id))throw Error();
      const price=positive(row.price,'Preço limite'),quantity=positive(row.origQty,'Quantidade'),filled=decimal(row.executedQty,'Quantidade executada');
      if(filled<0n||filled>=quantity||row.status==='NEW'&&filled!==0n||row.status==='PARTIALLY_FILLED'&&filled===0n)throw Error();
      byId.set(id,{id,price:text(price),quantity:text(quantity),filled:text(filled),remaining:text(quantity-filled),state:row.status==='NEW'?'OPEN':'PARTIAL'});
    }catch(_){partial=true;}
  }
  return {orders:[...byId.values()],partial};
}
// Only ordinary standalone, unfilled GTC Spot buy limits can fund a switch.
// The immutable Binance orderId is used for lookup after cancellation, because
// canceling can replace the client order ID.
function normalizeLinkedBuy(row){
  if(row?.side!=='BUY'||row.type!=='LIMIT'||row.timeInForce!=='GTC'||String(row.orderListId)!=='-1'||row.pegPriceType||! /^[A-Z0-9]{2,25}USDT$/.test(row.symbol||''))return null;
  const id=typeof row.orderId==='string'?row.orderId:Number.isSafeInteger(row.orderId)?String(row.orderId):'';
  if(!/^\d{1,30}$/.test(id)||typeof row.clientOrderId!=='string'||!row.clientOrderId||!['NEW','PARTIALLY_FILLED','FILLED','CANCELED','EXPIRED','EXPIRED_IN_MATCH','REJECTED'].includes(row.status))return null;
  try{
    if(row.icebergQty&&decimal(row.icebergQty)>0n)return null;
    const price=positive(row.price,'Preço limite'),qty=positive(row.origQty,'Quantidade'),filled=decimal(row.executedQty,'Quantidade executada'),spent=decimal(row.cummulativeQuoteQty,'Valor executado');
    if(filled>qty||row.status==='NEW'&&filled!==0n||row.status==='PARTIALLY_FILLED'&&!(filled>0n&&filled<qty)||row.status==='FILLED'&&filled!==qty)return null;
    return {symbol:row.symbol,orderId:id,clientId:row.clientOrderId,price:text(price),quantity:text(qty),filled:text(filled),spent:text(spent),status:row.status,reserved:text(price*(qty-filled)/SCALE)};
  }catch(_){return null;}
}
function linkedRef(ref){
  if(!ref||typeof ref.symbol!=='string'||!/^[A-Z0-9]{2,25}USDT$/.test(ref.symbol)||typeof ref.orderId!=='string'||!/^\d{1,30}$/.test(ref.orderId))throw safe('Identificador de ordem vinculada inválido.');
  return {symbol:ref.symbol,orderId:ref.orderId};
}
function createTrader(ex,creds,{fetcher=fetch,now=()=>Date.now()}={}){
  if(!validExchange(ex))throw safe('Corretora inválida.');
  const ext=ex==='binance'?null:createSpot(ex,creds,{fetcher,now});
  async function request(path,method,params={},mutation=false){
    const signedReq=ex==='binance'?signedBinance(creds,path,method,params,now()):signed(ex,creds,path+(method!=='POST'&&Object.keys(params).length?'?'+new URLSearchParams(params):''),method,method==='POST'?params:undefined,now());
    let r,d;
    try{r=await fetcher(signedReq.url,signedReq.options);d=await r.json();}catch(_){throw mutation?unknown():safe('Consulta à corretora indisponível.',503);}
    const code=String(ex==='binance'?d?.code??0:ex==='bybit'?d?.retCode:d?.code);
    const good=ex==='binance'?'0':({bybit:'0',okx:'0',kucoin:'200000',bitget:'00000'})[ex];
    if(!r.ok||code!==good){
      // A transport timeout, duplicate identifier, matching-engine timeout or rate limit
      // is never assumed to mean the order did not reach the exchange.
      const definite=ex==='binance'?r.status===400&&!/duplicate|timeout|unknown/i.test(String(d?.msg||''))&&['-1013','-1100','-1102','-1111','-1121','-2010','-2015','-1021'].includes(code):r.status<500&&r.status!==408&&r.status!==429&&code!==good&&/insufficient|invalid (?:price|size|quantity)|minimum|not enough|permission|余额不足/i.test(String(d?.msg||d?.retMsg||''));
      if(mutation&&!definite)throw unknown();
      throw safe('A corretora recusou a solicitação (código '+(/^[A-Za-z0-9_-]{1,20}$/.test(code)?code:r.status)+'). Revise saldo, permissões e limites.',mutation?400:503);
    }
    return ex==='binance'?d:ex==='bybit'?d.result:d.data;
  }
  async function quoteFunding(){
    if(ex!=='binance')throw safe('Saldo reservado disponível para Binance Spot.');
    const d=await request('/api/v3/account','GET');
    if(d.accountType&&d.accountType!=='SPOT'||!Array.isArray(d.balances))throw safe('Saldo Spot não verificável.',503);
    const item=d.balances.find(x=>x.asset==='USDT');
    const free=item?decimal(item.free,'Saldo livre USDT'):0n,locked=item?decimal(item.locked,'Saldo reservado USDT'):0n;
    return {free:text(free),locked:text(locked),total:text(free+locked)};
  }
  async function balances(m){
    if(ext){await ext.permissions();const [base,quote]=await Promise.all([ext.free(m.base),ext.free(m.quote)]);return {base:plainNumber(base),quote:plainNumber(quote)};}
    const [d,permissions]=await Promise.all([request('/api/v3/account','GET'),request('/sapi/v1/account/apiRestrictions','GET')]);
    if(d.canTrade!==true||d.accountType&&d.accountType!=='SPOT'||permissions.enableSpotAndMarginTrading!==true)throw safe('API Binance sem permissão Spot para negociar.');
    if(!Array.isArray(d.balances))throw safe('Saldo Spot não verificável.',503);
    const read=a=>{const v=d.balances.find(x=>x.asset===a)?.free??'0';decimal(v,'Saldo Spot');return String(v);};
    return {base:read(m.base),quote:read(m.quote)};
  }
  async function place(v,id,immediate=false){
    const [path,body]=orderPayload(ex,v,id);
    if(immediate){if(ex!=='binance'||v.type!=='LIMIT')throw safe('Compra de oportunidade inválida.');body.timeInForce='IOC';}
    const d=await request(path,'POST',body,true);
    if(ex==='okx'&&String(d?.[0]?.sCode)!=='0'){
      if(/insufficient|invalid|minimum|not enough|permission/i.test(String(d?.[0]?.sMsg||'')))throw safe('OKX recusou a ordem. Revise saldo e limites.');
      throw unknown();
    }
    const oid=ex==='okx'?d?.[0]?.ordId:d?.orderId;
    if(!oid)throw unknown();
    return {orderId:String(oid),state:'ACCEPTED'};
  }
  async function lookup(symbol,id){
    let d;
    if(ex==='binance')d=await request('/api/v3/order','GET',{symbol,origClientOrderId:id});
    else if(ex==='bybit'){
      const args={category:'spot',symbol,orderLinkId:id};d=(await request('/v5/order/realtime','GET',args))?.list?.[0];if(!d)d=(await request('/v5/order/history','GET',args))?.list?.[0];
    }else if(ex==='okx')d=(await request('/api/v5/trade/order','GET',{instId:symbol,clOrdId:id}))?.[0];
    else if(ex==='kucoin')d=await request('/api/v1/hf/orders/client-order/'+id,'GET',{symbol});
    else d=(await request('/api/v2/spot/trade/orderInfo','GET',{clientOid:id}))?.[0];
    const result=normalizeStatus(ex,d,id,symbol);if(!result)throw safe('Ordem ainda não conciliada. Confira na corretora antes de tentar novamente.',409);return result;
  }
  async function cancel(symbol,id){
    if(ex==='binance')return request('/api/v3/order','DELETE',{symbol,origClientOrderId:id},true);
    if(ex==='bybit')return request('/v5/order/cancel','POST',{category:'spot',symbol,orderLinkId:id},true);
    if(ex==='okx'){const d=await request('/api/v5/trade/cancel-order','POST',{instId:symbol,clOrdId:id},true);if(String(d?.[0]?.sCode)!=='0')throw unknown();return d;}
    if(ex==='kucoin')return request('/api/v1/hf/orders/client-order/'+id,'DELETE',{symbol},true);
    return request('/api/v2/spot/trade/cancel-order','POST',{symbol,clientOid:id},true);
  }
  async function position(m){
    if(ex!=='binance'||!m||typeof m.id!=='string'||!/^[A-Z0-9]{2,30}$/.test(m.id)||!m.base||!m.quote)throw safe('Posição disponível para Binance Spot.');
    const d=await request('/api/v3/account','GET');
    if(d.accountType&&d.accountType!=='SPOT'||!Array.isArray(d.balances))throw safe('Saldo Spot não verificável.',503);
    // Do not mix Simple Earn LD assets, quote balances or different pairs.
    const item=d.balances.find(x=>x.asset===m.base),balance=item?{free:item.free,locked:item.locked}:{free:'0',locked:'0'};
    const data=await readBinancePositionCost(m,balance,symbol=>request('/api/v3/myTrades','GET',{symbol,limit:1000}));
    return {...data,updatedAt:now()};
  }
  async function fills(symbol){
    if(ex!=='binance'||typeof symbol!=='string'||!/^[A-Z0-9]{2,30}$/.test(symbol))throw safe('Histórico de execuções disponível para pares Binance Spot.');
    const raw=await request('/api/v3/myTrades','GET',{symbol,limit:1000});
    return {...normalizeBinanceFills(raw,symbol),updatedAt:now()};
  }
  async function openBuys(symbol){
    if(ex!=='binance'||typeof symbol!=='string'||!/^[A-Z0-9]{2,30}$/.test(symbol))throw safe('Ordens abertas disponíveis para Binance Spot.');
    const raw=await request('/api/v3/openOrders','GET',{symbol});
    const buys=normalizeBinanceOpenBuys(raw,symbol),sells=normalizeBinanceOpenBuys(raw,symbol,'SELL');
    return {...buys,sellOrders:sells.orders,partial:buys.partial||sells.partial,updatedAt:now()};
  }
  async function openLinkedBuys(){
    if(ex!=='binance')throw safe('Ordens vinculadas disponíveis na Binance Spot.');
    const raw=await request('/api/v3/openOrders','GET');
    if(!Array.isArray(raw))throw safe('Ordens abertas indisponíveis.',503);
    return raw.map(normalizeLinkedBuy).filter(o=>o&&['NEW','PARTIALLY_FILLED'].includes(o.status));
  }
  async function eligibleLinkedBuys(){return (await openLinkedBuys()).filter(o=>o.status==='NEW'&&o.filled==='0'&&o.spent==='0');}
  async function lookupLinkedBuy(ref){
    if(ex!=='binance')throw safe('Ordem vinculada inválida.');
    const args=linkedRef(ref),o=normalizeLinkedBuy(await request('/api/v3/order','GET',args));
    if(!o||o.symbol!==args.symbol||o.orderId!==args.orderId)throw safe('Não foi possível verificar a ordem limite vinculada.',409);
    return o;
  }
  async function cancelLinkedBuy(ref){
    if(ex!=='binance')throw safe('Ordem vinculada inválida.');
    // The exchange itself will reject cancellation if any fill has occurred.
    return request('/api/v3/order','DELETE',{...linkedRef(ref),cancelRestrictions:'ONLY_NEW'},true);
  }
  return {balances,quoteFunding,place,placeOpportunity:(v,id)=>place(v,id,true),lookup,cancel,fills,position,openBuys,openLinkedBuys,eligibleLinkedBuys,lookupLinkedBuy,cancelLinkedBuy};
}
module.exports={decimal,text,validateBuy,orderPayload,normalizeStatus,executionAverageFromTotals,normalizeBinancePosition,readBinancePositionCost,normalizeLinkedBuy,linkedRef,createTrader};
