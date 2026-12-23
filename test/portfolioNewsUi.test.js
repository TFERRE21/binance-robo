"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const vm=require("node:vm");
const fs=require("node:fs");
const path=require("node:path");
const page=fs.readFileSync(path.join(__dirname,"../publico/index.html"),"utf8");
const snippet=page.slice(page.indexOf("const JOURNAL_LABELS="),page.indexOf("function renderWelcomeNews("));
const escapeCode=page.match(/function escapeHtml\(value\)\{[^\n]+\}/)[0];
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function setup(apiFetch){
  const el={innerHTML:""};
  const ctx=vm.createContext({document:{getElementById:()=>el},apiFetch,selectedAccountId:"1",console:{warn(){}}});
  vm.runInContext(escapeCode+"\n"+snippet,ctx);
  return {ctx,el};
}
const position=asset=>({asset,quantidade:4});
test("top card shows the owned PEPE, its own headline, status and counts, not unrelated coins",async()=>{
  const queries=[];
  const {ctx,el}=setup(async(url)=>{queries.push(url);return {success:true,assets:[{symbol:"PEPE",status:"positive",positive:2,negative:0,neutral:1,total:3,latest:{title:"PEPE sobe",url:"https://example.com/pepe"}}]};});
  ctx.syncPortfolioNews("1",[position("PEPE")]);await flush();
  assert.match(queries[0],/symbols=PEPE$/);
  assert.match(el.innerHTML,/PEPE/);assert.match(el.innerHTML,/Favorável/);assert.match(el.innerHTML,/↗ 2/);assert.match(el.innerHTML,/PEPE sobe/);
  assert.doesNotMatch(el.innerHTML,/BTC|ETH/);
  ctx.syncPortfolioNews("1",[position("PEPE")]);await flush();assert.equal(queries.length,1);
  ctx.removeClosedPortfolioNews("1","PEPEUSDT");
  assert.match(el.innerHTML,/Nenhuma posição aberta/);assert.doesNotMatch(el.innerHTML,/PEPE/);
});
test("switching the selected account ignores late news about the old account",async()=>{
  let complete;
  const {ctx,el}=setup(url=>url.includes("PEPE")?new Promise(resolve=>{complete=resolve;}):Promise.resolve({success:true,assets:[{symbol:"BTC",status:"no_news"}]}));
  ctx.syncPortfolioNews("1",[position("PEPE")]);
  ctx.selectedAccountId="2";ctx.resetPortfolioNews("2");ctx.syncPortfolioNews("2",[position("BTC")]);await flush();
  complete({success:true,assets:[{symbol:"PEPE",status:"negative"}]});await flush();
  assert.match(el.innerHTML,/BTC/);assert.match(el.innerHTML,/Sem notícias específicas/);assert.doesNotMatch(el.innerHTML,/PEPE/);
});
test("news unavailable vs no coverage; escape headlines and reject unsafe links",async()=>{
  const {ctx,el}=setup(async()=>({success:true,assets:[
    {symbol:"PEPE",status:"neutral",total:1,latest:{title:"<img onerror=alert(1)>",url:"javascript:alert(1)"}},
    {symbol:"BTC",status:"unavailable"},{symbol:"XYZ",status:"unsupported"}
  ]}));
  ctx.syncPortfolioNews("1",[position("PEPE"),position("BTC"),position("XYZ")]);await flush();
  assert.match(el.innerHTML,/Fonte indisponível/);assert.match(el.innerHTML,/Sem cobertura específica/);
  assert.match(el.innerHTML,/Apenas 1 notícia/);
  assert.doesNotMatch(el.innerHTML,/<img|href="javascript:/);
});
