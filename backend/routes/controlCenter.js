'use strict';
const express=require('express'),auth=require('../middleware/auth'),security=require('../services/accountSecurity');
const risk=require('../services/accountRisk'),planning=require('../services/planning'),alerts=require('../services/proactiveAlerts'),backtest=require('../services/technicalBacktest'),referrals=require('../services/referrals');
const {localMonth}=require('../services/controlRules');
const router=express.Router();router.use(auth);
const wrap=fn=>async(req,res)=>{try{res.json({success:true,...await fn(req,res)});}catch(e){if(!e.safe)console.warn('[CONTROL CENTER]',e.code||e.name);res.status(e.safe?e.status||400:503).json({success:false,message:e.safe?e.message:'Recurso temporariamente indisponível. Tente novamente.'});}};
router.get('/onboarding',wrap(async req=>{
 const db=require('../services/db'),id=req.user.id;
 await Promise.all([security.ensure(),require('../services/robotEngine').ensureSchema(),require('../services/externalRobotEngine').ensure(),require('../services/notificationService').ensureSchema(),risk.ensure()]);
 const row=(await db.query(`SELECT EXISTS(SELECT 1 FROM cp_account_security WHERE user_id=$1 AND mfa_secret IS NOT NULL) AS mfa,
 EXISTS(SELECT 1 FROM binance_accounts WHERE user_id=$1 AND active) OR EXISTS(SELECT 1 FROM external_exchange_accounts WHERE user_id=$1 AND active) AS api,
 EXISTS(SELECT 1 FROM robot_configs WHERE user_id=$1) OR EXISTS(SELECT 1 FROM external_robot_configs WHERE user_id=$1) AS robot,
 EXISTS(SELECT 1 FROM cp_account_risk WHERE user_id=$1 AND (paused OR max_entry IS NOT NULL OR max_exposure IS NOT NULL OR max_daily_loss IS NOT NULL)) AS risk,
 EXISTS(SELECT 1 FROM push_subscriptions WHERE user_id=$1) AS device`,[id])).rows[0];
 return {steps:row};
}));
const wallet=require('../services/walletCalendar');
router.get('/wallet-performance',security.limit('wallet-performance',20,60),wrap(req=>require('../services/walletPerformance').report(req.user.id,req.query.period||'month')));
router.get('/wallet-scopes',security.limit('wallet-scopes',30,60,300),wrap(async req=>({scopes:(await wallet.scopes(req.user.id)).map(({id,name,exchange,coverage,legacySpot,canImport,archived})=>({id,name,exchange,coverage,legacySpot:!!legacySpot,canImport:!!canImport,archived:!!archived}))})));
router.get('/wallet-calendar',security.limit('wallet-calendar',30,60,300),wrap(req=>wallet.calendar(req.user.id,req.query.month||localMonth(),req.query.scope||'all',req.query.refresh==='1')));
router.post('/wallet-import',security.limit('wallet-import',3,900,15),wrap(req=>wallet.importBinance(req.user.id,req.body.scope)));
router.put('/wallet-goal',security.limit('wallet-goal',15,60),wrap(async req=>({goal:await wallet.saveGoal(req.user.id,req.body)})));
router.delete('/wallet-goal',security.limit('wallet-goal',15,60),wrap(async req=>{await wallet.removeGoal(req.user.id,req.query.month,req.query.scope);return {};}));
router.put('/wallet-flow',security.limit('wallet-flow',20,60),wrap(async req=>{await wallet.saveFlow(req.user.id,req.body);return {};}));
router.delete('/wallet-flow',security.limit('wallet-flow',20,60),wrap(async req=>{await wallet.removeFlow(req.user.id,req.query.scope,req.query.day);return {};}));
router.get('/calendar',security.limit('control-calendar',30,60,300),wrap(req=>planning.calendar(req.user.id,req.query.month||localMonth(),req.query.fee,req.query.scope)));
router.get('/monthly-pdf',security.limit('control-pdf',6,60,80),async(req,res)=>{
 try{const data=await planning.calendar(req.user.id,req.query.month||localMonth(),req.query.fee,req.query.scope);const pdf=require('../services/monthlyReport').report(data);
 res.set('Content-Type','application/pdf');res.set('Content-Disposition','attachment; filename="CriptoPro-'+data.month+'-'+data.scope+'.pdf"');res.set('Cache-Control','no-store');res.send(pdf);
 }catch(e){if(!e.safe)console.warn('[MONTHLY PDF]',e.code||e.name);res.status(e.safe?e.status||400:503).json({success:false,message:e.safe?e.message:'Relatório temporariamente indisponível.'});}
});
router.get('/compare',security.limit('control-compare',10,60,120),wrap(async req=>{
 const month=req.query.month||localMonth(),fee=req.query.fee;
 require('../services/controlRules').monthRange(month);
 const results=await Promise.allSettled(['binance','external-live','external-paper'].map(source=>planning.calendar(req.user.id,month,fee,source)));
 return {month,groups:results.map((v,i)=>v.status==='fulfilled'?{scope:v.value.scope,available:true,coverage:v.value.coverage,brlRate:v.value.brlRate,rows:require('../services/exchangeComparison').comparison(v.value)}:{scope:['binance','external-live','external-paper'][i],available:false,rows:[]})};
}));
router.put('/goal',security.limit('control-goal',15,60),wrap(async req=>({goal:await planning.saveGoal(req.user.id,req.body.month,req.body)})));
router.delete('/goal',security.limit('control-goal',15,60),wrap(async req=>{await planning.removeGoal(req.user.id,req.query.month,req.query.scope);return {};}));
router.get('/risk',wrap(async req=>({accounts:await risk.accountList(req.user.id)})));
router.get('/risk/:kind/:id/daily',security.limit('control-daily-risk',30,60,200),wrap(async req=>({day:await risk.dailyStatus(req.user.id,req.params.kind,req.params.id)})));
router.put('/risk/:kind/:id',security.limit('control-risk',20,60),wrap(async req=>({policy:await security.transaction(async c=>{const policy=await risk.save(req.user.id,req.params.kind,req.params.id,req.body,c);await require('../services/securityActivity').record(c,req.user.id,'RISK_UPDATED',security.deviceName(req.get('user-agent')));return policy;})})));
router.get('/monitor',wrap(async req=>({accounts:await alerts.monitor(req.user.id)})));
router.get('/alerts',wrap(async req=>({alerts:await alerts.list(req.user.id)})));
router.post('/alerts',security.limit('control-alerts',15,60),wrap(async req=>({alert:await alerts.create(req.user.id,req.body)})));
router.delete('/alerts/:id',security.limit('control-alerts',15,60),wrap(async req=>({removed:await alerts.remove(req.user.id,req.params.id)})));
router.get('/grid-pairs',security.limit('control-grid-pairs',10,60,120),wrap(async()=>({pairs:(await planning.market.catalog('binance')).filter(p=>p.quote==='USDT'&&p.limit).map(p=>({symbol:p.id,base:p.base,price:p.ticker?.last??null,change:p.ticker?.change??null})).sort((a,b)=>a.symbol.localeCompare(b.symbol))})));
router.post('/grid-radar',security.limit('control-grid-radar',10,60,120),wrap(req=>require('../services/gridRadar').scan(req.body,planning.market)));
router.post('/grid-compare',security.limit('control-grid-compare',4,60,40),wrap(req=>require('../services/gridStrategyBacktest').compare(req.body,planning.market)));
router.post('/grid-backtest',security.limit('control-grid-backtest',6,60,100),wrap(req=>require('../services/gridStrategyBacktest').simulate(req.body,planning.market)));
router.post('/backtest',security.limit('control-backtest',6,60,100),wrap(async req=>{
 const c=backtest.configuration(req.body);const p=await planning.market.market('binance',c.symbol);if(p.quote!=='USDT')throw Object.assign(Error('Par Spot USDT inválido.'),{safe:true,status:400});
 const rows=backtest.closedBars(await planning.market.candles('binance',c.symbol,c.interval),c.interval);
 return {settings:c,from:rows[21].time*1000,to:rows.at(-1).time*1000,candles:rows.length,results:['cross','filtered'].map(v=>backtest.simulate(rows,c,v))};
}));
const profiles=require('../services/strategyProfiles');
router.get('/strategies',security.limit('control-strategies',30,60),wrap(async req=>({profiles:await profiles.list(req.user.id)})));
router.post('/strategies',security.limit('control-strategies-write',15,60),wrap(async req=>({profile:await profiles.save(req.user.id,req.body)})));
router.delete('/strategies/:id',security.limit('control-strategies-write',15,60),wrap(async req=>{await profiles.remove(req.user.id,req.params.id);return {};}));
router.get('/referrals',security.limit('control-referrals',20,60),wrap(async req=>referrals.userSummary(req.user.id)));
const admin=express.Router();admin.use(auth,(req,res,next)=>{if(!process.env.ADMIN_USER_ID||String(req.user.id)!==String(process.env.ADMIN_USER_ID))return res.status(403).json({success:false,message:'Acesso administrativo restrito.'});next();});
admin.get('/',wrap(()=>referrals.adminList()));
admin.put('/settings',security.limit('referral-settings',10,60),wrap(async req=>({program:await referrals.updateSettings(req.body)})));
admin.post('/record/:id',security.limit('referral-record',10,60),wrap(async req=>({commission:await referrals.record(req.params.id,req.body,req.user.id)})));
admin.put('/review/:id',security.limit('referral-review',20,60),wrap(async req=>{await referrals.review(req.params.id,req.body.status,req.user.id,req.body.confirmation);return {};}));
module.exports={router,admin};
