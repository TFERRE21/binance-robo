'use strict';
const router=require('express').Router(),auth=require('../middleware/auth'),security=require('../services/accountSecurity'),lab=require('../services/listingLab'),owner=require('../services/pepeLabRules'),real=require('../services/gridSpotReal'),{safe}=require('../services/spotMarketData');
const user=req=>req.user.id||req.user.userId;
router.use(auth,(req,res,next)=>{if(!owner.owner(user(req)))return res.status(403).json({success:false,message:'Laboratório exclusivo do administrador.'});res.set('Cache-Control','private, no-store');next();});
const limit=(name,count)=>security.limit('listing-lab-'+name,count,60,100);
const wrap=fn=>async(req,res)=>{try{res.json({success:true,...await fn(req)});}catch(e){res.status(e.safe?e.status||400:503).json({success:false,message:e.safe?e.message:'Laboratório indisponível. Confira a situação antes de repetir.'});}};
router.get('/',limit('list',30),wrap(req=>lab.list(user(req))));
router.get('/upcoming',limit('upcoming',8),wrap(()=>require('../services/listingAnnouncements').get()));
router.post('/radar',limit('radar',8),wrap(req=>lab.radar(user(req),req.body)));
router.post('/paper',limit('paper',4),wrap(async req=>({session:await lab.startPaper(user(req),req.body)})));
router.post('/real',limit('real',3),wrap(async req=>({session:await lab.startReal(user(req),req.body)})));
router.get('/account',limit('account',10),wrap(req=>{if(!/^\d{1,10}$/.test(String(req.query.id||'')))throw safe('Selecione a conta.');return real.accountStatus(user(req),req.query.id);}));
router.post('/grant',limit('grant',4),wrap(req=>real.enableAccount(user(req),req.body)));
router.post('/:id/stop',limit('stop',6),wrap(async req=>{
  if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(req.params.id)||!['paper','real'].includes(req.body.mode))throw safe('Sessão inválida.');
  return {session:await lab.stop(user(req),req.params.id,req.body.mode,req.body.confirmation)};
}));
module.exports=router;
