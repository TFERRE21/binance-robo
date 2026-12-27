'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const P=require('../backend/services/exchangePlatform');
const rates={BTC:300000,ETH:10000,USDT:5};
const q=(action,from,to,amount,bps=50)=>P.quote({action,from,to,amount},rates,bps);
test('virtual funding, purchase, sale and transfer apply exact integer balances and visible fees',()=>{
 let b=P.applyBalances({},q('FUND','BRL','BRL','1000'));
 const buy=q('BUY','BRL','BTC','100');assert.equal(P.present(buy).feeBrl,'0.50000000');assert.equal(P.present(buy).credit.amount,'0.00033166');
 b=P.applyBalances(b,buy);assert.equal(P.decimal(b.BRL),'900.00000000');
 const sale=q('SELL','BTC','BRL','0.0001');assert.equal(P.present(sale).credit.amount,'29.85000000');b=P.applyBalances(b,sale);
 assert.equal(P.decimal(b.BRL),'929.85000000');assert.equal(P.decimal(b.BTC),'0.00023166');
 b=P.applyBalances(b,q('SEND','BTC','BTC','0.0002'));assert.equal(P.decimal(b.BTC),'0.00003166');
 b=P.applyBalances(b,q('WITHDRAW','BRL','BRL','10'));assert.equal(P.decimal(b.BRL),'919.85000000');
});
test('swap and receipt do not create or spend BRL; fee is only virtual',()=>{
 let b=P.applyBalances({},q('RECEIVE','USDT','USDT','10'));
 const swap=q('SWAP','USDT','ETH','10');assert.equal(P.present(swap).feeBrl,'0.25000000');
 b=P.applyBalances(b,swap);assert.equal(b.USDT,'0');assert.equal(P.decimal(b.ETH),'0.00497500');assert.equal(b.BRL,undefined);
});
test('reject invalid amount, assets, fee, conversion, and insufficient balance',()=>{
 for(const a of ['0','-1','1e3','NaN','0.001','1000001','1.234567891','2,5'])assert.throws(()=>q('BUY','BRL','BTC',a));
 assert.throws(()=>q('BUY','BRL','FAKE','10'));assert.throws(()=>q('SWAP','BTC','BTC','1'));assert.throws(()=>q('WITHDRAW','BTC','BTC','1'));
 assert.throws(()=>P.applyBalances({},q('BUY','BRL','BTC','10')),/insuficiente/);
 assert.throws(()=>P.applyBalances({},q('SEND','BTC','BTC','1')),/insuficiente/);
 assert.throws(()=>q('BUY','BRL','BTC','10',501));assert.throws(()=>q('BUY','BRL','BTC','10',-1));
 assert.throws(()=>q('BUY','BRL','BTC','0.01'));
});
test('real mode remains blocked even when environment flags are accidentally set',()=>{
 process.env.EXCHANGE_REAL_ENABLED='true';try{const s=P.realStatus();assert.equal(s.enabled,false);assert.equal(s.provider,null);assert.ok(Object.values(s.capabilities).every(v=>v===false));}finally{delete process.env.EXCHANGE_REAL_ENABLED;}
});
test('route uses separate demo-only tables, user-scope, transaction lock and idempotency',()=>{
 const s=fs.readFileSync(path.join(__dirname,'../backend/routes/exchangePlatform.js'),'utf8');
 assert.match(s,/router\.use\(auth\)/);assert.match(s,/exchange_demo_balances/);assert.match(s,/exchange_demo_operations/);
 assert.match(s,/WHERE id=\$1 AND user_id=\$2 FOR UPDATE/);assert.match(s,/pg_advisory_xact_lock/);assert.match(s,/r\.state==='CONFIRMED'/);assert.match(s,/r\.valid/);assert.match(s,/mode!=='DEMO'/);
 assert.match(s,/router\.all\('\/real\/\*'/);assert.doesNotMatch(s,/api_key|api_secret|binance_accounts|robot_operations/);
});
test('page links and controls have valid IDs, real mode is initial and confirmation is virtual',()=>{
 const root=path.join(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8'),html=read('publico/exchange.html'),js=read('publico/js/exchange-platform.js');
 const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);assert.equal(new Set(ids).size,ids.length);
 for(const m of js.matchAll(/\$\('([^']+)'\)/g))assert.ok(ids.includes(m[1]),m[1]);
 assert.match(html,/data-mode="REAL" aria-pressed="true"/);assert.match(html,/id="exPreview"[^>]*disabled/);
 assert.match(js,/CONFIRMAR OPERACAO VIRTUAL/);assert.match(read('backend/server.js'),/app\.use\("\/api\/exchange-platform"/);
 for(const p of ['publico/index.html','publico/admin.html','publico/mercado.html','publico/grid-spot.html'])assert.doesNotMatch(read(p),/\/(?:exchange|depositos)\.html/);
});
