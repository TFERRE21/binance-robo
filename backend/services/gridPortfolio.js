'use strict';
// Shared real-grid portfolio accounting. Only an independently confirmed open
// BUY lock can be deducted from a session's USDT commitment (Binance free excludes it).
const ACTIVE=['RUNNING','STOPPING','REVIEW'],MAX_ACTIVE=5;
const safe=(message,status=409)=>Object.assign(Error(message),{safe:true,status});
const number=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))&&Number(v)>=0?Number(v):null;
function sameAccount(row,accountId,fingerprint,uid){
 return String(row.account_id)===String(accountId)||(!!fingerprint&&row.state.fingerprint===fingerprint)||(!!uid&&String(row.state.walletUid||'')===String(uid));
}
function commitment(s,orders){
 const cash=number(s.reserve),exit=number(s.exit?.cash??0);
 if(cash===null||exit===null||!Array.isArray(s.slots))throw safe('Não foi possível conferir o capital reservado dos grids.');
 let reserved=cash+exit;
 for(const x of s.slots){
  const v=number(x.cash);if(v===null)throw safe('Capital reservado de uma grade não identificado.');
  let locked=0;
  if(x.order?.side==='BUY'&&Array.isArray(orders)){
   const o=orders.find(o=>o.symbol===s.config.symbol&&o.side==='BUY'&&['NEW','PARTIALLY_FILLED'].includes(o.status)&&
     (x.order.id?String(o.orderId)===String(x.order.id):x.order.clientId&&o.clientOrderId===x.order.clientId));
   if(o&&number(o.price)===number(x.order.price)&&number(o.origQty)===number(x.order.quantity)){
    const qty=number(o.origQty),filled=number(o.executedQty),p=number(o.price);
    if(qty!==null&&filled!==null&&p!==null&&filled<=qty)locked=(qty-filled)*p;
   }
  }
  // Unreconciled fills may over-reserve, never release capital prematurely.
  reserved+=Math.max(0,v-locked);
 }
 return reserved;
}
function allocation(rows,accountId,fingerprint,uid,free,orders){
 const f=number(free);if(f===null)throw safe('Saldo USDT livre não confirmado.',503);
 const peers=rows.filter(r=>sameAccount(r,accountId,fingerprint,uid));
 const reserved=peers.reduce((sum,r)=>sum+commitment(r.state,orders),0);
 const capital=peers.reduce((sum,r)=>{const c=number(r.state.config.capital);if(c===null)throw safe('Capital de grid não confirmado.');return sum+c;},0);
 return {available:Math.max(0,Math.floor((f-reserved+1e-9)*1e8)/1e8),reserved,capital,peers};
}
function assertStart(rows,allocation,symbol,capital){
 if(rows.length>=MAX_ACTIVE)throw safe('Limite de '+MAX_ACTIVE+' grids reais simultâneos atingido.');
 if(allocation.peers.some(r=>r.state.config.symbol===symbol))throw safe('Já existe um grid real deste par nesta conta. Escolha outra moeda ou encerre o anterior.');
 if(capital>allocation.available+1e-8)throw safe('Saldo USDT livre para novos grids insuficiente após o capital reservado pelas estratégias ativas.');
}
async function activeRows(q,userId){return (await q.query("SELECT id,account_id,state FROM grid_spot_real_sessions WHERE user_id=$1 AND status=ANY($2::text[])",[userId,ACTIVE])).rows;}
module.exports={ACTIVE,MAX_ACTIVE,sameAccount,commitment,allocation,assertStart,activeRows};
