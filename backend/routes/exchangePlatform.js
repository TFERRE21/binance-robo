'use strict';
const express=require('express'),crypto=require('node:crypto');
const auth=require('../middleware/auth'),db=require('../services/db');
const {createMarketData}=require('../services/spotMarketData');
const {buildRates}=require('../services/marketBrl');
const P=require('../services/exchangePlatform');
const deposits=require('../services/exchangeDeposits');
const transfero=require('../services/transferoSandbox').createTransferoSandbox();
const router=express.Router(),market=createMarketData(),idPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const user=req=>String(req.user.id||req.user.userId);
const admin=req=>!!process.env.ADMIN_USER_ID&&String(process.env.ADMIN_USER_ID).trim()===user(req);
const route=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){if(!e.safe)console.error('[EXCHANGE DEMO]',e.message);res.status(e.safe?e.status:503).json({success:false,message:e.safe?e.message:'Serviço temporariamente indisponível. Consulte o histórico antes de repetir.'});}};
router.use(auth);
const limits=new Map();
router.use((req,res,next)=>{
  res.set('Cache-Control','private, no-store');
  const k=user(req)+':'+req.method,now=Date.now();let r=limits.get(k);
  if(!r||r.until<=now){if(limits.size>=5000){for(const [a,b] of limits)if(b.until<=now)limits.delete(a);if(limits.size>=5000)limits.delete(limits.keys().next().value);}limits.set(k,r={until:now+60000,n:0});}
  if(++r.n>(req.method==='GET'?60:12))return res.status(429).json({success:false,message:'Aguarde um minuto para novas consultas.'});next();
});
let schema;
function ensure(){
  if(!schema)schema=db.query(`
    CREATE TABLE IF NOT EXISTS exchange_demo_balances (
      user_id BIGINT NOT NULL,asset TEXT NOT NULL,units NUMERIC(38,0) NOT NULL CHECK(units>=0),PRIMARY KEY(user_id,asset)
    );
    CREATE TABLE IF NOT EXISTS exchange_demo_operations (
      id UUID PRIMARY KEY,user_id BIGINT NOT NULL,quote JSONB NOT NULL,state TEXT NOT NULL CHECK(state IN ('PREVIEW','CONFIRMED')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),expires_at TIMESTAMPTZ NOT NULL,confirmed_at TIMESTAMPTZ,
      volume_units NUMERIC(38,0) NOT NULL DEFAULT 0 CHECK(volume_units>=0),
      fee_units NUMERIC(38,0) NOT NULL DEFAULT 0 CHECK(fee_units>=0)
    );
    CREATE INDEX IF NOT EXISTS exchange_demo_ops_owner ON exchange_demo_operations(user_id,state,created_at DESC);
  `).catch(e=>{schema=null;throw e;});
  return schema;
}
async function prices(){
  const list=await market.catalog('binance'),rates=buildRates(list),out=Object.create(null);
  for(const r of list){
    if(r.quote!=='USDT'||!r.ticker||!P.asset(r.base)||r.base==='BRL')continue;
    const price=rates[r.base]?.rate;
    if(Number.isFinite(price)&&price>=1e-8)out[r.base]={asset:r.base,priceBrl:price,priceUsdt:Number(r.ticker.last),change:r.ticker.change,volume:Number(r.ticker.volume)||0};
  }
  if(rates.USDT?.rate>0)out.USDT={asset:'USDT',priceBrl:rates.USDT.rate,priceUsdt:1,change:null,volume:null};
  if(!Object.keys(out).length)throw P.fail('Cotações em reais indisponíveis.',503);
  return out;
}
function op(r){return {id:r.id,state:r.state,createdAt:r.created_at,confirmedAt:r.confirmed_at,expiresAt:r.expires_at,...P.present(r.quote)};}
async function balances(q,u){return Object.fromEntries((await q.query('SELECT asset,units::text FROM exchange_demo_balances WHERE user_id=$1',[u])).rows.map(r=>[r.asset,r.units]));}
router.get('/status',route(async(req,res)=>{
  const name=(await db.query('SELECT name FROM users WHERE id=$1',[user(req)])).rows[0]?.name||'Minha conta';
  res.json({success:true,account:name,real:P.realStatus(),demo:{enabled:true,feeBps:P.feeBps()},admin:admin(req)});
}));
router.get('/market',route(async(req,res)=>{res.json({success:true,source:'Binance · dados públicos de referência, não ofertas do CriptoPro',asOf:new Date().toISOString(),assets:Object.values(await prices()).sort((a,b)=>(b.volume||0)-(a.volume||0))});}));
router.get('/demo/wallet',route(async(req,res)=>{
  await ensure();const u=user(req),b=await balances(db,u);
  const history=(await db.query("SELECT * FROM exchange_demo_operations WHERE user_id=$1 AND state='CONFIRMED' ORDER BY confirmed_at DESC LIMIT 100",[u])).rows;
  res.json({success:true,mode:'DEMO',balances:Object.entries(b).filter(([,v])=>BigInt(v)>0n).map(([asset,v])=>({asset,amount:P.decimal(v)})),history:history.map(op)});
}));
router.post('/demo/preview',route(async(req,res)=>{
  if(req.body?.mode!=='DEMO')throw P.fail('Confirme que esta operação é exclusivamente virtual.',403);
  const input=req.body,ref=['BUY','SELL','SWAP','SEND','RECEIVE'].includes(input.action)?await prices():{},rates=Object.fromEntries(Object.values(ref).map(a=>[a.asset,a.priceBrl]));
  const quote=P.quote(input,rates,P.feeBps());await ensure();const u=user(req),id=crypto.randomUUID();
  P.applyBalances(await balances(db,u),quote);
  await db.query("DELETE FROM exchange_demo_operations WHERE user_id=$1 AND state='PREVIEW' AND expires_at<NOW()",[u]);
  const r=(await db.query("INSERT INTO exchange_demo_operations(id,user_id,quote,state,expires_at) VALUES($1,$2,$3,'PREVIEW',NOW()+INTERVAL '90 seconds') RETURNING *",[id,u,JSON.stringify(quote)])).rows[0];
  res.json({success:true,preview:op(r)});
}));
router.post('/demo/confirm',route(async(req,res)=>{
  const {mode,id,confirmation}=req.body||{};
  if(mode!=='DEMO'||confirmation!=='CONFIRMAR OPERACAO VIRTUAL'||typeof id!=='string'||!idPattern.test(id))throw P.fail('Confirmação virtual inválida.');
  await ensure();const u=user(req),q=await db.connect();
  try{
    await q.query('BEGIN');
    await q.query('SELECT pg_advisory_xact_lock(hashtext($1))',['exchange-demo:'+u]);
    const r=(await q.query('SELECT *,expires_at>NOW() AS valid FROM exchange_demo_operations WHERE id=$1 AND user_id=$2 FOR UPDATE',[id,u])).rows[0];
    if(!r)throw P.fail('Prévia não encontrada.',404);
    if(r.state==='CONFIRMED'){await q.query('COMMIT');return res.json({success:true,operation:op(r)});}
    if(!r.valid)throw P.fail('Prévia expirada. Consulte novamente.',409);
    const before=await balances(q,u),after=P.applyBalances(before,r.quote);
    for(const [asset,value] of Object.entries(after))if(before[asset]!==value)await q.query('INSERT INTO exchange_demo_balances(user_id,asset,units) VALUES($1,$2,$3) ON CONFLICT(user_id,asset) DO UPDATE SET units=EXCLUDED.units',[u,asset,value]);
    const updated=(await q.query("UPDATE exchange_demo_operations SET state='CONFIRMED',confirmed_at=NOW(),volume_units=$3,fee_units=$4 WHERE id=$1 AND user_id=$2 RETURNING *",[id,u,r.quote.volumeUnits,r.quote.feeUnits])).rows[0];
    await q.query('COMMIT');res.json({success:true,operation:op(updated)});
  }catch(e){await q.query('ROLLBACK').catch(()=>{});throw e;}finally{q.release();}
}));
// Read-only real deposit availability; keep this route before the real wildcard.
router.get('/real/deposits/status',route(async(req,res)=>{
  const name=(await db.query('SELECT name FROM users WHERE id=$1',[user(req)])).rows[0]?.name||'Minha conta';
  res.json({success:true,account:name,deposits:deposits.realDepositStatus()});
}));
router.post('/real/deposits/prepare',(_req,res)=>res.status(503).json(deposits.rejectDeposit()));
// No amount, real wallet address, bank detail or payment is accepted by this route.
router.all('/real/*',(_req,res)=>res.status(503).json({success:false,code:'PARTNER_NOT_CONFIGURED',message:P.realStatus().reason}));
router.get('/admin/summary',route(async(req,res)=>{
  if(!admin(req))throw P.fail('Acesso administrativo não autorizado.',403);
  await ensure();const r=(await db.query("SELECT COUNT(*)::text AS count,COUNT(DISTINCT user_id)::text AS users,COALESCE(SUM(volume_units),0)::text AS volume,COALESCE(SUM(fee_units),0)::text AS fees FROM exchange_demo_operations WHERE state='CONFIRMED'")).rows[0];
  res.json({success:true,real:P.realStatus(),demo:{operations:r.count,users:r.users,volumeBrl:P.decimal(r.volume),feesBrl:P.decimal(r.fees),feeBps:P.feeBps()}});
}));
// Connection diagnostic only. No browser credentials, account data or transfer endpoints.
router.get('/admin/provider',route(async(req,res)=>{
  if(!admin(req))throw P.fail('Acesso administrativo não autorizado.',403);
  res.json({success:true,provider:transfero.status()});
}));
router.post('/admin/provider/check',route(async(req,res)=>{
  if(!admin(req))throw P.fail('Acesso administrativo não autorizado.',403);
  if(req.body?.confirmation!=='TESTAR SANDBOX'||Object.keys(req.body||{}).length!==1)throw P.fail('Use somente a confirmação de teste; segredos devem ficar no servidor.');
  const diagnostic=await transfero.check();
  res.json({success:true,provider:transfero.status(),diagnostic});
}));
module.exports=router;
