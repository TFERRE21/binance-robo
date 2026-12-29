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
 return {compare,trend,optionLabel,capLabel,assetsFrom,status,matches};
});
