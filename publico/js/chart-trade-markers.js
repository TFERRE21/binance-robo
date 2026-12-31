/* Shared, read-only chart presentation. An arrow is a verified fill, never a forecast. */
(function(root){
  'use strict';
  const PERIODS={'1m':60,'3m':180,'5m':300,'15m':900,'30m':1800,'1h':3600,'4h':14400,'1d':86400};
  function build(fills,candles,interval){
    const step=PERIODS[interval],groups=new Map(),visible=[],seen=new Set(),byTime=new Map();
    if(!step||!Array.isArray(candles)||!candles.length)return {markers:[],visible,byTime};
    for(const f of Array.isArray(fills)?fills:[]){
      const price=Number(f?.price),qty=Number(f?.quantity);
      if(typeof f?.id!=='string'||!f.id||seen.has(f.id)||!['BUY','SELL'].includes(f.side)||!Number.isSafeInteger(f.time)||f.time<=0||!Number.isFinite(price)||price<=0||!Number.isFinite(qty)||qty<=0||!Number.isFinite(price*qty))continue;
      const t=f.time/1000;let lo=0,hi=candles.length-1;
      while(lo<=hi){const m=(lo+hi)>>1;if(candles[m].time<=t)lo=m+1;else hi=m-1;}
      // No nearest-candle fallback across gaps or outside the loaded interval.
      if(hi<0||t>=candles[hi].time+step)continue;
      seen.add(f.id);const time=candles[hi].time,key=time+':'+f.side;
      if(!groups.has(key))groups.set(key,{time,side:f.side,items:[],qty:0,notional:0});
      const g=groups.get(key);g.items.push(f);g.qty+=qty;g.notional+=qty*price;visible.push(f);
    }
    const markers=[...groups.values()].sort((a,b)=>a.time-b.time||a.side.localeCompare(b.side)).map(g=>{
      const buy=g.side==='BUY',count=g.items.length;
      if(!byTime.has(g.time))byTime.set(g.time,[]);
      byTime.get(g.time).push({side:g.side,count,price:count===1?g.items[0].price:Number((g.notional/g.qty).toPrecision(12)),qty:g.qty});
      // Small arrows outside the candles; full prices stay in the readout below.
      return {time:g.time,position:buy?'belowBar':'aboveBar',shape:buy?'arrowUp':'arrowDown',color:buy?'rgba(12,138,96,0.85)':'rgba(196,55,77,0.85)',size:0.8,text:count>1?String(count):''};
    });
    return {markers,visible:visible.sort((a,b)=>b.time-a.time||b.id.localeCompare(a.id)),byTime};
  }
  function readout(result,time,quote,format){
    const groups=result?.byTime?.get(time)||[];
    return groups.map(g=>{
      const label=g.side==='BUY'?'▲ Compra':'▼ Venda';
      return label+(g.count>1?' ('+g.count+' exec. · média pond.)':' executada')+' · '+format(g.price)+' '+quote;
    }).join('   |   ');
  }
  function alpha(hex,opacity){
    if(typeof hex!=='string'||!/^#[0-9a-f]{6}$/i.test(hex))return hex;
    return 'rgba('+[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)).join(',')+','+opacity+')';
  }
  function priceLine(options){
    return {...options,color:alpha(options.color,.56),axisLabelColor:alpha(options.color,.76),lineWidth:1};
  }
  const api={build,readout,priceLine};
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.cpChartFills=api;
})(typeof globalThis!=='undefined'?globalThis:this);
