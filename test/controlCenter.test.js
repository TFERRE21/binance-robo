'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const rules=require('../backend/services/controlRules'),bt=require('../backend/services/technicalBacktest');
test('risk limits require explicit pause selection, reject invalid caps and never silently enlarge',()=>{
 assert.deepEqual(rules.validateRisk({paused:false,maxEntry:'',maxExposure:null}),{paused:false,maxEntry:null,maxExposure:null});
 assert.throws(()=>rules.validateRisk({paused:'false',maxEntry:1,maxExposure:10}));assert.throws(()=>rules.validateRisk({paused:false,maxEntry:100,maxExposure:10}));assert.throws(()=>rules.validateRisk({paused:false,maxEntry:'NaN',maxExposure:10}));
 const p=rules.validateRisk({paused:false,maxEntry:20,maxExposure:100});
 assert.equal(rules.riskReason(p,20,80),null);assert.match(rules.riskReason(p,21,0),/por ordem/);assert.match(rules.riskReason(p,20,81),/exposição/);
 assert.match(rules.riskReason(p,20,NaN),/não confirmada/);assert.match(rules.riskReason({...p,paused:true},10,0),/pausadas/);
 assert.equal(rules.riskReason(null,999,0),null);
});
test('calendar boundaries are calendar months in Brazil; ranking excludes partial cost coverage',()=>{
 assert.equal(rules.localMonth(new Date('2027-01-01T01:30:00Z')),'2026-12');
 assert.deepEqual(rules.monthRange('2028-02'),{month:'2028-02',start:'2028-02-01',next:'2028-03-01',days:29});
 assert.throws(()=>rules.monthRange('2026-00'));assert.throws(()=>rules.monthRange('2026-1'));
 assert.deepEqual(rules.safeRank([{id:1,closed:3,feeUnknown:0,estimatedNet:-3},{id:2,closed:2,feeUnknown:1,estimatedNet:40},{id:3,closed:4,feeUnknown:0,estimatedNet:5},{id:4,closed:0,feeUnknown:0,estimatedNet:0}]).map(x=>x.id),[3,1]);
 assert.throws(()=>rules.validateGoal({currency:'USD',target:100}));assert.deepEqual(rules.validateGoal({currency:'BRL',target:'123.45'}),{currency:'BRL',target:123.45});
});
test('alert conditions include equality, reject bad prices and non-USDT symbols',()=>{
 const a=rules.validateAlert({symbol:'pepeusdt',direction:'above',target:'.0000038'});assert.equal(a.symbol,'PEPEUSDT');assert.equal(rules.alertReached(a,.0000038),true);assert.equal(rules.alertReached(a,0),false);assert.equal(rules.alertReached(a,null),false);assert.equal(rules.alertReached(a,.0000037),false);
 const b={...a,direction:'below'};assert.equal(rules.alertReached(b,.0000037),true);
 assert.throws(()=>rules.validateAlert({symbol:'BTCBRL',direction:'below',target:5}));assert.throws(()=>rules.validateAlert({symbol:'BTCUSDT',direction:'below',target:'Infinity'}));
});
test('commissions use the received amount and rounded cents; invalid rates not accepted',()=>{assert.equal(rules.commission(199.90,10),19.99);assert.equal(rules.commission(99.99,12.5),12.5);assert.throws(()=>rules.commission(100,0));assert.throws(()=>rules.commission(-100,10));assert.throws(()=>rules.commission(100,101));});
const c=bt.configuration({symbol:'BTCUSDT',interval:'1h',capital:100,tp:3,sl:2,fee:.1,slippage:.05});
function bars(count=70){const base=1700002800;return Array.from({length:count},(_,i)=>{const close=i<25?100-i*.5:87.5+(i-25)*.9;return {time:base+i*3600,open:close,high:close*1.05,low:close*.95,close,volume:100};});}
test('backtest uses only complete continuous candles, conservative stop and includes fees',()=>{
 const raw=bars(),now=(raw.at(-1).time+1800)*1000,closed=bt.closedBars(raw,'1h',now);assert.equal(closed.length,69);assert.throws(()=>bt.closedBars(raw.filter((_,i)=>i!==5),'1h',now),/lacunas/);
 const r=bt.simulate(closed,c,'cross');assert.ok(r.trades>0);assert.ok(r.events.every(x=>x.reason==='STOP'));assert.ok(r.pnl<0);assert.ok(r.fees>0);assert.equal(r.wins+r.losses+r.flat,r.trades);
 assert.ok(r.points.every(x=>Number.isFinite(x.equity)));assert.equal(r.final,c.capital+r.pnl);
 assert.throws(()=>bt.configuration({...c,symbol:'ETHBTC',tp:3,sl:2,fee:.1,slippage:0}));
});
test('historical results do not use future bars to decide the earlier entries',()=>{
 const raw=bars(),a=bt.simulate(raw.slice(0,50),c,'cross'),b=bt.simulate(raw,c,'cross');
 assert.deepEqual(a.events.filter(x=>x.reason!=='FIM DA AMOSTRA'),b.events.filter(x=>x.time<raw[49].time));
});
test('new routes are authenticated, isolated from broker writes, and referrals do not pay automatically',()=>{
 const source=p=>fs.readFileSync(require.resolve(p),'utf8');
 const routes=source('../backend/routes/controlCenter.js'),ref=source('../backend/services/referrals.js'),worker=source('../backend/services/proactiveAlerts.js');
 assert.match(routes,/router.use\(auth\)/);assert.match(routes,/admin.use\(auth/);assert.match(routes,/ADMIN_USER_ID/);
 assert.match(ref,/UNIQUE\(provider,payment_ref\)/);assert.match(ref,/referral_id BIGINT UNIQUE/);assert.match(ref,/CONFIRMEI PAGAMENTO REAL/);assert.match(ref,/CONFIRMEI PAGAMENTO EXTERNO/);assert.match(ref,/status=ANY/);assert.doesNotMatch(ref,/\.transfer\(|\.payout\(|\.order\(/);
 assert.match(worker,/pg_try_advisory_lock/);assert.match(worker,/triggered_at IS NULL RETURNING id/);assert.match(worker,/INSERT INTO notification_inbox/);assert.doesNotMatch(worker,/\.order\(|sendBuy|sendExit/);
 assert.match(source('../backend/routes/auth.js'),/await referrals.register\(client,user,referral\);\s*await client.query\("COMMIT"\)/);
 assert.match(source('../backend/routes/accountSecurity.js'),/pending_session=\$2 AND mfa_secret IS NULL/);
});
test('strict numeric configuration rejects boolean and coercible objects',()=>{
 assert.throws(()=>rules.validateGoal({currency:'BRL',target:true}));
 assert.throws(()=>rules.validateRisk({paused:false,maxEntry:[10],maxExposure:100}));
 assert.throws(()=>rules.validateAlert({symbol:'BTCUSDT',direction:'above',target:'  '}));
});
