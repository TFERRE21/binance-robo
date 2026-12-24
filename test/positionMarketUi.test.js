"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const page=fs.readFileSync(path.join(__dirname,"../publico/index.html"),"utf8");
const snippet=page.slice(page.indexOf("let positionMarketRequest=null;"),page.indexOf("async function updateOperationRealtime(){"));
function card(symbol){
  const classes=new Set();
  const badge={classList:{add:n=>classes.add(n),remove:(...names)=>names.forEach(n=>classes.delete(n))}};
  const pct={textContent:""},detail={textContent:""};
  return {symbol,classes,badge,pct,detail,getAttribute:()=>symbol,querySelector:s=>({"[data-market-variation]":badge,"[data-market-pct]":pct,"[data-market-detail]":detail}[s])};
}
function setup(cards,apiFetch){
  const ctx=vm.createContext({selectedAccountId:"1",document:{querySelectorAll:()=>cards},apiFetch,console:{warn(){}}});
  vm.runInContext(snippet,ctx);return ctx;
}
const tick=(symbol,change,priceChange)=>({symbol,status:"available",priceChangePercent:change,priceChange,observedAt:Date.now()});
test("positive, negative, zero and unavailable market percent are kept distinct, including tiny PEPE prices",()=>{
  const c=card("PEPEUSDT"),ctx=setup([c]);
  ctx.renderPositionMarketVariation(c,tick("PEPEUSDT",2.15,0.00000008));
  assert.match(c.pct.textContent,/\+2,15%/);assert.ok(c.classes.has("market-variation-positive"));assert.match(c.detail.textContent,/\+0,00000008 USDT/);
  ctx.renderPositionMarketVariation(c,tick("PEPEUSDT",-1.23,-0.00000005));
  assert.match(c.pct.textContent,/-1,23%/);assert.ok(c.classes.has("market-variation-negative"));assert.ok(!c.classes.has("market-variation-positive"));
  ctx.renderPositionMarketVariation(c,tick("PEPEUSDT",0,0));
  assert.equal(c.pct.textContent,"0,00%");assert.ok(c.classes.has("market-variation-neutral"));
  ctx.renderPositionMarketVariation(c,{status:"unavailable",priceChangePercent:null});
  assert.equal(c.pct.textContent,"—");assert.ok(c.classes.has("market-variation-unavailable"));
});
test("one request per card set, correct per-pair values and no account/order changes",async()=>{
  const pepe=card("PEPEUSDT"),btc=card("BTCUSDT");
  const ctx=setup([pepe,btc],async url=>{
    assert.equal(decodeURIComponent(url),"/api/panel/market/variation?symbols=PEPEUSDT,BTCUSDT");
    return {success:true,tickers:[tick("BTCUSDT",-3,1),tick("PEPEUSDT",4,0.0000001)]};
  });
  await ctx.refreshPositionMarketVariations();
  assert.match(pepe.pct.textContent,/\+4,00%/);assert.match(btc.pct.textContent,/-3,00%/);
});
test("account switch discards pending variation response",async()=>{
  const pepe=card("PEPEUSDT");let resolve;
  const ctx=setup([pepe],()=>new Promise(r=>{resolve=r;}));
  const pending=ctx.refreshPositionMarketVariations();
  ctx.selectedAccountId="2";resolve({success:true,tickers:[tick("PEPEUSDT",4,0.0000001)]});
  await pending;assert.equal(pepe.pct.textContent,"");
});
