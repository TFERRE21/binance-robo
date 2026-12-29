'use strict';
const db=require('./db');
const {getUserAccess,canOperate}=require('./accessPolicy');
const {createMarketData,INTERVALS}=require('./spotMarketData');
const grid=require('./gridSpot'),{MAX_ACTIVE}=require('./gridPortfolio');
const market=createMarketData();
let schema,workerBusy=false;
function ensure(){
  if(!schema)schema=db.query(`CREATE TABLE IF NOT EXISTS grid_spot_sessions (
    id UUID PRIMARY KEY,user_id BIGINT NOT NULL,state JSONB NOT NULL,status TEXT NOT NULL,
    revision BIGINT NOT NULL DEFAULT 0,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE INDEX IF NOT EXISTS grid_spot_paper_user_active ON grid_spot_sessions(user_id) WHERE status='RUNNING';
  DROP INDEX IF EXISTS grid_spot_one_active;
  CREATE INDEX IF NOT EXISTS grid_spot_owner ON grid_spot_sessions(user_id,created_at DESC);
  CREATE INDEX IF NOT EXISTS grid_spot_active ON grid_spot_sessions(updated_at) WHERE status='RUNNING'`).catch(e=>{schema=null;throw e;});
  return schema;
}
async function pair(symbol){
  const p=await market.market('binance',grid.symbol(symbol));
  if(p.quote!=='USDT')throw fail('Selecione um par Spot com USDT.');
  return p;
}
async function pairs(){
  return (await market.catalog('binance')).filter(p=>p.quote==='USDT').map(p=>({symbol:p.id,base:p.base,quote:p.quote,change:p.ticker?.change??null,price:p.ticker?.last??null,volume:p.ticker?.volume??null,high:p.ticker?.high??null,low:p.ticker?.low??null,
    limit:p.limit,tick:p.tick,step:p.step,minQty:p.minQty,maxQty:p.maxQty,minPrice:p.minPrice,maxPrice:p.maxPrice,minCost:p.minCost,maxCost:p.maxCost}));
}
async function candles(symbol,interval){
  await pair(symbol);const bars=await market.candles('binance',symbol,interval);
  return {rows:bars.map(b=>[b.time*1000,b.open,b.high,b.low,b.close,b.volume]),updatedAt:Date.now()};
}
async function quote(symbol='BTCUSDT'){
  await pair(symbol);
  const t=await market.ticker('binance',symbol,{fresh:true});
  const price=Number(t.last);if(!Number.isFinite(price)||price<=0)throw Error('Cotação indisponível');
  return {symbol,price,time:Date.now(),change:t.change};
}
async function fx(){
  try{const t=await market.ticker('binance','USDTBRL');const n=Number(t.last);return n>0&&Number.isFinite(n)?n:null;}catch(_){return null;}
}
const fail=(message,status=400)=>Object.assign(Error(message),{safe:true,status});
const view=row=>({id:row.id,...row.state});
async function checkMinimum(c){
  const p=await pair(c.symbol);
  const min=Number(p.minCost||p.minMarketCost||0);
  if(min>0&&c.capital/c.grids/(1+c.fee)<min)throw fail('Capital por grid abaixo do valor mínimo de ordem atual da Binance ('+min+' USDT). Reduza o número de grids ou aumente o capital virtual.');
}
async function list(userId){
  await ensure();
  const r=await db.query("SELECT id,state FROM grid_spot_sessions WHERE user_id=$1 ORDER BY (status='RUNNING') DESC,created_at DESC LIMIT 20",[userId]);return r.rows.map(view);
}
async function start(userId,c){
  await ensure();await checkMinimum(c);const q=await quote(c.symbol),s=grid.init(c,q.price,q.time);
  const conn=await db.connect();
  try{
    await conn.query('BEGIN');await conn.query('SELECT pg_advisory_xact_lock(hashtext($1))',['grid-paper:'+userId]);
    const count=await conn.query("SELECT COUNT(*)::int AS n FROM grid_spot_sessions WHERE user_id=$1 AND status='RUNNING'",[userId]);
    if(count.rows[0].n>=MAX_ACTIVE)throw fail('Limite de '+MAX_ACTIVE+' simulações simultâneas atingido.',409);
    const r=await conn.query('INSERT INTO grid_spot_sessions(id,user_id,state,status) VALUES($1,$2,$3,$4) RETURNING id,state',[require('node:crypto').randomUUID(),userId,JSON.stringify(s),s.status]);
    await conn.query('COMMIT');return view(r.rows[0]);
  }catch(e){await conn.query('ROLLBACK').catch(()=>{});throw e;}finally{conn.release();}
}
async function stop(userId,id){
  await ensure();
  const conn=await db.connect();
  try{
    await conn.query('BEGIN');
    const r=await conn.query('SELECT id,state FROM grid_spot_sessions WHERE id=$1 AND user_id=$2 FOR UPDATE',[id,userId]);
    if(!r.rowCount)throw fail('Simulação não encontrada.',404);
    const s=grid.stop(r.rows[0].state);
    await conn.query('UPDATE grid_spot_sessions SET state=$3,status=$4,revision=revision+1,updated_at=NOW() WHERE id=$1 AND user_id=$2',[id,userId,JSON.stringify(s),s.status]);
    await conn.query('COMMIT');return {id,...s};
  }catch(e){await conn.query('ROLLBACK').catch(()=>{});throw e;}finally{conn.release();}
}
async function history(interval,c){
  if(!['15m','1h','4h','1d'].includes(interval))throw fail('Intervalo inválido.');
  await checkMinimum(c);
  const bars=await market.candles('binance',c.symbol,interval),now=Date.now();
  const closed=bars.filter(b=>(b.time+INTERVALS[interval])*1000<=now).map(b=>({...b,time:b.time+INTERVALS[interval]}));
  return {state:grid.backtest(c,closed),observations:closed.length,interval,from:closed[0]?.time*1000,to:closed.at(-1)?.time*1000};
}
async function tick(){
  if(workerBusy)return;workerBusy=true;
  try{
    await ensure();
    const rows=(await db.query("SELECT id,user_id,state,revision FROM grid_spot_sessions WHERE status='RUNNING' ORDER BY updated_at ASC")).rows;
    if(!rows.length)return;
    // Share a quote only between sessions of the same symbol.
    const quotes=new Map();
    for(const r of rows){
      try{
        let s;
        if(!canOperate(await getUserAccess(r.user_id))){s=grid.stop(r.state);s.status='ACCESS_EXPIRED';}
        else{
          const symbol=grid.symbol(r.state.config.symbol);
          if(!quotes.has(symbol))quotes.set(symbol,quote(symbol));
          const q=await quotes.get(symbol);s=grid.advance(r.state,q.price,q.time);
        }
        // Optimistic compare-and-swap prevents duplicate fills across workers or after a manual stop.
        await db.query("UPDATE grid_spot_sessions SET state=$3,status=$4,revision=revision+1,updated_at=NOW() WHERE id=$1 AND revision=$2 AND status='RUNNING'",[r.id,r.revision,JSON.stringify(s),s.status]);
      }catch(e){console.error('[GRID SPOT] Falha ao atualizar simulação:',e.message);}
    }
  }catch(e){console.warn('[GRID SPOT] Aguardando dados:',e.message);}finally{workerBusy=false;}
}
function run(){tick();return setInterval(tick,15000).unref();}
module.exports={list,start,stop,history,quote,fx,run,pairs,candles,pair};
