const express=require('express');
const Binance=require('binance-api-node').default;
const db=require('../services/db');
const auth=require('../middleware/auth');
const cryptoService=require('../services/cryptoService');
const robotEngine=require('../services/robotEngine');
const {buildPortfolio}=require('../services/portfolioInsights');
const exchangeAccounts=require('../services/exchangeAccounts');
const exchangeAdapters=require('../services/exchangeAdapters');
const {parseDays,mapMetric,reportCsv,metricsSql}=require('../services/robotPerformance');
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
    return buildPortfolio({accounts:[...binance,...external],readPrices:()=>Binance().prices(),readExchangePrices:exchangeAdapters.readPrices,readInfo:a=>a.exchange!=='binance'?exchangeAccounts.read(a):Binance({apiKey:cryptoService.decrypt(a.api_key_encrypted),apiSecret:cryptoService.decrypt(a.api_secret_encrypted),recvWindow:10000}).accountInfo()});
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
    const id=req.user.id,days=parseDays(req.query.days);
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
    res.json({success:true,generatedAt:new Date().toISOString(),days,periods:periods.rows.map(r=>({days:r.days,...mapMetric(r)})),
      robots:robots.rows.map(r=>({accountId:String(r.account_id),robotId:r.robot_id,accountName:r.account_name,strategy:r.strategy_version,running:r.running===true,accountActive:r.account_active===true,...mapMetric(r)})),
      daily:series.rows.map(r=>({day:r.day,...mapMetric(r)}))});
  }catch(error){console.error('[INSIGHTS] performance',error.message);res.status(503).json({success:false,message:'Histórico dos robôs indisponível.'});}
});
const reportWhere=`o.user_id=$1 AND ((UPPER(o.status)='OPEN' AND $3::boolean) OR
  (o.opened_at>=NOW()-$2::int*INTERVAL '1 day' AND o.opened_at<=NOW()) OR
  (o.closed_at>=NOW()-$2::int*INTERVAL '1 day' AND o.closed_at<=NOW()))`;
async function reportRows(userId,days,open,limit,offset){
  return (await db.query(`SELECT o.id,COALESCE(a.name,'Conta removida #'||o.account_id::text) AS account_name,o.robot_id,o.symbol,o.status,o.opened_at,o.closed_at,o.quantity,o.buy_price,o.close_price,o.result_usdt,o.close_reason
    FROM robot_operations o LEFT JOIN binance_accounts a ON a.id=o.account_id AND a.user_id=$1
    WHERE ${reportWhere} ORDER BY COALESCE(o.closed_at,o.opened_at) DESC,o.id DESC LIMIT $4 OFFSET $5`,[userId,days,open,limit,offset])).rows;
}
router.get('/report',async(req,res)=>{
  try{await robotEngine.ensureSchema();const days=parseDays(req.query.days),open=req.query.open!=='false',offset=Math.min(100000,Math.max(0,Math.trunc(Number(req.query.offset)||0)));
    const [rows,count]=await Promise.all([reportRows(req.user.id,days,open,100,offset),db.query(`SELECT COUNT(*)::int AS total FROM robot_operations o WHERE ${reportWhere}`,[req.user.id,days,open])]);
    res.json({success:true,days,offset,total:count.rows[0].total,rows});
  }catch(error){console.error('[INSIGHTS] relatório',error.message);res.status(503).json({success:false,message:'Relatório indisponível.'});}
});
router.get('/report.csv',async(req,res)=>{
  try{await robotEngine.ensureSchema();const days=parseDays(req.query.days),open=req.query.open!=='false';
    const rows=await reportRows(req.user.id,days,open,20001,0);
    if(rows.length>20000)return res.status(400).json({success:false,message:'Mais de 20 mil operações. Escolha um intervalo menor.'});
    res.setHeader('Content-Type','text/csv; charset=utf-8');res.setHeader('Content-Disposition',`attachment; filename="criptopro-operacoes-${days}d.csv"`);res.send(reportCsv(rows));
  }catch(error){console.error('[INSIGHTS] CSV',error.message);res.status(503).json({success:false,message:'Exportação indisponível.'});}
});
module.exports=router;
