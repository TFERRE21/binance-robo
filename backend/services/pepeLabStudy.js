'use strict';
const {createMarketData}=require('./spotMarketData'),rules=require('./pepeLabRules'),adaptive=require('./pepeAdaptive'),range=require('./pepeRange');
const market=createMarketData();let cache,pending,fastCache,fastPending;
async function fast(){
 const now=Date.now();if(fastCache&&now-fastCache.readAt<10000)return fastCache.data;if(fastPending)return fastPending;
 fastPending=(async()=>{
  const parts=await Promise.allSettled(adaptive.PAIRS.map(async symbol=>{
   const [rows,t]=await Promise.all([market.binanceHistory(symbol,'1m',7),market.ticker('binance',symbol,{fresh:true})]);
   return [symbol,{rows,price:Number(t.last)}];
  }));
  const time=Date.now(),features={};for(const v of parts)if(v.status==='fulfilled'){const [k,x]=v.value;features[k]=adaptive.features(x.rows,time,60,x.price);}
  const data=adaptive.signal(features,time,60);fastCache={data,readAt:time};return data;
 })().finally(()=>{fastPending=null;});return fastPending;
}
async function slow(){
 const now=Date.now();if(cache&&now-cache.readAt<45000)return cache.data;if(pending)return pending;
 pending=(async()=>{const rows=await market.binanceHistory(rules.SYMBOL,'5m',rules.WARMUP);const data=rules.study(rows,Date.now());cache={readAt:Date.now(),data};return data;})().finally(()=>{pending=null;});return pending;
}
async function latest({adaptive:withMarket=false,rangeInterval=null}={}){
 const [a,m,r]=await Promise.all([slow(),withMarket?fast():null,rangeInterval?range.history(market,rangeInterval,range.COUNT).then(rows=>range.snapshot(rows,rangeInterval,Date.now())).catch(()=>null):null]);return {...a,...(withMarket?{market:m}:{}),...(rangeInterval?{range:r}:{})};
}
module.exports={market,latest,fast};
