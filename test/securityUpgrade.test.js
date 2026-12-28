'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const dbPath=require.resolve('../backend/services/db');const db={};require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:db};
const qr=require('../backend/services/mfaQr'),activity=require('../backend/services/securityActivity'),pdf=require('../backend/services/monthlyReport'),{comparison}=require('../backend/services/exchangeComparison'),profiles=require('../backend/services/strategyProfiles');
const secret='GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
test('TOTP QR is local, encodes account, issuer and standards-compatible settings',()=>{
 assert.equal(qr.uri(secret,'joao@example.test'),'otpauth://totp/CriptoPro%3Ajoao%40example.test?secret='+secret+'&issuer=CriptoPro&algorithm=SHA1&digits=6&period=30');
 const rows=qr.matrix(secret,'joao@example.test');assert.ok(rows.length>=21&&rows.length<=177);assert.ok(rows.every(r=>r.length===rows.length&&/^[01]+$/.test(r)));assert.match(rows[0],/^1111111/);assert.throws(()=>qr.matrix('bad','a'));
});
test('browser identifier remains consistent with cookie; untrusted ID never becomes auth',()=>{
 const a=activity.browser(''),b=activity.browser('other=1; cp_browser='+a.cookie);assert.equal(a.key,b.key);assert.match(a.cookie,/^[0-9a-f]{64}$/);assert.notEqual(activity.fingerprint(a.key),a.key);
 assert.notEqual(activity.browser('cp_browser=bad').key,a.key);
 const n=activity.browser('','00000000-0000-4000-8000-000000000001');assert.equal(n.kind,'app');assert.equal(n.cookie,null);
 let c;activity.setCookie({cookie(...args){c=args;}},a);assert.equal(c[2].httpOnly,true);assert.equal(c[2].secure,true);assert.equal(c[2].sameSite,'lax');
});
test('device recognition stores only fingerprint and scoped event, detects new and returning',async()=>{
 const calls=[];let seen=false;const c={query:async(sql,args)=>{calls.push({sql,args});if(sql.includes('INSERT INTO cp_security_devices')){const n=seen?0:1;seen=true;return {rowCount:n};}return {rowCount:1};}};
 const identity=activity.browser('');assert.equal(await activity.login(c,4,identity,'Android · Chrome'),true);assert.equal(await activity.login(c,4,identity,'Android · Chrome'),false);
 assert.equal(calls[0].args[0],4);assert.equal(calls[0].args[1],activity.fingerprint(identity.key));assert.equal(calls[2].args[1],'NEW_DEVICE');assert.equal(calls[5].args[1],'LOGIN');assert.ok(!JSON.stringify(calls).includes(identity.cookie));await assert.rejects(()=>activity.record(c,4,'arbitrary','test'));
});
const item={exchange:'binance',closed:2,known:2,feeUnknown:0,estimatedNet:10,estimatedReturn:10,capitalCost:100,wins:2,losses:0,unknown:0};
test('comparison weights return by capital, propagates incomplete results and does not invent zero',()=>{
 const g=comparison({ranking:[item,{...item,estimatedNet:-5,capitalCost:50},{...item,exchange:'okx',estimatedNet:0}],unranked:[{...item,exchange:'okx',feeUnknown:1}]});
 assert.equal(g[0].result,5);assert.equal(g[0].returnPercent,5/150*100);assert.equal(g[1].result,null);assert.equal(g[1].returnPercent,null);assert.equal(g[1].missing,1);assert.deepEqual(comparison({ranking:[],unranked:[]}),[]);
});
test('PDF valid structure, safe encoded name, pagination and incomplete data',()=>{
 const d={scope:'binance',month:'2026-12',coverage:'Dados registrados',asOf:'2026-12-28T15:00:00Z',feePercent:.1,brlRate:5.7,total:item,daily:Array.from({length:31},(_,i)=>({...item,day:'2026-12-'+String(i+1).padStart(2,'0')})),ranking:[{...item,accountName:'Conta (teste) endstream',robotId:1}],unranked:[],goal:null};
 const b=pdf.report(d),s=b.toString('latin1');assert.match(s,/^%PDF-1\.4/);assert.match(s,/\/Count 2/);assert.ok(!s.includes('Conta (teste)'));let xref=Number(s.match(/startxref\n(\d+)/)[1]);assert.equal(s.slice(xref,xref+4),'xref');assert.equal(pdf.signed({...item,feeUnknown:1}),null);assert.equal(pdf.fx(10,null),null);assert.equal(pdf.fx(10,5),50);
});
test('profile validation round-trips percentages and rejects malformed input',()=>{
 const settings={symbol:'btcusdt',interval:'1h',capital:100,tp:3,sl:2,fee:.1,slippage:.05};
 assert.deepEqual(profiles.validate({name:' Teste ',settings}),{name:'Teste',settings:{...settings,symbol:'BTCUSDT'}});assert.throws(()=>profiles.validate({name:'',settings}));assert.throws(()=>profiles.validate({name:'Teste',settings:{...settings,capital:0}}));
});
test('new routes are authenticated and Android challenges are recognized; report and profiles are read-only with respect to brokers',()=>{
 const read=p=>fs.readFileSync(require.resolve(p),'utf8'),r=read('../backend/routes/controlCenter.js'),auth=read('../backend/routes/auth.js'),sec=read('../backend/routes/accountSecurity.js');
 assert.match(r,/router.use\(auth\)/);assert.match(r,/monthly-pdf/);assert.match(r,/planning.calendar\(req.user.id/);assert.match(r,/profiles.save\(req.user.id/);assert.match(sec,/router.use\(auth\)/);assert.match(sec,/activity.list\(req.user.id\)/);
 assert.ok(auth.indexOf('security.validateFactor')<auth.indexOf('activity.login'));assert.match(auth,/if\(result.success\).*notifyNewDevice/);assert.doesNotMatch(r,/\.(order|marketBuy|marketSell)\(/);
 const app=fs.readFileSync('android/app/src/main/java/br/com/criptoprobot/app/MainActivity.java','utf8');assert.match(app,/MFA_REQUIRED/);assert.match(app,/\.put\("code",code\)/);
});
