'use strict';
// One shared read-only balance reader for interactive dashboards and scheduled snapshots.
const Binance=require('binance-api-node').default,db=require('./db'),cryptoService=require('./cryptoService'),exchangeAccounts=require('./exchangeAccounts'),exchangeAdapters=require('./exchangeAdapters'),{buildPortfolio}=require('./portfolioInsights'),history=require('./portfolioHistory');
const cache=new Map();
exchangeAccounts.events.on('change',id=>cache.delete(String(id)));
async function rawAccounts(user){
 const native=(await db.query('SELECT id,user_id,name,active,api_key_encrypted,api_secret_encrypted FROM binance_accounts WHERE user_id=$1 ORDER BY id',[user])).rows.map(a=>({...a,exchange:'binance',scope:'Carteiras Binance (total consolidado)'}));
 return [...native,...await exchangeAccounts.portfolioAccounts(user)];
}
async function portfolio(user){
 const key=String(user),now=Date.now(),existing=cache.get(key);
 if(existing&&now-existing.at<45000)return existing.promise;
 for(const [k,v] of cache)if(now-v.at>120000)cache.delete(k);
 if(cache.size>=256)cache.delete(cache.keys().next().value);
 const promise=(async()=>{
  const accounts=await rawAccounts(user);
  const p=await buildPortfolio({accounts,readPrices:()=>Binance().prices(),readExchangePrices:exchangeAdapters.readPrices,readWallet:require("./binanceWalletTotal").readWalletTotal,
   readInfo:a=>a.exchange!=='binance'?exchangeAccounts.read(a):Binance({apiKey:cryptoService.decrypt(a.api_key_encrypted),apiSecret:cryptoService.decrypt(a.api_secret_encrypted),recvWindow:10000}).accountInfo()});
  try{p.history=await history.saveAndRead(user,p,accounts);}catch(_){p.history=null;}
  return p;
 })();
 cache.set(key,{at:now,promise});promise.catch(()=>{if(cache.get(key)?.promise===promise)cache.delete(key);});return promise;
}
module.exports={rawAccounts,portfolio};
