'use strict';
const {validExchange,validSymbol,safe}=require('./spotMarketData');
const {signal}=require('./marketBuyRadar');
const HOURS=[48,72,168],TTL=120000,MAX_SYMBOLS=31;
const HOUR=3600,positive=v=>v!==null&&v!==''&&Number.isFinite(Number(v))&&Number(v)>0;
// Other exchanges: hourly bars cover the rolling window including the first
// partial hour. Do not claim a full window from short or gapped histories.
function hourlyLows(bars,at){
 const end=Math.floor(at/1000/HOUR)*HOUR,byTime=new Map(bars.map(b=>[b.time,b])),levels={};
 for(const hours of HOURS){
   const start=Math.floor((at/1000-hours*HOUR)/HOUR)*HOUR,window=[];
   for(let t=start;t<=end;t+=HOUR)window.push(byTime.get(t));
   if(window.some(b=>!b||!positive(b.low)))continue;
   levels[hours]={low:String(window.reduce((a,b)=>Number(a.low)<=Number(b.low)?a:b).low),updatedAt:at,source:'hourly'};
 }
 return levels;
}
function createLowWindows(data,{now=()=>Date.now()}={}){
 const cache=new Map(),pending=new Map();
 function set(k,v){if(cache.size>=1000&&!cache.has(k))cache.delete(cache.keys().next().value);cache.set(k,v);}
 return async function scan(ex,ids){
   if(!validExchange(ex)||!Array.isArray(ids)||!ids.length||ids.length>MAX_SYMBOLS||ids.some(id=>!validSymbol(id))||new Set(ids).size!==ids.length)throw safe('Informe até 31 pares Spot distintos.');
   const available=new Set((await data.catalog(ex)).map(p=>p.id));
   if(ids.some(id=>!available.has(id)))throw safe('Um dos pares não está disponível no mercado Spot.',404);
   const key=id=>ex+':'+id;
   const missing=ids.filter(id=>(cache.get(key(id))?.until||0)<=now()&&!pending.has(key(id)));
   if(missing.length){
     // Bound total active symbols so repeated clients cannot create an unbounded scan.
     if(pending.size+missing.length>62)throw safe('Consulta das mínimas ocupada. Tente novamente.',429);
     const work=(async()=>{
       const result=new Map(missing.map(id=>[id,{}]));
       if(ex==='binance'){
         const parts=await Promise.allSettled(HOURS.map(h=>data.rollingLows(missing,h)));
         for(let i=0;i<HOURS.length;i++)if(parts[i].status==='fulfilled'){
           for(const [id,level] of parts[i].value)if(result.has(id))result.get(id)[HOURS[i]]=level;
         }
       }else{
         for(let i=0;i<missing.length;i+=5)await Promise.allSettled(missing.slice(i,i+5).map(async id=>{
           const bars=await data.candles(ex,id,'1h'),at=now();result.set(id,hourlyLows(bars,at));
         }));
       }
       for(const [id,levels] of result)set(key(id),{levels,until:now()+(Object.keys(levels).length===HOURS.length?TTL:30000)});
     })().finally(()=>missing.forEach(id=>pending.delete(key(id))));
     for(const id of missing)pending.set(key(id),work);
   }
   await Promise.allSettled([...new Set(ids.map(id=>pending.get(key(id))).filter(Boolean))]);
   return {rows:ids.map(symbol=>({symbol,levels:cache.get(key(symbol))?.levels||{}})),updatedAt:now()};
 };
}
// Technical context for actual near-low matches, regardless of their volume
// rank. Separate from price queries so a slow indicator never delays minima.
function createNearLowSignals(data,{now=()=>Date.now()}={}){
 const cache=new Map(),pending=new Map();
 return async function scan(ex,ids){
   if(!validExchange(ex)||!Array.isArray(ids)||!ids.length||ids.length>30||ids.some(id=>!validSymbol(id))||new Set(ids).size!==ids.length)throw safe('Informe até 30 pares Spot distintos.');
   const pairs=new Map((await data.catalog(ex)).filter(p=>p.quote==='USDT').map(p=>[p.id,p]));
   if(ids.some(id=>!pairs.has(id)))throw safe('Par USDT indisponível.',404);
   const key=id=>ex+':'+id,missing=ids.filter(id=>(cache.get(key(id))?.until||0)<=now()&&!pending.has(key(id)));
   if(missing.length){
     if(pending.size+missing.length>60)throw safe('Análise técnica ocupada. Tente novamente.',429);
     const work=(async()=>{
       for(let i=0;i<missing.length;i+=5)await Promise.allSettled(missing.slice(i,i+5).map(async id=>{
         let metric=null;
         try{metric=signal(pairs.get(id),await data.candles(ex,id,'15m'),now());}catch(_){}
         if(cache.size>=1000&&!cache.has(key(id)))cache.delete(cache.keys().next().value);
         cache.set(key(id),{metric,until:metric?Math.min(metric.expiresAt,now()+TTL):now()+30000});
       }));
     })().finally(()=>missing.forEach(id=>pending.delete(key(id))));
     for(const id of missing)pending.set(key(id),work);
   }
   await Promise.allSettled([...new Set(ids.map(id=>pending.get(key(id))).filter(Boolean))]);
   return {rows:ids.map(id=>cache.get(key(id))?.metric).filter(m=>m&&m.expiresAt>now()),updatedAt:now()};
 };
}
module.exports={HOURS,hourlyLows,createLowWindows,createNearLowSignals};
