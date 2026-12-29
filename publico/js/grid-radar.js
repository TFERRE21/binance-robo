(function(){
 'use strict';
 if(window.cpDashboardPage!=='radar')return;
 const $=id=>document.getElementById(id),form=$('cpRadarForm'),go=$('cpRadarRun');
 if(!form)return;
 let data=null,revision=0,page=0,busy=false;
 const num=(v,d=2)=>v==null?'—':Number(v).toLocaleString('pt-BR',{maximumFractionDigits:d});
 const usd=(v,d=2)=>v==null?'—':num(v,d)+' USDT',brl=v=>v==null||data?.brlRate==null?'—':'R$ '+num(v*data.brlRate,10);
 const pct=v=>v==null?'—':(v>0?'+':'')+num(v)+'%',tone=v=>v>0?'pnl-positive':v<0?'pnl-negative':'';
 const el=(tag,msg,cls)=>{const e=document.createElement(tag);if(msg!=null)e.textContent=msg;if(cls)e.className=cls;return e;};
 function status(v,err=false){$('cpRadarStatus').textContent=v;$('cpRadarStatus').classList.toggle('pnl-negative',err);}
 function metric(title,value,sub,cls='cp-insight-metric'){const n=el('div',null,cls);n.append(el('span',title),el('strong',value));if(sub)n.append(el('small',sub));return n;}
 function card(r){
  const n=el('article',null,'cp-radar-card '+r.fit),top=el('div',null,'cp-radar-top');top.append(el('h3',r.base+' / USDT'),el('span',r.fit==='eligible'?'Cabe no capital':r.fit==='unknown'?'Não confirmado':'Não compatível','cp-control-label '+(r.fit==='eligible'?'ok':'warn')));
  const price=el('div');price.append(el('div',usd(r.price,12),'cp-radar-price'),el('small',brl(r.price),'cp-insight-muted'));
  const change=el('strong',pct(r.change),tone(r.change)),m=el('div',null,'cp-radar-metrics'),daily=el('div');daily.append(el('span','Variação 24h'),change);
  m.append(daily,metric('Amplitude 24h',r.range24h==null?'—':num(r.range24h)+'%',null,''),metric('Volume 24h',usd(r.volume),null,''),metric('Mín. por ordem',usd(r.minOrder),null,''));
  const a=el('a','Simular este par','cp-insight-btn');a.href='/index.html?pagina=testes&'+new URLSearchParams({grid:r.symbol,amount:data.settings.amount,currency:data.settings.currency,width:data.settings.width,grids:data.settings.grids,fee:data.settings.fee});
  const quality=r.quality||{kind:'unknown',label:'Sem avaliação',reason:'Dados de mercado insuficientes.'};
  const signal=el('div',null,'cp-radar-quality '+quality.kind);signal.append(el('strong','Grid · '+quality.label),el('p',quality.reason));
  n.append(top,price,m,signal,el('p','Faixa atual: '+usd(r.lower,12)+' – '+usd(r.upper,12)),el('p',r.reason),a);return n;
 }
 function render(){
  if(!data)return;
  const q=$('cpRadarSearch').value.trim().toUpperCase().replace(/\s*\/\s*/g,''),sort=$('cpRadarSort').value;
  const rows=data.rows.filter(r=>(!$('cpRadarOnly').checked||r.fit==='eligible')&&(!$('cpRadarOnlyGrid').checked||r.quality?.kind==='favorable')&&(!q||r.symbol.includes(q)||r.base.includes(q)));
  rows.sort((a,b)=>{
   if(sort==='symbol')return a.symbol.localeCompare(b.symbol);
   if(sort==='grid'){const rank={favorable:0,caution:1,unfavorable:2,unknown:3};return (rank[a.quality?.kind]??3)-(rank[b.quality?.kind]??3)||(b.volume??0)-(a.volume??0)||a.symbol.localeCompare(b.symbol);}
   const k=sort==='fall'?'change':sort,av=a[k],bv=b[k];
   if(av==null||bv==null)return av==null&&bv==null?a.symbol.localeCompare(b.symbol):av==null?1:-1;
   return (sort==='fall'?av-bv:bv-av)||a.symbol.localeCompare(b.symbol);
  });
  const size=12,max=Math.max(1,Math.ceil(rows.length/size));page=Math.min(page,max-1);
  $('cpRadarCards').replaceChildren(...(rows.length?rows.slice(page*size,(page+1)*size).map(card):[el('p','Nenhum par corresponde a esses filtros. Mostre todos ou altere o capital.','cp-insight-muted')]));
  $('cpRadarPrev').disabled=page===0;$('cpRadarNext').disabled=page>=max-1;$('cpRadarPage').textContent=rows.length+' pares · página '+(page+1)+' de '+max;
 }
 function invalidate(){revision++;data=null;$('cpRadarResults').hidden=true;status('Parâmetros alterados. Consulte novamente.');}
 form.addEventListener('input',invalidate);form.addEventListener('change',invalidate);
 for(const id of ['cpRadarSearch','cpRadarSort','cpRadarOnly','cpRadarOnlyGrid'])$(id).addEventListener(id==='cpRadarSearch'?'input':'change',()=>{page=0;render();});
 $('cpRadarPrev').onclick=()=>{page--;render();};$('cpRadarNext').onclick=()=>{page++;render();};
 form.addEventListener('submit',async e=>{
  e.preventDefault();if(busy||!form.checkValidity())return;const rev=++revision;busy=true;go.disabled=true;data=null;$('cpRadarResults').hidden=true;status('Consultando cotações e filtros públicos da Binance…');
  try{
   const body={currency:$('cpRadarCurrency').value,amount:Number($('cpRadarAmount').value),grids:Number($('cpRadarCount').value),width:Number($('cpRadarWidth').value),fee:Number($('cpRadarFee').value)};
   const r=await fetch('/api/panel/controls/grid-radar',{method:'POST',cache:'no-store',headers:{Authorization:'Bearer '+localStorage.getItem('token'),'Content-Type':'application/json'},body:JSON.stringify(body)});
   const d=await r.json();if(rev!==revision)return;if(!r.ok||!d.success)throw Error(d.message||'Consulta indisponível.');
   data=d;const ok=d.rows.filter(x=>x.fit==='eligible').length,unknown=d.rows.filter(x=>x.fit==='unknown').length;page=0;
   $('cpRadarSummary').replaceChildren(metric('Capital informado',usd(d.capital),brl(d.capital)),metric('Pares compatíveis',String(ok),d.rows.length+' pares analisados'),metric('Favoráveis ao Grid',String(d.rows.filter(x=>x.quality?.kind==='favorable').length),'Triagem 24h · não garante lucro'),metric('Não confirmados',String(unknown),'Dados ou filtros indisponíveis'),metric('Capital reservado por grid',usd(d.capital*.98/d.settings.grids),'2% do total preservado'));
   $('cpRadarResults').hidden=false;render();status('Consulta '+new Date(d.asOf).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})+' · nenhuma ordem enviada.');
  }catch(e){if(rev===revision)status(e.message,true);}finally{busy=false;go.disabled=false;}
 });
})();
