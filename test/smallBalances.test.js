'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const s=require('../backend/services/smallBalances');
const b=(asset,free,locked='0')=>({asset,free,locked});
const detail=(asset,amountFree,gross,net)=>({asset,amountFree,toTargetAssetAmount:gross,toTargetAssetOffExchange:net});
const info={balances:[b('XRP','0.01000000'),b('PEPE','1000'),b('ETH','0.0001'),b('USDT','2'),b('LDUSDT','2'),b('DOGE','1','2'),b('BTC','0.00003'),b('SOL','1'),b('ABC','1')]};
const prices={XRPUSDT:'2',PEPEUSDT:'0.00001',ETHUSDT:'3000',DOGEUSDT:'.2',BTCUSDT:'90000',SOLUSDT:'200',USDTBRL:'5.3'};
const details=[detail('XRP','0.01','0.02','0.0196'),detail('PEPE','1000','0.01','0.0098'),detail('DOGE','1','0.2','0.196'),detail('BTC','0.00003','2.7','2.646'),detail('USDT','2','2','1.96')];
const quote={quoteId:'q',fromAmount:'0.0001',toAmount:'0.299',validTimestamp:Date.now()+100000};
test('discovers very small balances through dust, shows net/fee, skips locked and robot assets, uses Convert only when needed',async()=>{
 const requests=[];
 const r=await s.discover({accountInfo:info,prices,protectedAssets:new Set(['BTC']),post:async(p,params)=>{
  requests.push([p,params]);if(p===s.DUST_LIST)return {details};
  if(p===s.QUOTE&&params.fromAsset==='ETH')return quote;
  throw Error('unexpected mutation');
 }});
 assert.deepEqual(r.candidates.map(x=>x.asset),['ETH','XRP','PEPE']);
 assert.equal(r.candidates.find(x=>x.asset==='XRP').method,'DUST');
 assert.equal(r.candidates.find(x=>x.asset==='ETH').method,'CONVERT');
 assert.ok(r.unavailable.find(x=>x.asset==='DOGE').reason.includes('bloqueada'));
 assert.ok(r.unavailable.find(x=>x.asset==='BTC').reason.includes('aberta'));
 assert.ok(r.unavailable.find(x=>x.asset==='ABC'));
 assert.equal(r.brlRate,5.3);
 assert.equal(requests.length,2);
 assert.deepEqual(requests[0],[s.DUST_LIST,{targetAsset:'USDT',accountType:'SPOT'}]);
 assert.equal(requests[1][1].walletType,'SPOT');
 assert.equal(requests[1][1].fromAmount,'0.0001');
});
test('eligibility uses gross (not net), not larger than 5 USDT or invalid quantity',()=>{
 const balance=b('ABC','1');
 assert.equal(s.dustCandidate(balance,detail('ABC','1','5','4.9'),null),null);
 assert.equal(s.dustCandidate(balance,detail('ABC','1','4.99','4.89'),6),null);
 assert.equal(s.dustCandidate(balance,detail('ABC','0.9','1','.98'),1),null);
 assert.equal(s.convertCandidate(balance,{quoteId:'q',fromAmount:'1',toAmount:'4.9'},5),null);
 assert.equal(s.convertCandidate(balance,{quoteId:'q',fromAmount:'1',toAmount:'1'},null),null);
 assert.equal(s.decimal('0.000000010000'), '0.00000001');
 assert.equal(s.decimal('1e-8'),null);
});
test('selection rejects unreviewed, duplicate, reserved or no assets',()=>{
 const item={asset:'XRP'};
 for(const selected of [[],['USDT'],['LDUSDT'],['XRP','XRP'],['BTC']])assert.throws(()=>s.validateSelection([item],selected));
 assert.deepEqual(s.validateSelection([item],['XRP']),[item]);
});
const xrp={asset:'XRP',free:'0.01',method:'DUST',toAmount:.0196};
const pepe={asset:'PEPE',free:'1000',method:'DUST',toAmount:.0098};
test('dust batch submits only reviewed, unchanged assets in one call and uses USDT target',async()=>{
 const sent=[],journal=[];
 const r=await s.executeDustBatch({items:[xrp,pepe],accountInfo:info,prices,protectedAssets:new Set(),clientId:'request1',beforeSend:async v=>journal.push(v),post:async(path,params)=>{
  sent.push([path,params]);if(path===s.DUST_LIST)return {details};
  assert.equal(journal.length,1);
  assert.deepEqual(params,{targetAsset:'USDT',accountType:'SPOT',asset:'XRP,PEPE',clientId:'request1'});
  return {transferResult:[{fromAsset:'XRP',amount:'0.01',transferedAmount:'0.0196',serviceChargeAmount:'0.0004',tranId:1},{fromAsset:'PEPE',amount:'1000',transferedAmount:'0.0098',serviceChargeAmount:'0.0002',tranId:2}]};
 }});
 assert.equal(sent.length,2);assert.equal(r.converted.length,2);assert.equal(r.pending.length,0);
});
test('new or changed balances, protected coins and quote deterioration are never sent',async()=>{
 const r=await s.executeDustBatch({items:[xrp,pepe],accountInfo:{balances:[b('XRP','0.02'),b('PEPE','1000'),b('DOGE','1')]},prices,protectedAssets:new Set(['PEPE']),post:async(path)=>{assert.equal(path,s.DUST_LIST);return {details};}});
 assert.equal(r.skipped.length,2);assert.equal(r.converted.length,0);
 const worse=await s.executeDustBatch({items:[xrp],accountInfo:info,prices,protectedAssets:new Set(),post:async(path)=>{assert.equal(path,s.DUST_LIST);return {details:[detail('XRP','0.01','0.018','0.01764')]};}});
 assert.equal(worse.skipped.length,1);
});
test('ambiguous or partial dust acknowledgement is never treated as success or retried',async()=>{
 let mutations=0;
 const args={items:[xrp,pepe],accountInfo:info,prices,protectedAssets:new Set(),clientId:'request1'};
 const timed=await s.executeDustBatch({...args,post:async(path)=>{if(path===s.DUST_LIST)return {details};mutations++;throw Error('timeout');}});
 assert.equal(mutations,1);assert.equal(timed.pending.length,2);
 const partial=await s.executeDustBatch({...args,post:async(path)=>path===s.DUST_LIST?{details}:{transferResult:[{fromAsset:'XRP',amount:'0.01',transferedAmount:'0.0196',tranId:1}]}});
 assert.equal(partial.converted.length,1);assert.equal(partial.pending[0].asset,'PEPE');
 const invalid=await s.executeDustBatch({...args,post:async(path)=>path===s.DUST_LIST?{details}:{transferResult:[null]}});
 assert.equal(invalid.pending.length,2);
});
test('Convert confirms actual exchange status and never labels PROCESS as credited',async()=>{
 const old={asset:'ETH',free:'0.0001',method:'CONVERT',toAmount:.299};
 let sent=0;
 const args={old,accountInfo:info,prices,protectedAssets:new Set(),post:async(path,p)=>{if(path===s.QUOTE)return quote;sent++;assert.equal(path,s.ACCEPT);assert.equal(p.quoteId,'q');return {orderStatus:'PROCESS'};}};
 const pending=await s.executeOne({...args,get:async()=>({orderStatus:'PROCESS'})});assert.equal(pending.status,'UNKNOWN');
 const done=await s.executeOne({...args,get:async(path,p)=>{assert.equal(path,s.STATUS);assert.equal(p.quoteId,'q');return {orderStatus:'SUCCESS',fromAsset:'ETH',toAsset:'USDT',fromAmount:'0.0001',toAmount:'0.298',orderId:'a'};}});
 assert.equal(done.status,'SUCCESS');assert.equal(done.toAmount,.298);assert.equal(sent,2);
});
test('explicit dust rejection is skipped rather than marked credited',async()=>{
 const e=Object.assign(new Error('rate'),{statusCode:400,binanceCode:-5002});
 const r=await s.executeDustBatch({items:[xrp],accountInfo:info,prices,protectedAssets:new Set(),post:async(path)=>{if(path===s.DUST_LIST)return {details};throw e;}});
 assert.equal(r.skipped.length,1);assert.equal(r.pending.length,0);
});
test('integration uses authenticated account, single-use preview and user selection; UI shows unsupported assets',()=>{
 const fs=require('node:fs'),path=require('node:path'),read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
 assert.match(read('backend/routes/binance.js'),/router\.use\('\/small-balances', authMiddleware/);
 const route=read('backend/routes/smallBalances.js');
 assert.match(route,/user_id=\$2 AND account_id=\$3/);
 assert.match(route,/state='PREVIEW' AND expires_at>NOW\(\)/);
 assert.match(route,/pg_try_advisory_lock/);
 assert.match(route,/dust\.validateSelection\(row\.items,req\.body\.assets\)/);
 const ui=read('publico/index.html');
 assert.match(ui,/assets:chosen\.map\(x=>x\.asset\)/);
 assert.match(ui,/smallBalancesUnavailable/);
 assert.match(ui,/CONFIRMAR CONVERSÃO USDT/);
});
test('route flow: preview never mutates, only selected asset converted, replay does not resend',async()=>{
 const express=require('express'),createRouter=require('../backend/routes/smallBalances');
 const batches=new Map();let mutations=0;
 const q={release(){},async query(sql,args=[]){
   if(sql.includes('CREATE TABLE')||sql.includes('DELETE FROM'))return {rows:[]};
   if(sql.includes('pg_try_advisory_lock'))return {rows:[{yes:true}]};
   if(sql.includes('pg_advisory_unlock'))return {rows:[]};
   if(sql.includes('FROM binance_accounts'))return {rows:args[0]==='7'&&args[1]==='11'?[{id:11,name:'Test API',active:true,api_key_encrypted:'k',api_secret_encrypted:'s'}]:[]};
   if(sql.includes('FROM robot_configs')||sql.includes('FROM robot_operations'))return {rows:[]};
   if(sql.includes("state IN ('SENDING','UNKNOWN')"))return {rows:[...batches.values()].filter(x=>x.user_id===args[0]&&x.account_id===args[1]&&['SENDING','UNKNOWN'].includes(x.state))};
   if(sql.includes('INSERT INTO small_balance_batches')){batches.set(args[0],{id:args[0],user_id:args[1],account_id:args[2],fingerprint:args[3],items:JSON.parse(args[4]),state:'PREVIEW',expires_at:new Date(Date.now()+180000)});return {rows:[]};}
   if(sql.includes('SELECT * FROM small_balance_batches')){const x=batches.get(args[0]);return {rows:x?.user_id===args[1]&&x?.account_id===args[2]?[x]:[]};}
   if(sql.includes("SET state='SENDING'")){const x=batches.get(args[0]);if(x.state!=='PREVIEW')return {rows:[],rowCount:0};x.state='SENDING';return {rows:[{id:x.id}],rowCount:1};}
   if(sql.includes('SET state=$3,result=$4')){const x=batches.get(args[0]);x.state=args[2];x.result=JSON.parse(args[3]);return {rows:[],rowCount:1};}
   throw Error('Unexpected SQL: '+sql);
 }};
 const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={id:7};next();});
 const balances={balances:[b('XRP','0.01'),b('PEPE','1000')]};
 app.use('/small-balances',createRouter({db:{query:q.query.bind(q),connect:async()=>q},Binance:()=>({accountInfo:async()=>balances,prices:async()=>prices}),cryptoService:{decrypt:x=>x},robotEngine:{ensureSchema:async()=>{},hasRunningAccount:()=>false},gridHasActive:async()=>false,signedGet:async()=>{throw Error('Unexpected get');},signedPost:async(path,key,secret,params)=>{
  if(path===s.DUST_LIST)return {details};
  assert.equal(path,s.DUST_CONVERT);mutations++;assert.equal(params.asset,'XRP');assert.equal(params.targetAsset,'USDT');
  return {transferResult:[{fromAsset:'XRP',amount:'0.01',transferedAmount:'0.0196',serviceChargeAmount:'0.0004',tranId:1}]};
 }}));
 const server=await new Promise(resolve=>{const x=app.listen(0,'127.0.0.1',()=>resolve(x));});
 try{
  const root='http://127.0.0.1:'+server.address().port+'/small-balances';
  const preview=await (await fetch(root+'?accountId=11')).json();assert.equal(preview.success,true);assert.equal(preview.candidates.length,2);assert.equal(mutations,0);
  const body={accountId:'11',previewId:preview.previewId,confirmation:'CONFIRMAR CONVERSÃO USDT',assets:['XRP']};
  const post=body=>fetch(root+'/convert',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await post({...body,accountId:'12'})).status,404);assert.equal(mutations,0);
  assert.equal((await post({...body,confirmation:'no'})).status,400);assert.equal(mutations,0);
  const result=await (await post(body)).json();assert.equal(result.converted[0].asset,'XRP');assert.equal(mutations,1);
  const replay=await (await post(body)).json();assert.equal(replay.converted[0].asset,'XRP');assert.equal(mutations,1);
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
