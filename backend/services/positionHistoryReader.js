'use strict';
const db=require('./db'),crypto=require('node:crypto'),ledger=require('./positionHistory');
const {safe}=require('./spotMarketData');
const cache=new Map(),inflight=new Map();let catalog=null,catalogPending=null,schema=null,blockedUntil=0;
const TTL=120000;
function ensure(){
 if(!schema)schema=db.query(`CREATE TABLE IF NOT EXISTS cp_position_history_pairs (
   user_id BIGINT NOT NULL,account_id BIGINT NOT NULL,fingerprint TEXT NOT NULL,symbol TEXT NOT NULL,seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
   PRIMARY KEY(user_id,account_id,fingerprint,symbol)
 )`).catch(e=>{schema=null;throw e;});return schema;
}
function limited(fn,ms=9000){
 let timer;return Promise.race([Promise.resolve().then(fn),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),ms);timer.unref?.();})]).finally(()=>clearTimeout(timer));
}
function isThrottle(e){return [418,429,-1003,-1015].includes(Number(e?.code))||[418,429].includes(Number(e?.statusCode||e?.status));}
async function read(fn){
 if(blockedUntil>Date.now())throw Error('rate');
 try{return await limited(fn);}catch(e){if(isThrottle(e))blockedUntil=Date.now()+60000;throw e;}
}
async function markets(client){
 if(catalog?.until>Date.now())return catalog.data;
 if(catalogPending)return catalogPending;
 catalogPending=read(()=>client.exchangeInfo()).then(d=>{
   if(!Array.isArray(d?.symbols)||!d.symbols.length)throw Error('catalog');
   const data=new Map(d.symbols.filter(p=>ledger.validSymbol(p.symbol)&&typeof p.baseAsset==='string'&&typeof p.quoteAsset==='string').map(p=>[p.symbol,{symbol:p.symbol,base:p.baseAsset,quote:p.quoteAsset}]));
   catalog={until:Date.now()+300000,data};return data;
 }).finally(()=>{catalogPending=null;});
 return catalogPending;
}
async function localSymbols(user,account,fingerprint){
 const q=async sql=>(await db.query(sql,[user,account])).rows;
 const results=await Promise.allSettled([
  q("SELECT DISTINCT symbol FROM robot_operations WHERE user_id=$1 AND account_id=$2"),
  q("SELECT DISTINCT state->'config'->>'symbol' AS symbol FROM grid_spot_real_sessions WHERE user_id=$1 AND account_id=$2 AND state->'config'->>'symbol'<>'LISTINGSCAN'"),
  q("SELECT DISTINCT symbol FROM market_spot_buys WHERE user_id=$1 AND account_id=$2 AND exchange='binance' AND state<>'PREVIEW'"),
  q("SELECT DISTINCT symbol FROM trades WHERE user_id=$1 AND binance_account_id=$2"),
  q("SELECT symbol,status,tp_order_id,tp_price,quantity FROM robot_operations WHERE user_id=$1 AND account_id=$2 AND status='OPEN'"),
  q("SELECT status,state FROM grid_spot_real_sessions WHERE user_id=$1 AND account_id=$2 AND status IN ('RUNNING','STOPPING','REVIEW')"),
  (async()=>{await ensure();return (await db.query('SELECT symbol FROM cp_position_history_pairs WHERE user_id=$1 AND account_id=$2 AND fingerprint=$3 ORDER BY seen_at DESC LIMIT 500',[user,account,fingerprint])).rows;})()
 ]);
 const rows=i=>results[i].status==='fulfilled'?results[i].value:[];
 return {known:[...rows(4),...rows(6),...rows(0),...rows(1),...rows(2),...rows(3)].map(r=>r.symbol),robots:rows(4),grids:rows(5),partial:results.some((r,i)=>r.status==='rejected'&&(![2,3].includes(i)||r.reason?.code!=='42P01'))};
}
async function remember(user,account,fingerprint,symbols){
 if(!symbols.length)return;
 try{await ensure();await db.query(`INSERT INTO cp_position_history_pairs(user_id,account_id,fingerprint,symbol)
  SELECT $1,$2,$3,x FROM unnest($4::text[]) AS x ON CONFLICT(user_id,account_id,fingerprint,symbol) DO UPDATE SET seen_at=NOW()`,[user,account,fingerprint,symbols.slice(0,500)]);}catch(_){}
}
async function collect(user,account,client,fingerprint,extra){
 const end=Date.now(),start=end-ledger.WINDOW;
 const [acc,orders,catalogResult,localResult]=await Promise.allSettled([read(()=>client.accountInfo()),read(()=>client.openOrders()),markets(client),localSymbols(user,account,fingerprint)]);
 const map=catalogResult.status==='fulfilled'?catalogResult.value:new Map();
 const balances=acc.status==='fulfilled'&&Array.isArray(acc.value?.balances)?acc.value.balances:[],live=orders.status==='fulfilled'&&Array.isArray(orders.value)?orders.value:[];
 const local=localResult.status==='fulfilled'?localResult.value:{known:[],robots:[],grids:[],partial:true};
 // Explicit extra also allows historical/delisted pairs; failed lookups are reported.
 const candidates=ledger.discover({balances,orders:live,known:local.known,extra,markets:map});
 const current=candidates.slice(0,ledger.MAX_PAIRS),skipped=candidates.slice(ledger.MAX_PAIRS);
 const rows=[],failed=[],truncated=[],invalid=[];
 // Limit parallel queries and stop immediately on exchange throttling.
 for(let i=0;i<current.length;i+=4){
  if(blockedUntil>Date.now()||Date.now()-end>24000){failed.push(...current.slice(i));break;}
  await Promise.all(current.slice(i,i+4).map(async symbol=>{
   try{
    const raw=await read(()=>client.myTrades({symbol,limit:ledger.MAX_FILLS}));
    if(!Array.isArray(raw))throw Error('history');
    const capped=raw.length>=ledger.MAX_FILLS,parsed=ledger.tradeLedger(raw,ledger.pairInfo(symbol,map),start,end,{truncated:capped});
    if(capped)truncated.push(symbol);if(parsed.invalid)invalid.push(symbol);
    rows.push(...parsed.rows);
   }catch(_){failed.push(symbol);}
  }));
 }
 const open=ledger.openRows(live,map),keys=new Set(open.map(o=>o.symbol+':'+o.orderId));
 for(const r of rows)r.partial=keys.has(r.symbol+':'+r.orderId);
 const planned=ledger.plannedRows(local.robots,local.grids,open,map);
 rows.sort((a,b)=>b.time-a.time||a.symbol.localeCompare(b.symbol));open.sort((a,b)=>(b.time||0)-(a.time||0));
 // Record only positively identified symbols from actual orders, balances/catalog or journal, not arbitrary bad lookup.
 await remember(user,account,fingerprint,candidates.filter(s=>map.has(s)||local.known.includes(s)||live.some(o=>o.symbol===s)||rows.some(r=>r.symbol===s)));
 return {start,end,rows,pending:[...open,...planned],summary:ledger.summarize(rows),coverage:{discovered:candidates.length,queried:current.length-failed.length,failed,truncated,invalid,skipped,balancesAvailable:acc.status==='fulfilled'&&Array.isArray(acc.value?.balances),ordersAvailable:orders.status==='fulfilled'&&Array.isArray(orders.value),catalogAvailable:catalogResult.status==='fulfilled',journalAvailable:!local.partial},scope:'BINANCE_SPOT'};
}
async function get(user,account,client,credentialVersion,extra=''){
 const fingerprint=crypto.createHash('sha256').update(String(credentialVersion)).digest('hex'),key=[user,account,fingerprint,extra].join(':');
 const previous=cache.get(key);if(previous?.until>Date.now())return previous.data;
 if(inflight.has(key))return inflight.get(key);
 if(inflight.size>=2||blockedUntil>Date.now())throw safe('Consultas de histórico ocupadas ou limitadas pela Binance. Tente novamente em instantes.',429);
 const work=collect(user,account,client,fingerprint,extra).then(data=>{
  if(cache.size>=80&&!cache.has(key))cache.delete(cache.keys().next().value);
  cache.set(key,{until:Date.now()+TTL,data});return data;
 }).finally(()=>inflight.delete(key));
 inflight.set(key,work);return work;
}
module.exports={get,collect,localSymbols};
