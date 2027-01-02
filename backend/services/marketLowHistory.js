'use strict';

const HOUR=3600;
const RANGES=[[0,24],[24,48],[48,72],[72,168]];

// Separate, non-overlapping ranges ending at the last completed UTC hour.
// A missing bar invalidates ONLY its own range; never reuse a recent low.
function historicalLowRanges(bars,at=Date.now()){
  const end=Math.floor(at/1000/HOUR)*HOUR;
  const byTime=new Map();
  for(const b of Array.isArray(bars)?bars:[]){
    if(!Number.isInteger(b?.time)||b.time%HOUR||b.time>=end||b.low==null||b.low===''||!Number.isFinite(Number(b.low))||Number(b.low)<=0)continue;
    if(byTime.has(b.time)&&Number(byTime.get(b.time)?.low)!==Number(b.low))byTime.set(b.time,null);
    else if(!byTime.has(b.time))byTime.set(b.time,b);
  }
  const periods=RANGES.map(([fromHours,toHours])=>{
    const start=end-toHours*HOUR,stop=end-fromHours*HOUR;
    let min=null,count=0;
    for(let t=start;t<stop;t+=HOUR){
      const b=byTime.get(t);
      if(!b)continue;
      count++;
      if(!min||Number(b.low)<=Number(min.low))min=b;
    }
    const complete=count===toHours-fromHours;
    return {fromHours,toHours,start:start*1000,end:stop*1000,count,complete,low:complete?String(min.low):null,lowAt:complete?min.time*1000:null};
  });
  // Closed candles also supply evidence for rolling ticker lows. Do not
  // claim an exact trade timestamp from an hourly candle.
  const observations=[...byTime.values()].filter(b=>b&&b.time>=end-168*HOUR).map(b=>({at:b.time*1000,low:String(b.low)}));
  return {asOf:end*1000,interval:'1h',periods,observations};
}
module.exports={historicalLowRanges};
