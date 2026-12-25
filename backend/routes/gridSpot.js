'use strict';
const router=require('express').Router();
const store=require('../services/gridSpotStore'),grid=require('../services/gridSpot');
const user=req=>req.user.id||req.user.userId;
const route=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){res.status(e.safe?e.status||400:503).json({success:false,message:e.safe?e.message:'Grid Spot temporariamente indisponível. Nenhuma ordem real foi enviada.'});}};
router.use((_req,res,next)=>{res.set('Cache-Control','private, no-store');next();});
const limits=new Map();
router.use((req,res,next)=>{
  const key=String(user(req))+':'+req.method,now=Date.now();let r=limits.get(key);
  if(!r||r.until<now){if(limits.size>=5000){for(const [k,v] of limits)if(v.until<now)limits.delete(k);if(limits.size>=5000)limits.delete(limits.keys().next().value);}limits.set(key,r={until:now+60000,n:0});}
  if(++r.n>(req.method==='GET'?30:8))return res.status(429).json({success:false,message:'Aguarde antes de consultar novamente.'});
  next();
});
router.get('/sessions',route(async(req,res)=>res.json({success:true,sessions:await store.list(user(req))})));
router.get('/quote',route(async(_req,res)=>{const [quote,brl]=await Promise.all([store.quote(),store.fx()]);res.json({success:true,quote,brl});}));
router.post('/start',route(async(req,res)=>res.status(201).json({success:true,session:await store.start(user(req),grid.config(req.body))})));
router.post('/backtest',route(async(req,res)=>res.json({success:true,...await store.history(req.body.interval,grid.config(req.body))})));
router.post('/:id/stop',route(async(req,res)=>{
  if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(req.params.id))return res.status(400).json({success:false,message:'Identificador inválido.'});
  res.json({success:true,session:await store.stop(user(req),req.params.id)});
}));
module.exports=router;
