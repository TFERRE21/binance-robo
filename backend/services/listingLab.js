'use strict';
const db=require('./db'),real=require('./gridSpotReal'),rules=require('./listingRules'),market=require('./listingMarket'),owner=require('./pepeLabRules'),crypto=require('node:crypto'),{safe}=require('./spotMarketData');
let schema,busy=false;
function assertOwner(id){if(!owner.owner(id))throw safe('Laboratório exclusivo do administrador.',403);}
function ensure(){
  if(!schema)schema=db.query(`CREATE TABLE IF NOT EXISTS cp_listing_paper(
    id UUID PRIMARY KEY,user_id BIGINT NOT NULL,state JSONB NOT NULL,status TEXT NOT NULL,
    revision BIGINT NOT NULL DEFAULT 0,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
    CREATE INDEX IF NOT EXISTS cp_listing_paper_active ON cp_listing_paper(user_id) WHERE status='RUNNING';`).catch(e=>{schema=null;throw e;});
  return schema;
}
const view=r=>({id:r.id,...r.state});
async function list(id){
  assertOwner(id);await ensure();
  const [paper,live,accounts,fx]=await Promise.all([
    db.query("SELECT id,state FROM cp_listing_paper WHERE user_id=$1 ORDER BY (status='RUNNING') DESC,created_at DESC LIMIT 25",[id]),
    real.list(id,{listing:true}),db.query('SELECT id,name FROM binance_accounts WHERE user_id=$1 AND active ORDER BY id',[id]),market.fx()]);
  return {paper:paper.rows.map(view),real:live,accounts:accounts.rows,fx,scan:market.status(),realAllowed:owner.canReal(id)&&process.env.ADMIN_LISTING_REAL_ENABLED!=='false'};
}
async function startPaper(id,raw){
  assertOwner(id);await ensure();const c=rules.config(raw,await market.fx(),'paper'),s=rules.create(c,Date.now()),uuid=crypto.randomUUID(),conn=await db.connect();
  try{
    await conn.query('BEGIN');await conn.query('SELECT pg_advisory_xact_lock(hashtext($1))',['listing-paper:'+id]);
    const count=await conn.query("SELECT COUNT(*)::int AS n FROM cp_listing_paper WHERE user_id=$1 AND status='RUNNING'",[id]);
    if(count.rows[0].n>=3)throw safe('Limite de três simulações simultâneas.',409);
    await conn.query('INSERT INTO cp_listing_paper(id,user_id,state,status) VALUES($1,$2,$3,$4)',[uuid,id,JSON.stringify(s),s.status]);await conn.query('COMMIT');
    return {id:uuid,...s};
  }catch(e){await conn.query('ROLLBACK').catch(()=>{});throw e;}finally{conn.release();}
}
async function startReal(id,raw){
  assertOwner(id);await ensure();
  const rows=(await db.query('SELECT state FROM cp_listing_paper WHERE user_id=$1 ORDER BY created_at DESC LIMIT 25',[id])).rows;
  if(!rows.some(r=>rules.qualify(r.state,raw,Date.now())))throw safe('Teste estes parâmetros em simulação ao vivo por pelo menos 30 minutos, com compra e venda virtuais concluídas.',409);
  return real.startListing(id,raw);
}
async function stop(id,uuid,mode,confirmation){
  assertOwner(id);
  if(mode==='real'){
    if(confirmation!=='ENCERRAR LISTAGENS REAL')throw safe('Confirme o encerramento.');
    return real.stop(id,uuid,'ENCERRAR GRID REAL',{listing:true});
  }
  await ensure();const conn=await db.connect();
  try{
    await conn.query('BEGIN');const row=(await conn.query('SELECT state FROM cp_listing_paper WHERE id=$1 AND user_id=$2 FOR UPDATE',[uuid,id])).rows[0];
    if(!row)throw safe('Simulação não encontrada.',404);
    const s=row.state;if(s.status==='RUNNING'){s.slots[0].order=null;s.status='STOPPED';s.listing.stage='DONE';s.endedAt=Date.now();}
    await conn.query('UPDATE cp_listing_paper SET state=$3,status=$4,revision=revision+1 WHERE id=$1 AND user_id=$2',[uuid,id,JSON.stringify(s),s.status]);await conn.query('COMMIT');return {id:uuid,...s};
  }catch(e){await conn.query('ROLLBACK').catch(()=>{});throw e;}finally{conn.release();}
}
async function radar(id,raw){assertOwner(id);return market.radar(rules.settings(raw));}
async function tick(){
  if(busy)return;busy=true;
  try{
    await ensure();const rows=(await db.query("SELECT id,user_id,state,revision FROM cp_listing_paper WHERE status='RUNNING' ORDER BY created_at")).rows;
    for(const r of rows){
      try{
        const s=r.state,settings=s.config.listing.settings,k=s.config.symbol;
        if(!owner.owner(r.user_id)){s.status='STOPPED';s.slots[0].order=null;}
        else{
          const [candidate,quote]=await Promise.all([
            !s.buys?market.opportunity(settings,k):null,
            k!==rules.AUTO?market.quote(k).catch(()=>null):null]);
          rules.paperStep(s,candidate,quote,Date.now());
        }
        await db.query("UPDATE cp_listing_paper SET state=$2,status=$3,revision=revision+1 WHERE id=$1 AND revision=$4 AND status='RUNNING'",[r.id,JSON.stringify(s),s.status,r.revision]);
      }catch(_){/* public data outage: wait for the next sample */}
    }
  }catch(_){console.warn('[LISTING LAB] aguardando dados.');}finally{busy=false;}
}
function run(){
  market.sweep();tick();
  const discovery=setInterval(()=>market.sweep(),20000);discovery.unref();
  return setInterval(tick,15000).unref();
}
module.exports={list,startPaper,startReal,stop,radar,run};
