"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {parsePortfolioSymbols,assetNewsUrl,summarizeTargetNews,createPortfolioNewsService}=require("../backend/services/portfolioNews");
const {articleAssetSentiment,getNewsAsset}=require("../backend/services/newsAssetSentiment");
const now=Date.UTC(2026,11,23,13,0);
const news=(title,age=0,url="https://example.com/news")=>({title,description:"",source:"Google News · PEPE",publishedAt:now-age*86400000,url});
test("bounded validated symbols, no user/account identifiers in the search",()=>{
  assert.deepEqual(parsePortfolioSymbols("pepe,BTC,PEPE"),["PEPE","BTC"]);
  for(const bad of ["",["PEPE"],"PEPE/USDT","PEPE,","https://example.com","BTC,ETH,SOL,PEPE,ADA,DOGE,BNB"])assert.equal(parsePortfolioSymbols(bad),null);
  const url=new URL(assetNewsUrl(getNewsAsset("PEPE")));
  assert.equal(url.hostname,"news.google.com");
  assert.match(url.searchParams.get("q"),/"PEPE"/);
  assert.match(url.searchParams.get("q"),/when:7d/);
});
test("dedicated PEPE news excludes irrelevant, duplicated and stale headlines",()=>{
  const rows=[
    ...Array.from({length:14},(_,i)=>news("Bitcoin sobe "+i+"%")),
    news("PEPE dispara 5% - A"),news("PEPE dispara 5% - B"),
    news("PEPE cai 2%"),news("Pepe price rises 3%"),
    news("PEPE cai 12%",8),news("Pepe jogador fala sobre futebol"),
  ];
  const result=summarizeTargetNews("PEPE",rows,now);
  assert.equal(result.total,3);
  assert.equal(result.positive,2);
  assert.equal(result.negative,1);
  assert.equal(result.status,"positive");
  assert.match(result.latest.title,/PEPE|Pepe/);
  assert.equal(summarizeTargetNews("PEPE",[news("Bitcoin sobe 5%")],now).status,"no_news");
  assert.equal(summarizeTargetNews("UNKNOWN",rows,now).status,"unsupported");
  assert.equal(summarizeTargetNews("PEPE",[news("PEPE cai 3%",0,"javascript:alert(1)")],now).latest.url,"");
  assert.deepEqual(articleAssetSentiment(news("Pepe jogador anuncia saída")),[]);
});
test("separate sentiment for BTC and PEPE, no generic market sentiment assigned",()=>{
  const rows=[news("Bitcoin sobe enquanto PEPE cai 5%")];
  assert.equal(summarizeTargetNews("BTC",rows,now).status,"positive");
  assert.equal(summarizeTargetNews("PEPE",rows,now).status,"negative");
});
test("shared per-ticker cache coalesces requests, retries errors, does not fetch unknown tokens",async()=>{
  let calls=0,time=now;
  const service=createPortfolioNewsService(async(url)=>{
    calls++;
    if(url.includes("%22ETH%22"))throw Error("network");
    return [news("PEPE sobe 4%")];
  },{now:()=>time});
  const results=await Promise.all([service.get(["PEPE","UNKNOWN"]),service.get(["PEPE","ETH"])]);
  assert.equal(calls,2);assert.equal(results[0][0].status,"positive");
  assert.equal(results[0][1].status,"unsupported");assert.equal(results[1][1].status,"unavailable");
  await service.get(["PEPE","ETH"]);assert.equal(calls,2);
  time+=61000;await service.get(["PEPE","ETH"]);assert.equal(calls,3);
  time=now+301000;await service.get(["PEPE"]);assert.equal(calls,4);
});
