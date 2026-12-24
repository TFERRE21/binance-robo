"use strict";

// Public Spot ticker data only. No account information or credentials.
const MAX_SYMBOLS=10, FRESH_MS=4000, FAILED_MS=10000, CACHE_MAX=512;
function parseMarketSymbols(input){
  if(typeof input!=="string"||input.length>250)return null;
  const items=input.split(",").map(v=>v.trim().toUpperCase());
  if(!items.length||items.length>MAX_SYMBOLS||items.some(s=>! /^[A-Z0-9]{4,24}$/.test(s)))return null;
  return [...new Set(items)];
}
function finiteNumber(value){
  if(typeof value!=="number"&&(typeof value!=="string"||!value.trim()))return null;
  const n=Number(value);
  return Number.isFinite(n)?n:null;
}
function normalizeTicker(row,symbol,observedAt=Date.now()){
  if(!row||row.symbol!==symbol)return null;
  const priceChangePercent=finiteNumber(row.priceChangePercent);
  const priceChange=finiteNumber(row.priceChange);
  const lastPrice=finiteNumber(row.lastPrice);
  if(priceChangePercent===null||priceChange===null||lastPrice===null||lastPrice<=0)return null;
  const closeTime=finiteNumber(row.closeTime);
  return {symbol,status:"available",priceChangePercent,priceChange,lastPrice,observedAt,closeTime:closeTime!==null&&closeTime>0?closeTime:null};
}
function tickerUrl(symbols){
  const url=new URL("https://api.binance.com/api/v3/ticker/24hr");
  url.searchParams.set("symbols",JSON.stringify(symbols));
  return url.toString();
}
function createPositionMarketService({fetcher=fetch,now=Date.now}={}){
  const cache=new Map(),inFlight=new Map();
  let blockedUntil=0;
  const unavailable=symbol=>({symbol,status:"unavailable",priceChangePercent:null,priceChange:null,lastPrice:null,observedAt:null,closeTime:null});
  function save(symbol,result){
    cache.delete(symbol);
    cache.set(symbol,{result,expires:now()+(result.status==="available"?FRESH_MS:FAILED_MS)});
    while(cache.size>CACHE_MAX)cache.delete(cache.keys().next().value);
    return result;
  }
  async function request(symbols){
    if(now()<blockedUntil)return symbols.map(unavailable);
    try{
      const response=await fetcher(tickerUrl(symbols),{signal:AbortSignal.timeout(6000),headers:{Accept:"application/json"}});
      if(response.status===429||response.status===418){
        const retry=response.headers?.get?.("Retry-After");
        const seconds=finiteNumber(retry),date=typeof retry==="string"?Date.parse(retry):NaN;
        const delay=seconds!==null&&seconds>0?seconds*1000:Number.isFinite(date)&&date>now()?date-now():30000;
        blockedUntil=Math.max(blockedUntil,now()+delay);
        return symbols.map(unavailable);
      }
      if(!response.ok){
        // One delisted/invalid pair should not hide other valid positions.
        // Only isolate an explicit invalid-symbol error; never retry a rate
        // limit, transport error, or an unrelated server failure.
        if(response.status===400&&symbols.length>1){
          const body=await response.json().catch(()=>null);
          if(body?.code===-1121)return (await Promise.all(symbols.map(symbol=>request([symbol])))).flat();
        }
        return symbols.map(unavailable);
      }
      const data=await response.json();
      const rows=Array.isArray(data)?data:[data];
      const observedAt=now();
      return symbols.map(symbol=>normalizeTicker(rows.find(row=>row?.symbol===symbol),symbol,observedAt)||unavailable(symbol));
    }catch{
      return symbols.map(unavailable);
    }
  }
  async function get(symbols){
    const missing=symbols.filter(s=>!inFlight.has(s)&&!(cache.get(s)?.expires>now()));
    if(missing.length){
      // Concurrent users requesting the same public symbol share its request.
      const pending=request(missing);
      for(const symbol of missing){
        const promise=pending.then(rows=>save(symbol,rows.find(row=>row.symbol===symbol)||unavailable(symbol)));
        inFlight.set(symbol,promise);
        promise.finally(()=>{if(inFlight.get(symbol)===promise)inFlight.delete(symbol);});
      }
    }
    return Promise.all(symbols.map(s=>inFlight.get(s)||cache.get(s)?.result||unavailable(s)));
  }
  return {get};
}
module.exports={parseMarketSymbols,normalizeTicker,tickerUrl,createPositionMarketService};
