const express=require('express'),router=express.Router();
const auth=require('../middleware/auth');
const accounts=require('../services/exchangeAccounts');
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
router.get('/catalog',(_req,res)=>res.json({success:true,limit:accounts.LIMIT,exchanges:Object.entries(CATALOG).map(([id,x])=>({id,...x,tradeEnabled:false}))}));
router.get('/accounts',async(req,res)=>{try{res.json({success:true,accounts:await accounts.list(req.user.id)});}catch(e){fail(res,e);}});
router.post('/accounts',rateLimit,async(req,res)=>{
  const exchange=req.body?.exchange,n=name(req.body?.name);
  if(!n)return res.status(400).json({success:false,message:'Informe um nome de até 80 caracteres.'});
  try{const creds=validate(exchange,req.body);const account=await accounts.create(req.user.id,exchange,n,creds);res.status(201).json({success:true,account});}catch(e){fail(res,e);}
});
router.get('/accounts/:id/test',rateLimit,async(req,res)=>{
  if(!validId(req.params.id))return res.sendStatus(400);
  try{const a=await accounts.get(req.user.id,req.params.id);if(!a)return res.sendStatus(404);if(!a.active)return res.status(400).json({success:false,message:'API desativada.'});
    const result=await accounts.read(a);res.json({success:true,connected:true,exchange:a.exchange,scope:result.scope,assets:result.normalized.length,tradeEnabled:false,message:'Leitura confirmada; permissões de negociação e saque não verificadas.'});}catch(e){fail(res,e);}
});
router.patch('/accounts/:id',rateLimit,async(req,res)=>{
  if(!validId(req.params.id))return res.sendStatus(400);
  const body=req.body||{},n=body.name===undefined?null:name(body.name),active=typeof body.active==='boolean'?body.active:null;
  if(body.name!==undefined&&!n)return res.status(400).json({success:false,message:'Nome inválido.'});
  try{const a=await accounts.get(req.user.id,req.params.id);if(!a)return res.sendStatus(404);
    const hasKeys=['apiKey','apiSecret','passphrase'].some(k=>Object.prototype.hasOwnProperty.call(body,k));
    const creds=hasKeys?validate(a.exchange,body):null;
    if(n===null&&active===null&&!creds)return res.status(400).json({success:false,message:'Nenhuma alteração informada.'});
    const updated=await accounts.update(req.user.id,req.params.id,n,active,creds);
    if(!updated)return res.sendStatus(404);res.json({success:true,account:updated});}catch(e){fail(res,e);}
});
router.delete('/accounts/:id',async(req,res)=>{if(!validId(req.params.id))return res.sendStatus(400);try{if(!await accounts.remove(req.user.id,req.params.id))return res.sendStatus(404);res.json({success:true});}catch(e){fail(res,e);}});
module.exports=router;
