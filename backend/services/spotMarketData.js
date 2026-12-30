// Public Spot market catalog, quotes, candles and depth. No account credentials.
// Existing robot adapters remain unchanged.
'use strict';
const EXCHANGES={binance:'Binance',bybit:'Bybit',okx:'OKX',kucoin:'KuCoin',bitget:'Bitget'};
const HOSTS={binance:'https://api.binance.com',bybit:'https://api.bybit.com',okx:'https://www.okx.com',kucoin:'https://api.kucoin.com',bitget:'https://api.bitget.com'};
const INTERVALS={'1m':60,'3m':180,'5m':300,'15m':900,'30m':1800,'1h':3600,'4h':14400,'1d':86400};
const BINANCE_HISTORY_INTERVALS={...INTERVALS,'2h':7200,'6h':21600,'8h':28800,'12h':43200};
const LIMIT=180;
const safe=(message,status=400)=>Object.assign(new Error(message),{safe:true,status});
const number=x=>x===null||x===''||x===undefined?NaN:Number(x);
const positive=x=>Number.isFinite(number(x))&&number(x)>0;
const nonnegative=x=>Number.isFinite(number(x))&&number(x)>=0;
const validExchange=x=>typeof x==='string'&&Object.hasOwn(EXCHANGES,x);
const validSymbol=x=>typeof x==='string'&&/^[\p{L}\p{N}][\p{L}\p{N}._-]{0,59}$/u.test(x);
const asset=x=>typeof x==='string'&&/^[\p{L}\p{N}]{1,30}$/u.test(x);
const query=(path,args)=>path+(Object.keys(args||{}).length?'?'+new URLSearchParams(args):'');
const filter=(x,t)=>(x.filters||[]).find(f=>f.filterType===t)||{};
function precision(p){const n=number(p);return Number.isInteger(n)&&n>=0&&n<=18?(n===0?'1':'0.'+'0'.repeat(n-1)+'1'):null;}
function rows(x){if(!Array.isArray(x))throw safe('Resposta de mercado incompleta.',502);return x;}
function field(x){return x===undefined||x===null||x===''?null:String(x);}
function normalizeMarkets(ex,data){
  let all;
  if(ex==='binance')all=rows(data.symbols).filter(x=>x.status==='TRADING'&&x.isSpotTradingAllowed===true).map(x=>{
    const l=filter(x,'LOT_SIZE'),p=filter(x,'PRICE_FILTER'),m=filter(x,'MARKET_LOT_SIZE'),not=filter(x,'NOTIONAL'),min=filter(x,'MIN_NOTIONAL');
    return {id:x.symbol,base:x.baseAsset,quote:x.quoteAsset,tick:p.tickSize,step:l.stepSize,quoteStep:precision(x.quoteAssetPrecision??x.quotePrecision),
      minQty:l.minQty,maxQty:l.maxQty,minPrice:p.minPrice,maxPrice:p.maxPrice,marketMinQty:m.minQty,marketMaxQty:m.maxQty,marketStep:m.stepSize,marketSell:x.orderTypes?.includes('MARKET')===true,stopMarket:x.orderTypes?.includes('STOP_LOSS')===true,
      minCost:not.minNotional??min.minNotional,maxCost:not.maxNotional,minMarketCost:not.applyMinToMarket===true?not.minNotional:min.applyToMarket===true?min.minNotional:null,maxMarketCost:not.applyMaxToMarket===true?not.maxNotional:null,
      limit:x.orderTypes?.includes('LIMIT'),market:x.orderTypes?.includes('MARKET')&&x.quoteOrderQtyMarketAllowed===true};
  });
  else if(ex==='bybit')all=rows(data.list).filter(x=>x.status==='Trading').map(x=>({id:x.symbol,base:x.baseCoin,quote:x.quoteCoin,tick:x.priceFilter?.tickSize,step:x.lotSizeFilter?.basePrecision,quoteStep:x.lotSizeFilter?.quotePrecision,minQty:x.lotSizeFilter?.minOrderQty,maxQty:x.lotSizeFilter?.maxLimitOrderQty??x.lotSizeFilter?.maxOrderQty,marketMaxQty:x.lotSizeFilter?.maxMarketOrderQty,minCost:x.lotSizeFilter?.minOrderAmt,maxCost:x.lotSizeFilter?.maxOrderAmt,minMarketCost:x.lotSizeFilter?.minOrderAmt,maxMarketCost:x.lotSizeFilter?.maxMarketOrderAmt??x.lotSizeFilter?.maxOrderAmt,limit:true,market:true}));
  else if(ex==='okx')all=rows(data).filter(x=>x.state==='live'&&x.instType==='SPOT').map(x=>({id:x.instId,base:x.baseCcy,quote:x.quoteCcy,tick:x.tickSz,step:x.lotSz,quoteStep:null,minQty:x.minSz,maxQty:x.maxLmtSz,marketMaxQty:x.maxMktSz,limit:true,market:true}));
  else if(ex==='kucoin')all=rows(data).filter(x=>x.enableTrading===true).map(x=>({id:x.symbol,base:x.baseCurrency,quote:x.quoteCurrency,tick:x.priceIncrement,step:x.baseIncrement,quoteStep:x.quoteIncrement,minQty:x.baseMinSize,maxQty:x.baseMaxSize,marketMaxQty:x.baseMaxSize,minCost:x.minFunds,maxCost:x.quoteMaxSize,minMarketCost:x.minFunds,maxMarketCost:x.quoteMaxSize,limit:true,market:true}));
  else all=rows(data).filter(x=>x.status==='online').map(x=>({id:x.symbol,base:x.baseCoin,quote:x.quoteCoin,tick:precision(x.pricePrecision),step:precision(x.quantityPrecision),quoteStep:precision(x.quotePrecision),minQty:x.minTradeAmount,maxQty:x.maxTradeAmount,minCost:x.quoteCoin==='USDT'?x.minTradeUSDT:null,minMarketCost:x.quoteCoin==='USDT'?x.minTradeUSDT:null,marketMaxQty:x.maxTradeAmount,limit:true,market:true}));
  return [...new Map(all.filter(x=>validSymbol(x.id)&&asset(x.base)&&asset(x.quote)&&x.base!==x.quote&&positive(x.tick)&&positive(x.step)).map(x=>[x.id,{...x,...Object.fromEntries(['tick','step','quoteStep','minQty','maxQty','minPrice','maxPrice','marketMinQty','marketMaxQty','marketStep','minCost','maxCost','minMarketCost','maxMarketCost'].map(k=>[k,field(x[k])])),limit:x.limit===true&&(ex==='binance'||/^[A-Z0-9]+$/.test(x.base)&&/^[A-Z0-9]+$/.test(x.quote)),market:x.market===true&&(ex==='binance'||/^[A-Z0-9]+$/.test(x.base)&&/^[A-Z0-9]+$/.test(x.quote))}])).values()];
}
function normalizeTicker(ex,raw){
  const change=(last,open)=>positive(open)?(number(last)/number(open)-1)*100:null;
  let a;
  if(ex==='binance')a=rows(raw).map(x=>[x.symbol,x.lastPrice,number(x.priceChangePercent),x.highPrice,x.lowPrice,x.quoteVolume]);
  else if(ex==='bybit')a=rows(raw.list).map(x=>[x.symbol,x.lastPrice,number(x.price24hPcnt)*100,x.highPrice24h,x.lowPrice24h,x.turnover24h]);
  else if(ex==='okx')a=rows(raw).map(x=>[x.instId,x.last,change(x.last,x.open24h),x.high24h,x.low24h,x.volCcy24h]);
  else if(ex==='kucoin')a=rows(raw.ticker).map(x=>[x.symbol,x.last,number(x.changeRate)*100,x.high,x.low,x.volValue]);
  else a=rows(raw).map(x=>[x.symbol,x.lastPr,number(x.change24h)*100,x.high24h,x.low24h,x.quoteVolume]);
  return new Map(a.filter(x=>validSymbol(x[0])&&positive(x[1])).map(([id,last,pct,high,low,volume])=>[id,{last:String(last),change:pct!==null&&Number.isFinite(pct)?pct:null,high:positive(high)?String(high):null,low:positive(low)?String(low):null,volume:nonnegative(volume)?String(volume):null}]));
}
function normalizeCandles(ex,raw,limit=LIMIT){
  const a=rows(ex==='bybit'?raw.list:raw);
  const result=new Map();
  for(const x of a){
    if(!Array.isArray(x))continue;
    const [time,open,high,low,close,volume]=ex==='kucoin'?[number(x[0])*1000,x[1],x[3],x[4],x[2],x[5]]:x;
    const t=Math.floor(number(time)/1000);
    if(!Number.isSafeInteger(t)||t<=0||![open,high,low,close].every(positive)||!nonnegative(volume)||number(high)<Math.max(number(open),number(close),number(low))||number(low)>Math.min(number(open),number(close)))continue;
    result.set(t,{time:t,open:String(open),high:String(high),low:String(low),close:String(close),volume:String(volume)});
  }
  const candles=[...result.values()].sort((a,b)=>a.time-b.time).slice(-limit);
  if(!candles.length)throw safe('Candles indisponíveis.',503);
  return candles;
}
function normalizeBook(ex,raw){
  const x=ex==='okx'?raw[0]:raw;
  const side=(a,asc)=>rows(a).filter(x=>Array.isArray(x)&&positive(x[0])&&positive(x[1])).map(x=>[String(x[0]),String(x[1])]).sort((a,b)=>(number(a[0])-number(b[0]))*(asc?1:-1)).slice(0,15);
  return {asks:side(ex==='bybit'?x.a:x.asks,true),bids:side(ex==='bybit'?x.b:x.bids,false)};
}
function normalizeTrades(ex,raw){
  const a=rows(ex==='bybit'?raw.list:raw);
  return a.map(x=>{
    const [price,size,side,time]=ex==='binance'?[x.price,x.qty,x.isBuyerMaker?'SELL':'BUY',x.time]:ex==='bybit'?[x.price,x.size,x.side,x.time]:ex==='okx'?[x.px,x.sz,x.side,x.ts]:ex==='kucoin'?[x.price,x.size,x.side,number(x.time)/1000000]:[x.price,x.size,x.side,x.ts];
    return {price:field(price),size:field(size),side:String(side).toUpperCase(),time:Math.floor(number(time))};
  }).filter(x=>positive(x.price)&&positive(x.size)&&['BUY','SELL'].includes(x.side)&&x.time>0&&Number.isSafeInteger(x.time)).sort((a,b)=>b.time-a.time).slice(0,18);
}
function createMarketData({fetcher=fetch,now=()=>Date.now()}={}){
  const cache=new Map(),pending=new Map(),backoff=new Map();
  async function request(ex,path,args={}){
    if(!validExchange(ex))throw safe('Corretora inválida.');
    if((backoff.get(ex)||0)>now())throw safe('Corretora limitou consultas. Aguarde.',503);
    let r,d;
    try{r=await fetcher(HOSTS[ex]+query(path,args),{headers:{Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(8000)});if(r.status===429||r.status===418){backoff.set(ex,now()+30000);throw Error('rate');}if(!r.ok)throw Error('HTTP');d=await r.json();}catch(_){throw safe('Dados públicos de '+EXCHANGES[ex]+' temporariamente indisponíveis.',503);}
    if(ex==='binance'){if(d?.code<0)throw safe('Dados Binance indisponíveis.',503);return d;}
    if(String(ex==='bybit'?d.retCode:d.code)!==({bybit:'0',okx:'0',kucoin:'200000',bitget:'00000'}[ex]))throw safe('Dados públicos de '+EXCHANGES[ex]+' indisponíveis.',503);
    return ex==='bybit'?d.result:d.data;
  }
  async function cached(key,ttl,fn){
    const old=cache.get(key);if(old&&old.until>now()){if(old.error)throw old.error;return old.value;}
    if(pending.has(key))return pending.get(key);
    if(pending.size>=80)throw safe('Muitas consultas de mercado simultâneas. Aguarde.',429);
    const work=Promise.resolve().then(fn).then(value=>{put(key,{value,until:now()+ttl});return value;},error=>{put(key,{error,until:now()+5000});throw error;}).finally(()=>pending.delete(key));
    pending.set(key,work);return work;
  }
  function put(k,v){if(cache.size>=500&&!cache.has(k))cache.delete(cache.keys().next().value);cache.set(k,v);}
  const paths={binance:['/api/v3/exchangeInfo','/api/v3/ticker/24hr'],bybit:['/v5/market/instruments-info','/v5/market/tickers'],okx:['/api/v5/public/instruments','/api/v5/market/tickers'],kucoin:['/api/v2/symbols','/api/v1/market/allTickers'],bitget:['/api/v2/spot/public/symbols','/api/v2/spot/market/tickers']};
  function params(ex){return ex==='bybit'?{category:'spot'}:ex==='okx'?{instType:'SPOT'}:{};}
  const markets=ex=>cached(ex+':markets',120000,async()=>{const a=normalizeMarkets(ex,await request(ex,paths[ex][0],params(ex)));if(!a.length)throw safe('Catálogo Spot indisponível.',503);return a;});
  const tickers=ex=>cached(ex+':tickers',12000,async()=>normalizeTicker(ex,await request(ex,paths[ex][1],params(ex))));
  async function catalog(ex){const m=await markets(ex);let t;try{t=await tickers(ex);}catch(_){t=new Map();}return m.map(x=>({...x,ticker:t.get(x.id)||null}));}
  async function market(ex,id){if(!validExchange(ex)||!validSymbol(id))throw safe('Corretora ou par inválido.');const x=(await markets(ex)).find(m=>m.id===id);if(!x)throw safe('Par não disponível no mercado Spot.',404);return x;}
  async function ticker(ex,id,{fresh=false}={}){await market(ex,id);
    let t;
    if(fresh){
      const single={binance:['/api/v3/ticker/24hr',{symbol:id}],bybit:['/v5/market/tickers',{category:'spot',symbol:id}],okx:['/api/v5/market/ticker',{instId:id}],kucoin:['/api/v1/market/allTickers',{}],bitget:['/api/v2/spot/market/tickers',{symbol:id}]};
      t=await cached(ex+':fresh:'+id,1000,async()=>{let data=await request(ex,...single[ex]);if(ex==='binance')data=[data];return normalizeTicker(ex,data).get(id)||null;});
    }else t=(await tickers(ex)).get(id);
    if(!t)throw safe('Cotação indisponível.',503);return t;
  }
  // Binance rolling ticker windows: opening boundary is minute-aligned
  // (up to 59,999 ms longer than requested), independent of chart candles.
  async function rollingLows(ids,hours){
    if(!Array.isArray(ids)||!ids.length||ids.length>31||ids.some(id=>!validSymbol(id))||![48,72,168].includes(hours))throw safe('Janela de mínima inválida.');
    const symbols=[...new Set(ids)].sort(),requested=new Set(symbols),windowSize=String(hours/24)+'d';
    const raw=rows(await request('binance','/api/v3/ticker',{symbols:JSON.stringify(symbols),windowSize,type:'MINI'}));
    const out=new Map(),at=now();
    for(const r of raw){
      const open=number(r.openTime),close=number(r.closeTime),span=hours*3600000;
      if(!requested.has(r.symbol)||!positive(r.lowPrice)||!positive(r.lastPrice)||number(r.lowPrice)>number(r.lastPrice)||!Number.isSafeInteger(open)||!Number.isSafeInteger(close)||close-open<span-1000||close-open>span+59999||close<at-300000||close>at+60000)continue;
      out.set(r.symbol,{low:String(r.lowPrice),updatedAt:close,source:'rolling'});
    }
    return out;
  }
  async function candles(ex,id,interval){
    if(!Object.hasOwn(INTERVALS,interval))throw safe('Período inválido.');
    return cached(ex+':c:'+id+':'+interval,4000,async()=>{
      let path,args;
      if(ex==='binance'){path='/api/v3/klines';args={symbol:id,interval,limit:LIMIT};}
      else if(ex==='bybit'){path='/v5/market/kline';args={category:'spot',symbol:id,interval:interval==='1d'?'D':INTERVALS[interval]/60,limit:LIMIT};}
      else if(ex==='okx'){path='/api/v5/market/candles';args={instId:id,bar:({'1h':'1H','4h':'4H','1d':'1Dutc'})[interval]||interval,limit:LIMIT};}
      else if(ex==='kucoin'){path='/api/v1/market/candles';const endAt=Math.floor(now()/1000);args={symbol:id,type:interval==='1d'?'1day':interval.endsWith('h')?interval.replace('h','hour'):interval.replace('m','min'),startAt:endAt-INTERVALS[interval]*(LIMIT+1),endAt};}
      else{path='/api/v2/spot/market/candles';args={symbol:id,granularity:interval==='1d'?'1Dutc':interval.endsWith('m')?interval.replace('m','min'):interval,limit:LIMIT};}
      return normalizeCandles(ex,await request(ex,path,args));
    });
  }
  // Fixed, completed historical window for paper backtests only. No private requests.
  async function binanceHistory(id,interval,count){
    if(!validSymbol(id)||!Object.hasOwn(BINANCE_HISTORY_INTERVALS,interval)||!Number.isInteger(count)||count<2||count>1000)throw safe('Histórico inválido.');
    const step=BINANCE_HISTORY_INTERVALS[interval]*1000,end=Math.floor(now()/step)*step,start=end-count*step;
    return cached('binance:history:'+id+':'+interval+':'+count+':'+end,30000,async()=>{
      const bars=normalizeCandles('binance',await request('binance','/api/v3/klines',{symbol:id,interval,startTime:start,endTime:end-1,limit:count}),count);
      if(bars.length!==count||bars.some((b,i)=>b.time*1000!==start+i*step))throw safe('Histórico incompleto neste período. Escolha um período menor ou outro par.',422);
      return bars;
    });
  }
  // Earliest public candle, used to verify whether a trading pair is newly listed.
  async function firstBinanceCandle(id){
    if(!validSymbol(id))throw safe('Par inválido.');
    return cached('binance:first:'+id,3600000,async()=>{
      const bars=normalizeCandles('binance',await request('binance','/api/v3/klines',{symbol:id,interval:'1m',startTime:0,limit:1}),1);
      return bars[0].time*1000;
    });
  }
  async function book(ex,id){return cached(ex+':b:'+id,3000,async()=>{
    const paths={binance:['/api/v3/depth',{symbol:id,limit:20}],bybit:['/v5/market/orderbook',{category:'spot',symbol:id,limit:20}],okx:['/api/v5/market/books',{instId:id,sz:20}],kucoin:['/api/v1/market/orderbook/level2_20',{symbol:id}],bitget:['/api/v2/spot/market/orderbook',{symbol:id,limit:20}]};
    return normalizeBook(ex,await request(ex,...paths[ex]));
  });}
  async function trades(ex,id){return cached(ex+':tr:'+id,4000,async()=>{
    const paths={binance:['/api/v3/trades',{symbol:id,limit:20}],bybit:['/v5/market/recent-trade',{category:'spot',symbol:id,limit:20}],okx:['/api/v5/market/trades',{instId:id,limit:20}],kucoin:['/api/v1/market/histories',{symbol:id}],bitget:['/api/v2/spot/market/fills',{symbol:id,limit:20}]};
    return normalizeTrades(ex,await request(ex,...paths[ex]));
  });}
  async function snapshot(ex,id,interval){await market(ex,id);if(!Object.hasOwn(INTERVALS,interval))throw safe('Período inválido.');const parts=await Promise.allSettled([ticker(ex,id),candles(ex,id,interval),book(ex,id),trades(ex,id)]);const [t,c,b,tr]=parts.map(x=>x.status==='fulfilled'?x.value:null);if(!t&&!c&&!b&&!tr)throw safe('Mercado temporariamente indisponível.',503);return {ticker:t,candles:c,book:b,trades:tr,updatedAt:now()};}
  return {catalog,market,ticker,candles,rollingLows,binanceHistory,firstBinanceCandle,book,snapshot};
}
module.exports={EXCHANGES,HOSTS,INTERVALS,validExchange,validSymbol,safe,normalizeMarkets,normalizeTicker,normalizeCandles,normalizeBook,normalizeTrades,createMarketData};
