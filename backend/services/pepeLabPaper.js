'use strict';
// Simulated orders only: no credentials, no private API or route to real orders.
const rules=require('./pepeLabRules'),adaptive=require('./pepeAdaptive'),range=require('./pepeRange');
function mark(s,price,time){
 const fee=s.config.fee;s.price=price;s.lastTime=time;s.cash=s.reserve+s.slots.reduce((n,x)=>n+x.cash,0);s.base=(s.dust||0)+s.slots.reduce((n,x)=>n+x.qty,0);
 s.equity=s.cash+s.base*price*(1-fee);s.pnl=s.equity-s.config.capital;s.roi=s.pnl/s.config.capital*100;s.peak=Math.max(s.peak,s.equity);s.drawdown=Math.max(s.drawdown,(s.peak-s.equity)/s.peak*100);
 s.points.push({time,price,equity:s.equity});if(s.points.length>720)s.points.shift();
}
function initialize(plan,time){
 const s=structuredClone(plan);s.mode='paper';s.config.mode='paper';s.status='RUNNING';s.observations=0;s.observedMs=0;s.simulated=true;s.dustCost=0;mark(s,s.price,time);return s;
}
function event(s,x,side,price,qty,fee,time,profit=null,reason='GRID'){
 s.tradeCount++;if(side==='BUY')s.buys++;else s.sells++;
 if(s.realizedBreakdown&&side==='SELL'&&profit!==null){if(profit>=0)s.realizedBreakdown.gain+=profit;else s.realizedBreakdown.loss+=profit;}
 s.events.push({side,price,qty,fee,time,profit,reason,slot:x.index});if(s.events.length>300)s.events.shift();
}
function close(s,reason,price,time,liquidate){
 for(const x of s.slots){x.order=null;if(liquidate&&x.qty>0){
  // Market exit estimate: adverse 0.1% slippage plus user-entered fee.
  const exit=price*.999,qty=x.qty,fee=qty*exit*s.config.fee,pnl=qty*exit-fee-x.cost;
  x.cash+=qty*exit-fee;x.qty=0;x.cost=0;s.fees+=fee;s.realized+=pnl;event(s,x,'SELL',exit,qty,fee,time,pnl,reason);
 }}
 if(liquidate&&s.dust>0){const exit=price*.999,qty=s.dust,fee=qty*exit*s.config.fee,pnl=qty*exit-fee-(s.dustCost||0);s.reserve+=qty*exit-fee;s.dust=0;s.dustCost=0;s.fees+=fee;s.realized+=pnl;event(s,{index:null},'SELL',exit,qty,fee,time,pnl,reason);}
 s.status=reason;s.endedAt=time;mark(s,price,time);return s;
}
const quant=(v,s)=>{const step=Number(s.lab.lotStep);return step>0?Math.floor(v/step)*step:0;};
function step(state,price,time,analysis){
 const s=structuredClone(state);if(s.status!=='RUNNING'||!Number.isFinite(price)||price<=0||!Number.isSafeInteger(time)||time<=s.lastTime)return s;
 // A gap cannot count as continuous forward evidence. Never fill an order before it was virtually placed.
 const elapsed=time-s.lastTime;s.observations++;if(elapsed<=120000)s.observedMs+=elapsed;
 const feeRate=s.config.fee;
 for(const x of s.slots){const o=x.order;if(!o||time<=o.placedAt)continue;
  const p=Number(o.price);
  // Quotes only: require trade-through, not touch, and never infer intrabar order.
  if(o.side==='BUY'&&price<p){const qty=o.quantity,fee=qty*p*feeRate,cost=qty*p+fee;
   x.cash-=cost;x.cost=cost;x.qty=qty;x.phase='WAIT_SELL';s.fees+=fee;event(s,x,'BUY',p,qty,fee,time);x.order=null;
  }else if(o.side==='SELL'&&price>p){const qty=o.quantity,fee=qty*p*feeRate,basis=x.cost*qty/x.qty,pnl=qty*p-fee-basis;
   s.dust+=x.qty-qty;s.dustCost+=x.cost-basis;x.cash+=qty*p-fee;x.qty=0;x.cost=0;x.phase='WAIT_BUY';s.fees+=fee;s.realized+=pnl;if(!o.protection){s.gridProfit+=pnl;s.cycles++;s.completedGridCycles++;}event(s,x,'SELL',p,qty,fee,time,pnl,o.protection?'ADAPTIVE_EXIT':'GRID');x.order=null;if(x.originalSellPrice)x.sellPrice=x.originalSellPrice;x.lastRepriceAt=null;
  }
 }
 mark(s,price,time);const target=rules.update(s,analysis,time),reason=s.config.stop>0&&s.roi<=-s.config.stop?'STOP_LOSS':target;if(reason)return close(s,reason,price,time,true);
 if(adaptive.enabled(s)){
  let changed=false;
  for(const x of s.slots.filter(x=>x.order)){
   const next=x.order.side==='SELL'&&(!x.lastRepriceAt||time-x.lastRepriceAt>=30000)?adaptive.target(s,x,s.lab.tick):null;
   if(next||x.order.side==='BUY'&&s.lab.defense?.buyPaused){
    adaptive.append(s,next?'REPRICE_SELL':'PAUSE_BUY',time,{slot:x.index,from:x.order.price,to:next||null,reason:s.lab.defense.reason});
    adaptive.append(s,'CANCEL_CONFIRMED',time,{slot:x.index,side:x.order.side,status:'SIMULATED_CANCELED'});x.order=null;changed=true;
   }
  }
  if(changed)return s;
 }
 const changes=range.adjust(s,analysis,time);
 if(changes.length){for(const {slot,kind,reason,next} of changes){adaptive.append(s,kind,time,{slot:slot.index,from:slot.order.price,to:next,reason});adaptive.append(s,'CANCEL_CONFIRMED',time,{slot:slot.index,side:'BUY',status:'SIMULATED_CANCELED'});slot.order=null;}return s;}
 const x=s.slots.find(x=>x.phase==='WAIT_SELL'&&!x.order)||[...s.slots].reverse().find(x=>x.phase==='WAIT_BUY'&&!x.order&&price>x.low&&rules.eligible(s,x));
 if(x){const side=x.phase==='WAIT_SELL'?'SELL':'BUY',next=side==='SELL'?adaptive.target(s,x,s.lab.tick):null,limit=side==='SELL'?(next||x.sellPrice):x.buyPrice,quantity=quant(side==='SELL'?x.qty*.99:Math.min(x.cash,x.budget)/Number(limit)/(1+Math.max(feeRate,.01)),s);
  if(quantity>0&&quantity*Number(limit)>=Number(s.lab.minCost||0)){
   if(next){adaptive.append(s,'SELL_ADJUSTED',time,{slot:x.index,from:x.sellPrice,to:limit,reason:s.lab.defense.reason});x.sellPrice=limit;x.lastRepriceAt=time;}
   x.order={side,price:limit,quantity,placedAt:time,status:'SIMULATED_OPEN',...(side==='SELL'&&adaptive.enabled(s)&&Number(limit)<Number(x.originalSellPrice||x.high)?{protection:true}:{})};
  }
  else{s.status='REVIEW';s.note='Quantidade virtual abaixo do mínimo da corretora; revise a estratégia.';}}

 return s;
}
module.exports={initialize,step,close};
