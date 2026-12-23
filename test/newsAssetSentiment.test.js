"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {articleAssetSentiment,summarizeAssetSentiment}=require("../backend/services/newsAssetSentiment");
const article=(title,description="",source="Google News · Cripto")=>({title,description,source});
const labels=(title,description="",source)=>Object.fromEntries(articleAssetSentiment(article(title,description,source)).map(a=>[a.symbol,a.label]));
test("individual classification of the article examples",()=>{
  assert.deepEqual(labels("Da compra aos gastos e à custódia: ecossistema de Bitcoin da Block - Bitcoin News"),{BTC:"neutral"});
  assert.deepEqual(labels("Bitcoin perde até para o arroz em 2026 - Planeta Arroz"),{BTC:"negative"});
  assert.deepEqual(labels("Bitcoin dispara 4% após Anthropic acalmar medo da computação quântica - BPMoney"),{BTC:"positive"});
  assert.deepEqual(labels("Anthropic revela soluções contra a ameaça quântica ao Bitcoin - Cointribune"),{BTC:"positive"});
  assert.deepEqual(labels("China volta a atacar a mineração de Bitcoin - Exame"),{BTC:"negative"});
  assert.deepEqual(labels("Ethereum devs back PQ Orbit for post-quantum consensus upgrade","","Cointelegraph"),{ETH:"positive"});
  assert.deepEqual(labels("UAE investor exits 49% WLFI stake ahead of US probes: Report","","Cointelegraph"),{WLFI:"negative"});
});
test("opposite movements in one headline are attributed separately",()=>{
  assert.deepEqual(labels("Bitcoin sobe enquanto Ethereum cai 4%"),{BTC:"positive",ETH:"negative"});
  assert.deepEqual(labels("Bitcoin sobe e Ethereum cai 4%"),{BTC:"positive",ETH:"negative"});
  assert.deepEqual(labels("BTC rises 4%; ETH falls 3%"),{BTC:"positive",ETH:"negative"});
  assert.deepEqual(labels("Bitcoin sobe, mas Bitcoin cai 4%"),{BTC:"neutral"});
  assert.deepEqual(labels("Bitcoin sobe 4%","Ethereum cai 5%"),{BTC:"positive",ETH:"negative"});
});
test("joined assets and ambiguous relationships",()=>{
  assert.deepEqual(labels("BTC e ETH sobem 4%"),{BTC:"positive",ETH:"positive"});
  assert.deepEqual(labels("SOL and ADA rise 5%"),{SOL:"positive",ADA:"positive"});
  assert.deepEqual(labels("Ethereum supera Bitcoin enquanto mercado sobe"),{ETH:"neutral",BTC:"neutral"});
  assert.deepEqual(labels("Bitcoin sobe após notícia de Ethereum"),{BTC:"neutral",ETH:"neutral"});
});
test("recognizes other coins but excludes exchanges, quote currency and ticker collisions",()=>{
  assert.deepEqual(labels("Cardano dispara 5%"),{ADA:"positive"});
  assert.deepEqual(labels("Bitcoin Cash sobe 2%"),{BCH:"positive"});
  assert.deepEqual(labels("Ethereum Classic cai 2%"),{ETC:"negative"});
  assert.deepEqual(labels("BNB/USDT cai 3%"),{BNB:"negative"});
  assert.deepEqual(labels("Token USDT perde a paridade"),{USDT:"negative"});
  assert.deepEqual(labels("Binance sofre ataque e Ripple anuncia nova parceria"),{});
  assert.deepEqual(labels("CLIQUE NO LINK PARA SABER MAIS"),{});
  assert.deepEqual(labels("Panorama de blockchain - Bitcoin News"),{});
});
test("uncertainty, negation, unrelated market news and contradictory summaries are neutral",()=>{
  assert.deepEqual(labels("Bitcoin não sobe após decisão"),{BTC:"neutral"});
  assert.deepEqual(labels("ETH may rise 5%"),{ETH:"neutral"});
  assert.deepEqual(labels("Ethereum poderá subir 20%","Ethereum sobe?"),{ETH:"neutral"});
  assert.deepEqual(labels("Bitcoin sobe 4%","Bitcoin cai 5%"),{BTC:"neutral"});
  assert.deepEqual(labels("All crypto prices fall 4%"),{});
  assert.deepEqual(labels("Notícias de Bitcoin","O mercado crypto falls 4%"),{BTC:"neutral"});
});
test("summary-only assets, no repeated headline votes, same deduplicated sample",()=>{
  assert.deepEqual(labels("Notícias do mercado cripto","Solana sobe 3%"),{SOL:"positive"});
  const rows=[
    article("Bitcoin sobe 4% - Jornal A","Bitcoin sobe 4% - Jornal A"),
    article("BITCOIN SOBE 4% - Jornal B"),
    article("Bitcoin cai 3%"),
    article("Bitcoin: panorama da rede"),
    article("ETH sobe 2%"),
    article("Ethereum dispara 3%"),
    article("Cardano cai 2%")
  ];
  const data=summarizeAssetSentiment(rows);
  assert.equal(data.totalArticles,6);
  assert.deepEqual(data.assets.find(a=>a.symbol==="BTC"),{symbol:"BTC",name:"Bitcoin",positive:1,negative:1,neutral:1,total:3,label:"neutral",mixed:true});
  assert.equal(data.assets.find(a=>a.symbol==="ETH").label,"positive");
  assert.equal(data.assets.find(a=>a.symbol==="ADA").label,"negative");
  assert.equal(summarizeAssetSentiment([...Array.from({length:12},(_,i)=>article("Bitcoin sobe "+(i+1)+"%")),article("Ethereum cai 4%")]).assets.length,1);
  assert.deepEqual(summarizeAssetSentiment([]),{assets:[],totalArticles:0,sampleLimit:12});
});
