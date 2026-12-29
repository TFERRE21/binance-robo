/* Prices and markers from the selected session, not invented forecasts. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.PepeChart=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const positive=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))&&Number(v)>0;
 const active=s=>['RUNNING','STOPPING','REVIEW'].includes(s?.status);
 const price=v=>positive(v)?Number(v):null;
 const sidePrice=(x,side)=>price(side==='BUY'?(x.buyPrice??x.low):(x.sellPrice??x.high));
 const knownOpen=(o,s)=>!!o&&!o.cancelIntent&&(s.config?.mode==='real'?!!o.id&&['NEW','PARTIALLY_FILLED'].includes(o.status):o.status==='SIMULATED_OPEN');
 function levels(s,reference){
  if(!s||!Array.isArray(s.slots))return {entry:null,buy:null,sell:null,reserve:null,all:[],events:[],active:false};
  const running=s.status==='RUNNING',owned=s.slots.filter(x=>positive(x.qty)&&positive(x.cost)),amount=owned.reduce((a,x)=>a+Number(x.qty),0),cost=owned.reduce((a,x)=>a+Number(x.cost),0);
  const entry=amount>0?{price:cost/amount,label:'Entrada média conciliada',kind:'entry',qty:amount}:null;
  const all=[];
  if(active(s))for(const x of s.slots){
   const o=x.order,side=o?.side||((x.phase==='WAIT_SELL'||positive(x.qty))?'SELL':'BUY'),value=price(o?.price)||sidePrice(x,side);
   if(!value||!['BUY','SELL'].includes(side))continue;
   const blocked=side==='BUY'&&x.tranche==='reserve'&&!s.lab?.released;
   const status=o?(knownOpen(o,s)?(s.config?.mode==='real'?'Aberta na Binance · último registro':'Virtual aberta'):o.cancelIntent?'Cancelamento pendente':'Aguardando confirmação'):!running?'Sessão em revisão':blocked?'Reserva bloqueada':side==='BUY'&&s.lab?.buyBlocked?'Compra pausada':side==='BUY'&&reference<=value?'Aguardando preço acima do nível':'Prevista / não enviada';
   all.push({index:x.index,price:value,kind:side==='BUY'?'buy':'sell',status,confirmed:knownOpen(o,s),blocked,slot:x});
  }
  const buys=all.filter(x=>x.kind==='buy'&&!x.blocked).sort((a,b)=>Number(b.confirmed)-Number(a.confirmed)||Number(b.price<reference)-Number(a.price<reference)||Math.abs(a.price-reference)-Math.abs(b.price-reference));
  const sells=all.filter(x=>x.kind==='sell').sort((a,b)=>Number(b.confirmed)-Number(a.confirmed)||Math.abs(a.price-reference)-Math.abs(b.price-reference));
  const buy=buys[0]?{...buys[0],label:buys[0].confirmed?'Compra aberta':'Compra prevista'}:null;
  // A potential exit is conditional on the selected buy actually filling.
  const conditional=!sells.length&&buy&&sidePrice(buy.slot,'SELL');
  const sell=sells[0]?{...sells[0],label:sells[0].confirmed?'Venda aberta':'Alvo de venda'}:conditional?{price:conditional,kind:'sell',label:'Alvo após compra',status:'Condicional · sem posição neste grid',confirmed:false}:null;
  const reserve=active(s)&&positive(s.lab?.trigger)?{price:Number(s.lab.trigger),kind:'reserve',label:s.lab.released?'Reserva liberada':'Gatilho da reserva'}:null;
  const events=(s.events||[]).filter(e=>['BUY','SELL'].includes(e.side)&&positive(e.price)&&positive(e.time)).map(e=>({time:Number(e.time),price:Number(e.price),side:e.side,qty:price(e.qty),profit:e.profit??null,reason:e.reason}));
  return {entry,buy,sell,reserve,all,events,active:active(s)};
 }
 function bars(rows){return (rows||[]).filter(b=>positive(b.time)&&positive(b.close)).map(b=>{
  const close=Number(b.close),o=price(b.open),h=price(b.high),l=price(b.low);
  const candle=o!==null&&h!==null&&l!==null&&h>=Math.max(o,close,l)&&l<=Math.min(o,close);
  return {time:Number(b.time),close,...(candle?{open:o,high:h,low:l}:{})};
 }).sort((a,b)=>a.time-b.time);}
 function model(s,market,quote,view='market'){
  const rows=view==='session'?bars((s?.points||[]).map(p=>({time:p.time,close:p.price}))):bars(market),ref=view==='session'?price(s?.price):price(quote?.price),qTime=view==='session'?Number(s?.lastTime):Number(quote?.time);
  const m=levels(s,ref||rows.at(-1)?.close||1);
  const plot=[...rows];if(ref&&positive(qTime)&&(!plot.length||qTime>plot.at(-1).time))plot.push({time:qTime,close:ref,quote:true});
  const first=plot[0]?.time,last=plot.at(-1)?.time;
  const events=m.events.filter(e=>e.time>=first&&e.time<=last);
  // No active targets displayed for an ended session; historical markers remain available.
  const lines=[m.entry,m.buy,m.sell,m.reserve,ref?{price:ref,label:view==='session'?'Última cotação da sessão':'Cotação atual',kind:'current',confirmed:true}:null].filter(Boolean);
  return {...m,rows:plot,eventsInView:events,lines,reference:ref};
 }
 return {levels,bars,model};
});
