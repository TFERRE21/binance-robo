const express=require('express');
const Binance=require('binance-api-node').default;
const db=require('../services/db');
const auth=require('../middleware/auth');
const cryptoService=require('../services/cryptoService');
const robotEngine=require('../services/robotEngine');
const {buildPortfolio}=require('../services/portfolioInsights');
const exchangeAccounts=require('../services/exchangeAccounts');
const exchangeAdapters=require('../services/exchangeAdapters');
const {parseDays,mapMetric,reportCsv,metricsSql,feeRate,estimateTrade}=require('../services/robotPerformance');
const health=require('../services/robotHealth');
const history=require('../services/portfolioHistory');
const router=express.Router();
router.use(auth);
const cache=new Map();
exchangeAccounts.events.on("change",userId=>cache.delete(String(userId)));
async function portfolio(userId){
  const key=String(userId),now=Date.now();
  const existing=cache.get(key);
  if(existing&&now-existing.at<45000)return existing.promise;
  for(const [k,v] of cache)if(now-v.at>120000)cache.delete(k);
  if(cache.size>=256)cache.delete(cache.keys().next().value);
  const promise=(async()=>{
    const binance=(await db.query('SELECT id,name,active,api_key_encrypted,api_secret_encrypted FROM binance_accounts WHERE user_id=$1 ORDER BY id',[userId])).rows.map(a=>({...a,exchange:'binance',scope:'Spot Binance'}));
    const external=await exchangeAccounts.portfolioAccounts(userId);
    const p=await buildPortfolio({accounts:[...binance,...external],readPrices:()=>Binance().prices(),readExchangePrices:exchangeAdapters.readPrices,readInfo:a=>a.exchange!=='binance'?exchangeAccounts.read(a):Binance({apiKey:cryptoService.decrypt(a.api_key_encrypted),apiSecret:cryptoService.decrypt(a.api_secret_encrypted),recvWindow:10000}).accountInfo()});
    try{p.history=await history.saveAndRead(userId,p,[...binance,...external]);}catch(e){p.history=null;}
    return p;
  })();
  cache.set(key,{at:now,promise});promise.catch(()=>{if(cache.get(key)?.promise===promise)cache.delete(key);});
  return promise;
}
router.get('/portfolio',async(req,res)=>{
  try{res.json({success:true,...await portfolio(req.user.id)});}
  catch(error){console.error('[INSIGHTS] carteira',error.message);res.status(503).json({success:false,message:'Carteira indisponível. Tente novamente.'});}
});
router.get('/performance',async(req,res)=>{
  try{
    await robotEngine.ensureSchema();
    const id=req.user.id,days=parseDays(req.query.days),fee=feeRate(req.query.fee);
    const [periods,robots,series]=await Promise.all([
      db.query(`SELECT p.days,${metricsSql} FROM (VALUES(1),(7),(30)) p(days)
        LEFT JOIN robot_operations o ON o.user_id=$1 AND (UPPER(o.status)='OPEN' OR
          (o.closed_at>=NOW()-p.days*INTERVAL '1 day' AND o.closed_at<=NOW()))
        GROUP BY p.days ORDER BY p.days`,[id]),
      db.query(`WITH keys AS (
          SELECT account_id,robot_id FROM robot_configs WHERE user_id=$1
          UNION SELECT account_id,robot_id FROM robot_operations WHERE user_id=$1
          AND (UPPER(status)='OPEN' OR closed_at>=NOW()-$2::int*INTERVAL '1 day')
        ) SELECT k.account_id,k.robot_id,COALESCE(a.name,'Conta removida #'||k.account_id::text) AS account_name,
          c.strategy_version,c.running, a.active AS account_active,${metricsSql}
        FROM keys k LEFT JOIN binance_accounts a ON a.id=k.account_id AND a.user_id=$1
        LEFT JOIN robot_configs c ON c.user_id=$1 AND c.account_id=k.account_id AND c.robot_id=k.robot_id
        LEFT JOIN robot_operations o ON o.user_id=$1 AND o.account_id=k.account_id AND o.robot_id=k.robot_id
          AND (UPPER(o.status)='OPEN' OR (o.closed_at>=NOW()-$2::int*INTERVAL '1 day' AND o.closed_at<=NOW()))
        GROUP BY k.account_id,k.robot_id,a.name,a.active,c.strategy_version,c.running ORDER BY k.account_id,k.robot_id`,[id,days]),
      db.query(`SELECT TO_CHAR(o.closed_at AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS day,${metricsSql}
        FROM robot_operations o WHERE o.user_id=$1 AND UPPER(o.status)='CLOSED'
        AND o.closed_at>=NOW()-$2::int*INTERVAL '1 day' AND o.closed_at<=NOW()
        GROUP BY 1 ORDER BY 1`,[id,days])
    ]);
    res.json({success:true,generatedAt:new Date().toISOString(),days,feePercent:fee,periods:periods.rows.map(r=>({days:r.days,...mapMetric(r,fee)})),
      robots:robots.rows.map(r=>({accountId:String(r.account_id),robotId:r.robot_id,accountName:r.account_name,strategy:r.strategy_version,running:r.running===true,accountActive:r.account_active===true,...mapMetric(r,fee)})),
      daily:series.rows.map(r=>({day:r.day,...mapMetric(r,fee)}))});
  }catch(error){console.error('[INSIGHTS] performance',error.message);res.status(503).json({success:false,message:'Histórico dos robôs indisponível.'});}
});
router.get('/overview',async(req,res)=>{
  try{
    const account=String(req.query.account||'');
    if(!/^\d{1,18}$/.test(account))return res.status(400).json({success:false,message:'Selecione a API.'});
    await robotEngine.ensureSchema();
    const r=(await db.query(`SELECT
      (SELECT COUNT(*)::int FROM robot_operations WHERE user_id=$1 AND account_id=a.id AND UPPER(status)='OPEN') AS open,
      (SELECT COUNT(*)::int FROM robot_configs WHERE user_id=$1 AND account_id=a.id AND running) AS running
      FROM binance_accounts a WHERE a.user_id=$1 AND a.id=$2`,[req.user.id,account])).rows[0];
    if(!r)return res.status(404).json({success:false,message:'API não encontrada.'});
    res.json({success:true,...r});
  }catch(e){res.status(503).json({success:false,message:'Resumo dos robôs indisponível.'});}
});
router.get('/health',async(req,res)=>{
  try{
    await robotEngine.ensureSchema();await health.ensure();
    const id=req.user.id,now=Date.now();
    const native=(await db.query(`WITH keys AS (
      SELECT account_id,robot_id FROM robot_configs WHERE user_id=$1
      UNION SELECT account_id,robot_id FROM robot_operations WHERE user_id=$1 AND UPPER(status)='OPEN')
      SELECT k.account_id,k.robot_id,COALESCE(a.name,'API removida') AS account_name,a.active AS account_active,
        c.running,c.interval,h.observed_at,h.phase,h.scan_at,h.monitor_at,
        l.last_log,l.error_at,COALESCE(o.open_count,0) AS open_count,COALESCE(o.missing_tp,0) AS missing_tp
      FROM keys k LEFT JOIN binance_accounts a ON a.id=k.account_id AND a.user_id=$1
      LEFT JOIN robot_configs c ON c.user_id=$1 AND c.account_id=k.account_id AND c.robot_id=k.robot_id
      LEFT JOIN cp_robot_health h ON h.user_id=$1 AND h.account_id=k.account_id AND h.robot_id=k.robot_id
      LEFT JOIN LATERAL (SELECT MAX(created_at) AS last_log,MAX(created_at) FILTER(WHERE level='ERROR') AS error_at
        FROM robot_logs WHERE user_id=$1 AND account_id=k.account_id AND robot_id=k.robot_id AND created_at>=NOW()-INTERVAL '1 day') l ON TRUE
      LEFT JOIN LATERAL (SELECT COUNT(*)::int AS open_count,COUNT(*) FILTER(WHERE tp_order_id IS NULL OR tp_order_id='')::int AS missing_tp
        FROM robot_operations WHERE user_id=$1 AND account_id=k.account_id AND robot_id=k.robot_id AND UPPER(status)='OPEN') o ON TRUE
      ORDER BY k.account_id,k.robot_id`,[id])).rows.map(r=>({...r,state:health.healthState(r,now)}));
    const results=await Promise.allSettled([
      (async()=>{await require('../services/gridSpotReal').ensure();return (await db.query(`SELECT g.id,g.status,g.updated_at,g.state->'config'->>'symbol' AS symbol,COALESCE(a.name,'API removida') AS account_name
        FROM grid_spot_real_sessions g LEFT JOIN binance_accounts a ON a.id=g.account_id AND a.user_id=$1
        WHERE g.user_id=$1 AND g.status IN ('RUNNING','STOPPING','REVIEW') ORDER BY g.updated_at DESC`,[id])).rows.map(r=>({...r,state:health.reconciliationState(r.status,r.updated_at,now)}));})(),
      (async()=>{await require('../services/externalRobotEngine').ensure();return (await db.query(`SELECT c.robot_id,c.mode,c.running,c.updated_at,c.next_scan_at,a.name AS account_name,a.exchange,a.active,
        COALESCE(o.pending,0) AS pending,COALESCE(o.review,0) AS review
        FROM external_robot_configs c LEFT JOIN external_exchange_accounts a ON a.id=c.account_id AND a.user_id=$1
        LEFT JOIN LATERAL (SELECT COUNT(*)::int AS pending,COUNT(*) FILTER(WHERE status='REVIEW')::int AS review FROM external_robot_positions
           WHERE user_id=$1 AND account_id=c.account_id AND robot_id=c.robot_id AND status IN ('BUY_PENDING','OPEN','TP_PENDING','STOP_PENDING','REVIEW')) o ON TRUE
        WHERE c.user_id=$1 AND (c.running OR o.pending>0) ORDER BY c.account_id,c.robot_id`,[id])).rows;})()
    ]);
    res.json({success:true,generatedAt:new Date(now).toISOString(),native,grids:results[0].status==='fulfilled'?results[0].value:null,external:results[1].status==='fulfilled'?results[1].value:null});
  }catch(e){console.error('[INSIGHTS] health',e.code||e.name);res.status(503).json({success:false,message:'Monitoramento indisponível.'});}
});
const reportWhere=`o.user_id=$1 AND ((UPPER(o.status)='OPEN' AND $3::boolean) OR
  (o.opened_at>=NOW()-$2::int*INTERVAL '1 day' AND o.opened_at<=NOW()) OR
  (o.closed_at>=NOW()-$2::int*INTERVAL '1 day' AND o.closed_at<=NOW()))`;
async function reportRows(userId,days,open,limit,offset){
  return (await db.query(`SELECT o.id,COALESCE(a.name,'Conta removida #'||o.account_id::text) AS account_name,o.robot_id,o.symbol,o.status,o.opened_at,o.closed_at,o.quantity,o.buy_price,o.close_price,o.result_usdt,o.close_reason,o.buy_order_id,o.tp_order_id
    FROM robot_operations o LEFT JOIN binance_accounts a ON a.id=o.account_id AND a.user_id=$1
    WHERE ${reportWhere} ORDER BY COALESCE(o.closed_at,o.opened_at) DESC,o.id DESC LIMIT $4 OFFSET $5`,[userId,days,open,limit,offset])).rows;
}
router.get('/report',async(req,res)=>{
  try{await robotEngine.ensureSchema();const days=parseDays(req.query.days),open=req.query.open!=='false',offset=Math.min(100000,Math.max(0,Math.trunc(Number(req.query.offset)||0)));
    const [rows,count]=await Promise.all([reportRows(req.user.id,days,open,100,offset),db.query(`SELECT COUNT(*)::int AS total FROM robot_operations o WHERE ${reportWhere}`,[req.user.id,days,open])]);
    const fee=feeRate(req.query.fee);res.json({success:true,days,feePercent:fee,offset,total:count.rows[0].total,rows:rows.map(({buy_order_id,tp_order_id,...r})=>({...r,...estimateTrade(r,fee),canCheckFees:r.status==='CLOSED'&&r.close_reason==='TAKE_PROFIT'&&!!buy_order_id&&!!tp_order_id}))});
  }catch(error){console.error('[INSIGHTS] relatório',error.message);res.status(503).json({success:false,message:'Relatório indisponível.'});}
});
router.get('/report/:id/fees',async(req,res)=>{
  try{
    const id=req.params.id;
    if(!/^\d{1,18}$/.test(id))return res.status(400).json({success:false,message:'Operação inválida.'});
    if(!await require('../services/accountSecurity').takeLimit('trade-fees:'+req.user.id,12,60))return res.status(429).json({success:false,message:'Aguarde antes de consultar mais operações.'});
    const row=(await db.query(`SELECT o.*,a.active,a.api_key_encrypted,a.api_secret_encrypted FROM robot_operations o
      JOIN binance_accounts a ON a.id=o.account_id AND a.user_id=o.user_id WHERE o.user_id=$1 AND o.id=$2`,[req.user.id,id])).rows[0];
    if(!row||!row.active)return res.status(404).json({success:false,message:'Operação ou API ativa não encontrada.'});
    if(row.status!=='CLOSED'||row.close_reason!=='TAKE_PROFIT'||!row.buy_order_id||!row.tp_order_id)return res.status(422).json({success:false,message:'Ordens exatas de compra e venda não estão registradas.'});
    const client=Binance({apiKey:cryptoService.decrypt(row.api_key_encrypted),apiSecret:cryptoService.decrypt(row.api_secret_encrypted),recvWindow:10000});
    const symbol=row.symbol,buyId=String(row.buy_order_id),sellId=String(row.tp_order_id);
    const [buy,buyTrades,sell,sellTrades]=await Promise.all([
      client.getOrder({symbol,orderId:buyId}),client.myTrades({symbol,orderId:buyId,limit:1000}),
      client.getOrder({symbol,orderId:sellId}),client.myTrades({symbol,orderId:sellId,limit:1000})
    ]);
    const confirmed=require('../services/confirmedTradeFees').reconcile(row,buy,buyTrades,sell,sellTrades);
    if(!confirmed)return res.status(422).json({success:false,message:'Não foi possível comprovar o ciclo integral com essas ordens. Mantenha o resultado como estimado.'});
    res.json({success:true,...confirmed});
  }catch(e){console.warn('[INSIGHTS] fees',e.code||e.name);res.status(503).json({success:false,message:'Consulta das taxas à Binance indisponível.'});}
});
router.get('/report.csv',async(req,res)=>{
  try{await robotEngine.ensureSchema();const days=parseDays(req.query.days),open=req.query.open!=='false';
    const rows=await reportRows(req.user.id,days,open,20001,0);
    if(rows.length>20000)return res.status(400).json({success:false,message:'Mais de 20 mil operações. Escolha um intervalo menor.'});
    res.setHeader('Content-Type','text/csv; charset=utf-8');res.setHeader('Content-Disposition',`attachment; filename="criptopro-operacoes-${days}d.csv"`);res.send(reportCsv(rows,feeRate(req.query.fee)));
  }catch(error){console.error('[INSIGHTS] CSV',error.message);res.status(503).json({success:false,message:'Exportação indisponível.'});}
});
module.exports=router;
