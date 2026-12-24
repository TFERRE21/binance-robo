'use strict';
const {INTERVALS,safe}=require('./spotMarketData');
const avg=a=>a.reduce((s,x)=>s+x,0)/a.length;
function calculate(rows,interval,tick,now=Date.now()){
  const span=INTERVALS[interval],step=Number(tick),end=Math.floor(now/1000);
  if(!span||!(step>0))throw safe('Período ou incremento inválido.');
  const closed=[...new Map((rows||[]).filter(x=>Number.isInteger(x.time)&&x.time+span<=end&&[x.open,x.high,x.low,x.close].every(v=>Number.isFinite(Number(v))&&Number(v)>0)&&Number(x.high)>=Math.max(Number(x.open),Number(x.close),Number(x.low))&&Number(x.low)<=Math.min(Number(x.open),Number(x.close))).map(x=>[x.time,x])).values()].sort((a,b)=>a.time-b.time);
  // Require a contiguous recent window; do not interpolate missing market data.
  const c=closed.slice(-120);if(c.length<100||end-c.at(-1).time>span*3||c.some((x,i)=>i&&x.time-c[i-1].time!==span))throw safe('Histórico fechado insuficiente ou desatualizado para análise.',503);
  const p=c.map(x=>Number(x.close)),last=p.at(-1),ma=Object.fromEntries([7,25,99].map(n=>[n,avg(p.slice(-n))]));
  const gains=[],losses=[],trs=[];
  for(let i=1;i<c.length;i++){const d=p[i]-p[i-1];gains.push(Math.max(d,0));losses.push(Math.max(-d,0));const h=Number(c[i].high),l=Number(c[i].low);trs.push(Math.max(h-l,Math.abs(h-p[i-1]),Math.abs(l-p[i-1])));}
  function wilder(a){let v=avg(a.slice(0,14));for(const x of a.slice(14))v=(v*13+x)/14;return v;}
  const g=wilder(gains),l=wilder(losses),rsi=l===0?(g===0?50:100):100-100/(1+g/l),atr=wilder(trs);
  const recent=c.slice(-30),support=Math.min(...recent.map(x=>Number(x.low))),resistance=Math.max(...recent.map(x=>Number(x.high)));
  const round=(v,up)=>Number(((up?Math.ceil(v/step-1e-8):Math.floor(v/step+1e-8))*step).toPrecision(15));
  const entry=round(resistance+step,true),stop=round(Math.max(support,entry-1.5*atr),false),risk=entry-stop,target=round(entry+2*risk,true);
  const scenario=atr>0&&entry>last&&stop>0&&stop<entry&&target>entry&&risk/entry<=0.2?{entry,stop,target,rewardRisk:(target-entry)/risk,upPct:(target/entry-1)*100,downPct:(stop/entry-1)*100}:null;
  const trend=ma[7]>ma[25]&&ma[25]>ma[99]?'Altista':ma[7]<ma[25]&&ma[25]<ma[99]?'Baixista':'Lateral / mista';
  return {closedAt:(c.at(-1).time+span)*1000,expiresAt:(c.at(-1).time+span*2)*1000,last,ma,rsi,atr,support,resistance,trend,scenario,interval};
}
function createExplainer({fetcher=fetch,key=process.env.OPENAI_API_KEY,model=process.env.OPENAI_MODEL||'gpt-4o-mini'}={}){
  const cache=new Map(),pending=new Map();
  return async function explain(exchange,symbol,a){
    const fallback={mode:'technical',text:'A leitura das médias indica tendência '+a.trend.toLowerCase()+'. RSI de '+a.rsi.toFixed(1)+'. '+(a.scenario?'Cenário hipotético de rompimento: exige fechamento acima da resistência; alvo e invalidação são estimativas baseadas na volatilidade.':'Sem cenário de rompimento calculável com os filtros atuais.')};
    if(!key)return fallback;const id=exchange+':'+symbol+':'+a.interval+':'+a.closedAt;
    if(cache.has(id))return cache.get(id);if(pending.has(id))return pending.get(id);if(pending.size>=4)return fallback;
    const task=(async()=>{try{const r=await fetcher('https://api.openai.com/v1/chat/completions',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({model,max_completion_tokens:320,messages:[{role:'system',content:'Explique em português brasileiro os indicadores técnicos públicos fornecidos em até quatro frases. Não invente valores, probabilidades ou fatos, não recomende comprar/vender, não prometa resultados; explique que o cenário é condicional. Não mude os níveis calculados. Se não houver cenário, explique essa limitação.'},{role:'user',content:JSON.stringify({exchange,symbol,...a})}]})});if(!r.ok)return fallback;const d=await r.json(),s=d.choices?.[0]?.message?.content;if(typeof s!=='string'||!s.trim())return fallback;const result={mode:'ai',text:s.trim().slice(0,1600)};if(cache.size>=200)cache.delete(cache.keys().next().value);cache.set(id,result);return result;}catch(_){return fallback;}})().finally(()=>pending.delete(id));pending.set(id,task);return task;
  };
}
module.exports={calculate,createExplainer};
