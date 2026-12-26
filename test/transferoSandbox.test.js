'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createTransferoSandbox,ORIGIN,CONFIG}=require('../backend/services/transferoSandbox');
const fakeEnv={TRANSFERO_SANDBOX_CLIENT_ID:'client-ficticio',TRANSFERO_SANDBOX_CLIENT_SECRET:'secret-ficticio',TRANSFERO_SANDBOX_SCOPE:'scope-ficticio'};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
test('no request without complete sandbox credentials or with production-only secret',async()=>{
 let calls=0;
 const s=createTransferoSandbox({env:{TRANSFERO_CLIENT_ID:'production-only'},fetcher:async()=>{calls++;throw Error('bad')}});
 assert.equal(s.status().configured,false);assert.deepEqual(s.status().missing,Object.values(CONFIG));
 assert.equal((await s.check()).stage,'CONFIG_MISSING');assert.equal(calls,0);assert.equal(s.status().realEnabled,false);
});
test('sandbox OAuth authentication and catalog only, no secret or token returned from diagnostics',async()=>{
 const calls=[];
 const s=createTransferoSandbox({env:fakeEnv,fetcher:async(url,options)=>{
   calls.push([url,options]);
   if(calls.length===1)return json({access_token:'token-ficticio',token_type:'Bearer',expires_in:3600});
   return json([{base:'BTC',quote:'BRL'}]);
 }});
 const r=await s.check();assert.equal(r.ok,true);assert.equal(r.stage,'PAIRS_OK');assert.equal(r.authenticated,true);assert.equal(r.realEnabled,false);
 assert.equal(calls.length,2);assert.equal(calls[0][0],ORIGIN+'/auth/token');assert.equal(calls[0][1].method,'POST');assert.equal(calls[0][1].redirect,'error');
 assert.equal(calls[0][1].body.get('grant_type'),'client_credentials');assert.equal(calls[0][1].body.get('client_secret'),fakeEnv.TRANSFERO_SANDBOX_CLIENT_SECRET);
 assert.equal(calls[1][0],ORIGIN+'/api/quote/v2.0/getpairs');assert.equal(calls[1][1].method,'GET');assert.equal(calls[1][1].headers.Authorization,'Bearer token-ficticio');assert.equal(calls[1][1].redirect,'error');
 const out=JSON.stringify({r,status:s.status()});assert.doesNotMatch(out,/token-ficticio|secret-ficticio|client-ficticio|scope-ficticio/);
 await s.check();assert.equal(calls.length,2);
});
test('fail closed for rejected auth and malformed response, never request catalog on auth failure',async()=>{
 for(const response of [json({error:'secret-ficticio'},401),json({access_token:'fake',token_type:'Basic'}),json({access_token:'x\ny',token_type:'Bearer'})]){
   let calls=0;const s=createTransferoSandbox({env:fakeEnv,fetcher:async()=>{calls++;return response}});
   const r=await s.check();assert.equal(r.ok,false);assert.equal(r.authenticated,false);assert.equal(calls,1);assert.doesNotMatch(JSON.stringify(r),/secret-ficticio/);
 }
});
test('catalog permission failure keeps real transactions disabled and redacts upstream response',async()=>{
 let calls=0;const s=createTransferoSandbox({env:fakeEnv,fetcher:async()=>++calls===1?json({access_token:'fake',token_type:'Bearer'}):json({error:'secret-ficticio'},403)});
 const r=await s.check();assert.equal(r.stage,'PAIRS_REJECTED');assert.equal(r.ok,false);assert.equal(r.authenticated,true);assert.equal(r.realEnabled,false);assert.doesNotMatch(JSON.stringify(r),/secret-ficticio/);
});
test('catalog malformed/error and thrown exceptions are safely reported',async()=>{
 for(const response of [json(null),json({error:'private'}),new Response('not json',{status:200})]){
   let calls=0;const s=createTransferoSandbox({env:fakeEnv,fetcher:async()=>++calls===1?json({access_token:'fake',token_type:'Bearer'}):response});
   assert.equal((await s.check()).ok,false);
 }
 const s=createTransferoSandbox({env:fakeEnv,fetcher:async()=>{throw new Error('secret-ficticio')}});assert.equal((await s.check()).stage,'AUTH_UNAVAILABLE');assert.doesNotMatch(JSON.stringify(s.status()),/secret-ficticio/);
});
test('deduplicate concurrent checks and rate-limit tests; real cannot be toggled by config',async()=>{
 let calls=0,timestamp=1234560000000;
 const env={...fakeEnv,TRANSFERO_SANDBOX_URL:'https://api-baasic.transfero.com',EXCHANGE_REAL_ENABLED:'true'};
 const s=createTransferoSandbox({env,now:()=>timestamp,fetcher:async url=>{assert.ok(url.startsWith(ORIGIN));return ++calls%2===1?json({access_token:'fake',token_type:'Bearer'}):json([])}});
 await Promise.all([s.check(),s.check(),s.check()]);assert.equal(calls,2);await s.check();assert.equal(calls,2);
 timestamp+=31000;await s.check();assert.equal(calls,4);assert.equal(s.status().realEnabled,false);
});
test('admin routes require role and explicit nonfinancial confirmation; frontend has no credential input',()=>{
 const root=path.join(__dirname,'..'),read=f=>fs.readFileSync(path.join(root,f),'utf8');
 const routes=read('backend/routes/exchangePlatform.js'),html=read('publico/exchange.html');
 assert.match(routes,/router\.get\('\/admin\/provider',route\(async\(req,res\)=>\{\s+if\(!admin\(req\)\)/);
 assert.match(routes,/router\.post\('\/admin\/provider\/check',route\(async\(req,res\)=>\{\s+if\(!admin\(req\)\)/);
 assert.match(routes,/confirmation!=='TESTAR SANDBOX'/);
 assert.match(html,/id="exProvider" class="ex-card" hidden/);assert.doesNotMatch(html,/name="client_secret"|name="client_id"|type="password"/);
});
