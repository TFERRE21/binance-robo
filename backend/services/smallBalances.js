'use strict';
// Binance wallet dust and Convert: SPOT -> USDT only. No withdrawals, no purchases.
const crypto=require('node:crypto');
const LIMIT=5, MAX_SELECTION=10;
const DUST_LIST='/sapi/v1/asset/dust-convert/query-convertible-assets';
const DUST_CONVERT='/sapi/v1/asset/dust-convert/convert';
const QUOTE='/sapi/v1/convert/getQuote';
const ACCEPT='/sapi/v1/convert/acceptQuote';
const STATUS='/sapi/v1/convert/orderStatus';
const validAsset=x=>typeof x==='string'&&/^[A-Z0-9]{1,30}$/.test(x)&&!['USDT','LDUSDT'].includes(x);
function decimal(x){
  if(typeof x!=='string'||!/^\d{1,30}(?:\.\d{1,30})?$/.test(x))return null;
  const [head,tail='']=x.split('.'),whole=head.replace(/^0+(?=\d)/,''),frac=tail.replace(/0+$/,'');
  return frac?whole+'.'+frac:whole;
}
const positive=x=>decimal(x)!==null&&Number(x)>0;
const amountSame=(a,b)=>decimal(a)!==null&&decimal(a)===decimal(b);
function error(message,status=400){return Object.assign(Error(message),{safe:true,statusCode:status});}
function publicReason(e){
  const code=Number(e?.binanceCode??e?.code),status=Number(e?.statusCode);
  if(code===-2015||code===-2014)return 'API sem permissão de negociação Spot ou IP não autorizado.';
  if(status===429||status===418||code===-1003)return 'Limite de consultas da Binance. Aguarde e consulte novamente.';
  if(code===-1021)return 'Relógio do servidor fora da sincronização da Binance.';
  if(code===-1022)return 'Assinatura da requisição recusada pela Binance (código -1022). Consulte novamente os saldos; não houve confirmação de conversão.';
  if(Number.isFinite(code)&&code<0)return 'Binance recusou a operação (código '+code+').';
  return 'Binance não confirmou a solicitação.';
}
function priceFor(asset,prices={}){
  const direct=Number(prices[asset+'USDT']),inverse=Number(prices['USDT'+asset]);
  return direct>0&&Number.isFinite(direct)?direct:inverse>0&&Number.isFinite(inverse)?1/inverse:null;
}
function balancesMap(info){
  if(!Array.isArray(info?.balances))throw error('Carteira Spot indisponível. Nenhum saldo será convertido.',503);
  return new Map(info.balances.filter(x=>validAsset(x.asset)&&positive(x.free)&&decimal(x.locked)!==null).map(x=>[x.asset,{asset:x.asset,free:decimal(x.free),locked:decimal(x.locked)}]));
}
function dustMap(data){
  if(!Array.isArray(data?.details))throw error('A Binance não retornou a lista de poeira válida.',503);
  return new Map(data.details.filter(x=>validAsset(x.asset)).map(x=>[x.asset,x]));
}
function dustCandidate(b,d,price){
  if(!d||!amountSame(b.free,d.amountFree)||!positive(d.toTargetAssetAmount)||!positive(d.toTargetAssetOffExchange))return null;
  const gross=Number(d.toTargetAssetAmount),net=Number(d.toTargetAssetOffExchange),market=price===null?gross:Number(b.free)*price;
  if(!Number.isFinite(market)||market>=LIMIT||gross>=LIMIT||net>gross)return null;
  return {asset:b.asset,free:b.free,estimatedUSD:gross,toAmount:net,fee:Math.max(0,gross-net),method:'DUST'};
}
function convertCandidate(b,q,price){
  if(!q?.quoteId||!amountSame(b.free,q.fromAmount)||!positive(q.toAmount)||!(price>0))return null;
  const gross=Number(b.free)*price,net=Number(q.toAmount);
  if(!Number.isFinite(gross)||gross>=LIMIT||net>=LIMIT)return null;
  return {asset:b.asset,free:b.free,estimatedUSD:gross,toAmount:net,fee:null,method:'CONVERT'};
}
const paramsForQuote=b=>({fromAsset:b.asset,toAsset:'USDT',fromAmount:b.free,walletType:'SPOT',validTime:'10s'});
const paramsForDust=()=>({targetAsset:'USDT',accountType:'SPOT'});
function blockedBalance(b,protectedAssets){
  if(protectedAssets.has(b.asset))return 'Moeda vinculada a uma posição aberta.';
  if(Number(b.locked)>0)return 'Moeda com quantidade bloqueada em ordem ou operação.';
  return null;
}
async function discover({accountInfo,prices,post,protectedAssets=new Set()}){
  const balances=balancesMap(accountInfo);let dust=new Map(),notice=null;
  try{dust=dustMap(await post(DUST_LIST,paramsForDust()));}catch(e){notice='Consulta de poeira indisponível nesta API. O Convert será consultado onde houver cotação de mercado verificável. '+publicReason(e);}
  const candidates=[],unavailable=[],fallback=[];let allSmall=0;
  for(const b of balances.values()){
    const price=priceFor(b.asset,prices),d=dust.get(b.asset),value=price===null?null:Number(b.free)*price;
    if(value!==null&&value>=LIMIT)continue;
    if(d&&positive(d.toTargetAssetAmount)&&Number(d.toTargetAssetAmount)>=LIMIT)continue;
    if(value!==null||d)allSmall++;
    const blocked=blockedBalance(b,protectedAssets);
    if(blocked){unavailable.push({...b,estimatedUSD:value,reason:blocked});continue;}
    const eligible=dustCandidate(b,d,price);
    if(eligible){candidates.push(eligible);continue;}
    if(price===null){unavailable.push({...b,estimatedUSD:null,reason:'Sem cotação verificável em USDT ou sem suporte ao método de poeira.'});continue;}
    if(fallback.length>=6){unavailable.push({...b,estimatedUSD:value,reason:'Limite de consultas Convert por busca. Selecione um saldo elegível da lista.'});continue;}
    fallback.push({b,price,value});
  }
  await Promise.all(fallback.map(async({b,price,value})=>{
    try{
      const q=await post(QUOTE,paramsForQuote(b)),c=convertCandidate(b,q,price);
      if(c)candidates.push(c);
      else unavailable.push({...b,estimatedUSD:value,reason:'A Binance não retornou uma cotação elegível para esta quantidade.'});
    }catch(e){unavailable.push({...b,estimatedUSD:value,reason:'Não elegível no Convert para este saldo. '+publicReason(e)});}
  }));
  candidates.sort((a,b)=>b.toAmount-a.toAmount);
  return {candidates,unavailable,notice,allSmall,limitUSD:LIMIT,wallet:'SPOT',brlRate:(Number(prices?.USDTBRL)>0&&Number.isFinite(Number(prices.USDTBRL)))?Number(prices.USDTBRL):null};
}
function validateSelection(items,assets){
  if(!Array.isArray(assets)||assets.length<1||assets.length>MAX_SELECTION||new Set(assets).size!==assets.length||!assets.every(validAsset))throw error('Selecione entre 1 e '+MAX_SELECTION+' ativos elegíveis.');
  const selected=assets.map(a=>items.find(x=>x.asset===a));
  if(selected.some(x=>!x))throw error('A seleção inclui ativo não autorizado na prévia.');
  return selected;
}
function verifyFresh(old,b,c){
  if(!b||!c||!amountSame(old.free,b.free)||!amountSame(old.free,c.free)||old.method!==c.method)throw error('Saldo ou método de conversão mudou. Gere nova prévia.',409);
  // Up to 2% adverse change is explicitly disclosed at confirmation.
  if(c.toAmount<old.toAmount*.98)throw error('Cotação piorou mais de 2%. Gere nova prévia.',409);
}
function confirmedDust(response,item){
  if(!Array.isArray(response?.transferResult)||response.transferResult.length!==1)return null;
  const row=response.transferResult[0];
  if(!row||row.fromAsset!==item.asset||!amountSame(row.amount,item.free)||!positive(row.transferedAmount)||row.tranId===null||row.tranId===undefined)return null;
  return {asset:item.asset,status:'SUCCESS',method:'DUST',fromAmount:row.amount,toAmount:Number(row.transferedAmount),fee:decimal(row.serviceChargeAmount)!==null?Number(row.serviceChargeAmount):null,orderId:String(row.tranId)};
}
function convertStatus(response,item,q){
  if(response?.orderStatus==='FAIL')return {asset:item.asset,status:'REJECTED',reason:'A Binance informou falha na conversão.'};
  if(response?.orderStatus==='SUCCESS'&&response.fromAsset===item.asset&&response.toAsset==='USDT'&&amountSame(response.fromAmount,item.free)&&positive(response.toAmount))
    return {asset:item.asset,status:'SUCCESS',method:'CONVERT',fromAmount:response.fromAmount,toAmount:Number(response.toAmount),orderId:String(response.orderId??q.quoteId)};
  return null;
}
function definitivelyRejected(e){
  const code=Number(e?.binanceCode??e?.code),status=Number(e?.statusCode);
  return status>=400&&status<500&&code<0&&![-1000,-1001,-1006,-1007].includes(code);
}
async function executeDustBatch({items,accountInfo,prices,protectedAssets,post,clientId,beforeSend=async()=>{}}){
  const result={converted:[],skipped:[],pending:[]},balances=balancesMap(accountInfo),data=dustMap(await post(DUST_LIST,paramsForDust())),eligible=[];
  for(const old of items){
    try{
      const b=balances.get(old.asset);
      if(!b||blockedBalance(b,protectedAssets)||!amountSame(b.free,old.free)||old.method!=='DUST')throw error('Saldo ou proteção mudou. Gere nova prévia.',409);
      verifyFresh(old,b,dustCandidate(b,data.get(old.asset),priceFor(old.asset,prices)));
      eligible.push(old);
    }catch(e){result.skipped.push({asset:old.asset,reason:e.message});}
  }
  if(!eligible.length)return result;
  await beforeSend({assets:eligible.map(x=>x.asset),method:'DUST',clientId});
  let response;
  try{
    // The wallet permits one dust conversion per hour. Send approved assets in a single
    // comma-delimited asset parameter (the API schema declares this parameter as a string).
    response=await post(DUST_CONVERT,{...paramsForDust(),asset:eligible.map(x=>x.asset).join(','),clientId});
  }catch(e){
    const rejected=definitivelyRejected(e);
    for(const old of eligible)result[rejected?'skipped':'pending'].push({asset:old.asset,status:rejected?'REJECTED':'UNKNOWN',reason:publicReason(e)+(rejected?'':' Confira o histórico antes de repetir.')});
    return result;
  }
  const rows=response?.transferResult,allowed=new Set(eligible.map(x=>x.asset));
  if(!Array.isArray(rows)||rows.some(r=>!r||!allowed.has(r.fromAsset))||new Set(rows.map(r=>r.fromAsset)).size!==rows.length){
    for(const old of eligible)result.pending.push({asset:old.asset,status:'UNKNOWN',reason:'Retorno de conversão inesperado. Confira o histórico antes de repetir.'});
    return result;
  }
  for(const old of eligible){
    const row=rows.find(x=>x.fromAsset===old.asset),confirmed=confirmedDust({transferResult:row?[row]:[]},old);
    if(confirmed)result.converted.push(confirmed);
    else result.pending.push({asset:old.asset,status:'UNKNOWN',reason:'A Binance não confirmou todos os dados. Confira o histórico antes de repetir.'});
  }
  return result;
}
async function executeOne({old,accountInfo,prices,protectedAssets,post,get,clientId,beforeSend=async()=>{}}){
  const b=balancesMap(accountInfo).get(old.asset),price=priceFor(old.asset,prices);
  if(!b||blockedBalance(b,protectedAssets)||!amountSame(b.free,old.free))throw error('Saldo ou proteção mudou. Gere nova prévia.',409);
  if(old.method!=='CONVERT')throw error('Método não autorizado.');
  const q=await post(QUOTE,paramsForQuote(b)),c=convertCandidate(b,q,price);verifyFresh(old,b,c);
  if(Number.isFinite(Number(q.validTimestamp))&&Number(q.validTimestamp)<=Date.now())throw error('Cotação expirou.');
  await beforeSend({asset:old.asset,method:'CONVERT',quoteId:String(q.quoteId)});
  try{
    const a=await post(ACCEPT,{quoteId:String(q.quoteId)});
    if(a?.orderStatus==='FAIL')return {asset:old.asset,status:'REJECTED',reason:'A Binance informou falha na conversão.'};
  }catch(e){
    // Authentication/timestamp rejection happens before the conversion is accepted.
    // Do not mark a definite rejection as pending or retry a mutating call.
    if([-1022,-1021,-2014,-2015].includes(Number(e?.binanceCode??e?.code))&&definitivelyRejected(e))
      return {asset:old.asset,status:'REJECTED',reason:publicReason(e)};
    /* Reconcile by quote ID if acceptance response was ambiguous. */
  }
  try{
    const status=await get(STATUS,{quoteId:String(q.quoteId)});
    return convertStatus(status,old,q)||{asset:old.asset,status:'UNKNOWN',reason:'Conversão em processamento ou sem confirmação. Confira o histórico.',quoteId:String(q.quoteId)};
  }catch(_){return {asset:old.asset,status:'UNKNOWN',reason:'Não foi possível confirmar a conversão. Confira o histórico.',quoteId:String(q.quoteId)};}
}
function requestId(){return crypto.randomUUID().replace(/-/g,'');}
module.exports={LIMIT,MAX_SELECTION,DUST_LIST,DUST_CONVERT,QUOTE,ACCEPT,STATUS,validAsset,decimal,amountSame,priceFor,balancesMap,dustCandidate,convertCandidate,discover,validateSelection,executeDustBatch,executeOne,requestId,error,publicReason};
