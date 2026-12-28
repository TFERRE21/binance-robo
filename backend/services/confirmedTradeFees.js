// Narrow read-only reconciliation: only recorded order IDs, fully filled and
// economically matched. Any missing execution or other-asset fee is explicit.
const number=v=>v===null||v===undefined||v===''?NaN:Number(v);
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=Math.max(1e-12,Math.abs(b)*1e-8);
function orderFills(order,trades,id,symbol,side){
  if(String(order?.orderId)!==String(id)||order.symbol!==symbol||order.side!==side||order.status!=='FILLED'||!Array.isArray(trades))return null;
  const matched=trades.filter(t=>String(t.orderId)===String(id)),seen=new Set(),fees=Object.create(null);
  let qty=0,quote=0;
  for(const t of matched){
    const q=number(t.qty),v=number(t.quoteQty),fee=number(t.commission);
    if(t.symbol!==symbol||t.isBuyer!==(side==='BUY')||!(q>0)||!(v>0)||!(fee>=0)||!Number.isFinite(fee)||t.id==null||seen.has(String(t.id))||!(/^[A-Z0-9]{1,30}$/i.test(t.commissionAsset||'')))return null;
    seen.add(String(t.id));qty+=q;quote+=v;if(fee>0)fees[t.commissionAsset]=(fees[t.commissionAsset]||0)+fee;
  }
  if(!matched.length||!near(qty,number(order.executedQty))||!near(quote,number(order.cummulativeQuoteQty)))return null;
  return {qty,quote,fees};
}
function reconcile(row,buyOrder,buyTrades,sellOrder,sellTrades){
  const symbol=row.symbol;
  if(!symbol.endsWith('USDT')||row.status!=='CLOSED'||row.close_reason!=='TAKE_PROFIT'||String(row.buy_order_id)===String(row.tp_order_id))return null;
  const buy=orderFills(buyOrder,buyTrades,row.buy_order_id,symbol,'BUY'),sell=orderFills(sellOrder,sellTrades,row.tp_order_id,symbol,'SELL');
  if(!buy||!sell||!near(sell.qty,number(row.quantity))||!near(buy.quote/buy.qty,number(row.buy_price))||!near(sell.quote/sell.qty,number(row.close_price)))return null;
  const base=symbol.slice(0,-4);
  // Base fee on the purchase reduces the received quantity; avoid subtracting it twice.
  const received=buy.qty-(buy.fees[base]||0);
  if(!near(received,sell.qty+(sell.fees[base]||0)))return null;
  const fees=Object.create(null);
  for(const f of [buy.fees,sell.fees])for(const [asset,qty] of Object.entries(f))fees[asset]=(fees[asset]||0)+qty;
  const other=Object.keys(fees).filter(a=>a!==base&&a!=='USDT');
  const netQuote=sell.quote-buy.quote-(fees.USDT||0);
  const cost=buy.quote+(buy.fees.USDT||0);
  return {fees,buyQuote:buy.quote,sellQuote:sell.quote,netUsdt:other.length?null:netQuote,netPercent:!other.length&&cost>0?netQuote/cost*100:null,netQuoteBeforeOtherFees:netQuote,otherFeeAssets:other};
}
module.exports={orderFills,reconcile};
