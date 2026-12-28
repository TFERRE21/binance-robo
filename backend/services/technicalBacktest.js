'use strict';
// Public closed candles, one long position, next-open entries, no live order code.
const {bounded}=require('./controlRules');
const {INTERVALS}=require('./spotMarketData');
function configuration(b){
 const symbol=String(b?.symbol||'').trim().toUpperCase(),interval=String(b?.interval||'1h');
 if(!/^[A-Z0-9]{2,25}USDT$/.test(symbol)||!['15m','1h','4h','1d'].includes(interval))throw Object.assign(Error('Par Spot USDT ou intervalo inválido.'),{safe:true,status:400});
 return {symbol,interval,capital:bounded(b.capital,10,1e7,'Capital'),tp:bounded(b.tp,.1,100,'Take Profit')/100,sl:bounded(b.sl,.1,99,'Stop Loss')/100,fee:bounded(b.fee,0,2,'Taxa')/100,slippage:bounded(b.slippage,0,2,'Deslizamento')/100};
}
function ema(values,p){if(values.length<p)return null;let e=values.slice(0,p).reduce((s,x)=>s+x,0)/p;for(const x of values.slice(p))e+=2/(p+1)*(x-e);return e;}
function rsi(values,p=14){if(values.length<p+1)return null;let up=0,down=0;for(let i=values.length-p;i<values.length;i++){const d=values[i]-values[i-1];up+=Math.max(0,d);down+=Math.max(0,-d);}return up+down===0?50:100*up/(up+down);}
function closedBars(raw,interval,now=Date.now()){
 const step=INTERVALS[interval];const out=raw.map(x=>({time:Number(x.time),open:Number(x.open),high:Number(x.high),low:Number(x.low),close:Number(x.close),volume:Number(x.volume)})).filter(b=>Number.isSafeInteger(b.time)&&b.time>0&&(b.time+step)*1000<=now&&[b.open,b.high,b.low,b.close].every(x=>Number.isFinite(x)&&x>0)&&b.high>=Math.max(b.open,b.close)&&b.low<=Math.min(b.open,b.close)&&Number.isFinite(b.volume)&&b.volume>=0).sort((a,b)=>a.time-b.time);
 const bars=[...new Map(out.map(b=>[b.time,b])).values()];
 if(bars.length<25||bars.some((b,i)=>i>0&&b.time-bars[i-1].time!==step))throw Object.assign(Error('Histórico insuficiente ou com lacunas. Não foi gerado resultado.'),{safe:true,status:422});return bars;
}
function simulate(rows,c,variant){
 let cash=c.capital,pos=null,peak=c.capital,maxDrawdown=0,trades=0,wins=0,losses=0,flat=0,fees=0;const points=[],events=[];
 function exit(b,price,reason){const fill=price*(1-c.slippage),gross=pos.qty*fill,fee=gross*c.fee;cash=gross-fee;fees+=fee;const result=cash-pos.start;trades++;if(result>1e-8)wins++;else if(result< -1e-8)losses++;else flat++;events.push({time:b.time,entry:pos.entry,exit:fill,pnl:result,reason});pos=null;}
 for(let i=21;i<rows.length;i++){
  const b=rows[i],past=rows.slice(0,i),closes=past.map(x=>x.close),prev=past.at(-1),before=past.at(-2);
  const fast=ema(closes,9),slow=ema(closes,21),priorFast=ema(closes.slice(0,-1),9),priorSlow=ema(closes.slice(0,-1),21);
  const volume=past.slice(-21,-1).reduce((n,x)=>n+x.volume,0)/20;
  const signal=variant==='cross'?fast>slow&&priorFast<=priorSlow:fast>slow&&rsi(closes)>=45&&rsi(closes)<=65&&prev.close>before.close&&volume>0&&prev.volume>=volume;
  if(!pos&&cash>0&&signal){const entry=b.open*(1+c.slippage),qty=cash/(entry*(1+c.fee)),fee=qty*entry*c.fee;fees+=fee;pos={entry,qty,start:cash,tp:entry*(1+c.tp),sl:entry*(1-c.sl)};cash=0;}
  if(pos){if(b.open<=pos.sl||b.low<=pos.sl)exit(b,Math.min(b.open,pos.sl),'STOP');else if(b.high>=pos.tp)exit(b,pos.tp,'ALVO');}
  // Last bar hypothetical exit, explicitly included in the historical result.
  if(i===rows.length-1&&pos)exit(b,b.close,'FIM DA AMOSTRA');
  const equity=pos?pos.qty*b.close*(1-c.fee)*(1-c.slippage):cash;peak=Math.max(peak,equity);maxDrawdown=Math.max(maxDrawdown,(peak-equity)*100/peak);points.push({time:b.time,equity});
 }
 return {variant,capital:c.capital,final:cash,pnl:cash-c.capital,roi:(cash/c.capital-1)*100,maxDrawdown,trades,wins,losses,flat,fees,events,points};
}
module.exports={configuration,closedBars,simulate,ema,rsi};
