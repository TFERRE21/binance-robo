'use strict';
const {createMarketData}=require('./spotMarketData'),rules=require('./pepeLabRules'),adaptive=require('./pepeAdaptive'),range=require('./pepeRange');
const market=createMarketData(),cache=new Map(),pending=new Map();
async function cached(key,ttl,load){
 const now=Date.now(),old=cache.get(key);if(old&&now-old.readAt<ttl)return old.data;if(pending.has(key))return pending.get(key);
 const task=Promise.resolve().then(load).then(data=>{if(cache.size>=256)cache.delete(cache.keys().next().value);cache.set(key,{data,readAt:Date.now()});return data;}).finally(()=>pending.delete(key));
 pending.set(key,task);return task;
}
async function fast(symbol=rules.SYMBOL){
 const parts=await Promise.allSettled(adaptive.pairsFor(symbol).map(async k=>{
  const x=await cached('fast:'+k,10000,async()=>{const [rows,t]=await Promise.all([market.binanceHistory(k,'1m',7),market.ticker('binance',k,{fresh:true})]);return {rows,price:Number(t.last)};});
  return [k,x];
 }));
 const time=Date.now(),features={};for(const v of parts)if(v.status==='fulfilled'){const [k,x]=v.value;features[k]=adaptive.features(x.rows,time,60,x.price);}
 return adaptive.signal(features,time,60,symbol);
}
async function slow(symbol){return cached('slow:'+symbol,45000,async()=>rules.study(await market.binanceHistory(symbol,'5m',rules.WARMUP),Date.now()));}
async function latest({symbol=rules.SYMBOL,adaptive:withMarket=false,rangeInterval=null}={}){
 const [a,m,r]=await Promise.all([slow(symbol),withMarket?fast(symbol):null,rangeInterval?cached('range:'+symbol+':'+rangeInterval,10000,()=>range.history(market,rangeInterval,range.COUNT,symbol).then(rows=>range.snapshot(rows,rangeInterval,Date.now()))).catch(()=>null):null]);return {...a,...(withMarket?{market:m}:{}),...(rangeInterval?{range:r}:{})};
}
module.exports={market,latest,fast};
