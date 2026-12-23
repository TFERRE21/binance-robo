"use strict";

const {normalize,headlineKey,dedupeArticles,classifyArticle,SAMPLE_LIMIT}=require("./newsSentiment");

// Only explicit names, unambiguous tickers and qualified asset aliases.
// Exchanges and company names alone do not imply a related token.
const CATALOG=[
  ["BCH","Bitcoin Cash",["bitcoin cash"]],["BSV","Bitcoin SV",["bitcoin sv"]],
  ["ETC","Ethereum Classic",["ethereum classic"]],["BTC","Bitcoin",["bitcoin"]],
  ["ETH","Ethereum",["ethereum","ether"]],["SOL","Solana",["solana"]],
  ["XRP","XRP",["xrp"]],["BNB","BNB",["bnb coin","binance coin"]],
  ["DOGE","Dogecoin",["dogecoin"]],["ADA","Cardano",["cardano"]],
  ["AVAX","Avalanche",["avalanche network","rede avalanche"]],["DOT","Polkadot",["polkadot"]],
  ["LINK","Chainlink",["chainlink"]],["LTC","Litecoin",["litecoin"]],
  ["XMR","Monero",["monero"]],["XLM","Stellar",["stellar lumens","stellar network"]],
  ["SHIB","Shiba Inu",["shiba inu"]],["TRX","TRON",["tron network","rede tron"]],
  ["TON","Toncoin",["toncoin"]],["SUI","Sui",["sui network","rede sui"]],
  ["APT","Aptos",["aptos"]],["ARB","Arbitrum",["arbitrum"]],
  ["OP","Optimism",["optimism network","rede optimism"]],["UNI","Uniswap",["uniswap"]],
  ["AAVE","Aave",["aave"]],["ATOM","Cosmos",["cosmos hub","cosmos network"]],
  ["HBAR","Hedera",["hedera"]],["NEAR","NEAR Protocol",["near protocol"]],
  ["FIL","Filecoin",["filecoin"]],["ICP","Internet Computer",["internet computer"]],
  ["PEPE","Pepe",["pepe coin","pepecoin"]],["WLFI","World Liberty Financial",[]],
  ["WIF","dogwifhat",["dogwifhat"]],["BONK","Bonk",["bonk coin"]],
  ["FLOKI","Floki",["floki inu"]],["POL","Polygon",["polygon network","rede polygon"]],
  ["MATIC","Polygon (MATIC)",[]],["ALGO","Algorand",["algorand"]],
  ["FTM","Fantom",["fantom"]],["HYPE","Hyperliquid",["hyperliquid token"]],
  ["INJ","Injective",["injective protocol"]],["RENDER","Render",["render token"]],
  ["FET","Artificial Superintelligence Alliance",["fetch.ai"]],
  ["TAO","Bittensor",["bittensor"]],["IMX","Immutable",["immutable x"]],
  ["SEI","Sei",["sei network"]],["JUP","Jupiter",["jupiter token"]],
  ["ONDO","Ondo",["ondo finance"]],["ENA","Ethena",["ethena token"]],
  ["USDT","Tether",["tether token"]],["USDC","USD Coin",["usd coin"]],
  ["DAI","Dai",["dai stablecoin"]],["PYUSD","PayPal USD",["paypal usd"]],
  ["PAXG","PAX Gold",["pax gold"]],["XAUT","Tether Gold",["tether gold"]],
  ["ZEC","Zcash",["zcash"]],["DASH","Dash",["dash coin"]],
  ["KAS","Kaspa",["kaspa"]],["VET","VeChain",["vechain"]],
  ["QNT","Quant",["quant network"]],["RUNE","THORChain",["thorchain"]],
  ["CRV","Curve",["curve dao"]],["MKR","Maker",["makerdao"]],
  ["STX","Stacks",["stacks network"]],["GRT","The Graph",["the graph token"]],
  ["XTZ","Tezos",["tezos"]],["EOS","EOS",[]],["CHZ","Chiliz",["chiliz"]]
];
const escapeRegExp=s=>s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
const names=CATALOG.flatMap(([symbol,name,aliases])=>aliases.map(alias=>({symbol,name,alias}))).sort((a,b)=>b.alias.length-a.alias.length);
const bySymbol=new Map(CATALOG.map(([symbol,name])=>[symbol,{symbol,name}]));
const quoteCurrencies=new Set(["USD","BRL","EUR","GBP","JPY","USDT","USDC","DAI","BTC","ETH"]);
function mentions(text){
  const hits=[];
  const overlaps=(start,end)=>hits.some(h=>start<h.end&&end>h.start);
  function add(symbol,start,end){
    if(!overlaps(start,end))hits.push({...bySymbol.get(symbol),start,end});
  }
  // Match the longest full names first so Bitcoin Cash is never counted as BTC.
  for(const {symbol,alias} of names){
    const re=new RegExp("\\b"+escapeRegExp(alias)+"\\b","gi");
    for(const m of text.matchAll(re))add(symbol,m.index,m.index+m[0].length);
  }
  for(const m of text.matchAll(/\bpepe\b/gi)){
    const prior=text.slice(Math.max(0,m.index-35),m.index),after=text.slice(m.index+m[0].length);
    if(/(?:\$|\b(?:token|moeda|memecoin|cripto|coin|pre[cç]o d[eo]|price of)\s+)$/i.test(prior)||
      /^\s*(?:coin\b|token\b|memecoin\b|price\b|\/\s*(?:USDT|USD|USDC|BRL)\b)/i.test(after))add("PEPE",m.index,m.index+m[0].length);
  }
  // Quoted currencies in trading pairs are not the subject of the news.
  const pairs=[...text.matchAll(/\b([A-Z0-9]{2,12})\s*\/\s*([A-Z0-9]{2,12})\b/g)];
  const quoted=pairs.filter(m=>quoteCurrencies.has(m[2])).map(m=>({start:m.index+m[0].lastIndexOf(m[2]),end:m.index+m[0].length}));
  for(const m of text.matchAll(/\b[A-Z][A-Z0-9]{1,11}\b/g)){
    if(!bySymbol.has(m[0])||quoted.some(q=>m.index>=q.start&&m.index<q.end))continue;
    // Some symbols are ordinary uppercase words: require evidence of a token
    // mention rather than interpreting (e.g.) "OP" as a cryptocurrency.
    if(/^(?:OP|LINK|DOT|NEAR|RENDER|HYPE|TON|ATOM|DASH|SOL|SEI|FIL|ICP|VET|APT|UNI|POL|DAI|GRT|STX|CRV|MKR|FET|IMX|KAS|RUNE|JUP|ENA|ONDO|WIF)$/.test(m[0])){
      const before=text.slice(Math.max(0,m.index-28),m.index),after=text.slice(m.index+m[0].length);
      const adjacentAfter=after.match(/^\s*(?:,|e\b|and\b|&)\s*([A-Z][A-Z0-9]{1,11})\b/);
      const adjacentBefore=before.match(/\b([A-Z][A-Z0-9]{1,11})\s*(?:,|e|and|&)\s*$/);
      const joined=bySymbol.has(adjacentAfter?.[1])||bySymbol.has(adjacentBefore?.[1]);
      if(!joined&&!/\$$/.test(before)&&!/\b(?:token|moeda|cripto|coin|asset|ativo|preco de|preço de)\s+(?:\(?\s*)$/i.test(before)&&
        !/^\s*(?:\/\s*(?:USDT|USD|BRL|USDC|BTC|ETH)\b|\b(?:token|coin|sobe|cai|dispara|recua|valoriza|despenca|rises?|falls?|surges?|drops?|rallies|plunges?|slumps?)\b)/i.test(after))continue;
    }
    add(m[0],m.index,m.index+m[0].length);
  }
  return hits.filter(h=>!quoted.some(q=>h.start>=q.start&&h.start<q.end)).sort((a,b)=>a.start-b.start);
}
function cleanTitle(article){
  let title=String(article?.title||"");
  if(/google news/i.test(article?.source||""))title=title.replace(/\s+[–—-]\s+[^–—-]{1,70}$/,"");
  return title;
}
function cleanSummary(article,title){
  let s=String(article?.description||"").slice(0,650).trim();
  // RSS descriptions commonly repeat the headline and append publisher name.
  if(article?.title&&normalize(s).startsWith(normalize(String(article.title))))return s.slice(String(article.title).length).trim();
  if(headlineKey({...article,title:s})===headlineKey(article))return "";
  if(title&&normalize(s).startsWith(normalize(title)))s=s.slice(title.length).replace(/^\s+[–—-]\s+[^–—-]{1,70}$/,"").trim();
  return s;
}
const neutral=reason=>({label:"neutral",reason});
function votesForClause(clause){
  const found=mentions(clause);
  const unique=[...new Set(found.map(h=>h.symbol))];
  if(!unique.length)return [];
  // Canonical placeholder enables the existing directional rules for every
  // recognized token. It is never exposed as an actual article or asset.
  let canonical=clause;
  for(const h of [...found].reverse())canonical=canonical.slice(0,h.start)+"bitcoin"+canonical.slice(h.end);
  const result=/\b(?:versus|vs\.?|comparado (?:a|com))\b/i.test(clause)?neutral("Comparação sem impacto individual claro"):classifyArticle({title:canonical,source:"Ativo citado"});
  // In a multi-asset clause, attribute the direction only when the names are
  // explicitly joined as one subject (BTC e ETH sobem). Comparisons, quoted
  // counterparties and unrelated actors are kept neutral.
  if(unique.length>1){
    const joined=found.length===unique.length&&found.slice(1).every((h,i)=>/^(?:\s*,\s*|\s*(?:e|and|&|\+)\s*|\s*,\s*(?:e|and)\s*)$/i.test(clause.slice(found[i].end,h.start)));
    if(!joined||!/^\s*(?:sobem|caem|disparam|recuam|despencam|avancam|avançam|valorizam|rise|fall|surge|drop|rally|climb|plunge|slump|rebound)\b/i.test(clause.slice(found.at(-1).end))){
      return unique.map(symbol=>({...bySymbol.get(symbol),...neutral("Menção a vários ativos sem impacto individual claro")}));
    }
  }
  return unique.map(symbol=>({...bySymbol.get(symbol),...result}));
}
function clauses(text){
  return text.split(/(?:[;!?]|\.\s+|\s+[—–]\s+|\s*,?\s+\b(?:mas|enquanto|porém|contudo|ao passo que|but|while|whereas|however)\b\s+)/i)
    .flatMap(part=>{
      // Separate independent coordinated statements, but do not break a
      // shared subject such as "Bitcoin e Ethereum sobem".
      const result=[];let start=0;
      for(const m of part.matchAll(/\s*,?\s+\b(?:e|and)\b\s+/gi)){
        const left=part.slice(start,m.index),right=part.slice(m.index+m[0].length);
        if(mentions(right).length&&votesForClause(left).some(v=>v.label!=="neutral")){
          result.push(left);start=m.index+m[0].length;
        }
      }
      result.push(part.slice(start));return result;
    }).map(s=>s.trim()).filter(Boolean);
}
function articleAssetSentiment(article){
  const title=cleanTitle(article);
  const chunks=[...clauses(title),...clauses(cleanSummary(article,title))];
  const grouped=new Map();
  for(const chunk of chunks)for(const vote of votesForClause(chunk)){
    if(!grouped.has(vote.symbol))grouped.set(vote.symbol,[]);
    grouped.get(vote.symbol).push(vote);
  }
  return [...grouped.values()].map(votes=>{
    const {symbol,name}=votes[0];
    const p=votes.find(v=>v.label==="positive"),n=votes.find(v=>v.label==="negative");
    const uncertain=votes.find(v=>v.label==="neutral"&&/especulativ|condicional|contestad|negad|mistos|mesma notícia/i.test(v.reason));
    const result=uncertain?neutral(uncertain.reason):p&&n?neutral("Sinais conflitantes para este ativo na notícia"):p||n||votes[0];
    return {symbol,name,label:result.label,reason:result.reason};
  });
}
function summarizeAssetSentiment(articles,limit=SAMPLE_LIMIT){
  const sample=dedupeArticles(articles).slice(0,limit);
  const counts=new Map();
  for(const article of sample)for(const a of articleAssetSentiment(article)){
    if(!counts.has(a.symbol))counts.set(a.symbol,{symbol:a.symbol,name:a.name,positive:0,negative:0,neutral:0});
    counts.get(a.symbol)[a.label]++;
  }
  const assets=[...counts.values()].map(a=>{
    const total=a.positive+a.negative+a.neutral;
    // Mixed directional evidence is neutral unless there is a clear majority.
    const delta=a.positive-a.negative;
    const label=delta>0&&delta/total>=.25&&(!a.negative||a.positive>=2*a.negative)?"positive":
      delta<0&&-delta/total>=.25&&(!a.positive||a.negative>=2*a.positive)?"negative":"neutral";
    return {...a,total,label,mixed:a.positive>0&&a.negative>0};
  }).sort((a,b)=>b.total-a.total||a.symbol.localeCompare(b.symbol));
  return {assets,totalArticles:sample.length,sampleLimit:limit};
}
function getNewsAsset(symbol){
  const item=bySymbol.get(String(symbol||"").toUpperCase());
  return item?{...item}:null;
}
module.exports={articleAssetSentiment,summarizeAssetSentiment,getNewsAsset};
