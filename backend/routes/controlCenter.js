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
 EXISTS(SELECT 1 FROM cp_account_risk WHERE user_id=$1 AND (paused OR max_entry IS NOT NULL OR max_exposure IS NOT NULL)) AS risk,
 EXISTS(SELECT 1 FROM push_subscriptions WHERE user_id=$1) AS device`,[id])).rows[0];
 return {steps:row};
}));
router.get('/calendar',security.limit('control-calendar',30,60,300),wrap(req=>planning.calendar(req.user.id,req.query.month||localMonth(),req.query.fee,req.query.scope)));
router.put('/goal',security.limit('control-goal',15,60),wrap(async req=>({goal:await planning.saveGoal(req.user.id,req.body.month,req.body)})));
router.delete('/goal',security.limit('control-goal',15,60),wrap(async req=>{await planning.removeGoal(req.user.id,req.query.month,req.query.scope);return {};}));
router.get('/risk',wrap(async req=>({accounts:await risk.accountList(req.user.id)})));
router.put('/risk/:kind/:id',security.limit('control-risk',20,60),wrap(async req=>({policy:await risk.save(req.user.id,req.params.kind,req.params.id,req.body)})));
router.get('/monitor',wrap(async req=>({accounts:await alerts.monitor(req.user.id)})));
router.get('/alerts',wrap(async req=>({alerts:await alerts.list(req.user.id)})));
router.post('/alerts',security.limit('control-alerts',15,60),wrap(async req=>({alert:await alerts.create(req.user.id,req.body)})));
router.delete('/alerts/:id',security.limit('control-alerts',15,60),wrap(async req=>({removed:await alerts.remove(req.user.id,req.params.id)})));
router.post('/backtest',security.limit('control-backtest',6,60,100),wrap(async req=>{
 const c=backtest.configuration(req.body);const p=await planning.market.market('binance',c.symbol);if(p.quote!=='USDT')throw Object.assign(Error('Par Spot USDT inválido.'),{safe:true,status:400});
 const rows=backtest.closedBars(await planning.market.candles('binance',c.symbol,c.interval),c.interval);
 return {settings:c,from:rows[21].time*1000,to:rows.at(-1).time*1000,candles:rows.length,results:['cross','filtered'].map(v=>backtest.simulate(rows,c,v))};
}));
router.get('/referrals',security.limit('control-referrals',20,60),wrap(async req=>referrals.userSummary(req.user.id)));
const admin=express.Router();admin.use(auth,(req,res,next)=>{if(!process.env.ADMIN_USER_ID||String(req.user.id)!==String(process.env.ADMIN_USER_ID))return res.status(403).json({success:false,message:'Acesso administrativo restrito.'});next();});
admin.get('/',wrap(()=>referrals.adminList()));
admin.put('/settings',security.limit('referral-settings',10,60),wrap(async req=>({program:await referrals.updateSettings(req.body)})));
admin.post('/record/:id',security.limit('referral-record',10,60),wrap(async req=>({commission:await referrals.record(req.params.id,req.body,req.user.id)})));
admin.put('/review/:id',security.limit('referral-review',20,60),wrap(async req=>{await referrals.review(req.params.id,req.body.status,req.user.id,req.body.confirmation);return {};}));
module.exports={router,admin};
