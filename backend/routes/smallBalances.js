'use strict';
const express=require('express');
const crypto=require('node:crypto');
const dust=require('../services/smallBalances');
module.exports=function createRouter({db,Binance,cryptoService,signedPost,signedGet,robotEngine,gridHasActive=require('../services/gridSpotReal').hasActive}){
  const router=express.Router();
  let schema;
  const rates=new Map();
  function ensure(){
    if(!schema)schema=db.query(`CREATE TABLE IF NOT EXISTS small_balance_batches (
      id TEXT PRIMARY KEY,user_id BIGINT NOT NULL,account_id BIGINT NOT NULL,fingerprint TEXT NOT NULL,
      items JSONB NOT NULL,state TEXT NOT NULL,result JSONB,expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    ); CREATE INDEX IF NOT EXISTS small_balance_owner ON small_balance_batches(user_id,account_id,created_at DESC)`).catch(e=>{schema=null;throw e;});
    return schema;
  }
  const user=req=>String(req.user.id||req.user.userId);
  function accountId(value){const id=String(value??'');if(!/^[1-9]\d{0,17}$/.test(id))throw dust.error('Conta Binance inválida.');return id;}
  function batchId(value){if(typeof value!=='string'||!/^[a-f0-9]{32}$/.test(value))throw dust.error('Prévia inválida. Consulte os saldos novamente.');return value;}
  function fail(res,e){const status=e.safe?e.statusCode:503;return res.status(status).json({success:false,message:e.safe?e.message:'Não foi possível consultar a Binance ou confirmar a operação. Verifique o histórico antes de tentar novamente.'});}
  const route=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){if(!e.safe)console.warn('[SMALL BALANCES]',e?.binanceCode||e?.code||'indisponível');fail(res,e);}};
  router.use((req,res,next)=>{
    res.set('Cache-Control','private, no-store');
    const key=user(req)+':'+req.method,now=Date.now();let r=rates.get(key);
    if(!r||r.until<=now){if(rates.size>=5000){for(const [k,v] of rates)if(v.until<=now)rates.delete(k);if(rates.size>=5000)rates.delete(rates.keys().next().value);}rates.set(key,r={n:0,until:now+60000});}
    if(++r.n>(req.method==='GET'?6:4))return res.status(429).json({success:false,message:'Aguarde um minuto para novas consultas.'});
    next();
  });
  async function account(q,userId,id){
    const r=await q.query('SELECT id,name,active,api_key_encrypted,api_secret_encrypted FROM binance_accounts WHERE user_id=$1 AND id=$2',[userId,id]),a=r.rows[0];
    if(!a?.active)throw dust.error('Conta Binance ativa não encontrada.',404);
    const key=cryptoService.decrypt(a.api_key_encrypted),secret=cryptoService.decrypt(a.api_secret_encrypted);
    return {name:a.name,fingerprint:crypto.createHash('sha256').update(a.api_key_encrypted+':'+a.api_secret_encrypted).digest('hex'),client:Binance({apiKey:key,apiSecret:secret,recvWindow:10000}),post:(p,params)=>signedPost(p,key,secret,params),get:(p,params)=>signedGet(p,key,secret,params)};
  }
  async function protection(q,userId,id){
    const [config,open]=await Promise.all([
      q.query('SELECT running FROM robot_configs WHERE user_id=$1 AND account_id=$2',[userId,id]),
      q.query("SELECT DISTINCT UPPER(symbol) AS symbol FROM robot_operations WHERE user_id=$1 AND account_id=$2 AND UPPER(status)='OPEN'",[userId,id])
    ]);
    const protectedAssets=new Set();let unknown=false;
    for(const {symbol} of open.rows){
      if(typeof symbol==='string'&&symbol.endsWith('USDT')&&symbol.length>4)protectedAssets.add(symbol.slice(0,-4));
      else unknown=true;
    }
    const running=config.rows.some(x=>x.running)||robotEngine.hasRunningAccount(userId,id)||await gridHasActive(userId,id,q);
    return {protectedAssets,blocked:running?'Pause os robôs desta API e aguarde o encerramento do motor antes de converter.':unknown?'Há posição aberta cujo ativo não pôde ser identificado. Regularize a conta antes de converter.':null};
  }
  async function snapshot(a){
    const [accountInfo,prices]=await Promise.all([a.client.accountInfo(),a.client.prices().catch(()=>({}))]);
    return {accountInfo,prices};
  }
  async function locked(userId,fn){
    const q=await db.connect();let acquired=false;const k='robot-start:'+userId;
    try{acquired=(await q.query('SELECT pg_try_advisory_lock(hashtext($1)) AS yes',[k])).rows[0].yes;if(!acquired)throw dust.error('Conta ocupada por outra operação. Aguarde.',409);return await fn(q);}
    finally{if(acquired)await q.query('SELECT pg_advisory_unlock(hashtext($1))',[k]).catch(()=>{});q.release();}
  }
  async function pending(q,userId,id){
    return (await q.query("SELECT id,state,result,updated_at FROM small_balance_batches WHERE user_id=$1 AND account_id=$2 AND state IN ('SENDING','UNKNOWN') ORDER BY created_at DESC LIMIT 1",[userId,id])).rows[0]||null;
  }
  function resultFrom(batch){
    return batch?.result||{converted:[],skipped:[],pending:[]};
  }
  async function write(q,batch,userId,state,result){
    await q.query('UPDATE small_balance_batches SET state=$3,result=$4,updated_at=NOW() WHERE id=$1 AND user_id=$2',[batch,userId,state,JSON.stringify(result)]);
  }
  router.get('/',route(async(req,res)=>{
    const u=user(req),id=accountId(req.query.accountId);
    await ensure();await robotEngine.ensureSchema();
    const a=await account(db,u,id);
    const [p,s,prior]=await Promise.all([protection(db,u,id),snapshot(a),pending(db,u,id)]);
    const list=await dust.discover({...s,post:a.post,protectedAssets:p.protectedAssets});
    // Keep all candidates visible, but do not create a tradable preview until the account is safe.
    const blocked=prior?'Existe uma conversão sem confirmação. Confira o extrato da Binance antes de continuar.':p.blocked;
    let previewId=null;
    if(list.candidates.length&&!blocked){
      await db.query("DELETE FROM small_balance_batches WHERE user_id=$1 AND state='PREVIEW' AND expires_at<NOW()",[u]);
      previewId=dust.requestId();
      await db.query("INSERT INTO small_balance_batches(id,user_id,account_id,fingerprint,items,state,expires_at) VALUES($1,$2,$3,$4,$5,'PREVIEW',NOW()+INTERVAL '3 minutes')",[previewId,u,id,a.fingerprint,JSON.stringify(list.candidates)]);
    }
    res.json({success:true,...list,accountId:id,accountName:a.name,previewId,blocked,maxSelection:dust.MAX_SELECTION,prior:prior?{id:prior.id,state:prior.state,updatedAt:prior.updated_at,result:resultFrom(prior)}:null});
  }));
  router.post('/convert',route(async(req,res)=>{
    const u=user(req),id=accountId(req.body?.accountId),batch=batchId(req.body?.previewId);
    if(req.body?.confirmation!=='CONFIRMAR CONVERSÃO USDT')throw dust.error('Confirme a conversão real antes de enviar.');
    await ensure();await robotEngine.ensureSchema();
    const result=await locked(u,async q=>{
      const row=(await q.query('SELECT * FROM small_balance_batches WHERE id=$1 AND user_id=$2 AND account_id=$3',[batch,u,id])).rows[0];
      if(!row)throw dust.error('Prévia não encontrada para esta conta.',404);
      if(row.state!=='PREVIEW')return resultFrom(row);
      if(new Date(row.expires_at).getTime()<=Date.now())throw dust.error('Prévia expirada. Consulte os saldos novamente.',409);
      const selected=dust.validateSelection(row.items,req.body.assets),a=await account(q,u,id);
      if(row.fingerprint!==a.fingerprint)throw dust.error('Credenciais alteradas. Consulte os saldos novamente.',409);
      if(await pending(q,u,id))throw dust.error('Confira a conversão anterior no extrato antes de continuar.',409);
      const p=await protection(q,u,id);if(p.blocked)throw dust.error(p.blocked,409);
      const claimed=await q.query("UPDATE small_balance_batches SET state='SENDING',updated_at=NOW() WHERE id=$1 AND user_id=$2 AND state='PREVIEW' AND expires_at>NOW() RETURNING id",[batch,u]);
      if(!claimed.rowCount)throw dust.error('Prévia expirada ou já utilizada.',409);
      const result={converted:[],skipped:[],pending:[]};const started=Date.now();
      try{
        const dustItems=selected.filter(x=>x.method==='DUST');
        if(dustItems.length){
          let sent=[];
          try{
            const fresh=await protection(q,u,id);if(fresh.blocked)throw dust.error(fresh.blocked,409);
            const s=await snapshot(a);
            const r=await dust.executeDustBatch({items:dustItems,...s,protectedAssets:fresh.protectedAssets,post:a.post,clientId:dust.requestId(),beforeSend:async item=>{
              await write(q,batch,u,'SENDING',{...result,pending:item.assets.map(asset=>({...item,asset,status:'UNKNOWN',reason:'Envio iniciado; aguardando confirmação.'}))});
              sent=item.assets;
            }});
            result.converted.push(...r.converted);result.skipped.push(...r.skipped);result.pending.push(...r.pending);
          }catch(e){for(const old of dustItems)result[sent.includes(old.asset)?'pending':'skipped'].push({asset:old.asset,reason:sent.includes(old.asset)?'Retorno inesperado após envio. Confira o histórico.':e.safe?e.message:dust.publicReason(e)});}
          await write(q,batch,u,'SENDING',result);
        }
        for(const old of selected.filter(x=>x.method==='CONVERT')){
          if(result.pending.length||Date.now()-started>45000){result.skipped.push({asset:old.asset,reason:'Execução interrompida. Consulte os saldos novamente.'});continue;}
          let sent=false;
          try{
            const fresh=await protection(q,u,id);if(fresh.blocked)throw dust.error(fresh.blocked,409);
            const s=await snapshot(a);
            const r=await dust.executeOne({old,...s,protectedAssets:fresh.protectedAssets,post:a.post,get:a.get,clientId:dust.requestId(),beforeSend:async item=>{
              // Persist the in-flight item before sending any irreversible request.
              await write(q,batch,u,'SENDING',{...result,pending:[{...item,status:'UNKNOWN',reason:'Envio iniciado; aguardando confirmação.'}]});
              sent=true;
            }});
            if(r.status==='SUCCESS')result.converted.push(r);
            else if(r.status==='UNKNOWN')result.pending.push(r);
            else result.skipped.push(r);
          }catch(e){result[sent?'pending':'skipped'].push({asset:old.asset,reason:sent?'Retorno inesperado após envio. Confira o histórico.':e.safe?e.message:dust.publicReason(e)});}
          await write(q,batch,u,'SENDING',result);
        }
        await write(q,batch,u,result.pending.length?'UNKNOWN':'DONE',result);
        return result;
      }catch(e){await write(q,batch,u,'UNKNOWN',result).catch(()=>{});throw e;}
    });
    res.json({success:true,...result});
  }));
  // Recovery does not trade: a user's explicit acknowledgement after checking Binance
  // releases the local safety lock. A currently executing batch cannot be acknowledged.
  router.post('/review',route(async(req,res)=>{
    const u=user(req),id=accountId(req.body?.accountId),batch=batchId(req.body?.previewId);
    if(req.body?.confirmation!=='CONFERI EXTRATO BINANCE')throw dust.error('Confira o extrato antes de liberar a consulta.');
    await ensure();
    await locked(u,async q=>{
      await account(q,u,id);
      const r=await q.query("UPDATE small_balance_batches SET state='REVIEWED',updated_at=NOW() WHERE id=$1 AND user_id=$2 AND account_id=$3 AND (state='UNKNOWN' OR (state='SENDING' AND updated_at<NOW()-INTERVAL '3 minutes')) RETURNING id",[batch,u,id]);
      if(!r.rowCount)throw dust.error('A conversão ainda está em execução ou já foi revisada. Aguarde.',409);
    });
    res.json({success:true,message:'Verificação registrada. Consulte os saldos atualizados.'});
  }));
  return router;
};
