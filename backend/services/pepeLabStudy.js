'use strict';
const {createMarketData}=require('./spotMarketData'),rules=require('./pepeLabRules');
const market=createMarketData();let cache,pending;
async function latest(){
 const now=Date.now();if(cache&&now-cache.readAt<45000)return cache.data;if(pending)return pending;
 pending=(async()=>{const rows=await market.binanceHistory(rules.SYMBOL,'5m',rules.WARMUP);const data=rules.study(rows,Date.now());cache={readAt:Date.now(),data};return data;})().finally(()=>{pending=null;});return pending;
}
module.exports={market,latest};
