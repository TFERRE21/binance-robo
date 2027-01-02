'use strict';
const express=require('express'),router=express.Router(),crypto=require('node:crypto');
const db=require('../services/db'),{decrypt}=require('../services/cryptoService');
const externalAccounts=require('../services/exchangeAccounts'),externalRobots=require('../services/externalRobotEngine');
const {liveAllowed}=require('../services/externalRobotPolicy');
const {getUserAccess,canOperate}=require('../services/accessPolicy');
const {EXCHANGES,validExchange,validSymbol,createMarketData,safe}=require('../services/spotMarketData');
const {validateBuy,createTrader,executionAverageFromTotals}=require('../services/spotMarketOrders');
const marketData=createMarketData();
const lowWindows=require('../services/marketLowWindows');
const scanLowWindows=lowWindows.createLowWindows(marketData),scanLowSignals=lowWindows.createNearLowSignals(marketData);
const scanRadar=require("../services/marketBuyRadar").createRadar(marketData);
const assetInfo=require('../services/marketAssetInfo').sharedMarketAssetInfo;
const {buildRates}=require('../services/marketBrl');
const {calculate,createExplainer}=require('../services/marketTechnicalAnalysis');
const explain=createExplainer(),analysisLimits=new Map();
const idPattern=/^[1-9]\d{0,17}$/,orderPattern=/^cpb[a-f0-9]{28}$/;
const u=req=>String(req.user.id||req.user.userId);
const id=x=>typeof x==='string'&&idPattern.test(x);
const orderId=x=>typeof x==='string'&&orderPattern.test(x);
const error=(res,e)=>res.status(e.safe?e.status||400:503).json({success:false,code:e.unknown?'ORDER_UNKNOWN':undefined,message:e.safe?e.message:'Não foi possível consultar o mercado. Nenhuma ordem deve ser repetida sem verificar seu histórico.'});
const route=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){error(res,e);}};
router.use((_req,res,next)=>{res.set('Cache-Control','private, no-store');next();});
const rates=new Map();
router.use((req,res,next)=>{
  const k=u(req)+':'+(req.method==='GET'?'read':'write'),now=Date.now();let r=rates.get(k);
  if(!r||r.until<=now){if(rates.size>=5000){for(const [a,b] of rates)if(b.until<=now)rates.delete(a);if(rates.size>=5000)rates.delete(rates.keys().next().value);}rates.set(k,r={until:now+60000,n:0});}
  if(++r.n>(req.method==='GET'?100:16))return res.status(429).json({success:false,message:'Aguarde um minuto antes de fazer novas consultas.'});next();
});
let schema;
function ensure(){
  if(!schema)schema=db.query(`CREATE TABLE IF NOT EXISTS market_spot_buys (
    client_id TEXT PRIMARY KEY,user_id BIGINT NOT NULL,exchange TEXT NOT NULL,account_id BIGINT NOT NULL,
    account_name TEXT NOT NULL,account_fingerprint TEXT NOT NULL,symbol TEXT NOT NULL,
    preview JSONB NOT NULL,state TEXT NOT NULL,order_id TEXT,filled TEXT,spent TEXT,
    expires_at TIMESTAMPTZ NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  ); CREATE INDEX IF NOT EXISTS market_spot_buys_owner ON market_spot_buys(user_id,exchange,account_id,created_at DESC)`).catch(e=>{schema=null;throw e;});
  return schema;
}
function checkPair(ex,symbol){if(!validExchange(ex)||!validSymbol(symbol))throw safe('Informe uma corretora e um par válidos.');}
function checkAccount(ex,accountId){if(!validExchange(ex)||!id(accountId))throw safe('Selecione uma conta cadastrada.');}
async function account(userId,ex,accountId){
  checkAccount(ex,accountId);
  let a,creds,encrypted;
  if(ex==='binance'){
    a=(await db.query('SELECT id,name,active,api_key_encrypted,api_secret_encrypted FROM binance_accounts WHERE user_id=$1 AND id=$2',[userId,accountId])).rows[0];
    if(!a?.active)throw safe('API Binance ativa não encontrada.',404);
    encrypted=a.api_key_encrypted+':'+a.api_secret_encrypted;creds={key:decrypt(a.api_key_encrypted),secret:decrypt(a.api_secret_encrypted)};
  }else{
    a=await externalAccounts.get(userId,accountId);
    if(!a?.active||a.exchange!==ex)throw safe('API ativa não encontrada nesta corretora.',404);
    encrypted=a.credentials_encrypted;creds=JSON.parse(decrypt(encrypted));
  }
  return {name:a.name,fingerprint:crypto.createHash('sha256').update(encrypted).digest('hex'),trader:createTrader(ex,creds)};
}
function realEnabled(ex){return ex==='binance'||liveAllowed();}
async function verifyAccess(userId,ex){
  if(!realEnabled(ex))throw safe('Negociação real nesta corretora ainda não liberada pelo administrador.',403);
  if(!canOperate(await getUserAccess(userId)))throw safe('Teste encerrado ou plano vencido.',403);
}
async function guard(q,userId,ex,accountId){
  if(ex==='binance'){
    if(await require('../services/gridSpotReal').hasActive(userId,accountId,q))throw safe('Encerre o Grid Spot real desta API antes de negociar manualmente.',409);
    const r=await q.query('SELECT EXISTS(SELECT 1 FROM robot_configs WHERE user_id=$1 AND account_id=$2 AND running) OR EXISTS(SELECT 1 FROM robot_operations WHERE user_id=$1 AND account_id=$2 AND status=\'OPEN\') AS busy',[userId,accountId]);
    if(r.rows[0].busy)throw safe('Pare os robôs e regularize as posições gerenciadas por robô nesta conta antes de comprar manualmente.',409);
  }else await externalRobots.mutationGuard(q,userId,accountId);
}
async function locked(userId,ex,accountId,fn){
  if(ex!=='binance'){await externalRobots.ensure();return externalRobots.locked(userId,accountId,fn);}
  // Native robot starts already use this user-scoped PostgreSQL lock.
  const q=await db.connect(),key='robot-start:'+userId;let acquired=false;
  try{acquired=(await q.query('SELECT pg_try_advisory_lock(hashtext($1)) AS yes',[key])).rows[0].yes;if(!acquired)throw safe('Conta ocupada. Aguarde alguns segundos.',409);return await fn(q);}
  finally{if(acquired)await q.query('SELECT pg_advisory_unlock(hashtext($1))',[key]).catch(()=>{});q.release();}
}
function publicOrder(r){
  return {id:r.client_id,exchange:r.exchange,accountId:String(r.account_id),accountName:r.account_name,symbol:r.symbol,preview:r.preview,state:r.state==='SENDING'?'UNKNOWN':r.state,orderId:r.order_id,filled:r.filled,spent:r.spent,executionAverage:executionAverageFromTotals(r.filled,r.spent),createdAt:r.created_at,updatedAt:r.updated_at};
}
async function find(userId,clientId){if(!orderId(clientId))throw safe('Identificador inválido.');await ensure();const r=(await db.query('SELECT * FROM market_spot_buys WHERE user_id=$1 AND client_id=$2',[userId,clientId])).rows[0];if(!r)throw safe('Ordem não encontrada.',404);return r;}
async function update(q,userId,clientId,v){
  return (await q.query('UPDATE market_spot_buys SET state=$3,order_id=COALESCE($4,order_id),filled=COALESCE($5,filled),spent=COALESCE($6,spent),updated_at=NOW() WHERE user_id=$1 AND client_id=$2 RETURNING *',[userId,clientId,v.state,v.orderId??null,v.filled??null,v.spent??null])).rows[0];
}
const opportunities=require('../services/spotOpportunity').createOpportunityEngine({db,marketData,account,verifyAccess,guard,locked,ensureOrders:ensure,updateOrder:update,notify:(...args)=>require('../services/notificationService').notifyUser(...args)});
opportunities.start();
router.get('/opportunities',route(async(req,res)=>{
  const {accountId}=req.query;checkAccount('binance',accountId);res.json({success:true,groups:await opportunities.list(u(req),accountId)});
}));
router.get('/opportunities/eligible-orders',route(async(req,res)=>{
  const {accountId}=req.query;checkAccount('binance',accountId);res.json({success:true,...await opportunities.eligible(u(req),accountId)});
}));
router.post('/opportunities',route(async(req,res)=>{
  const {accountId}=req.body||{};checkAccount('binance',accountId);res.json({success:true,group:await opportunities.arm(u(req),accountId,req.body)});
}));
router.post('/opportunities/:id/funding',route(async(req,res)=>{
  const {accountId}=req.body||{};checkAccount('binance',accountId);res.json({success:true,group:await opportunities.updateFunding(u(req),accountId,req.params.id,req.body)});
}));
router.post('/opportunities/:id/targets',route(async(req,res)=>{
  const {accountId}=req.body||{};checkAccount('binance',accountId);res.json({success:true,group:await opportunities.addTargets(u(req),accountId,req.params.id,req.body)});
}));
router.post('/opportunities/:id/targets/:symbol/cancel',route(async(req,res)=>{
  const {accountId}=req.body||{};checkAccount('binance',accountId);res.json({success:true,group:await opportunities.cancelTarget(u(req),accountId,req.params.id,req.params.symbol)});
}));
router.post('/opportunities/:id/cancel',route(async(req,res)=>{
  const {accountId}=req.body||{};checkAccount('binance',accountId);res.json({success:true,group:await opportunities.cancel(u(req),accountId,req.params.id)});
}));
router.get('/accounts',route(async(req,res)=>{
  const userId=u(req),native=(await db.query('SELECT id,name FROM binance_accounts WHERE user_id=$1 AND active=true ORDER BY id',[userId])).rows;
  let other=[],externalAvailable=true;try{other=(await externalAccounts.list(userId)).filter(a=>a.active);}catch(_){externalAvailable=false;}
  res.json({success:true,exchanges:Object.entries(EXCHANGES).map(([id,name])=>({id,name,tradeEnabled:realEnabled(id)})),externalAvailable,accounts:[...native.map(a=>({id:String(a.id),name:a.name,exchange:'binance'})),...other.map(a=>({id:String(a.id),name:a.name,exchange:a.exchange}))]});
}));
router.get('/pairs',route(async(req,res)=>{const ex=req.query.exchange;if(!validExchange(ex))throw safe('Corretora inválida.');res.json({success:true,pairs:await marketData.catalog(ex)});}));
router.get('/assets',route(async(req,res)=>{const ex=req.query.exchange;if(!validExchange(ex))throw safe('Corretora inválida.');res.json({success:true,...await assetInfo.getAssets(await marketData.catalog(ex))});}));
router.get('/rates',route(async(req,res)=>{const ex=req.query.exchange;if(!validExchange(ex))throw safe('Corretora inválida.');const primary=await marketData.catalog(ex),binance=ex==='binance'?[]:await marketData.catalog('binance').catch(()=>[]);res.json({success:true,rates:buildRates(primary,binance,ex),updatedAt:Date.now()});}));
router.post('/analysis',route(async(req,res)=>{
  const {exchange,symbol,interval}=req.body||{};checkPair(exchange,symbol);
  const user=u(req),now=Date.now();if((analysisLimits.get(user)||0)>now)throw safe('Aguarde 30 segundos para outra análise.',429);
  if(analysisLimits.size>=5000){for(const [k,v] of analysisLimits)if(v<=now)analysisLimits.delete(k);if(analysisLimits.size>=5000)throw safe('Muitas análises simultâneas.',429);}
  analysisLimits.set(user,now+30000);
  const [m,s]=await Promise.all([marketData.market(exchange,symbol),marketData.snapshot(exchange,symbol,interval)]);
  const a=calculate(s.candles,interval,m.tick);res.json({success:true,analysis:a,explanation:await explain(exchange,symbol,a)});
}));
router.get('/low-windows',route(async(req,res)=>{
  const {exchange,symbols}=req.query;
  if(typeof symbols!=='string'||symbols.length>2000)throw safe('Informe os pares para consultar as mínimas.');
  res.json({success:true,...await scanLowWindows(exchange,symbols.split(','))});
}));
// Read-only evidence for the selected pair: independent historical slices.
router.get('/low-history',route(async(req,res)=>{
  const {exchange,symbol}=req.query;checkPair(exchange,symbol);
  await marketData.market(exchange,symbol);
  const bars=await marketData.candles(exchange,symbol,'1h');
  res.json({success:true,exchange,symbol,...require('../services/marketLowHistory').historicalLowRanges(bars)});
}));
router.get('/low-signals',route(async(req,res)=>{
  const {exchange,symbols}=req.query;
  if(typeof symbols!=='string'||symbols.length>2000)throw safe('Informe os pares para análise técnica.');
  res.json({success:true,...await scanLowSignals(exchange,symbols.split(','))});
}));
router.get('/radar',route(async(req,res)=>{res.json({success:true,...await scanRadar(req.query.exchange)});}));
router.get('/snapshot',route(async(req,res)=>{const {exchange,symbol,interval}=req.query;checkPair(exchange,symbol);res.json({success:true,...await marketData.snapshot(exchange,symbol,interval)});}));
// Read-only and scoped to the authenticated owner's active account and exact pair.
router.get('/fills',route(async(req,res)=>{
  const {exchange,symbol,accountId}=req.query;checkPair(exchange,symbol);checkAccount(exchange,accountId);
  if(exchange!=='binance')throw safe('Histórico de execuções disponível para Binance Spot.',400);
  const a=await account(u(req),exchange,accountId);
  await marketData.market(exchange,symbol);
  const data=await a.trader.fills(symbol);
  res.json({success:true,exchange,symbol,accountId,...data});
}));
// GET only, no order creation/cancellation; validate the owner and exact pair.
router.get('/open-buys',route(async(req,res)=>{
  const {exchange,symbol,accountId}=req.query;checkPair(exchange,symbol);checkAccount(exchange,accountId);
  if(exchange!=='binance')throw safe('Ordens abertas disponíveis para Binance Spot.',400);
  const a=await account(u(req),exchange,accountId);
  await marketData.market(exchange,symbol);
  const data=await a.trader.openBuys(symbol);
  res.json({success:true,exchange,symbol,accountId,...data});
}));
// Read only: real Spot balance (free + locked) and reconciled trade cost.
router.get('/position',route(async(req,res)=>{
  const {exchange,symbol,accountId}=req.query;checkPair(exchange,symbol);checkAccount(exchange,accountId);
  if(exchange!=='binance')throw safe('Resumo de posição disponível para Binance Spot.',400);
  const a=await account(u(req),exchange,accountId),m=await marketData.market(exchange,symbol);
  const position=await a.trader.position(m);
  res.json({success:true,exchange,symbol,accountId,base:m.base,quote:m.quote,position});
}));
router.get('/balances',route(async(req,res)=>{
  const {exchange,symbol,accountId}=req.query;checkPair(exchange,symbol);
  const a=await account(u(req),exchange,accountId),m=await marketData.market(exchange,symbol);
  res.json({success:true,balances:await a.trader.balances(m),tradeEnabled:realEnabled(exchange),accountName:a.name,
    rules:{step:m.step,minQty:m.minQty,maxQty:m.maxQty,minCost:m.minCost,maxCost:m.maxCost}});
}));
router.post('/preview',route(async(req,res)=>{
  const {exchange,symbol,accountId,type,price,quantity,budget}=req.body||{},userId=u(req);checkPair(exchange,symbol);checkAccount(exchange,accountId);await verifyAccess(userId,exchange);
  await ensure();
  const a=await account(userId,exchange,accountId),m=await marketData.market(exchange,symbol);
  await guard(db,userId,exchange,accountId);
  const [b,t]=await Promise.all([a.trader.balances(m),marketData.ticker(exchange,symbol,{fresh:true})]);
  const v=validateBuy(m,{type,price,quantity,budget},b.quote,t.last);
  // Only pending transmission is blocked; confirmed open orders are visible in history.
  const pending=await db.query("SELECT 1 FROM market_spot_buys WHERE user_id=$1 AND exchange=$2 AND account_id=$3 AND state IN ('SENDING','UNKNOWN') LIMIT 1",[userId,exchange,accountId]);
  if(pending.rowCount)throw safe('Há compra sem confirmação nesta API. Consulte em Minhas compras antes de criar outra.',409);
  await db.query("DELETE FROM market_spot_buys WHERE user_id=$1 AND state='PREVIEW' AND expires_at<NOW()",[userId]);
  const clientId='cpb'+crypto.randomBytes(14).toString('hex');
  await db.query("INSERT INTO market_spot_buys(client_id,user_id,exchange,account_id,account_name,account_fingerprint,symbol,preview,state,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'PREVIEW',NOW()+INTERVAL '90 seconds')",[clientId,userId,exchange,accountId,a.name,a.fingerprint,symbol,JSON.stringify(v)]);
  res.json({success:true,preview:{...v,id:clientId,accountName:a.name,exchange,expiresIn:90,free:b.quote}});
}));
router.post('/confirm',route(async(req,res)=>{
  const {previewId,confirmation,exchange,accountId,symbol}=req.body||{},userId=u(req);
  if(confirmation!=='CONFIRMAR COMPRA REAL')throw safe('Confirmação de compra real necessária.');
  const p=await find(userId,previewId);
  if(p.exchange!==exchange||String(p.account_id)!==accountId||p.symbol!==symbol||p.state!=='PREVIEW'||Date.parse(p.expires_at)<=Date.now())throw safe('Prévia inválida, usada ou expirada.',409);
  await verifyAccess(userId,exchange);
  const result=await locked(userId,exchange,accountId,async q=>{
    const a=await account(userId,exchange,accountId);
    if(a.fingerprint!==p.account_fingerprint)throw safe('A API mudou. Gere outra prévia.',409);
    await guard(q,userId,exchange,accountId);
    const pending=await q.query("SELECT 1 FROM market_spot_buys WHERE user_id=$1 AND exchange=$2 AND account_id=$3 AND state IN ('SENDING','UNKNOWN') LIMIT 1",[userId,exchange,accountId]);
    if(pending.rowCount)throw safe('Existe uma compra sem confirmação. Consulte o histórico.',409);
    const m=await marketData.market(exchange,symbol),[b,t]=await Promise.all([a.trader.balances(m),marketData.ticker(exchange,symbol,{fresh:true})]);
    const v=validateBuy(m,p.preview,b.quote,t.last);
    if(v.budget!==p.preview.budget||v.type!==p.preview.type||v.price!==p.preview.price||v.type==='LIMIT'&&v.quantity!==p.preview.quantity)throw safe('A ordem mudou. Gere outra prévia.',409);
    if(v.type==='MARKET'&&Math.abs(Number(v.last)/Number(p.preview.last)-1)>0.01)throw safe('Preço variou mais de 1% desde a prévia. Revise a compra.',409);
    await verifyAccess(userId,exchange);
    const claimed=await q.query("UPDATE market_spot_buys SET state='SENDING',updated_at=NOW() WHERE user_id=$1 AND client_id=$2 AND state='PREVIEW' AND expires_at>NOW() RETURNING client_id",[userId,previewId]);
    if(!claimed.rowCount)throw safe('Prévia já utilizada ou expirada.',409);
    // Durable claim before POST. Crash/network failures never cause automatic resend.
    let response;
    try{response=await a.trader.place(v,previewId);}catch(e){
      await update(q,userId,previewId,{state:e.safe&&!e.unknown?'REJECTED':'UNKNOWN'});
      throw e;
    }
    let filled=response;
    try{filled=await a.trader.lookup(symbol,previewId);}catch(_){}
    return publicOrder(await update(q,userId,previewId,filled));
  });
  res.json({success:true,order:result});
}));
router.get('/orders',route(async(req,res)=>{
  const {exchange,accountId}=req.query,userId=u(req);checkAccount(exchange,accountId);await ensure();
  // Scope exclusively by authenticated owner; allow history of disconnected accounts.
  const r=await db.query("SELECT * FROM market_spot_buys WHERE user_id=$1 AND exchange=$2 AND account_id=$3 AND state<>'PREVIEW' ORDER BY created_at DESC LIMIT 50",[userId,exchange,accountId]);
  res.json({success:true,orders:r.rows.map(publicOrder)});
}));
router.post('/orders/:id/refresh',route(async(req,res)=>{
  const userId=u(req),p=await find(userId,req.params.id);
  if(p.state==='PREVIEW')throw safe('Prévia não é uma ordem.');
  // Serialize refresh with confirm; no status is guessed and no POST order is sent.
  const result=await locked(userId,p.exchange,String(p.account_id),async q=>{
    const a=await account(userId,p.exchange,String(p.account_id));if(a.fingerprint!==p.account_fingerprint)throw safe('Credenciais da API foram alteradas. Consulte diretamente na corretora.');
    const v=await a.trader.lookup(p.symbol,p.client_id);return publicOrder(await update(q,userId,p.client_id,v));
  });
  res.json({success:true,order:result});
}));
router.post('/orders/:id/cancel',route(async(req,res)=>{
  const userId=u(req),p=await find(userId,req.params.id);
  if(req.body?.confirmation!=='CANCELAR COMPRA REAL'||p.preview.type!=='LIMIT'||p.state==='PREVIEW')throw safe('Confirme o cancelamento da ordem limite.');
  const result=await locked(userId,p.exchange,String(p.account_id),async q=>{
    const a=await account(userId,p.exchange,String(p.account_id));if(a.fingerprint!==p.account_fingerprint)throw safe('Credenciais alteradas. Consulte diretamente na corretora.');
    const v=await a.trader.lookup(p.symbol,p.client_id);
    if(!['OPEN','PARTIAL'].includes(v.state))return publicOrder(await update(q,userId,p.client_id,v));
    await a.trader.cancel(p.symbol,p.client_id);
    // Cancellation ACK is not a fill/cancel confirmation. Reconcile explicitly.
    return publicOrder(await update(q,userId,p.client_id,await a.trader.lookup(p.symbol,p.client_id)));
  });
  res.json({success:true,order:result});
}));
module.exports=router;
