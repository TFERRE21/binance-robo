"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {validateCandleQuery,normalizeCandles,createPositionCandlesService}=require("../backend/services/positionCandles");
const t=1798131600000;
const row=(time=t,close="0.00000394")=>[time,"0.00000391","0.00000401","0.00000390",close,"201000000","extra"];
const response=(data,status=200,headers={})=>({ok:status===200,status,headers:{get:k=>headers[k]},json:async()=>data});
test("only valid spot pairs and allowed real Binance intervals",()=>{
  assert.deepEqual(validateCandleQuery("pepeusdt","1d"),{symbol:"PEPEUSDT",interval:"1d"});
  assert.deepEqual(validateCandleQuery("BTCUSDT","4h"),{symbol:"BTCUSDT",interval:"4h"});
  for(const [s,i] of [["PEPE/USDT","1m"],["BTCUSDT","1x"],["https://test","1h"],[["BTCUSDT"],"1m"],["BTCUSDT",["1m"]]])assert.equal(validateCandleQuery(s,i),null);
});
test("normalizes, preserves decimal strings, rejects invalid values and never creates candles",()=>{
  const result=normalizeCandles([row(t+60000),row(t),row(t,"0.00000395"),[t+120000,"0","1","0","1","0"],[t+180000,"1","2","1","3","0"]]);
  assert.deepEqual(result,[[t,"0.00000391","0.00000401","0.00000390","0.00000395","201000000"],[t+60000,"0.00000391","0.00000401","0.00000390","0.00000394","201000000"]]);
  assert.deepEqual(normalizeCandles(null),[]);
});
test("public market endpoint only; concurrent requests share cache, refreshed after expiry",async()=>{
  let calls=0,now=t;
  const svc=createPositionCandlesService({now:()=>now,fetcher:async target=>{
    calls++;const u=new URL(target);
    assert.equal(u.origin,"https://api.binance.com");assert.equal(u.pathname,"/api/v3/klines");
    assert.equal(u.searchParams.get("symbol"),"PEPEUSDT");assert.equal(u.searchParams.get("interval"),"15m");assert.equal(u.searchParams.get("limit"),"300");
    return response([row()]);
  }});
  const [a,b]=await Promise.all([svc.get("PEPEUSDT","15m"),svc.get("PEPEUSDT","15m")]);
  assert.equal(calls,1);assert.deepEqual(a,b);assert.equal(a.rows[0][4],"0.00000394");
  now+=5000;await svc.get("PEPEUSDT","15m");assert.equal(calls,2);
});
test("rate-limit backoff, empty data not represented as fabricated bars",async()=>{
  let calls=0,now=t;
  const svc=createPositionCandlesService({now:()=>now,fetcher:async()=>{calls++;return calls===1?response({},429,{"Retry-After":"30"}):response([])}});
  assert.equal(await svc.get("PEPEUSDT","1m"),null);
  now+=11000;assert.equal(await svc.get("ETHUSDT","1m"),null);assert.equal(calls,1);
  now+=30000;assert.equal(await svc.get("ETHUSDT","1m"),null);assert.equal(calls,2);
});
