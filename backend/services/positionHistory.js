'use strict';
// Read-only Spot ledger. Discovery is bounded: Binance myTrades requires a symbol.
// No private write/order/cancel calls; no simulated executions in the ledger.
const DAY=86400000,WINDOW=15*DAY,MAX_PAIRS=32,MAX_FILLS=1000;
const num=v=>v==null||v===''?NaN:Number(v);
const positive=v=>Number.isFinite(num(v))&&num(v)>0;
const validSymbol=s=>typeof s==='string'&&/^[\p{L}\p{N}]{2,30}$/u.test(s);
const validAsset=s=>typeof s==='string'&&/^[\p{L}\p{N}]{1,30}$/u.test(s);
const validId=v=>typeof v==='string'?/^\d+$/.test(v):Number.isSafeInteger(v)&&v>=0;
const zeroish=(x,y)=>Math.abs(x-y)<=Math.max(1e-12,Math.abs(y)*1e-9);
function pairInfo(symbol,markets){
 const p=markets.get(symbol);
 return p||{symbol,base:symbol.endsWith('USDT')?symbol.slice(0,-4):null,quote:symbol.endsWith('USDT')?'USDT':null};
}
function normalizeTrade(t,symbol){
 const q=num(t.qty),value=num(t.quoteQty),fee=num(t.commission),time=num(t.time);
 if((t.symbol&&t.symbol!==symbol)||!validId(t.id)||!validId(t.orderId)||typeof t.isBuyer!=='boolean'||!positive(q)||!positive(value)||!positive(t.price)||!Number.isSafeInteger(time)||time<=0||!Number.isFinite(fee)||fee<0||typeof t.commissionAsset!=='string'||(fee>0&&!validAsset(t.commissionAsset)))return null;
 return {id:String(t.id),orderId:String(t.orderId),symbol,side:t.isBuyer?'BUY':'SELL',qty:q,value,fee,feeAsset:t.commissionAsset,time};
}
function tradeLedger(raw,market,start,end,{truncated=false}={}){
 const trades=[],seen=new Set();let invalid=0;
 for(const t of raw){const row=normalizeTrade(t,market.symbol);if(!row){invalid++;continue;}if(seen.has(row.id))continue;seen.add(row.id);if(row.time<=end)trades.push(row);}
 trades.sort((a,b)=>a.time-b.time||(BigInt(a.id)<BigInt(b.id)?-1:1));
 const grouped=new Map();let inventory=0,cost=0,otherBasis=0,unknownBasis=truncated||invalid>0||!market.base||market.quote!=='USDT';
 for(const t of trades){
  const baseFee=t.feeAsset===market.base?t.fee:0,quoteFee=t.feeAsset===market.quote?t.fee:0,otherFee=t.fee>0&&t.feeAsset!==market.base&&t.feeAsset!==market.quote;
  let pnl=null,basis=null,other=false;
  if(t.side==='BUY'){
   const received=t.qty-baseFee;if(received>0){inventory+=received;cost+=t.value+quoteFee;if(otherFee)otherBasis+=received;}else unknownBasis=true;
  }else{
   const spent=t.qty+baseFee;
   if(!unknownBasis&&inventory>0&&(inventory>=spent||zeroish(inventory,spent))){
    const fraction=Math.min(1,spent/inventory);basis=cost*fraction;pnl=t.value-quoteFee-basis;other=otherFee||otherBasis>0;
   }
   if(inventory>0){const fraction=Math.min(1,spent/inventory);inventory=Math.max(0,inventory-spent);cost*=1-fraction;otherBasis*=1-fraction;if(zeroish(inventory,0)){inventory=0;cost=0;otherBasis=0;}}
   // Insufficient basis is not a zero-cost sale. Later purchases can begin a new identifiable lot.
  }
  if(t.time<start)continue;
  const key=t.orderId+':'+t.side;
  const row=grouped.get(key)||{symbol:t.symbol,quote:market.quote,orderId:t.orderId,side:t.side,time:t.time,qty:0,value:0,fees:{},fills:0,pnl:t.side==='SELL'?0:null,basis:t.side==='SELL'?0:null,otherFee:false};
  row.time=Math.max(row.time,t.time);row.qty+=t.qty;row.value+=t.value;row.fills++;
  if(t.fee>0)row.fees[t.feeAsset]=(row.fees[t.feeAsset]||0)+t.fee;
  if(t.side==='SELL'){row.pnl=row.pnl==null||pnl==null?null:row.pnl+pnl;row.basis=row.basis==null||basis==null?null:row.basis+basis;row.otherFee=row.otherFee||other;}
  grouped.set(key,row);
 }
 return {invalid,rows:[...grouped.values()].map(r=>({...r,price:r.value/r.qty,roi:r.basis>0&&r.pnl!==null?100*r.pnl/r.basis:null}))};
}
function openRows(orders,markets){
 return orders.filter(o=>validSymbol(o.symbol)&&validId(o.orderId)&&['BUY','SELL'].includes(o.side)&&['NEW','PARTIALLY_FILLED','PENDING_CANCEL','PENDING_NEW'].includes(o.status)&&positive(o.origQty)&&num(o.executedQty)>=0&&num(o.origQty)>num(o.executedQty)).map(o=>{
  const p=pairInfo(o.symbol,markets),qty=num(o.origQty)-num(o.executedQty),price=positive(o.price)?num(o.price):null;
  return {symbol:o.symbol,quote:p.quote,side:o.side,orderId:String(o.orderId),source:'Binance',status:o.status,price,stopPrice:positive(o.stopPrice)?num(o.stopPrice):null,qty,value:price!==null?qty*price:null,executed:num(o.executedQty),time:positive(o.time)?num(o.time):null};
 });
}
function plannedRows(robots,grids,opened,markets){
 const ids=new Set(opened.map(r=>r.symbol+':'+r.orderId)),out=[];
 for(const r of robots){
  if(!validSymbol(r.symbol)||r.status!=='OPEN'||!positive(r.tp_price)||!positive(r.quantity))continue;
  if(r.tp_order_id?ids.has(r.symbol+':'+r.tp_order_id):opened.some(o=>o.symbol===r.symbol&&o.side==='SELL'&&zeroish(o.price,num(r.tp_price))))continue;
  out.push({symbol:r.symbol,quote:pairInfo(r.symbol,markets).quote,side:'SELL',price:num(r.tp_price),qty:num(r.quantity),value:num(r.tp_price)*num(r.quantity),source:'Robô',status:'PLANNED',orderId:r.tp_order_id?String(r.tp_order_id):null,time:null});
 }
 for(const g of grids){
  const s=g.state||{},symbol=s.config?.symbol;if(!validSymbol(symbol)||s.config?.mode!=='real'||!Array.isArray(s.slots)||!['RUNNING','STOPPING','REVIEW'].includes(g.status))continue;
  for(const x of s.slots){
   const o=x.order;if(o?.id&&ids.has(symbol+':'+o.id))continue;
   if(!o&&g.status!=='RUNNING')continue;
   const side=o?.side||(x.phase==='WAIT_SELL'?'SELL':x.phase==='WAIT_BUY'?'BUY':null);if(!['BUY','SELL'].includes(side))continue;
   const price=num(o?.price??(side==='BUY'?x.buyPrice:x.sellPrice)),qty=o?num(o.quantity)-Math.max(0,num(o.filled)||0):side==='SELL'?num(x.qty):null;
   if(!positive(price))continue;
   const value=positive(qty)?qty*price:side==='BUY'&&positive(x.budget)&&positive(x.cash)?Math.min(num(x.budget),num(x.cash)):null;
   out.push({symbol,quote:pairInfo(symbol,markets).quote,side,price,qty:positive(qty)?qty:null,value,source:'Grid Spot',status:o?'UNCONFIRMED':side==='BUY'&&x.tranche==='reserve'&&!s.lab?.released?'RESERVED':'PLANNED',orderId:o?.id?String(o.id):null,time:null,grid:x.index+1});
  }
 }
 return out;
}
function summarize(rows){
 const buys=rows.filter(r=>r.side==='BUY'),sells=rows.filter(r=>r.side==='SELL'),matched=sells.filter(r=>r.quote==='USDT'&&Number.isFinite(r.pnl)&&r.basis>0);
 const gain=matched.reduce((n,r)=>n+Math.max(0,r.pnl),0),loss=matched.reduce((n,r)=>n+Math.min(0,r.pnl),0),basis=matched.reduce((n,r)=>n+r.basis,0);
 return {buys:buys.length,sells:sells.length,matched:matched.length,unmatched:sells.length-matched.length,otherFeeOrders:matched.filter(r=>r.otherFee).length,gain:matched.length?gain:null,loss:matched.length?loss:null,net:matched.length?gain+loss:null,roi:basis>0?100*(gain+loss)/basis:null};
}
function discover({balances,orders,known,extra,markets}){
 const candidates=new Set();const add=s=>{if(validSymbol(s))candidates.add(s);};
 if(extra)add(extra);
 orders.forEach(o=>add(o.symbol));
 for(const b of balances){if(validAsset(b.asset)&&b.asset!=='USDT'&&(num(b.free)+num(b.locked)>0)){const symbol=b.asset+'USDT';if(markets.has(symbol)||!markets.size)add(symbol);}}
 known.forEach(s=>add(s));return [...candidates];
}
module.exports={WINDOW,MAX_PAIRS,MAX_FILLS,validSymbol,pairInfo,tradeLedger,openRows,plannedRows,summarize,discover};
