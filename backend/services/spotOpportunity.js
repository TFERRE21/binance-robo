'use strict';
const crypto=require('node:crypto');
const {decimal,text,validateBuy}=require('./spotMarketOrders');
const {safe}=require('./spotMarketData');
const SCALE=10n**18n, ACTIVE=['ARMED','SENDING','UNKNOWN'];
function parseDraft(input){
  if(input?.confirmation!=='ATIVAR COMPRA AUTOMATICA')throw safe('Confirme a compra automática real.');
  const budget=decimal(input.budget,'Capital USDT'),hours=Number(input.hours);
  if(budget<=0n||!Number.isFinite(hours)||![1,6,24,72].includes(hours))throw safe('Informe capital positivo e validade de 1, 6, 24 ou 72 horas.');
  if(!Array.isArray(input.targets)||input.targets.length<2||input.targets.length>10)throw safe('Escolha entre 2 e 10 pares diferentes.');
  const seen=new Set(),targets=input.targets.map(t=>{
    const symbol=t?.symbol,price=decimal(t?.price,'Preço-alvo');
    if(typeof symbol!=='string'||!/^[A-Z0-9]{2,25}USDT$/.test(symbol)||seen.has(symbol)||price<=0n)throw safe('Alvos inválidos ou repetidos. Use pares USDT diferentes e preços positivos.');
    seen.add(symbol);return {symbol,price:text(price)};
  });
  return {budget:text(budget),hours,targets};
}
function reached(last,price){try{return decimal(last)>0n&&decimal(last)<=decimal(price);}catch(_){return false;}}
function candidate(targets,quotes){return targets.find(t=>reached(quotes.get(t.symbol),t.price));}
function preview(m,target,budget,free,last){
  if(m.quote!=='USDT'||m.id!==target.symbol||!m.limit)throw safe('Par Spot USDT sem negociação limite.');
  const cap=decimal(budget),price=decimal(target.price),step=decimal(m.step);
  if(cap<=0n||price<=0n||step<=0n)throw safe('Capital, preço ou incremento inválido.');
  if(decimal(free)<cap)throw safe('Saldo livre insuficiente para o capital do grupo.');
  let qty=cap*SCALE/price;qty-=qty%step;
  const v=validateBuy(m,{type:'LIMIT',price:target.price,quantity:text(qty)},free,last);
  if(decimal(v.budget)>cap)throw safe('Ordem excede o capital do grupo.');
  return {...v,timeInForce:'IOC'};
}
function finalState(v){
  if(v?.state==='FILLED')return 'FILLED';
  if(v?.state==='REJECTED')return 'FAILED';
  if(v?.state==='CANCELLED'){try{return decimal(v.filled)>0n?'PARTIAL':'NO_FILL';}catch(_){return 'UNKNOWN';}}
  return 'UNKNOWN';
}
// After the durable claim, this path can submit at most once. Reconciliation
// is read-only even when ACK, process, network or database confirmation is lost.
async function submitOnce(trader,v,id){
  let response;
  try{response=await trader.placeOpportunity(v,id);}catch(e){
    if(e.safe&&!e.unknown)return {state:'REJECTED'};
    response={state:'UNKNOWN'};
  }
  try{return await trader.lookup(v.symbol,id);}catch(_){return {...response,state:'UNKNOWN'};}
}
function publicGroup(r){return {id:r.id,accountId:String(r.account_id),budget:r.budget,targets:r.targets,state:r.state==='SENDING'?'UNKNOWN':r.state,winner:r.winner,clientId:r.client_id,filled:r.filled,spent:r.spent,reason:r.reason,createdAt:r.created_at,expiresAt:r.expires_at,updatedAt:r.updated_at};}
function createOpportunityEngine({db,marketData,account,verifyAccess,guard,locked,ensureOrders,updateOrder,notify,log=console}){
  let schema,busy=false,timer;
  function ensure(){
    if(!schema)schema=(async()=>{await ensureOrders();await db.query(`
      CREATE TABLE IF NOT EXISTS market_spot_opportunities (
        id TEXT PRIMARY KEY,user_id BIGINT NOT NULL,account_id BIGINT NOT NULL,account_fingerprint TEXT NOT NULL,
        budget TEXT NOT NULL,targets JSONB NOT NULL,state TEXT NOT NULL,winner JSONB,client_id TEXT,
        filled TEXT,spent TEXT,reason TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),expires_at TIMESTAMPTZ NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS market_spot_opportunities_active ON market_spot_opportunities(user_id,account_id) WHERE state IN ('ARMED','SENDING','UNKNOWN');
      CREATE INDEX IF NOT EXISTS market_spot_opportunities_scan ON market_spot_opportunities(state,checked_at);
      CREATE INDEX IF NOT EXISTS market_spot_opportunities_owner ON market_spot_opportunities(user_id,account_id,created_at DESC);
    `);})().catch(e=>{schema=null;throw e;});
    return schema;
  }
  const pending=async(q,u,a)=>(await q.query("SELECT 1 FROM market_spot_buys WHERE user_id=$1 AND exchange='binance' AND account_id=$2 AND state IN ('SENDING','UNKNOWN') LIMIT 1",[u,a])).rowCount;
  async function list(u,a){await ensure();return (await db.query("SELECT * FROM market_spot_opportunities WHERE user_id=$1 AND account_id=$2 ORDER BY (state IN ('ARMED','SENDING','UNKNOWN')) DESC,created_at DESC LIMIT 30",[u,a])).rows.map(publicGroup);}
  async function arm(u,a,input){
    const d=parseDraft(input);await ensure();await verifyAccess(u,'binance');
    return locked(u,'binance',a,async q=>{
      await guard(q,u,'binance',a);
      if(await pending(q,u,a))throw safe('Existe uma compra sem confirmação. Consulte o histórico.',409);
      await q.query("UPDATE market_spot_opportunities SET state='EXPIRED',updated_at=NOW() WHERE user_id=$1 AND account_id=$2 AND state='ARMED' AND expires_at<=NOW()",[u,a]);
      if((await q.query("SELECT 1 FROM market_spot_opportunities WHERE user_id=$1 AND account_id=$2 AND state IN ('ARMED','SENDING','UNKNOWN')",[u,a])).rowCount)throw safe('Já existe um grupo ativo ou aguardando conciliação nesta conta.',409);
      const acc=await account(u,'binance',a),markets=await marketData.catalog('binance'),byId=new Map(markets.map(m=>[m.id,m]));
      const m=byId.get(d.targets[0].symbol);if(!m||m.quote!=='USDT')throw safe('Par Spot USDT indisponível.');
      const balances=await acc.trader.balances(m);
      for(const t of d.targets){const pair=byId.get(t.symbol);if(!pair?.ticker?.last)throw safe('Cotação indisponível para '+t.symbol+'.');preview(pair,t,d.budget,balances.quote,pair.ticker.last);}
      await verifyAccess(u,'binance');
      const r=(await q.query("INSERT INTO market_spot_opportunities(id,user_id,account_id,account_fingerprint,budget,targets,state,expires_at) VALUES($1,$2,$3,$4,$5,$6,'ARMED',NOW()+$7::integer*INTERVAL '1 hour') RETURNING *",[crypto.randomUUID(),u,a,acc.fingerprint,d.budget,JSON.stringify(d.targets),d.hours])).rows[0];
      return publicGroup(r);
    });
  }
  async function cancel(u,a,id){await ensure();return locked(u,'binance',a,async q=>{
    const r=(await q.query("UPDATE market_spot_opportunities SET state='CANCELLED',updated_at=NOW() WHERE user_id=$1 AND account_id=$2 AND id=$3 AND state='ARMED' RETURNING *",[u,a,id])).rows[0];
    if(!r)throw safe('Grupo não está aguardando. Uma compra já enviada não pode ser desfeita por aqui.',409);return publicGroup(r);
  });}
  async function transaction(q,fn){await q.query('BEGIN');try{const r=await fn();await q.query('COMMIT');return r;}catch(e){await q.query('ROLLBACK').catch(()=>{});throw e;}}
  async function finish(q,r,v){
    const state=finalState(v);
    return transaction(q,async()=>{
      await updateOrder(q,r.user_id,r.client_id,v);
      return (await q.query("UPDATE market_spot_opportunities SET state=$2,filled=COALESCE($3,filled),spent=COALESCE($4,spent),reason=$5,updated_at=NOW(),checked_at=NOW() WHERE id=$1 AND state IN ('SENDING','UNKNOWN') RETURNING *",[r.id,state,v.filled??null,v.spent??null,state==='UNKNOWN'?'Aguardando confirmação da corretora; sem reenvio.':state==='NO_FILL'?'Preço limite não executado; grupo encerrado.':state==='FAILED'?'Corretora recusou a compra.':null])).rows[0];
    });
  }
  async function announce(r,stage){
    if(!r||!notify)return;
    const title=stage==='trigger'?'Alvo de compra atingido':'Compra por oportunidade · '+({FILLED:'executada',PARTIAL:'parcial',NO_FILL:'não executada',FAILED:'recusada',UNKNOWN:'aguardando confirmação'}[r.state]||r.state);
    const body=r.winner.symbol+' · limite '+r.winner.price+' USDT. '+(stage==='trigger'?'Demais alvos desativados; tentativa única.':r.spent?'Valor executado: '+r.spent+' USDT.':r.reason||'Consulte o histórico.');
    try{await notify(r.user_id,'opportunity',title,body,{url:'/mercado.html#smOpportunityPanel',eventKey:'opportunity:'+r.id+':'+stage,tag:'opportunity-'+r.id,priceAlert:true});}catch(e){log.warn('[opportunity] notificação indisponível');}
  }
  async function runGroup(row,quotes){
    const u=String(row.user_id),a=String(row.account_id);
    const result=await locked(u,'binance',a,async q=>{
      let r=(await q.query('SELECT * FROM market_spot_opportunities WHERE id=$1',[row.id])).rows[0];
      if(!r||!ACTIVE.includes(r.state))return;
      if(r.state!=='ARMED'){
        if(!r.client_id||!r.winner)return;
        const acc=await account(u,'binance',a);if(acc.fingerprint!==r.account_fingerprint)return;
        let v;try{v=await acc.trader.lookup(r.winner.symbol,r.client_id);}catch(_){return;}
        const updated=await finish(q,r,v);return updated&&updated.state!==r.state?{result:updated}:null;
      }
      if(Date.parse(r.expires_at)<=Date.now()){await q.query("UPDATE market_spot_opportunities SET state='EXPIRED',updated_at=NOW() WHERE id=$1 AND state='ARMED'",[r.id]);return;}
      const t=candidate(r.targets,quotes);if(!t)return;
      let acc,v;
      try{
        await verifyAccess(u,'binance');await guard(q,u,'binance',a);if(await pending(q,u,a))return;
        acc=await account(u,'binance',a);
        if(acc.fingerprint!==r.account_fingerprint){await q.query("UPDATE market_spot_opportunities SET state='CANCELLED',reason='API alterada; crie outro grupo.',updated_at=NOW() WHERE id=$1 AND state='ARMED'",[r.id]);return;}
        const m=await marketData.market('binance',t.symbol),b=await acc.trader.balances(m),fresh=await marketData.ticker('binance',t.symbol,{fresh:true});
        if(!reached(fresh.last,t.price))return;
        v=preview(m,t,r.budget,b.quote,fresh.last);await verifyAccess(u,'binance');
      }catch(e){if(e.safe)await q.query("UPDATE market_spot_opportunities SET reason=$2,updated_at=NOW() WHERE id=$1 AND state='ARMED'",[r.id,e.message]);return;}
      const clientId='cpb'+crypto.randomBytes(14).toString('hex');
      r=await transaction(q,async()=>{
        const claimed=(await q.query("UPDATE market_spot_opportunities SET state='SENDING',winner=$2,client_id=$3,reason=NULL,updated_at=NOW() WHERE id=$1 AND state='ARMED' AND expires_at>NOW() RETURNING *",[r.id,JSON.stringify(t),clientId])).rows[0];
        if(!claimed)return null;
        await q.query("INSERT INTO market_spot_buys(client_id,user_id,exchange,account_id,account_name,account_fingerprint,symbol,preview,state,expires_at) VALUES($1,$2,'binance',$3,$4,$5,$6,$7,'SENDING',NOW())",[clientId,u,a,acc.name,acc.fingerprint,t.symbol,JSON.stringify(v)]);
        return claimed;
      });
      if(!r)return;
      const outcome=await submitOnce(acc.trader,v,clientId);
      const updated=await finish(q,r,outcome);
      return {trigger:r,result:updated};
    });
    if(result?.trigger)await announce(result.trigger,'trigger');
    if(result?.result)await announce(result.result,result.result.state);
  }
  async function tick(){
    if(busy)return;busy=true;
    try{
      await ensure();
      await db.query("UPDATE market_spot_opportunities SET state='EXPIRED',updated_at=NOW() WHERE state='ARMED' AND expires_at<=NOW()");
      const rows=(await db.query("SELECT * FROM market_spot_opportunities WHERE state='ARMED' OR (state IN ('SENDING','UNKNOWN') AND updated_at<NOW()-INTERVAL '45 seconds') ORDER BY checked_at LIMIT 40")).rows;
      if(!rows.length)return;
      let quotes=new Map();if(rows.some(r=>r.state==='ARMED'))try{quotes=new Map((await marketData.catalog('binance')).map(m=>[m.id,m.ticker?.last]));}catch(_){}
      for(const r of rows){await db.query('UPDATE market_spot_opportunities SET checked_at=NOW() WHERE id=$1',[r.id]);try{await runGroup(r,quotes);}catch(_){log.warn('[opportunity] grupo não processado; permanece seguro para consulta');}}
    }catch(_){log.warn('[opportunity] ciclo indisponível');}finally{busy=false;}
  }
  function start(){if(!timer){timer=setInterval(()=>void tick(),15000);timer.unref?.();}return timer;}
  return {arm,list,cancel,tick,start,runGroup};
}
module.exports={parseDraft,reached,candidate,preview,finalState,submitOnce,createOpportunityEngine};
