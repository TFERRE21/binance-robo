'use strict';
const {safe}=require('./spotMarketData');
const DAY=86400000, SPAN=300000, AUTO='LISTINGSCAN';
const pct=(value,basis)=>100*(value/basis-1);
const positive=v=>Number.isFinite(v)&&v>0;
function number(v,label,min,max){
  if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw safe(label+' inválido.');
  return v;
}
function settings(body={}){
  const c={currency:body.currency,capital:number(body.capital,'Capital',10,1000000),
    days:number(body.days,'Idade máxima da listagem',1,30),
    correction:number(body.correction,'Correção mínima',3,70),
    rebound:number(body.rebound,'Recuperação mínima',.5,15),
    target:number(body.target,'Meta de lucro',.5,100),
    trailing:body.trailing===true,activation:number(body.activation,'Ativação da proteção',.5,50),
    keep:number(body.keep,'Parcela de lucro protegida',10,90),
    stop:number(body.stop,'Stop loss',0,50),fee:number(body.fee,'Taxa por lado',.01,1),
    volume:number(body.volume,'Volume mínimo USDT',100000,100000000)};
  if(!['BRL','USDT'].includes(c.currency)||!Number.isInteger(c.days)||typeof body.trailing!=='boolean'||c.rebound>=c.correction)throw safe('Confira a moeda, a idade da listagem e os filtros de correção.');
  return c;
}
function config(raw,fx,mode){
  const c=settings(raw),rate=c.currency==='BRL'?fx:1;
  if(!positive(rate))throw safe('Câmbio USDT/BRL indisponível.',503);
  const capital=c.capital/rate;
  if(capital<10)throw safe('Use pelo menos 10 USDT equivalentes por operação.');
  return {mode,symbol:AUTO,capital,fee:c.fee/100,stop:c.stop,target:c.trailing?0:c.target,listing:{settings:c,fx:positive(fx)?fx:null}};
}
function create(c,time){
  const slot={index:0,budget:c.capital,cash:c.capital,cost:0,qty:0,phase:'WAIT_BUY',order:null,buyPrice:null,sellPrice:null};
  return {config:c,status:'RUNNING',startedAt:time,lastTime:time,price:0,slots:[slot],events:[],points:[],
    cash:c.capital,reserve:0,dust:0,dustCost:0,base:0,equity:c.capital,pnl:0,roi:0,peak:c.capital,drawdown:0,
    fees:0,otherFees:{},realized:0,gridProfit:0,tradeCount:0,buys:0,sells:0,cycles:0,completedGridCycles:0,
    listing:{stage:'SCANNING',reason:'Aguardando listagem recente e recuperação confirmada',peakRoi:0,protectedRoi:null,observations:0,observedMs:0}};
}
function assess(rows,ticker,first,c,time){
  const bad=reason=>({ready:false,reason});
  if(!positive(first)||time<first||time-first>c.days*DAY)return bad('Fora da janela de novas listagens');
  const bars=(rows||[]).filter(x=>Number.isSafeInteger(x.time)&&x.time*1000+SPAN<=time&&x.time*1000>=first-SPAN).slice(-144);
  if(bars.length<12||time-(bars.at(-1).time*1000+SPAN)>SPAN||bars.some((b,i)=>!['open','high','low','close'].every(k=>positive(+b[k]))||(i&&b.time-bars[i-1].time!==SPAN/1000)))return bad('Aguardando pelo menos 12 candles fechados e recentes de 5 min');
  const last=bars.at(-1),price=Number(ticker?.last),volume=Number(ticker?.volume);
  if(!positive(price)||!Number.isFinite(volume)||volume<c.volume)return bad('Volume de negociação abaixo do mínimo ou cotação indisponível');
  // Ignore a peak formed after the trough; use only completed bars in chronological order.
  const peakIndex=bars.reduce((best,b,i)=>+b.high>+bars[best].high?i:best,0);
  const after=bars.slice(peakIndex+1);
  if(after.length<3)return bad('Aguardando correção após a máxima');
  const lowIndex=after.reduce((best,b,i)=>+b.low<+after[best].low?i:best,0);
  const peak=+bars[peakIndex].high,low=+after[lowIndex].low;
  const correction=-pct(low,peak),rebound=pct(+last.close,low);
  const details={peak,low,correction,rebound,price,volume,at:last.time*1000+SPAN,listedAt:first};
  if(correction<c.correction)return {...details,ready:false,reason:'Correção ainda abaixo do mínimo'};
  if(after.length-lowIndex<3||rebound<c.rebound||+last.close<=+bars.at(-2).close||+bars.at(-2).close<=+bars.at(-3).close)return {...details,ready:false,reason:'Aguardando recuperação em dois candles'};
  if(price>+last.close*1.01||price<+last.close*.99||price>=peak*(1-c.correction/200))return {...details,ready:false,reason:'Preço afastado do ponto de recuperação'};
  return {...details,ready:true,reason:'Correção e recuperação confirmadas'};
}
function mark(s,price,time){
  const x=s.slots[0];
  s.price=price;s.lastTime=time;s.cash=x.cash+(s.exit?.cash||0);s.base=x.qty+(s.exit?.qty||0)+s.dust;
  s.equity=s.cash+s.base*price*(1-s.config.fee)-(s.otherFeeValue||0);s.pnl=s.equity-s.config.capital;s.roi=pct(s.equity,s.config.capital);
  s.peak=Math.max(s.peak,s.equity);s.drawdown=Math.max(s.drawdown,100*(1-s.equity/s.peak));
  s.points.push({time,price,equity:s.equity});if(s.points.length>720)s.points.shift();
}
function protect(s){
  const p=s.listing,c=s.config.listing.settings;
  p.peakRoi=Math.max(p.peakRoi,s.roi);
  // Protection is based on estimated net return over the original invested budget.
  if(c.trailing&&p.peakRoi>=c.activation){
    p.protectedRoi=Math.max(p.protectedRoi??0,p.peakRoi*c.keep/100);
    if(s.roi<=p.protectedRoi)return 'PROFIT_PROTECTION';
  }
  if(c.stop>0&&s.roi<=-c.stop)return 'STOP_LOSS';
  if(!c.trailing&&s.roi>=c.target)return 'TAKE_PROFIT';
  return null;
}
function floorPrice(s){
  const c=s.config.listing.settings,base=s.base;
  const threshold=s.listing.protectedRoi??(c.stop>0?-c.stop:null);
  if(threshold===null||!positive(base))return null;
  return Math.max(0,(s.config.capital*(1+threshold/100)-s.cash+(s.otherFeeValue||0))/(base*(1-(s.config.mode==='real'?Math.max(s.config.fee,.001):s.config.fee))));
}
function targetPrice(s){
  const c=s.config.listing.settings;
  return positive(s.base)?(s.config.capital*(1+c.target/100)-s.cash+(s.otherFeeValue||0))/(s.base*(1-(s.config.mode==='real'?Math.max(s.config.fee,.001):s.config.fee))):null;
}
function qualify(s,raw,now){
  return !!s&&s.config.mode==='paper'&&JSON.stringify(s.config.listing.settings)===JSON.stringify(settings(raw))&&
    s.listing.observedMs>=1800000&&s.buys>0&&s.sells>0&&s.lastTime<=now&&now-s.lastTime<7*DAY;
}
function observe(s,time){
  const elapsed=time-s.lastTime;
  if(elapsed>0&&elapsed<=120000){s.listing.observations++;s.listing.observedMs+=elapsed;}
}
function paperStep(s,opportunity,quote,time){
  if(s.status!=='RUNNING'||time<=s.lastTime)return s;
  const x=s.slots[0];
  if(opportunity||quote?.bid>0)observe(s,time);
  if(!s.buys){
    s.lastTime=time;
    if(!x.order){
      if(!opportunity?.ready){s.listing.stage='SCANNING';return s;}
      s.config.symbol=opportunity.symbol;s.listing.signal=opportunity;s.listing.stage='ENTRY_PENDING';
      x.order={side:'BUY',price:opportunity.ask*1.005,placedAt:time,status:'VIRTUAL_PENDING'};
      return s;
    }
    if(!quote||!positive(quote.ask)||quote.ask>x.order.price||time-x.order.placedAt>60000||!opportunity?.ready||opportunity.symbol!==s.config.symbol){
      x.order=null;s.config.symbol=AUTO;s.listing.stage='SCANNING';return s;
    }
    const fill=Math.min(x.order.price,quote.ask*1.001),budget=x.cash*.99,qty=budget/(fill*(1+s.config.fee)),fee=qty*fill*s.config.fee;
    x.cost=qty*fill+fee;x.cash-=x.cost;x.qty=qty;x.order=null;x.phase='WAIT_SELL';x.buyPrice=fill;
    s.buys++;s.tradeCount++;s.fees+=fee;s.events.push({side:'BUY',price:fill,qty,fee,time,reason:'CORRECTION'});
    s.startPrice=fill;s.listing.stage='HOLDING';s.listing.reason='Compra virtual executada após recuperação';mark(s,quote.bid,time);s.listing.floorPrice=floorPrice(s);s.listing.targetPrice=targetPrice(s);return s;
  }
  if(!quote||!positive(quote.bid)){s.lastTime=time;return s;}
  mark(s,quote.bid,time);const reason=protect(s);
  s.listing.floorPrice=floorPrice(s);s.listing.targetPrice=targetPrice(s);s.listing.stage=s.listing.protectedRoi!==null?'PROTECTED':'HOLDING';
  if(reason){
    const qty=x.qty,fill=quote.bid*.999,fee=qty*fill*s.config.fee,profit=qty*fill-fee-x.cost;
    x.cash+=qty*fill-fee;x.qty=0;x.cost=0;x.phase='DONE';s.sells++;s.tradeCount++;s.realized+=profit;s.fees+=fee;
    s.events.push({side:'SELL',price:fill,qty,fee,time,profit,reason});s.status=reason;s.listing.stage='DONE';mark(s,fill,time);s.endedAt=time;
  }
  return s;
}
module.exports={DAY,SPAN,AUTO,settings,config,create,assess,mark,protect,floorPrice,targetPrice,qualify,paperStep,observe};
