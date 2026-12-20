const express=require('express'),router=express.Router();
const auth=require('../middleware/auth');
const accounts=require('../services/exchangeAccounts');
const robots=require('../services/externalRobotEngine');
const {liveAllowed}=require('../services/externalRobotPolicy');
const {CATALOG,validateCredentials}=require('../services/exchangeAdapters');
router.use(auth);
const validId=x=>typeof x==='string'&&/^[1-9]\d{0,17}$/.test(x);
const name=x=>typeof x==='string'&&x.trim()&&x.trim().length<=80?x.trim():null;
const attempts=new Map();
function rateLimit(req,res,next){
  const key=String(req.user.id),now=Date.now(),old=attempts.get(key);
  if(old&&now-old.start<60000&&old.count>=8)return res.status(429).json({success:false,message:'Aguarde um minuto antes de testar/cadastrar outra API.'});
  if(!old||now-old.start>=60000){if(attempts.size>=5000)for(const [k,v] of attempts)if(now-v.start>=60000)attempts.delete(k);if(attempts.size>=5000)attempts.delete(attempts.keys().next().value);attempts.set(key,{start:now,count:1});}else old.count++;
  next();
}
function fail(res,error){return res.status(error?.safe?400:503).json({success:false,message:error?.safe?error.message:'Não foi possível processar a API. Tente novamente.'});}
function validate(exchange,body){try{return validateCredentials(exchange,body);}catch(e){e.safe=true;throw e;}}
router.get('/catalog',(_req,res)=>res.json({success:true,limit:accounts.LIMIT,exchanges:Object.entries(CATALOG).map(([id,x])=>({id,...x,tradeEnabled:liveAllowed(),tradeSupported:true}))}));
router.get('/accounts',async(req,res)=>{try{res.json({success:true,accounts:await accounts.list(req.user.id)});}catch(e){fail(res,e);}});
router.post('/accounts',rateLimit,async(req,res)=>{
  const exchange=req.body?.exchange,n=name(req.body?.name);
  if(!n)return res.status(400).json({success:false,message:'Informe um nome de até 80 caracteres.'});
  try{const creds=validate(exchange,req.body);const account=await accounts.create(req.user.id,exchange,n,creds);res.status(201).json({success:true,account});}catch(e){fail(res,e);}
});
router.get('/accounts/:id/test',rateLimit,async(req,res)=>{
  if(!validId(req.params.id))return res.sendStatus(400);
  try{const a=await accounts.get(req.user.id,req.params.id);if(!a)return res.sendStatus(404);if(!a.active)return res.status(400).json({success:false,message:'API desativada.'});
    const result=await accounts.read(a);res.json({success:true,connected:true,exchange:a.exchange,scope:result.scope,assets:result.normalized.length,tradeEnabled:false,tradeSupported:true,message:'Leitura confirmada; permissões de negociação Spot serão verificadas ao iniciar o modo real.'});}catch(e){fail(res,e);}
});
router.patch('/accounts/:id',rateLimit,async(req,res)=>{
  if(!validId(req.params.id))return res.sendStatus(400);
  const body=req.body||{},n=body.name===undefined?null:name(body.name),active=typeof body.active==='boolean'?body.active:null;
  if(body.name!==undefined&&!n)return res.status(400).json({success:false,message:'Nome inválido.'});
  try{const a=await accounts.get(req.user.id,req.params.id);if(!a)return res.sendStatus(404);
    const hasKeys=['apiKey','apiSecret','passphrase'].some(k=>Object.prototype.hasOwnProperty.call(body,k));
    const creds=hasKeys?validate(a.exchange,body):null;
    if(n===null&&active===null&&!creds)return res.status(400).json({success:false,message:'Nenhuma alteração informada.'});
    await robots.ensure();
    const updated=await robots.locked(req.user.id,req.params.id,async q=>{
      if(creds||active===false)await robots.mutationGuard(q,req.user.id,req.params.id);
      return accounts.update(req.user.id,req.params.id,n,active,creds);
    });
    if(!updated)return res.sendStatus(404);res.json({success:true,account:updated});}catch(e){fail(res,e);}
});
router.delete('/accounts/:id',async(req,res)=>{if(!validId(req.params.id))return res.sendStatus(400);try{await robots.ensure();const removed=await robots.locked(req.user.id,req.params.id,async q=>{
    await robots.mutationGuard(q,req.user.id,req.params.id);
    return accounts.remove(req.user.id,req.params.id);
  });if(!removed)return res.sendStatus(404);res.json({success:true});}catch(e){fail(res,e);}});
// All robot routes are scoped to the authenticated owner; account IDs never
// enter the Binance runner or its numeric account-ID namespace.
const validRobot=x=>/^[1-5]$/.test(String(x));
router.get('/accounts/:id/robots',async(req,res)=>{
  if(!validId(req.params.id))return res.sendStatus(400);
  try{res.json({success:true,...await robots.status(req.user.id,req.params.id)});}catch(e){fail(res,e);}
});
for(const action of ['config','start','stop']){
  router.post('/accounts/:id/robots/:robotId/'+action,rateLimit,async(req,res)=>{
    if(!validId(req.params.id)||!validRobot(req.params.robotId))return res.sendStatus(400);
    const u=req.user.id,a=req.params.id,r=Number(req.params.robotId);
    try{
      const result=action==='config'?await robots.save(u,a,r,req.body||{}):action==='start'?await robots.start(u,a,r,req.body?.accepted):await robots.stop(u,a,r);
      res.json({success:true,...result});
    }catch(e){fail(res,e);}
  });
}
router.post('/accounts/:id/positions/:positionId/review',rateLimit,async(req,res)=>{
  if(!validId(req.params.id)||!validId(req.params.positionId))return res.sendStatus(400);
  try{res.json({success:true,...await robots.manualReview(req.user.id,req.params.id,req.params.positionId,req.body?.accepted)});}catch(e){fail(res,e);}
});
module.exports=router;
