"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {parseMarketSymbols,normalizeTicker,tickerUrl,createPositionMarketService}=require("../backend/services/positionMarket");
const now=Date.UTC(2026,11,24,11,36);
const row=(symbol,pct="2.15",delta="0.00000008")=>({symbol,priceChangePercent:pct,priceChange:delta,lastPrice:"0.00000394",closeTime:now});
const reply=(rows,status=200,headers={})=>({ok:status===200,status,headers:{get:k=>headers[k]??null},json:async()=>rows});
test("validate bounded symbols, build a public Binance Spot batch request",()=>{
  assert.deepEqual(parseMarketSymbols("pepeusdt,BTCUSDT,PEPEUSDT"),["PEPEUSDT","BTCUSDT"]);
  for(const bad of ["",["PEPEUSDT"],"PEPE/USDT","PEPEUSDT,","https://example.com",Array.from({length:11},(_,i)=>"TOKEN"+i+"USDT").join(",")])assert.equal(parseMarketSymbols(bad),null);
  const url=new URL(tickerUrl(["PEPEUSDT","ETHUSDT"]));
  assert.equal(url.hostname,"api.binance.com");
  assert.equal(url.pathname,"/api/v3/ticker/24hr");
  assert.deepEqual(JSON.parse(url.searchParams.get("symbols")),["PEPEUSDT","ETHUSDT"]);
});
test("normalize high precision PEPE delta and preserve a true zero instead of inventing data",()=>{
  const ticker=normalizeTicker(row("PEPEUSDT","-1.25","-0.00000005"),"PEPEUSDT",now);
  assert.equal(ticker.priceChangePercent,-1.25);
  assert.equal(ticker.priceChange,-0.00000005);
  assert.equal(ticker.lastPrice,0.00000394);
  assert.equal(normalizeTicker(row("PEPEUSDT","0","0"),"PEPEUSDT",now).priceChangePercent,0);
  assert.equal(normalizeTicker(row("BTCUSDT"),"PEPEUSDT"),null);
  for(const value of [null,undefined,""," ","invalid",Infinity])assert.equal(normalizeTicker({...row("PEPEUSDT"),priceChangePercent:value},"PEPEUSDT"),null);
});
test("batch and coalesce public ticker calls, refresh on expiry, isolate missing values",async()=>{
  let calls=0,time=now;
  const service=createPositionMarketService({now:()=>time,fetcher:async url=>{
    calls++;const symbols=JSON.parse(new URL(url).searchParams.get("symbols"));
    return reply(symbols.filter(s=>s!=="BTCUSDT").map(s=>row(s)));
  }});
  const [a,b]=await Promise.all([service.get(["PEPEUSDT","BTCUSDT"]),service.get(["PEPEUSDT"])]);
  assert.equal(calls,1);assert.equal(a[0].status,"available");assert.equal(a[1].status,"unavailable");assert.equal(b[0].priceChangePercent,2.15);
  await service.get(["PEPEUSDT"]);assert.equal(calls,1);
  time+=5000;await service.get(["PEPEUSDT"]);assert.equal(calls,2);
});
test("invalid pair isolation preserves valid pairs; rate limit backoff avoids extra upstream requests",async()=>{
  let calls=0,time=now;
  const service=createPositionMarketService({now:()=>time,fetcher:async url=>{
    calls++;
    const symbols=JSON.parse(new URL(url).searchParams.get("symbols"));
    if(symbols.includes("INVALIDUSDT"))return reply({code:-1121},400);
    if(symbols.includes("ETHUSDT"))return reply({},429,{"Retry-After":"60"});
    return reply(symbols.map(s=>row(s)));
  }});
  const result=await service.get(["PEPEUSDT","INVALIDUSDT"]);
  assert.equal(calls,3);assert.equal(result[0].status,"available");assert.equal(result[1].status,"unavailable");
  await service.get(["ETHUSDT"]);assert.equal(calls,4);
  time+=15000;assert.equal((await service.get(["SOLUSDT"]))[0].status,"unavailable");assert.equal(calls,4);
  time+=60000;assert.equal((await service.get(["SOLUSDT"]))[0].status,"available");assert.equal(calls,5);
});
