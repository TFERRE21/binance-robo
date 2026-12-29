'use strict';
// Global market capitalization and names, independent of exchange trading
// volume. Do not infer identities for ambiguous ticker symbols.
const {getNewsAsset}=require('./newsAssetSentiment');
const SOURCE='CoinGecko';
const BASE='https://api.coingecko.com/api/v3';
const NAMES_TTL=12*3600000,CAP_TTL=30*60000,RETRY=120000,MAX_STALE=24*3600000;
const KNOWN={BTC:'bitcoin',ETH:'ethereum',BNB:'binancecoin',SOL:'solana',XRP:'ripple',DOGE:'dogecoin',ADA:'cardano',TRX:'tron',LINK:'chainlink',AVAX:'avalanche-2',DOT:'polkadot',LTC:'litecoin',BCH:'bitcoin-cash',XLM:'stellar',XMR:'monero',SHIB:'shiba-inu',PEPE:'pepe',SUI:'sui',TON:'the-open-network',HBAR:'hedera-hashgraph',USDT:'tether',USDC:'usd-coin',DAI:'dai',UNI:'uniswap',NEAR:'near',APT:'aptos',ARB:'arbitrum',OP:'optimism',AAVE:'aave',ATOM:'cosmos',FIL:'filecoin',ICP:'internet-computer',ETC:'ethereum-classic',ALGO:'algorand',HYPE:'hyperliquid',ONDO:'ondo-finance',ENA:'ethena',BONK:'bonk',WIF:'dogwifcoin',FLOKI:'floki',POL:'polygon-ecosystem-token',RENDER:'render-token',TAO:'bittensor',ZEC:'zcash',DASH:'dash',KAS:'kaspa',PAXG:'pax-gold',XAUT:'tether-gold',VET:'vechain',QNT:'quant-network',JUP:'jupiter-exchange-solana',SEI:'sei-network',STX:'blockstack',GRT:'the-graph',XTZ:'tezos',INJ:'injective-protocol',WLFI:'world-liberty-financial'};
const safeSymbol=x=>typeof x==='string'&&/^[\p{L}\p{N}]{1,30}$/u.test(x);
const idOk=x=>typeof x==='string'&&/^[a-zA-Z0-9_.-]{1,130}$/.test(x);
const finitePositive=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))&&Number(v)>0;
function scrubName(v){return typeof v==='string'&&v.trim()?v.trim().slice(0,120):null;}
function indexList(rows){
  if(!Array.isArray(rows)||!rows.length)throw Error('Lista de ativos indisponível.');
  const bySymbol=new Map(),byId=new Map();
  for(const row of rows){if(!idOk(row?.id)||!safeSymbol(row?.symbol)||!scrubName(row.name))continue;const symbol=row.symbol.toUpperCase(),v={id:row.id,symbol,name:scrubName(row.name)};
    if(byId.has(v.id))continue;byId.set(v.id,v);if(!bySymbol.has(symbol))bySymbol.set(symbol,[]);bySymbol.get(symbol).push(v);}
  if(!byId.size)throw Error('Lista de ativos inválida.');return {bySymbol,byId};
}
function indexCaps(rows){
  if(!Array.isArray(rows)||!rows.length)throw Error('Ranking indisponível.');
  const byId=new Map();
  for(const x of rows){if(!idOk(x?.id)||!safeSymbol(x?.symbol))continue;byId.set(x.id,{id:x.id,symbol:x.symbol.toUpperCase(),name:scrubName(x.name),
    marketCap:finitePositive(x.market_cap)?Number(x.market_cap):null,rank:Number.isSafeInteger(x.market_cap_rank)&&x.market_cap_rank>0?x.market_cap_rank:null});}
  if(!byId.size)throw Error('Ranking inválido.');return byId;
}
function resolveAsset(symbol,names,caps){
  if(!safeSymbol(symbol))return null;symbol=symbol.toUpperCase();
  // Explicit, well-known identities or a unique match in the full active listing.
  // Never pick the highest-cap token just because it shares an ambiguous ticker.
  const list=names?.bySymbol.get(symbol)||[],known=KNOWN[symbol];
  const identity=known?(names?.byId.get(known)||caps?.get(known)):list.length===1?list[0]:null;
  const safeIdentity=identity?.symbol===symbol?identity:null;
  const cap=safeIdentity?caps?.get(safeIdentity.id):null;
  const fallback=getNewsAsset(symbol);
  return {symbol,name:safeIdentity?.name||fallback?.name||null,marketCap:cap?.symbol===symbol?cap.marketCap:null,rank:cap?.symbol===symbol&&cap.marketCap!==null?cap.rank:null};
}
function createMarketAssetInfo({fetcher=fetch,now=()=>Date.now(),apiKey=process.env.COINGECKO_DEMO_API_KEY||''}={}){
  let names=null,namesAt=0,namesRetry=0,namesPending=null;
  let caps=null,capsAt=0,capsRetry=0,capsPending=null,partial=false;
  async function request(path,args={}){
    const query=new URLSearchParams(args),headers={Accept:'application/json','User-Agent':'CriptoPro/1.0'};
    if(apiKey)headers['x-cg-demo-api-key']=apiKey;
    const r=await fetcher(BASE+path+(query.size?'?'+query:''),{headers,redirect:'error',signal:AbortSignal.timeout(6500)});
    if(!r.ok)throw Error('CoinGecko indisponível');return r.json();
  }
  async function refreshNames(){
    if(names&&now()-namesAt<NAMES_TTL||now()<namesRetry)return;
    if(namesPending)return namesPending;
    namesPending=(async()=>{try{names=indexList(await request('/coins/list',{include_platform:'false'}));namesAt=now();namesRetry=0;}catch(_){namesRetry=now()+RETRY;}})().finally(()=>namesPending=null);
    return namesPending;
  }
  async function refreshCaps(){
    if(caps&&now()-capsAt<CAP_TTL||now()<capsRetry)return;
    if(capsPending)return capsPending;
    const get=page=>request('/coins/markets',{vs_currency:'usd',order:'market_cap_desc',per_page:'250',page:String(page),sparkline:'false'});
    capsPending=(async()=>{
      try{
        // Fetch first page before additional pages to avoid repeated calls when rate-limited.
        const first=await get(1);const checked=indexCaps(first);
        const others=await Promise.allSettled([2,3,4].map(get));let next=new Map(checked),missing=0;
        for(const part of others){try{if(part.status!=='fulfilled')throw Error();for(const [id,x] of indexCaps(part.value))next.set(id,x);}catch(_){missing++;}}
        caps=next;capsAt=now();partial=missing>0;capsRetry=0;
      }catch(_){capsRetry=now()+RETRY;}
    })().finally(()=>capsPending=null);
    return capsPending;
  }
  async function getAssets(pairs){
    await Promise.all([refreshNames(),refreshCaps()]);
    const validCaps=caps&&now()-capsAt<=MAX_STALE?caps:null;
    const symbols=[...new Set(pairs.map(p=>p.base).filter(safeSymbol))];
    return {source:SOURCE,updatedAt:validCaps?capsAt:null,status:!validCaps?'unavailable':now()-capsAt>=CAP_TTL?'stale':partial?'partial':'ok',
      assets:symbols.map(s=>resolveAsset(s,names,validCaps)).filter(Boolean)};
  }
  return {getAssets};
}
const sharedMarketAssetInfo=createMarketAssetInfo();
module.exports={createMarketAssetInfo,sharedMarketAssetInfo,indexList,indexCaps,resolveAsset};
