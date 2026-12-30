'use strict';
const {createMarketData,safe}=require('./spotMarketData'),rules=require('./listingRules');
const market=createMarketData(),firstSeen=new Map(),recent=new Map(),retryAfter=new Map();
let catalog=[],lastSweep=0,working=false,failed=false;
const eligible=p=>p.quote==='USDT'&&p.limit&&p.marketSell&&p.stopMarket;
const recentEnough=(t,now)=>Number.isFinite(t)&&t>0&&t<=now&&now-t<=30*rules.DAY;
async function sweep(){
  if(working||Date.now()-lastSweep<15000)return;
  working=true;
  try{
    const now=Date.now(),all=await market.catalog('binance');
    catalog=all.filter(eligible);const active=new Set(catalog.map(p=>p.id));
    for(const k of recent.keys())if(!active.has(k))recent.delete(k);
    const queue=catalog.filter(p=>(retryAfter.get(p.id)||0)<=now&&(!firstSeen.has(p.id)||now-firstSeen.get(p.id).checkedAt>6*3600000)).slice(0,48);
    for(let i=0;i<queue.length;i+=8){
      await Promise.allSettled(queue.slice(i,i+8).map(async p=>{
        retryAfter.set(p.id,now+60000);
        const at=await market.firstBinanceCandle(p.id);
        if(!Number.isFinite(at)||at>now)return;
        // Check the other currently trading quote pairs of this asset to avoid treating
        // a new USDT pair of a previously traded asset as a new coin.
        if(recentEnough(at,now)){
          const others=all.filter(o=>o.base===p.base&&o.id!==p.id);
          const firsts=await Promise.all(others.map(o=>market.firstBinanceCandle(o.id)));
          if(firsts.some(t=>!Number.isFinite(t)||t<=0))return;
          const earliest=Math.min(at,...firsts);
          if(recentEnough(earliest,now))recent.set(p.id,{symbol:p.id,listedAt:earliest,usdtAt:at});else recent.delete(p.id);
        }else recent.delete(p.id);
        firstSeen.set(p.id,{checkedAt:now});retryAfter.delete(p.id);
      }));
    }
    lastSweep=Date.now();failed=false;
  }catch(_){failed=true;lastSweep=Date.now();}
  finally{working=false;}
}
function status(){
  return {checked:catalog.filter(p=>firstSeen.has(p.id)).length,total:catalog.length,recent:recent.size,at:lastSweep,scanning:working,unavailable:failed||!lastSweep||Date.now()-lastSweep>120000};
}
async function quote(symbol){
  const [t,b]=await Promise.all([market.ticker('binance',symbol,{fresh:true}),market.book('binance',symbol)]);
  const bid=Number(b.bids[0]?.[0]),ask=Number(b.asks[0]?.[0]),price=Number(t.last);
  if(!(bid>0&&ask>=bid&&price>0))throw safe('Livro de ofertas indisponível.',503);
  return {bid,ask,price,spread:100*(ask/bid-1),ticker:t,at:Date.now()};
}
async function inspect(candidate,c){
  const [q,bars,btc]=await Promise.all([quote(candidate.symbol),market.candles('binance',candidate.symbol,'5m'),market.candles('binance','BTCUSDT','5m')]);
  const now=Date.now(),study=rules.assess(bars,q.ticker,candidate.listedAt,c,now),closed=btc.filter(b=>b.time*1000+rules.SPAN<=now);
  const last=closed.at(-1),old=closed.at(-4);
  const btcChange=last&&old&&now-(last.time*1000+300000)<=300000&&last.time-old.time===900?100*(+last.close/+old.close-1):null;
  const reason=q.spread>.5?'Spread acima de 0,5%':btcChange===null||btcChange< -1?'BTC em queda rápida ou dados indisponíveis':study.reason;
  return {...candidate,...study,ready:study.ready&&q.spread<=.5&&btcChange!==null&&btcChange>=-1,reason,ask:q.ask,bid:q.bid,spread:q.spread,btcChange,at:study.at||now};
}
async function radar(c){
  const stat=status();
  const candidates=[...recent.values()].filter(p=>Date.now()-p.listedAt<=c.days*rules.DAY)
    .sort((a,b)=>b.listedAt-a.listedAt).slice(0,20);
  if(stat.unavailable)return {scan:stat,pairs:[],best:null};
  const pairs=(await Promise.allSettled(candidates.map(p=>inspect(p,c)))).map((r,i)=>r.status==='fulfilled'?r.value:{...candidates[i],ready:false,reason:'Dados recentes indisponíveis'});
  const best=pairs.filter(p=>p.ready).sort((a,b)=>b.volume-a.volume||a.spread-b.spread||b.listedAt-a.listedAt)[0]||null;
  return {scan:stat,pairs,best};
}
async function opportunity(c,symbol=null,excluded=[]){
  const stat=status();if(stat.unavailable)return null;
  if(symbol&&symbol!==rules.AUTO){
    const p=recent.get(symbol);if(!p||excluded.includes(symbol))return null;
    const v=await inspect(p,c).catch(()=>null);return v?.ready?v:null;
  }
  const {pairs}=await radar(c);
  return pairs.filter(p=>p.ready&&!excluded.includes(p.symbol)).sort((a,b)=>b.volume-a.volume||a.spread-b.spread)[0]||null;
}
async function fx(){return market.ticker('binance','USDTBRL',{fresh:true}).then(t=>Number(t.last)).catch(()=>null);}
module.exports={market,sweep,status,quote,radar,opportunity,fx};
