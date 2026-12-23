"use strict";

const {dedupeArticles,SAMPLE_LIMIT}=require("./newsSentiment");
const {articleAssetSentiment,summarizeAssetSentiment,getNewsAsset}=require("./newsAssetSentiment");
const MAX_SYMBOLS=6, CACHE_MS=5*60*1000, FAILURE_MS=60*1000, WEEK_MS=7*86400000;

function parsePortfolioSymbols(input){
  if(typeof input!=="string"||input.length>120)return null;
  const values=input.split(",").map(v=>v.trim().toUpperCase());
  if(!values.length||values.length>MAX_SYMBOLS||values.some(v=>! /^[A-Z0-9]{2,12}$/.test(v)))return null;
  return [...new Set(values)];
}
function assetNewsUrl(asset){
  const terms=[asset.symbol,asset.name].filter((value,index,all)=>all.findIndex(v=>v.toLowerCase()===value.toLowerCase())===index);
  const query=terms.map(t=>'"'+t+'"').join(" OR ");
  const url=new URL("https://news.google.com/rss/search");
  url.search=new URLSearchParams({q:"("+query+") (cripto OR criptomoeda OR crypto OR token OR memecoin) when:7d",hl:"pt-BR",gl:"BR",ceid:"BR:pt-419"});
  return url.toString();
}
function summarizeTargetNews(symbol,articles,now=Date.now()){
  const asset=getNewsAsset(symbol);
  if(!asset)return {symbol,status:"unsupported",total:0};
  const recent=dedupeArticles(articles.filter(a=>Number.isFinite(a?.publishedAt)&&a.publishedAt>=now-WEEK_MS&&a.publishedAt<=now+300000).sort((a,b)=>b.publishedAt-a.publishedAt));
  // Select articles explicitly referring to the target before applying the
  // 12-article limit. A targeted search result alone is not proof of a mention.
  const relevant=recent.filter(a=>articleAssetSentiment(a).some(v=>v.symbol===symbol)).slice(0,SAMPLE_LIMIT);
  const result=summarizeAssetSentiment(relevant).assets.find(a=>a.symbol===symbol);
  if(!result)return {...asset,status:"no_news",total:0,positive:0,negative:0,neutral:0,updatedAt:now};
  const latest=relevant[0];
  return {...result,status:result.label,updatedAt:now,
    latest:{title:latest.title,url:/^https?:\/\//i.test(latest.url||"")?latest.url:"",publishedAt:latest.publishedAt}};
}
function createPortfolioNewsService(fetchFeed,{now=Date.now}={}){
  // Shared only by public symbol: no user, API account, balance or trade data.
  // The supported catalogue bounds the cache. Concurrent requests coalesce.
  const cache=new Map(),inFlight=new Map();
  async function getOne(symbol){
    const asset=getNewsAsset(symbol);
    if(!asset)return {symbol,status:"unsupported",total:0};
    const hit=cache.get(symbol);
    if(hit&&hit.expires>now())return hit.result;
    if(inFlight.has(symbol))return inFlight.get(symbol);
    const pending=(async()=>{
      try{
        const rows=await fetchFeed(assetNewsUrl(asset),"Google News · "+symbol);
        const result=summarizeTargetNews(symbol,rows,now());
        cache.set(symbol,{result,expires:now()+CACHE_MS});
        return result;
      }catch{
        const result={...asset,status:"unavailable",total:0};
        cache.set(symbol,{result,expires:now()+FAILURE_MS});
        return result;
      }
    })();
    inFlight.set(symbol,pending);
    try{return await pending;}finally{inFlight.delete(symbol);}
  }
  return {get: symbols=>Promise.all(symbols.map(getOne))};
}
module.exports={parsePortfolioSymbols,assetNewsUrl,summarizeTargetNews,createPortfolioNewsService,MAX_SYMBOLS};
