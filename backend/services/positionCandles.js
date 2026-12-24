"use strict";

const INTERVALS=new Set(["1m","3m","5m","15m","30m","1h","4h","1d"]);
const CACHE_MS=4000,ERROR_MS=10000,MAX_CACHE=128;
function validateCandleQuery(symbol,interval){
  if(typeof symbol!=="string"||typeof interval!=="string")return null;
  const pair=symbol.toUpperCase();
  return /^[A-Z0-9]{2,20}USDT$/.test(pair)&&INTERVALS.has(interval)?{symbol:pair,interval}:null;
}
function finite(value){return (typeof value==="number"||typeof value==="string"&&value.trim())&&Number.isFinite(Number(value));}
function normalizeCandles(data){
  if(!Array.isArray(data))return [];
  const rows=new Map();
  for(const r of data){
    if(!Array.isArray(r)||r.length<6||!r.slice(0,6).every(finite))continue;
    const [time,open,high,low,close,volume]=r.slice(0,6).map(Number);
    if(!Number.isSafeInteger(time)||time<=0||Math.min(open,high,low,close)<=0||high<Math.max(open,close,low)||low>Math.min(open,close)||volume<0)continue;
    rows.set(time,[time,String(r[1]),String(r[2]),String(r[3]),String(r[4]),String(r[5])]);
  }
  return [...rows.values()].sort((a,b)=>a[0]-b[0]).slice(-300);
}
function createPositionCandlesService({fetcher=fetch,now=Date.now}={}){
  const cache=new Map(),pending=new Map();
  let blockedUntil=0;
  async function get(symbol,interval){
    const key=symbol+"|"+interval;
    if(cache.get(key)?.expires>now())return cache.get(key).value;
    if(pending.has(key))return pending.get(key);
    const task=(async()=>{
      let value=null;
      try{
        if(now()>=blockedUntil){
          const url=new URL("https://api.binance.com/api/v3/klines");
          url.search=new URLSearchParams({symbol,interval,limit:"300"});
          const response=await fetcher(url.toString(),{signal:AbortSignal.timeout(6000),headers:{Accept:"application/json"}});
          if(response.status===429||response.status===418){
            const retry=response.headers?.get?.("Retry-After");
            const seconds=Number(retry),date=Date.parse(retry);
            const delay=seconds>0?seconds*1000:Number.isFinite(date)&&date>now()?date-now():30000;
            blockedUntil=Math.max(blockedUntil,now()+delay);
          }else if(response.ok){
            const rows=normalizeCandles(await response.json());
            if(rows.length)value={symbol,interval,rows,updatedAt:now()};
          }
        }
      }catch{}
      cache.delete(key);cache.set(key,{value,expires:now()+(value?CACHE_MS:ERROR_MS)});
      while(cache.size>MAX_CACHE)cache.delete(cache.keys().next().value);
      return value;
    })();
    pending.set(key,task);
    try{return await task;}finally{pending.delete(key);}
  }
  return {get};
}
module.exports={validateCandleQuery,normalizeCandles,createPositionCandlesService};
