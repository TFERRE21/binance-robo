'use strict';
const {calculate}=require('./marketTechnicalAnalysis');
const {validExchange,safe}=require('./spotMarketData');
const INTERVAL='15m',LIMIT=20,TTL=120000,MIN_VOLUME=1000000;
const cashLike=new Set(['USDT','USDC','BUSD','FDUSD','TUSD','USDP','DAI','USDS','USD1','USDE','USDD','USTC','PYUSD','RLUSD','EUR','EURI','EURC','AEUR','BRL','TRY','GBP','AUD','BIDR','USD','BFUSD','XAUT','PAXG','GOLD']);
function candidates(pairs){
  return pairs.filter(p=>p.quote==='USDT'&&p.limit===true&&!cashLike.has(p.base)&&!/(?:UP|DOWN|BULL|BEAR|[235][LS])$/.test(p.base)&&Number(p.ticker?.volume)>=MIN_VOLUME&&Number(p.ticker?.last)>0)
    .sort((a,b)=>Number(b.ticker.volume)-Number(a.ticker.volume)||a.id.localeCompare(b.id)).slice(0,LIMIT);
}
function signal(pair,rows,now){
  const a=calculate(rows,INTERVAL,pair.tick,now);
  // A narrow trend screen, not a forecast or a probability of a profitable trade.
  const favorable=a.trend==='Altista'&&a.rsi>=45&&a.rsi<=68&&a.last>=a.ma[25]&&a.atr>0&&a.atr/a.last<=0.03;
  // Observed short-term reaction, not a forecast: two closed candles,
  // price above MA7 and RSI improving zone.
  const prev=Number(rows.find(c=>c.time===a.closedAt/1000-1800)?.close);
  const reaction=Number.isFinite(prev)&&prev>0&&a.last>prev&&a.last>=a.ma[7]&&a.rsi>=35&&a.rsi<=70;
  return {symbol:pair.id,base:pair.base,quote:pair.quote,reaction,closedAt:a.closedAt,expiresAt:a.expiresAt,last:a.last,rsi:a.rsi,trend:a.trend,volume:Number(pair.ticker.volume),favorable};
}
function createRadar(data,{now=()=>Date.now()}={}){
  const cached=new Map(),pending=new Map();
  async function scan(exchange){
    if(!validExchange(exchange))throw safe('Corretora inválida.');
    const prev=cached.get(exchange);
    if(prev&&prev.until>now())return prev.result;
    if(pending.has(exchange))return pending.get(exchange);
    // One bounded scan across exchanges at a time to avoid amplifying public API traffic.
    if(pending.size>=2)throw safe('Radar ocupado. Tente novamente em instantes.',429);
    const work=(async()=>{
      const pairs=candidates(await data.catalog(exchange)),results=[];
      for(let offset=0;offset<pairs.length;offset+=5){
        const batch=await Promise.allSettled(pairs.slice(offset,offset+5).map(async p=>signal(p,await data.candles(exchange,p.id,INTERVAL),now())));
        for(const r of batch)if(r.status==='fulfilled')results.push(r.value);
      }
      const updatedAt=now(),fresh=results.filter(r=>r.expiresAt>updatedAt);
      const rows=fresh.filter(r=>r.favorable).sort((a,b)=>b.volume-a.volume||a.symbol.localeCompare(b.symbol));
      const result={interval:INTERVAL,checked:pairs.length,analyzed:fresh.length,updatedAt,rows,metrics:fresh};
      const until=Math.min(updatedAt+TTL,...fresh.map(r=>r.expiresAt));
      cached.set(exchange,{until,result});return result;
    })().finally(()=>pending.delete(exchange));
    pending.set(exchange,work);return work;
  }
  return scan;
}
module.exports={candidates,signal,createRadar};
