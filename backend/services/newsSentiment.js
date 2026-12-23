"use strict";

// Deterministic, bilingual headline/summary classifier. This is a transparent
// editorial signal, not an AI prediction or a trading recommendation. Prefer
// neutral to inventing the direction of ambiguous or hypothetical news.

function normalize(text) {
  return String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g,"")
    .toLowerCase().replace(/[’‘]/g,"'").replace(/\s+/g," ").trim();
}
function headline(article){
  const text=String(article?.title||"");
  return /google news/i.test(article?.source||"") ? text.replace(/\s+[–—-]\s+[^–—-]{1,70}$/,"") : text;
}
function headlineKey(article) {
  return normalize(headline(article)).replace(/[^a-z0-9]+/g," ").trim();
}
function dedupeArticles(articles) {
  const keys=new Set();
  return articles.filter(a=>{
    const key=headlineKey(a);
    if(!key||keys.has(key))return false;
    keys.add(key);return true;
  });
}

const CRYPTO=/\b(?:bitcoin|btc|ethereum|ether|eth|cripto(?:moeda[s]?)?|cryptocurrency|cryptocurrencies|crypto|blockchain|binance|bybit|coinbase|solana|sol|xrp|bnb|defi|stablecoin[s]?|token[s]?|altcoin[s]?|digital assets?|digital currencies|digital currency|bitcoin mining|mineracao|wlfi|dogecoin|pepe|ripple|web3)\b/;
const UNCERTAIN=/\b(?:poderia[m]?|podem?|podera[m]?|previs(?:ao|oes)|possibilidade|chance(?:s)? de|se (?:bitcoin|btc|ethereum|o mercado)|projec(?:ao|oes)|analista[s]? prev(?:e|eem)|would|might|could|may|forecast[s]?|predict[s]?|potential(?:ly)?|expected to|set to|odds of|chances? of)\b/;

// Rules require event/action phrases rather than individual words such as
// "loss", "market", "risk", "security" or "quantum" alone.
const POSITIVE=[
  {id:"risk_mitigation",reason:"Redução de risco ou reforço de segurança",re:/\b(?:solu[cç]oes? (?:contra|para combater|para mitigar)|protecao (?:contra|pos-quantica|contra a ameaca)|avancos? (?:na|em) protecao|(?:acalma|alivia|reduz|afasta) (?:o |os )?(?:medo|temores|riscos?)|(?:mitiga|neutraliza|resolve|corrige) (?:a |o |uma )?(?:ameaca|vulnerabilidade|falha|risco)|(?:solutions? (?:against|to mitigate)|mitigat(?:es|ing|ed) (?:the )?(?:risk|threat)|(?:fixes|patches|resolves) (?:a |the )?(?:vulnerability|exploit|security flaw)|post-quantum (?:protection|security)|(?:quantum|security) (?:upgrade|defense|protection)))\b/},
  {id:"market_up",reason:"Alta ou recuperação de preços",re:/\b(?:bitcoin|btc|ethereum|ether|eth|solana|sol|xrp|bnb|pepe|dogecoin|criptomoedas?|crypto(?: market)?|altcoins?|tokens?)\b[^.!?;]{0,70}\b(?:dispara[m]?|sobe[m]?|subiu|sobem|avanca[m]?|avancou|valoriza[m]?|recupera[m]?|volta[m]? a subir|salta[m]?|atinge (?:nova maxima|recorde)|renova maxima|rompe recorde|ganha[m]? (?:\d|forca)|rall(?:y|ies|ied)|surge[s]?|soar[s]?|climb[s]?|rise[s]?|rebound[s]?|gain[s]? (?:\d|momentum)|hit[s]? (?:a )?(?:new |fresh )?(?:high|record))\b/},
  {id:"capital_in",reason:"Entrada de capital ou demanda crescente",re:/\b(?:entradas? (?:liquidas? )?de (?:capital|recursos)|fluxos? positivos?|(?:etfs?|fundos?) (?:registram|recebem|atraem) (?:entrada|aportes|investimentos)|(?:inflows?|net inflows?|capital inflows?|institutional demand|record inflows?)|(?:instituicoes|empresas|investidores) (?:compram|acumulam|investem em) (?:bitcoin|btc|ethereum|cripto)|(?:institutions|companies|investors) (?:buy|accumulate|invest in) (?:bitcoin|btc|ethereum|crypto))\b/},
  {id:"adoption",reason:"Adoção ou ampliação de acesso",re:/\b(?:adocao (?:institucional|de bitcoin|de criptomoedas) (?:cresce|avanca|aumenta)|(?:aprova|aprovado|aprovaram|autoriza|autorizado) (?:o |a |um |uma )?(?:etf|fundos?|uso de criptomoedas)|(?:lanca|lancam|amplia|implementa|integra|aceita) (?:pagamentos? (?:em|com) (?:bitcoin|cripto)|servicos? cripto|custodia cripto)|(?:approv(?:es|ed)|authoriz(?:es|ed)) (?:a |the |spot )?(?:bitcoin |crypto |ethereum )?etf|(?:launch(?:es|ed)|expand(?:s|ed)|adopt(?:s|ed)) (?:crypto payments|bitcoin payments|crypto custody|tokenized payments)|(?:crypto adoption|bitcoin adoption) (?:grows|rises|expands))\b/},
  {id:"technology",reason:"Avanço técnico da rede",re:/\b(?:atualizacao (?:da rede|de seguranca) (?:aprovada|concluida|ativada)|melhoria[s]? (?:de escalabilidade|na seguranca|de seguranca)|(?:upgrade|update) (?:improves?|boosts?|strengthens?) (?:network |protocol )?(?:security|scalability)|(?:developers?|devs) (?:back|approve|deploy|activate) [^.!?;]{0,65}(?:consensus upgrade|scaling upgrade|security upgrade)|(?:network|protocol) upgrade (?:activated|approved|completed|deployed)|(?:reduz|reduzem) (?:as )?(?:taxas de transacao|custos de transacao))\b/},
  {id:"regulatory_relief",reason:"Redução de restrições regulatórias",re:/\b(?:revoga[cç]ao (?:de restricoes|da proibicao)|(?:remove|revoga|suspende) (?:a |as )?(?:proibicao|restricoes) (?:a|ao|sobre) (?:cripto|bitcoin|minera[cç]ao)|(?:lifts|repeals|removes) (?:the |a )?(?:crypto|bitcoin|mining) ban|regulatory clarity|clareza regulatoria)\b/},
];
const NEGATIVE=[
  {id:"market_down",reason:"Queda de preços ou desempenho inferior",re:/\b(?:bitcoin|btc|ethereum|ether|eth|solana|sol|xrp|bnb|pepe|dogecoin|criptomoedas?|crypto(?: market)?|altcoins?|tokens?)\b[^.!?;]{0,70}\b(?:cai|caem|caiu|recua[m]?|despenca[m]?|desabam?|desvaloriza[m]?|perde[m]? (?:ate|valor|forca|\d)|tem pior desempenho|plunge[s]?|slump[s]?|tumble[s]?|drop[s]?|fall[s]?|underperform[s]?|crash(?:es)?|shed[s]?|loses? (?:\d|value|ground))\b|\b(?:quedas?|desvalorizacao) (?:em|de|nas?|dos?) (?:bitcoin|btc|ethereum|altcoins?|criptomoedas?)\b/},
  {id:"capital_out",reason:"Saída de capital ou pressão de venda",re:/\b(?:saidas? (?:liquidas? )?de (?:capital|recursos)|resgates? recordes?|fluxos? negativos?|(?:net |record |capital )?outflows?|(?:investor|investors|fund|whale|whales) [^.!?;]{0,50}(?:exit[s]?|dump[s]?|liquidate[s]?) [^.!?;]{0,45}(?:stake|holdings|bitcoin|crypto|tokens)|(?:venda[s]? massiva[s]?|liquidacoes? em massa|mass liquidations?|sell-off|selloff))\b/},
  {id:"security",reason:"Incidente de segurança ou fraude",re:/\b(?:(?:exchange|corretora|protocolo|plataforma|carteira|wallet) [^.!?;]{0,60}(?:hackeada|hackeado|hack(?:ed)?|invadida|invadido|exploited|sofre (?:ataque|invasao|roubo)|suffers? (?:a |an )?(?:hack|exploit))|(?:roubo|furto|fraude) de (?:cripto|bitcoin|tokens)|(?:hacker[s]?|attackers?) (?:roubam|roubou|steal[s]?|stole)|(?:security breach|data breach|funds stolen|crypto scam|crypto fraud|hack de (?:uma )?corretora|ataque a (?:uma )?corretora)|(?:exploit|hack) (?:drains?|steals?|drained))\b/},
  {id:"regulation",reason:"Restrições ou pressão regulatória",re:/\b(?:(?:proibe[m]?|proibiu|restringe[m]?|restringiu|bloqueia[m]?|reprime[m]?|ataca[r]?) [^.!?;]{0,45}(?:mineracao|bitcoin|criptomoedas?|cripto|pagamentos? cripto)|(?:proibicao|restricoes|repressao) (?:a |ao |de |da |contra )?(?:mineracao|bitcoin|criptomoedas?|cripto)|(?:crypto|bitcoin|mining) (?:ban|crackdown)|(?:ban[s]?|restrict[s]?|crack(?:s)? down on) [^.!?;]{0,35}(?:crypto|bitcoin|mining)|(?:investigacao|processo|sancoes) contra (?:a |o )?(?:binance|uma corretora|coinbase|criptomoeda)|(?:ahead of|amid|faces?) (?:us |sec )?(?:probes?|investigation[s]?|lawsuits?))\b/},
  {id:"failure",reason:"Insolvência ou interrupção relevante",re:/\b(?:(?:corretora|exchange|plataforma|protocolo) [^.!?;]{0,50}(?:falencia|insolvencia|insolvent|bankruptcy|bankrupt|suspende saques|halts withdrawals|freezes withdrawals)|(?:stablecoin|token) [^.!?;]{0,30}(?:perde a paridade|depegs?|loses? (?:its )?peg)|(?:suspensao de saques|withdrawal freeze))\b/},
];

function matches(text,rules) {
  const found=[];
  for(const rule of rules){
    const m=rule.re.exec(text);
    if(!m)continue;
    // Discard obvious negation directly preceding a claim or inside its
    // matched phrase. Don't treat a denied event as if it occurred.
    const prior=text.slice(Math.max(0,m.index-35),m.index);
    if(/\b(?:nao|nunca|sem|nega|negou|denies|denied|no|not|never)\s+(?:\w+\s+){0,2}$/.test(prior)||
      /\b(?:nao|nunca|not|never|does not|did not)\s+(?:\w+\s+){0,2}(?:sobe|dispara|cai|recua|despenca|perde|rise|rises|fall|falls|drop|drops|surge|surges|approve|approves|ban|bans)\b/.test(m[0]))continue;
    found.push(rule);
  }
  return found;
}
function classifyArticle(article) {
  const title=normalize(headline(article));
  let summary=normalize(article?.description||"").slice(0,650);
  if(summary.startsWith(title))summary=summary.slice(title.length).trim();
  const text=title+" "+summary;
  const isCrypto=CRYPTO.test(text)||/cointelegraph/i.test(article?.source||"");
  const neutral=(reason)=>({label:"neutral",reason});
  if(!title||!isCrypto)return neutral("Sem relação direcional clara com o mercado cripto");
  if(UNCERTAIN.test(title))return neutral("Notícia especulativa ou condicional");
  if(/\b(?:nega|negou|desmente|desmentiu|denies|denied|refutes|debunks)\b[^.!?;]{0,65}\b(?:hack|ataque|invasao|fraude|rumor|report|proibicao)\b/.test(title))
    return neutral("Relato contestado ou negado");
  if(/\b(?:inflows?|outflows?|entradas?|saidas?|resgates?)\b[^.!?;]{0,50}\b(?:declin(?:e|es|ed|ing)|slow(?:s|ed|ing)?|shrink(?:s|ing)?|decreas(?:e|es|ed|ing)|diminu(?:em|em|iu|icao)|desaceleram?|recuam?|caem|caiu)\b/.test(title))
    return neutral("Mudança de intensidade dos fluxos; direção incerta");
  const p=matches(title,POSITIVE),n=matches(title,NEGATIVE);
  // A headline can have both positive and adverse events. Don't disguise
  // disagreement by counting repeated keywords or publisher names.
  if(p.length&&n.length)return neutral("Sinais positivos e negativos na mesma notícia");
  if(p.length||n.length){
    // The summary may contradict the title; classify conservatively.
    const opposite=p.length?matches(summary,NEGATIVE):matches(summary,POSITIVE);
    if(opposite.length)return neutral("Título e resumo apresentam sinais mistos");
    return {label:p.length?"positive":"negative",reason:(p[0]||n[0]).reason};
  }
  if(UNCERTAIN.test(summary))return neutral("Resumo especulativo ou condicional");
  const sp=matches(summary,POSITIVE),sn=matches(summary,NEGATIVE);
  if(sp.length&&sn.length)return neutral("Sinais positivos e negativos no resumo");
  if(sp.length||sn.length)return {label:sp.length?"positive":"negative",reason:(sp[0]||sn[0]).reason};
  return neutral("Sem impacto direcional evidente");
}

const SAMPLE_LIMIT=12;
function summarizeSentiment(articles,limit=SAMPLE_LIMIT){
  const sample=dedupeArticles(articles).slice(0,limit);
  const counts={positive:0,negative:0,neutral:0};
  for(const a of sample){
    const label=classifyArticle(a).label;
    counts[label]++;
  }
  const total=sample.length,directional=counts.positive+counts.negative;
  // Neutral articles stay in the denominator. No score for a sparse sample
  // or when fewer than two headlines indicate a direction.
  if(total<3||directional<2)return {...counts,total,score:null,status:"insufficient",sampleLimit:limit};
  const score=Math.round(50+50*(counts.positive-counts.negative)/total);
  const status=score>=60?"positive":score<=40?"negative":"neutral";
  return {...counts,total,score,status,sampleLimit:limit};
}
module.exports={normalize,headlineKey,dedupeArticles,classifyArticle,summarizeSentiment,SAMPLE_LIMIT};
