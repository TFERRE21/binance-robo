/* Shared market ordering for Grid Spot and the administrator laboratory.
 * Market cap and price variation come from different sources; never infer one from the other. */
(function(root,factory){
 if(typeof module==='object'&&module.exports)module.exports=factory();
 else root.GridPairs=factory();
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const numeric=v=>v===null||v===undefined||v===''||!Number.isFinite(Number(v))?null:Number(v);
 const positive=v=>numeric(v)>0?Number(v):null;
 const names=(a,b)=>String(a.base||a.symbol).localeCompare(String(b.base||b.symbol),'en')||a.symbol.localeCompare(b.symbol,'en');
 const metadata=(p,assets)=>assets.get(p.base)||{};
 const cmp=(a,b,down=true)=>a===null?(b===null?0:1):b===null?-1:(down?b-a:a-b);
 const cap=(p,assets)=>positive(metadata(p,assets).marketCap);
 function compare(a,b,assets,sort='cap',recent=true){
  if(sort==='up'||sort==='down')return cmp(recent?numeric(a.change):null,recent?numeric(b.change):null,sort==='up')||names(a,b);
  if(sort==='name')return names(a,b);
  const ac=cap(a,assets),bc=cap(b,assets);
  return cmp(ac,bc)||(ac===null&&bc===null&&recent?cmp(positive(a.volume),positive(b.volume)):0)||names(a,b);
 }
 function trend(p,recent=true){
  const v=recent?numeric(p?.change):null;
  if(v===null)return {kind:'unknown',text:'—',label:'Variação 24h indisponível'};
  const abs=Math.abs(v),sign=v>0?'+':v<0?'−':'',arrow=v>0?'▲':v<0?'▼':'•';
  const change=sign+(abs>0&&abs<.005?'<0,01':abs.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2}))+'%';
  return {kind:v>0?'up':v<0?'down':'flat',text:arrow+' '+change,label:(v>0?'Alta':v<0?'Baixa':'Estável')+' em 24h · '+change};
 }
 // Conservative descriptive screen of the rolling 24-hour ticker, not a return
 // forecast. Volume is a proxy for activity, not proof of order-book liquidity.
 const qualityLabels={favorable:'Favorável ao grid',caution:'Atenção',unfavorable:'Pouco favorável',unknown:'Sem avaliação'};
 const qualityShort={favorable:'🟩 Grid favorável',caution:'🟨 Grid atenção',unfavorable:'🟥 Grid pouco favorável',unknown:'⬜ Grid sem dados'};
 const qualityRank={favorable:0,caution:1,unfavorable:2,unknown:3};
 const qualityResult=(kind,reason,metrics={})=>({kind,label:qualityLabels[kind],short:qualityShort[kind],reason,...metrics});
 function screen(p,c,recent=true,samePair=true){
  const price=positive(p?.price),high=positive(p?.high),low=positive(p?.low),change=numeric(p?.change),volume=numeric(p?.volume);
  // No guessed market status or optimistic ranking for missing data.
  if(!recent||price===null||high===null||low===null||change===null||change<=-100||volume===null||volume<0||high<low||price<low||price>high)return qualityResult('unknown','Dados de preço, amplitude ou volume 24h indisponíveis.');
  if(p.limit!==true)return qualityResult(p.limit===false?'unfavorable':'unknown',p.limit===false?'Par sem ordens limite Spot.':'Não foi possível confirmar ordens limite Spot.');
  if(c?.rangeMode==='price'&&!samePair)return qualityResult('unknown','Use faixa percentual para comparar outros pares.');
  const grids=numeric(c?.grids),fee=numeric(c?.fee),down=numeric(c?.down),up=numeric(c?.up),fixed=c?.rangeMode==='price';
  const lower=fixed?positive(c.rangeLow):down!==null&&down>0&&down<=50?price*(1-down/100):null;
  const upper=fixed?positive(c.rangeHigh):up!==null&&up>0&&up<=100?price*(1+up/100):null;
  if(!Number.isInteger(grids)||grids<2||grids>100||fee===null||fee<0||fee>1||lower===null||upper===null||upper<=lower)return qualityResult('unknown','Confira a faixa, quantidade de grades e taxa por ordem.');
  const step=(upper-lower)/grids,open=price/(1+change/100),range=(high/low-1)*100;
  // The ticker change is rounded by the exchange; allow 0.01% tolerance.
  if(!Number.isFinite(open)||open<low-price*.0001||open>high+price*.0001)return qualityResult('unknown','Variação e amplitude 24h inconsistentes.');
  const drift=high>low?Math.min(1,Math.abs(price-open)/(high-low)):0;
  const covered=Math.max(0,Math.min(high,upper)-Math.max(low,lower))/step;
  const f=fee/100,net=(upper/(upper-step)*(1-f)/(1+f)-1)*100;
  const m={range,drift,covered,net,volume};
  if(![range,drift,covered,net].every(Number.isFinite))return qualityResult('unknown','Não foi possível calcular a amplitude.');
  if(price<=lower||price>=upper)return qualityResult('unfavorable','Cotação fora da faixa configurada.',m);
  if(net<=0)return qualityResult('unfavorable','Espaçamento não cobre as duas taxas estimadas.',m);
  // Cutoffs are intentionally transparent and heuristic, not exchange rules.
  const bad=[],warn=[];
  if(covered<2)bad.push('amplitude dentro da faixa inferior a 2 espaçamentos');
  if(drift>=.75)bad.push('deslocamento líquido muito direcional');
  else if(drift>.45)warn.push('deslocamento líquido direcional');
  if(range>=30)bad.push('amplitude 24h extrema');
  else if(range>=15)warn.push('amplitude 24h elevada');
  if(volume<250000)bad.push('volume 24h muito baixo');
  else if(volume<1000000)warn.push('volume 24h abaixo de 1 milhão USDT');
  if(net<.1)warn.push('margem teórica muito pequena após taxas');
  if(low<lower||high>upper)warn.push('extremos 24h fora da faixa configurada');
  if(bad.length)return qualityResult('unfavorable',bad.join(' · ')+'.',m);
  if(warn.length)return qualityResult('caution',warn.join(' · ')+'.',m);
  return qualityResult('favorable','Amplitude compatível, baixo deslocamento líquido e volume negociado suficiente na triagem.',m);
 }
 function qualityCompare(a,b){return (qualityRank[a?.kind]??3)-(qualityRank[b?.kind]??3);}
 function qualityMetrics(q){
  if(!Number.isFinite(q?.range))return '';
  const fmt=v=>v.toLocaleString('pt-BR',{maximumFractionDigits:2});
  const volume=q.volume.toLocaleString('pt-BR',{notation:'compact',maximumFractionDigits:2});
  return 'Amplitude 24h '+fmt(q.range)+'% · volume '+volume+' USDT · deslocamento '+fmt(q.drift*100)+'% da amplitude · '+fmt(q.covered)+' espaçamentos cobertos · margem teórica por ciclo '+fmt(q.net)+'%';
 }
 function rank(p,assets){const r=metadata(p,assets).rank;return cap(p,assets)!==null&&Number.isSafeInteger(r)&&r>0?'#'+r+' ':'';}
 function optionLabel(p,assets,recent=true){return rank(p,assets)+(p.base||p.symbol.replace(/USDT$/,''))+'/USDT · '+trend(p,recent).text;}
 function capLabel(p,assets){
  const value=cap(p,assets);
  if(value===null)return 'Capitalização não disponível';
  const [div,unit]=value>=1e12?[1e12,'tri']:value>=1e9?[1e9,'bi']:value>=1e6?[1e6,'mi']:value>=1e3?[1e3,'mil']:[1,''];
  return 'Cap. US$ '+(value/div).toLocaleString('pt-BR',{maximumFractionDigits:2})+(unit?' '+unit:'')+(rank(p,assets)?' · Rank global '+rank(p,assets).trim():'');
 }
 function assetsFrom(d,now=Date.now()){
  const at=Number(d?.updatedAt);
  if(!['ok','partial','stale'].includes(d?.status)||!(at>0)||now-at>86400000||at>now+60000)return new Map();
  return new Map((Array.isArray(d.assets)?d.assets:[]).filter(a=>typeof a.symbol==='string').map(a=>[a.symbol,a]));
 }
 function status(d,assets,now=Date.now()){
  if(!d)return 'Capitalização: consultando CoinGecko…';
  if(![...assets.values()].some(a=>positive(a.marketCap)!==null))return 'Capitalização indisponível · ranking alternativo por volume 24h, quando disponível.';
  const stale=d.status==='stale'||now-Number(d.updatedAt)>=1800000;
  return 'Capitalização global · CoinGecko'+(stale?' (dados anteriores)':'')+' · '+new Date(Number(d.updatedAt)).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})+'. Sem capitalização: volume 24h quando disponível.';
 }
 function matches(p,term,assets){
  const key=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f\s/\-]/g,'').toUpperCase();
  const q=key(term);return [p.base,p.symbol,metadata(p,assets).name].some(v=>key(v).includes(q));
 }
 return {compare,trend,optionLabel,capLabel,assetsFrom,status,matches,screen,qualityCompare,qualityMetrics};
});
