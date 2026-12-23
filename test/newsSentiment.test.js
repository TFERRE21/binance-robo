"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {classifyArticle,dedupeArticles,summarizeSentiment}=require("../backend/services/newsSentiment");
const article=(title,description="",source="Google News · Cripto")=>({title,description,source});
const label=(title,description="",source)=>classifyArticle(article(title,description,source)).label;
test("Portuguese headline examples from the dashboard",()=>{
  assert.equal(label("Da compra aos gastos e à custódia: ecossistema de Bitcoin da Block - Bitcoin News"),"neutral");
  assert.equal(label("Bitcoin perde até para o arroz em 2026 - Planeta Arroz"),"negative");
  assert.equal(label("Bitcoin dispara 4% após Anthropic acalmar medo da computação quântica - BPMoney"),"positive");
  assert.equal(label("Anthropic revela soluções contra a ameaça quântica ao Bitcoin - Cointribune"),"positive");
  assert.equal(label("China volta a atacar a mineração de Bitcoin - Exame"),"negative");
  assert.equal(label("Bitcoin: Polymarket vê 84% de chance de proteção pós-quântica - Cointribune"),"neutral");
});
test("English market movements, capital and technology",()=>{
  assert.equal(label("UAE investor exits 49% WLFI stake ahead of US probes: Report","","Cointelegraph"),"negative");
  assert.equal(label("Ethereum devs back PQ Orbit for post-quantum consensus upgrade","","Cointelegraph"),"positive");
  assert.equal(label("Bitcoin falls 4% amid ETF outflows"),"negative");
  assert.equal(label("Bitcoin rises as ETF inflows rise"),"positive");
  assert.equal(label("Ethereum upgrade improves security"),"positive");
});
test("neutral when ambiguous, negated, speculative, mixed or unrelated",()=>{
  assert.equal(label("Bitcoin não sobe após decisão"),"neutral");
  assert.equal(label("Bitcoin may surge 20% if new ETF approved"),"neutral");
  assert.equal(label("Bitcoin sobe, mas Ethereum cai 5%"),"neutral");
  assert.equal(label("Bitcoin cai, mas volta a subir"),"neutral");
  assert.equal(label("Bitcoin ETF outflows declined sharply"),"neutral");
  assert.equal(label("Bitcoin: exchange denies hack report"),"neutral");
  assert.equal(label("Bitcoin sobe após hack de corretora"),"neutral");
  assert.equal(label("Governo aprova reajuste de salário de servidores"),"neutral");
  assert.equal(label("Bitcoin sobe 4%","Ethereum cai 5%"),"neutral");
});
test("uses summary when headline has no direction, ignores repeated headline",()=>{
  assert.equal(label("Panorama de Bitcoin","O mercado crypto falls 4%"),"negative");
  assert.equal(label("Bitcoin sobe 4% - Jornal","Bitcoin sobe 4% - Jornal"),"positive");
});
test("deduplicates Google RSS headlines regardless of publisher suffix",()=>{
  const a=article("Bitcoin sobe 4% - Jornal A"),b=article("BITCOIN SOBE 4% - Jornal B"),c=article("Ethereum cai 3% - Jornal A");
  assert.equal(dedupeArticles([a,b,c]).length,2);
});
test("sentiment gauge uses displayed unique 12 and retains neutral in denominator",()=>{
  const data=[
    ...Array.from({length:7},(_,i)=>article("Bitcoin sobe "+(i+1)+"%")),
    ...Array.from({length:2},(_,i)=>article("Ethereum cai "+(i+1)+"%")),
    ...Array.from({length:3},(_,i)=>article("Panorama de blockchain edição "+i)),
    ...Array.from({length:6},(_,i)=>article("Solana cai "+(i+1)+"%"))
  ];
  const result=summarizeSentiment(data);
  assert.deepEqual(result,{positive:7,negative:2,neutral:3,total:12,score:71,status:"positive",sampleLimit:12});
  const bad=summarizeSentiment([article("Bitcoin cai 3%"),article("Ethereum cai 2%"),article("Solana cai 4%")]);
  assert.equal(bad.score,0);assert.equal(bad.status,"negative");
  const balanced=summarizeSentiment([article("Bitcoin sobe 3%"),article("Ethereum cai 2%"),article("Panorama blockchain")]);
  assert.equal(balanced.score,50);assert.equal(balanced.status,"neutral");
});
test("lack of a sample or directional signals never shows an invented score",()=>{
  assert.equal(summarizeSentiment([]).score,null);
  assert.equal(summarizeSentiment([article("Bitcoin sobe 3%"),article("Ethereum sobe 2%")]).status,"insufficient");
  assert.equal(summarizeSentiment([article("Panorama de Bitcoin"),article("Notícia de Ethereum"),article("Notícia de XRP")]).score,null);
});
