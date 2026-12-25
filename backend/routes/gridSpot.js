'use strict';
const router=require('express').Router();
const store=require('../services/gridSpotStore'),grid=require('../services/gridSpot'),real=require('../services/gridSpotReal');
const user=req=>req.user.id||req.user.userId;
const route=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){res.status(e.safe?e.status||400:503).json({success:false,message:e.safe?e.message:'Grid Spot temporariamente indisponível. Confira o estado das ordens e sessões antes de repetir.'});}};
router.use((_req,res,next)=>{res.set('Cache-Control','private, no-store');next();});
const limits=new Map();
router.use((req,res,next)=>{
  const key=String(user(req))+':'+req.method,now=Date.now();let r=limits.get(key);
  if(!r||r.until<now){if(limits.size>=5000){for(const [k,v] of limits)if(v.until<now)limits.delete(k);if(limits.size>=5000)limits.delete(limits.keys().next().value);}limits.set(key,r={until:now+60000,n:0});}
  if(++r.n>(req.method==='GET'?30:8))return res.status(429).json({success:false,message:'Aguarde antes de consultar novamente.'});
  next();
});
router.get('/sessions',route(async(req,res)=>res.json({success:true,sessions:[...await store.list(user(req)),...await real.list(user(req))].sort((a,b)=>b.startedAt-a.startedAt)})));
router.get('/accounts',route(async(req,res)=>{const {rows}=await require('../services/db').query('SELECT id,name FROM binance_accounts WHERE user_id=$1 AND active=true ORDER BY id',[user(req)]);res.json({success:true,accounts:rows,realEnabled:real.enabled(),canEnableReal:real.canSelfEnable(user(req))});}));
router.get('/account-status',route(async(req,res)=>{if(!/^\d{1,10}$/.test(String(req.query.accountId||'')))throw require('../services/spotMarketData').safe('Selecione uma conta Binance.');res.json({success:true,...await real.accountStatus(user(req),req.query.accountId)});}));
router.post('/real-access',route(async(req,res)=>res.json({success:true,...await real.enableAccount(user(req),req.body)})));
router.get('/pairs',route(async(_req,res)=>res.json({success:true,pairs:await store.pairs()})));
router.get('/candles',route(async(req,res)=>res.json({success:true,...await store.candles(grid.symbol(req.query.symbol),req.query.interval)})));
router.get('/quote',route(async(req,res)=>{const [quote,brl]=await Promise.all([store.quote(grid.symbol(req.query.symbol)),store.fx()]);res.json({success:true,quote,brl});}));
router.post('/start',route(async(req,res)=>res.status(201).json({success:true,session:req.body.mode==='real'?await real.start(user(req),req.body):await store.start(user(req),grid.config(req.body))})));
router.post('/backtest',route(async(req,res)=>res.json({success:true,...await store.history(req.body.interval,grid.config(req.body))})));
router.post('/:id/stop',route(async(req,res)=>{
  if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(req.params.id))return res.status(400).json({success:false,message:'Identificador inválido.'});
  res.json({success:true,session:req.body.confirmation==='ENCERRAR GRID REAL'?await real.stop(user(req),req.params.id,req.body.confirmation):await store.stop(user(req),req.params.id)});
}));
module.exports=router;
