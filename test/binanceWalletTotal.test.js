'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {parseWallets,createWalletReader}=require('../backend/services/binanceWalletTotal');
const {buildPortfolio}=require('../backend/services/portfolioInsights');
const {makeCalendar}=require('../backend/services/walletCalendarRules');
const wallets=[{walletName:'Spot',balance:'0.20',activate:true},{walletName:'Earn',balance:'667.14905551',activate:true},{walletName:'Funding',balance:'96.32',activate:true}];
const a={id:2,user_id:9,exchange:'binance',active:true,api_key_encrypted:'key',api_secret_encrypted:'secret'};
test('wallet totals use only official wallet values and preserve negative net valuations',()=>{
 const p=parseWallets(wallets);assert.ok(Math.abs(p.totalUsdt-763.66905551)<1e-10);
 assert.equal(parseWallets([{walletName:'Spot',balance:'10'},{walletName:'Margin',balance:'-2'}]).totalUsdt,8);
 for(const input of [[],{},[{walletName:'Spot',balance:''}],[{walletName:'Spot',balance:'NaN'}],[{walletName:'Spot',balance:'1'},{walletName:'spot',balance:'1'}],[{walletName:'Earn',balance:'2'}]])assert.throws(()=>parseWallets(input));
});
test('read-only query is signed in USDT, deduplicated, and credential changes isolate cache',async()=>{
 let calls=0,t=1000;
 const read=createWalletReader({decode:x=>x,get:async(path,key,secret,params)=>{assert.equal(path,'/sapi/v1/asset/wallet/balance');assert.deepEqual(params,{quoteAsset:'USDT'});calls++;return wallets;},now:()=>t,ttl:45});
 await Promise.all([read(a),read(a)]);assert.equal(calls,1);
 await read({...a,api_key_encrypted:'another'});assert.equal(calls,2);
 t+=46;await read(a);assert.equal(calls,3);
});
test('dashboard portfolio counts consolidated total once and keeps LDUSDT out of tradeable USDT',async()=>{
 const args={accounts:[a],readPrices:async()=>({USDTBRL:5.72}),readInfo:async()=>({balances:[{asset:'USDT',free:'0',locked:'0'},{asset:'LDUSDT',free:'667.14905551',locked:'0'}]}),readWallet:async()=>parseWallets(wallets)};
 const p=await buildPortfolio(args);assert.ok(Math.abs(p.totalUsdt-763.66905551)<1e-10);assert.equal(p.freeUsdt,0);assert.equal(p.accounts[0].spotTotalUsdt,667.14905551);assert.equal(p.totalBrl,p.totalUsdt*5.72);assert.equal(p.complete,true);
 const unavailable=await buildPortfolio({...args,readWallet:async()=>{throw Error('API');}});
 assert.equal(unavailable.totalUsdt,null);assert.equal(unavailable.freeUsdt,0);assert.equal(unavailable.complete,false);assert.equal(unavailable.accounts[0].spotComplete,true);
});
test('first consolidated observation is not a profit or loss',()=>{
 const now=Date.parse('2026-12-31T12:00:00Z');
 const d=makeCalendar('2026-12',[{day:'2026-12-31',totalUsdt:763.66905551,totalBrl:4368.19,observedAt:new Date(now).toISOString()}],[],now);
 assert.equal(d.todayEntry.change,null);assert.equal(d.monthChange,null);
});
