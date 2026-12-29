'use strict';
// Closed public candles only. Dynamic planning never changes acquired inventory or a sell order.
const {safe}=require('./spotMarketData'),adaptive=require('./pepeAdaptive');
const PERIODS=Object.freeze({'1m':60,'3m':180,'5m':300,'15m':900,'30m':1800,'1h':3600,'2h':7200,'3h':10800,'4h':14400,'6h':21600,'8h':28800,'12h':43200,'1d':86400});
const COUNT=48,COOLDOWN=300000;
const valid=k=>typeof k==='string'&&Object.hasOwn(PERIODS,k);
const enabled=s=>s?.config?.lab?.settings?.dynamicRange===true;
const interval=s=>enabled(s)?s.config.lab.settings.rangeInterval:null;
function aggregate3h(rows){
 const out=[];for(let i=0;i+2<rows.length;i++){const [a,b,c]=rows.slice(i,i+3);
  if(a.time%10800||b.time!==a.time+3600||c.time!==a.time+7200)continue;
  out.push({time:a.time,open:a.open,high:Math.max(+a.high,+b.high,+c.high),low:Math.min(+a.low,+b.low,+c.low),close:c.close,volume:+a.volume + +b.volume + +c.volume});i+=2;
 }return out;
}
async function history(market,k,count,symbol='PEPEUSDT'){
 if(!valid(k))throw safe('Período inválido.');
 if(k!=='3h')return market.binanceHistory(symbol,k,count);
 const rows=aggregate3h(await market.binanceHistory(symbol,'1h',count*3+2)).slice(-count);
 if(rows.length!==count)throw safe('Histórico de 3h incompleto.',503);return rows;
}
function snapshot(rows,k,time,count=COUNT){
 const span=PERIODS[k];if(!span)return null;
 const bars=rows.filter(b=>Number.isSafeInteger(b.time)&&b.time+span<=time/1000).slice(-count);
 if(bars.length!==count||time-(bars.at(-1).time+span)*1000>=span*1000||bars.some((b,i)=>!['open','high','low','close'].every(x=>Number.isFinite(+b[x])&&+b[x]>0)||+b.high<Math.max(+b.open,+b.close,+b.low)||+b.low>Math.min(+b.open,+b.close)||(i&&b.time!==bars[i-1].time+span)))return null;
 return {interval:k,count,at:(bars.at(-1).time+span)*1000,low:Math.min(...bars.map(b=>+b.low)),high:Math.max(...bars.map(b=>+b.high)),last:+bars.at(-1).close};
}
function filters(p){return Object.fromEntries(['tick','step','minQty','maxQty','minCost','maxCost','minPrice','maxPrice'].map(k=>[k,p[k]??null]));}
const usable=x=>x.phase==='WAIT_BUY'&&x.qty===0&&x.cost===0;
const unfilled=o=>o?.side==='BUY'&&!o.cancelIntent&&(o.status==='SIMULATED_OPEN'||o.status==='NEW'&&o.id&&o.filled!=null&&Number(o.filled)===0);
const within=(v,min,max)=>v>0&&(!(+min>0)||v>=+min)&&(!(+max>0)||v<=+max);
function proposal(s,r,p){
 const tick=+p?.tick,lot=+p?.step,c=s.config.lab.settings,slots=s.slots;
 if(!(tick>0&&lot>0&&r.last>0&&r.low>0&&r.high>=r.low))return [];
 const precision=String(p.tick).split('.')[1]?.length||0,format=t=>(t*tick).toFixed(precision);
 // Recent extremes, bounded by the operator's maximum distances from the last closed price.
 // Ensure enough room for each grid to cover estimated fees and a tick of rounding.
 const last=r.last,lowBound=last*(1-c.down/100),highBound=last*(1+c.up/100);
 const fee=Math.max(s.config.fee,.001),minGap=Math.max(2*tick,last*(2*fee+.002)),width=minGap*slots.length;
 let lo=Math.max(lowBound,Math.min(r.low,last-width/2)),hi=Math.min(highBound,Math.max(r.high,last+width/2));
 if(hi-lo<width)return [];
 const start=Math.floor(lo/tick),end=Math.floor(hi/tick);if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<=0)return [];
 const desired=new Map(),occupied=new Set();
 for(const x of slots){
  // Locked reserve retains its original trigger and prices; existing assets and unknown orders are immutable.
  if(!usable(x)||x.tranche==='reserve'&&!s.lab.released||x.order&&!unfilled(x.order)){occupied.add(Math.round(+x.buyPrice/tick));continue;}
  const a=Math.floor(start+(end-start)*x.index/slots.length),b=Math.floor(start+(end-start)*(x.index+1)/slots.length);
  const buy=+format(a),sell=+format(b),qty=Math.floor(Math.min(x.cash,x.budget)/buy/(1+Math.max(fee,.01))/lot)*lot,sellQty=Math.floor(qty*.98/lot)*lot;
  if(!within(buy,p.minPrice,p.maxPrice)||!within(sell,p.minPrice,p.maxPrice)||sell/buy<=(1+fee)/(1-fee)||!within(qty,p.minQty,p.maxQty)||!within(qty*buy,p.minCost,p.maxCost)||!within(sellQty,p.minQty,p.maxQty)||!within(sellQty*sell,p.minCost,p.maxCost)||Math.abs(buy-+x.buyPrice)<Math.max(2*tick,+x.buyPrice*.0025)){
   occupied.add(Math.round(+x.buyPrice/tick));continue;
  }
  desired.set(x.index,{slot:x,buy:format(a),sell:format(b),ticks:a});
 }
 // Never move a future buy onto a fixed level. Recheck after each rejection.
 let changed=true;while(changed){changed=false;for(const [i,d] of desired){if(occupied.has(d.ticks)){desired.delete(i);occupied.add(Math.round(+d.slot.buyPrice/tick));changed=true;}}}
 return [...desired.values()];
}
// Returns cancellation requests, not exchange actions. Caller must confirm cancellation and
// reconcile races/partials before calling again. Range moves only after confirmation.
function adjust(s,a,time,p=s.lab?.rangeFilters){
 if(!enabled(s))return [];
 const l=s.lab,r=a?.range,old=l.range||{};
 if(!r||r.interval!==interval(s)||r.at>time||time-r.at>=PERIODS[r.interval]*1000){l.range={...old,status:'unavailable'};return [];}
 l.range={...old,market:r,status:'observing'};
 if(l.buyBlocked||l.defense?.buyPaused){l.range.status='paused';return [];}
 if(old.sourceAt===r.at||old.adjustedAt&&time-old.adjustedAt<COOLDOWN){l.range.status='stable';return [];}
 const changes=proposal(s,r,p);
 if(!changes.length){l.range.sourceAt=r.at;l.range.status='stable';return [];}
 const cancel=changes.filter(d=>d.slot.order).map(d=>({slot:d.slot,kind:'RANGE_CANCEL_BUY',reason:'Faixa móvel · compra sem execução',next:d.buy}));
 if(cancel.length){l.range.status='canceling';return cancel;}
 for(const d of changes){
  const x=d.slot;if(!usable(x)||x.order)continue;
  x.low=+d.buy;x.high=+d.sell;x.buyPrice=d.buy;x.sellPrice=d.sell;x.originalSellPrice=d.sell;
 }
 s.lower=Math.min(...s.slots.map(x=>x.low));s.upper=Math.max(...s.slots.map(x=>x.high));
 l.range={...l.range,sourceAt:r.at,adjustedAt:time,revision:(old.revision||0)+1,status:'updated',changed:changes.length};
 adaptive.append(s,'RANGE_UPDATED',time,{from:null,to:null,reason:changes.length+' níveis futuros ajustados · '+r.interval+' · '+r.count+' candles'});
 return [];
}
module.exports={PERIODS,COUNT,valid,enabled,interval,history,aggregate3h,snapshot,filters,proposal,adjust};
