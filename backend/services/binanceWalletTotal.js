'use strict';
// Read-only official wallet valuations. Never add accountInfo balances (including
// LDUSDT) to these totals: Binance has already assigned assets to wallets.
const crypto=require('node:crypto');
const {signedGet}=require('./binanceSignedRequest');
const {decrypt}=require('./cryptoService');
const PATH='/sapi/v1/asset/wallet/balance';
function parseWallets(rows){
 if(!Array.isArray(rows)||!rows.length)throw Error('Carteiras Binance indisponíveis.');
 const names=new Set();
 const wallets=rows.map(r=>{
  const name=typeof r?.walletName==='string'?r.walletName.trim():'';
  const amount=r?.balance;
  if(!name||names.has(name.toLowerCase())||!['string','number'].includes(typeof amount)||String(amount).trim()===''||!Number.isFinite(Number(amount)))throw Error('Saldo de carteira Binance inválido.');
  names.add(name.toLowerCase());
  return {name,balanceUsdt:Number(amount)};
 });
 if(!names.has('spot'))throw Error('Carteira Spot não retornada pela Binance.');
 const totalUsdt=wallets.reduce((sum,w)=>sum+w.balanceUsdt,0);
 if(!Number.isFinite(totalUsdt))throw Error('Patrimônio Binance inválido.');
 return {totalUsdt,wallets};
}
function createWalletReader({get=signedGet,decode=decrypt,now=Date.now,ttl=45000}={}){
 const entries=new Map();
 return async function read(account){
  // Credentials are part of the cache identity; reconnecting never reuses an old account.
  const key=crypto.createHash('sha256').update(JSON.stringify([account.user_id,account.id,account.api_key_encrypted,account.api_secret_encrypted])).digest('hex');
  const t=now(),hit=entries.get(key);
  if(hit&&t-hit.at<ttl)return hit.promise;
  for(const [k,v] of entries)if(t-v.at>=ttl)entries.delete(k);
  if(entries.size>=512)entries.delete(entries.keys().next().value);
  const promise=Promise.resolve().then(async()=>({...parseWallets(await get(PATH,decode(account.api_key_encrypted),decode(account.api_secret_encrypted),{quoteAsset:'USDT'})),observedAt:new Date(now()).toISOString()}));
  entries.set(key,{at:t,promise});
  promise.catch(()=>{if(entries.get(key)?.promise===promise)entries.delete(key);});
  return promise;
 };
}
const readWalletTotal=createWalletReader();
module.exports={parseWallets,createWalletReader,readWalletTotal};
