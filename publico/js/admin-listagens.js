(function(){
'use strict';
const $=id=>document.getElementById(id),el=(tag,value='',cls='')=>{const node=document.createElement(tag);node.textContent=value;if(cls)node.className=cls;return node;};
const num=(v,d=2)=>v===null||v===undefined||!Number.isFinite(+v)?'—':Number(v).toLocaleString('pt-BR',{maximumFractionDigits:d,minimumFractionDigits:Math.min(d,2)});
const money=v=>v==null?'—':'R$ '+num(v),usd=v=>v==null?'—':num(v)+' USDT',pct=v=>v==null?'—':(+v>0?'+':'')+num(v)+'%',tone=v=>v>0?'positive':v<0?'negative':'',date=v=>v?new Date(v).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}):'—';
const pair=v=>v&&v!=='LISTINGSCAN'?v.replace(/USDT$/,'/USDT'):'Busca automática';
const active=s=>s&&['RUNNING','STOPPING','REVIEW'].includes(s.status);
const state={RUNNING:'Em execução',STOPPING:'Encerrando',STOPPED:'Encerrado',REVIEW:'Requer conferência',TAKE_PROFIT:'Meta atingida',PROFIT_PROTECTION:'Proteção acionada',STOP_LOSS:'Stop loss acionado'};
const stage={SCANNING:'Aguardando correção',ENTRY_PENDING:'Compra em andamento',HOLDING:'Posição aberta',PROTECTED:'Proteção progressiva',EXIT_PENDING:'Saída em andamento',DONE:'Concluído'};
const status={NEW:'Aberta na Binance',PARTIALLY_FILLED:'Parcialmente executada',FILLED:'Executada',CANCELED:'Cancelada',EXPIRED:'Expirada',EXPIRED_IN_MATCH:'Expirada',REJECTED:'Recusada',SENDING:'Envio ainda não confirmado',VIRTUAL_PENDING:'Compra virtual prevista'};
const token=localStorage.getItem('token'),themeKey='criptopro_theme_v3';
let mode='paper',data=null,fx=null,selected=null,action=false,loading=false,radarBusy=false,accountInfo=null,settingsVersion=0;
const fields=['capital','target','days','correction','rebound','volume','activation','keep','fee'];
function settings(){return {currency:$('currency').value,...Object.fromEntries(fields.map(k=>[k,Number($(k).value)])),trailing:$('trailing').checked,stop:$('stopEnabled').checked?Number($('stop').value):0};}
function apply(c){if(!c)return;for(const k of fields)$(k).value=c[k];$('currency').value=c.currency;$('trailing').checked=c.trailing;$('stopEnabled').checked=c.stop>0;if(c.stop>0)$('stop').value=c.stop;settingsVersion++;sync();}
function selectedSession(){return data?.[mode]?.find(s=>s.id===selected)||null;}
function cash(v,s){const rate=s?.config?.listing?.fx||fx;return rate>0&&v!=null?money(v*rate):'—';}
async function api(path='',body){const r=await fetch('/api/admin/listing-lab'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},cache:'no-store',...(body?{body:JSON.stringify(body)}:{})});const d=await r.json().catch(()=>({}));if(!r.ok||!d.success){const e=Error(d.message||'Consulta indisponível.');e.status=r.status;throw e;}return d;}
function theme(t){document.documentElement.dataset.cpTheme=t==='dark'?'dark':'light';$('theme').textContent=t==='dark'?'☀ Claro':'☾ Escuro';chart(selectedSession());}
theme(localStorage.getItem(themeKey));$('theme').onclick=()=>{const t=document.documentElement.dataset.cpTheme==='dark'?'light':'dark';localStorage.setItem(themeKey,t);theme(t);};
function sync(updateAmount=true){
 const c=settings(),fmt=c.currency==='BRL'?money:usd,total=c.capital,estimate=fmt(total*c.target/100);
 $('trailFields').hidden=!c.trailing;$('activation').disabled=$('keep').disabled=!c.trailing;$('stopLabel').hidden=!$('stopEnabled').checked;$('stop').disabled=!$('stopEnabled').checked;
 if(updateAmount&&Number.isFinite(total*c.target/100))$('targetAmount').value=(total*c.target/100).toFixed(2);
 $('projection').textContent='Capital: '+fmt(total)+(fx>0?' · '+(c.currency==='BRL'?usd(total/fx):money(total*fx)):'')+'\nMeta '+(c.trailing?'de referência':'de saída')+': '+estimate;
 $('trailExample').textContent=c.trailing?'Ao alcançar '+pct(c.activation)+', gatilho estimado de '+pct(c.activation*c.keep/100)+'. Se a alta continuar, o gatilho sobe; nunca recua.':'Venda quando o retorno líquido estimado alcançar a meta.';
}
$('form').addEventListener('input',e=>{settingsVersion++;if(e.target.id==='targetAmount'){const capital=Number($('capital').value),amount=Number($('targetAmount').value);if(capital>0&&amount>0)$('target').value=(100*amount/capital).toFixed(1);sync(false);}else sync();});sync();
function metric(label,value,sub='',cls=''){const a=el('div','','metric');a.append(el('span',label),el('strong',value,cls),el('small',sub));return a;}
function scan(s){if(!s)return;$('scanStatus').textContent=s.unavailable?'Radar indisponível':s.scanning?'Descobrindo pares…':'Radar monitorando';$('scanStatus').className='pill '+(s.unavailable?'caution':'good');$('radarSummary').textContent=s.unavailable?'Aguardando dados atualizados.':s.checked+' de '+s.total+' pares consultados · '+s.recent+' recentes (até 30 dias).';}
function chart(s){
 const canvas=$('chart'),wrap=canvas.parentElement,w=wrap.clientWidth,h=wrap.clientHeight;if(!w||!h)return;
 const rows=(s?.points||[]).filter(p=>Number.isFinite(p.equity)&&Number.isFinite(p.time)).map(p=>({...p,roi:100*(p.equity/s.config.capital-1)}));
 $('chartEmpty').hidden=rows.length<2?false:true;if(rows.length<2)return;
 const dpr=Math.min(2,window.devicePixelRatio||1);canvas.width=w*dpr;canvas.height=h*dpr;const ctx=canvas.getContext('2d');ctx.scale(dpr,dpr);
 const css=getComputedStyle(document.documentElement),color=k=>css.getPropertyValue(k).trim();
 ctx.fillStyle=color('--chart-bg');ctx.fillRect(0,0,w,h);
 const left=52,right=w-12,top=13,bottom=h-28,min=Math.min(0,...rows.map(p=>p.roi),s.listing.protectedRoi??0),max=Math.max(0,...rows.map(p=>p.roi),s.listing.protectedRoi??0),range=Math.max(max-min,.5),low=min-range*.1,high=max+range*.1+(range-(max-min)),y=v=>bottom-(v-low)/(high-low)*(bottom-top),x=i=>left+i/(rows.length-1)*(right-left);
 ctx.font='11px system-ui';ctx.textAlign='right';for(let i=0;i<=4;i++){const v=low+(high-low)*i/4,pos=y(v);ctx.strokeStyle=color('--border');ctx.beginPath();ctx.moveTo(left,pos);ctx.lineTo(right,pos);ctx.stroke();ctx.fillStyle=color('--muted');ctx.fillText(num(v,1)+'%',left-6,pos+4);}
 if(s.listing.protectedRoi!=null){ctx.setLineDash([5,4]);ctx.strokeStyle=color('--gold');ctx.beginPath();ctx.moveTo(left,y(s.listing.protectedRoi));ctx.lineTo(right,y(s.listing.protectedRoi));ctx.stroke();ctx.setLineDash([]);}
 ctx.strokeStyle=color(rows.at(-1).roi>=0?'--green':'--red');ctx.lineWidth=2;ctx.beginPath();rows.forEach((p,i)=>i?ctx.lineTo(x(i),y(p.roi)):ctx.moveTo(x(i),y(p.roi)));ctx.stroke();
 ctx.fillStyle=color('--muted');ctx.textAlign='left';ctx.fillText(new Date(rows[0].time).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}),left,h-8);ctx.textAlign='right';ctx.fillText(new Date(rows.at(-1).time).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}),right,h-8);
}
new ResizeObserver(()=>chart(selectedSession())).observe($('chart').parentElement);
function render(){
 if(!data)return;
 for(const m of ['paper','real']){const all=data[m]||[],live=all.filter(active),pnl=live.reduce((a,s)=>a+(s.pnl||0),0),capital=live.reduce((a,s)=>a+s.config.capital,0),node=$(m+'Mode');node.classList.toggle('active',m===mode);node.setAttribute('aria-pressed',String(m===mode));$(m+'Pnl').textContent=live.length?cash(pnl):'—';$(m+'Pnl').className=tone(pnl);$(m+'Summary').textContent=live.length?live.length+' ativo(s) · '+pct(capital?100*pnl/capital:0)+' · '+cash(capital)+' alocado':'Nenhuma sessão ativa';}
 const rows=data[mode]||[];if(!rows.some(s=>s.id===selected))selected=rows.find(active)?.id||rows[0]?.id||null;
 $('sessions').replaceChildren(...(rows.length?rows.map(s=>new Option(pair(s.config.symbol)+' · '+(state[s.status]||s.status)+' · '+date(s.startedAt),s.id)):[new Option('Nenhuma sessão','')]));$('sessions').value=selected||'';$('sessions').disabled=!rows.length;
 const s=selectedSession(),l=s?.listing,x=s?.slots?.[0],order=s?.exit?.order||x?.order; $('stopSession').hidden=!active(s);$('stopSession').disabled=action||s?.status==='STOPPING';
 $('sessionState').textContent=s?pair(s.config.symbol)+' · '+(state[s.status]||s.status)+(active(s)&&stage[l?.stage]?' · '+stage[l.stage]:'')+(s.accountName?' · '+s.accountName:''):'Nenhuma sessão selecionada';
 $('metrics').replaceChildren(...(s?[
 metric('Lucro / prejuízo total',cash(s.pnl,s),pct(s.roi)+' · '+usd(s.pnl),tone(s.pnl)),
 metric('Patrimônio estimado',cash(s.equity,s),usd(s.equity)),
 metric('Resultado realizado',cash(s.realized,s),'Execuções conciliadas',tone(s.realized)),
 metric('Compras / vendas',s.buys+' / '+s.sells,'Ordens executadas'),
 metric('Queda máxima',num(s.drawdown)+'%','Desde o início'),
 metric('Taxas estimadas / registradas',cash(s.fees,s),usd(s.fees))
 ]:[metric('Resultado','—','Aguardando uma sessão'),metric('Patrimônio','—'),metric('Compras / vendas','—')]));
 if(s?.pnl<0)$('metrics').firstChild.classList.add('loss');
 $('peakValue').textContent=l?pct(l.peakRoi):'—';$('protectedValue').textContent=l?.protectedRoi!=null?pct(l.protectedRoi)+' · '+cash(s.config.capital*l.protectedRoi/100,s):'—';
 $('exchangeStop').textContent=mode==='paper'?(s?'Virtual':'—'):order?.type==='STOP_LOSS'&&order.status==='NEW'&&!order.cancelIntent?'Confirmada · '+num(order.stopPrice,10):order?.cancelIntent?'Ajuste pendente':order?.type==='STOP_LOSS'?'Não confirmada':s&&s.buys&&active(s)?'Sem stop confirmado':'—';
 $('exchangeStop').className=mode==='real'&&order?.type==='STOP_LOSS'&&order.status==='NEW'&&!order.cancelIntent?'positive':'';
 $('chartLabel').textContent='ROI (%)'+(l?.protectedRoi!=null?' · linha dourada: gatilho':'');
 $('sessionNote').textContent=s?[(s.note||l?.reason),mode==='paper'?'Dados observados: '+num((l?.observedMs||0)/60000,1)+' min · '+(s.buys&&s.sells&&(l?.observedMs||0)>=1800000?'ciclo de teste completo':'meta para liberar real: 30 min + compra e venda'):'Última amostra: '+date(s.lastTime),'Câmbio da sessão: '+(s.config.listing.fx?money(s.config.listing.fx)+'/USDT':'indisponível')].filter(Boolean).join(' · '):'A entrada não é imediata. O robô espera uma nova listagem aprovada pelo radar.';
 $('orderStatus').textContent=s?pair(s.config.symbol)+' · '+(mode==='paper'?'Execuções virtuais':'Execuções confirmadas na corretora'):'Aguardando entrada';
 const cards=[];if(s){cards.push(metric('Correção detectada',pct(l?.signal?.correction),l?.signal?.listedAt?'Listagem: '+date(l.signal.listedAt):'Aguardando radar'),metric('Entrada',x?.buyPrice?num(x.buyPrice,10)+' USDT':'—',s.buys?'Compra conciliada':'Aguardando execução'),metric('Ordem atual',order?((order.side==='BUY'?'Compra':'Venda')+' · '+(status[order.status]||order.status)):'—',order?(order.stopPrice?'Gatilho '+num(order.stopPrice,10):order.price?'Preço '+num(order.price,10):'A mercado')+' USDT'+(order.id?' · #'+order.id:''):s.buys?'Acompanhe proteção':'Aguardando sinal'),metric('Gatilho de saída',l?.floorPrice?num(l.floorPrice,10)+' USDT':'—',l?.protectedRoi!=null?'Lucro estimado '+pct(l.protectedRoi):'Stop inicial / sem stop'));}
 $('orderCards').replaceChildren(...cards);
 $('events').replaceChildren(...(s?.events||[]).slice().reverse().map(e=>{const tr=el('tr');tr.append(el('td',date(e.time)),el('td',e.side==='BUY'?'Compra':'Venda',e.side==='BUY'?'positive':'negative'),el('td',num(e.price,10)),el('td',num(e.qty,8)),el('td',e.profit==null?'—':cash(e.profit,s),tone(e.profit)));return tr;}));
 if(!s?.events?.length){const tr=el('tr'),td=el('td','Nenhuma execução registrada');td.colSpan=5;tr.append(td);$('events').append(tr);}
 $('start').disabled=action||(mode==='real'&&!data.realAllowed)||(mode==='paper'&&rows.filter(active).length>=3);
 $('start').textContent=mode==='paper'?'Iniciar simulação automática':'Ativar operação real';
 $('modeBadge').textContent=mode==='paper'?'Virtual':'Dinheiro real';$('modeBadge').className='pill '+(mode==='paper'?'neutral':'caution');
 $('realControls').hidden=mode!=='real';$('paperSettings').hidden=mode!=='real'||!data.paper?.length;
 chart(s);
}
function setMode(m){if(action||m===mode)return;mode=m;selected=null;$('actionStatus').textContent='';render();}
$('paperMode').onclick=()=>setMode('paper');$('realMode').onclick=()=>setMode('real');$('sessions').onchange=()=>{selected=$('sessions').value;render();};
$('paperSettings').onclick=()=>{const p=(data?.paper||[]).find(s=>s.buys&&s.sells&&s.listing.observedMs>=1800000)||(data?.paper||[])[0];if(p){apply(p.config.listing.settings);$('actionStatus').textContent='Parâmetros do teste carregados.';}};
// Schedule data is informational; it never triggers a purchase.
let calendarData=null,calendarBusy=false;
const calendarLabels={scheduled:'Prevista',postponed:'Adiada',cancelled:'Cancelada',unconfirmed:'Horário a confirmar',elapsed:'Abertura não confirmada',listed:'Em negociação',inactive:'Spot indisponível'};
const calendarDate=t=>new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',year:'numeric'}).format(t);
const calendarTime=t=>new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(t);
function countdown(t){const ms=t-Date.now();if(ms<=0)return 'Horário previsto alcançado';const minutes=Math.ceil(ms/60000),d=Math.floor(minutes/1440),h=Math.floor(minutes%1440/60),m=minutes%60;return 'Faltam '+(d?d+'d ':'')+(h?h+'h ':'')+m+'min';}
function calendarCard(item,first=false,stale=false){
 const reached=item.status==='scheduled'&&item.scheduledAt<=Date.now(),st=reached?'elapsed':item.status;
 const live=st==='listed'&&item.marketStatus==='verified'&&!stale;
 const card=el('article','','calendar-card'+(live?' listed':first&&st==='scheduled'&&!stale?' next':''));
 const top=el('div','','calendar-card-top');
 const badge=st==='listed'&&!live?'Já listada · dados anteriores':calendarLabels[st]||'A confirmar';
 top.append(el('strong',item.symbol),el('span',badge,'pill '+(live||st==='scheduled'&&!stale?'good':st==='cancelled'?'bad':'caution')));card.append(top);
 if(st==='listed'||st==='inactive'){
  if(item.marketPair)card.append(el('div',item.marketPair,'calendar-pair'));
  if(st==='listed'){
   const price=el('div','','calendar-quote');
   price.append(el('strong',item.price!=null?num(item.price,8)+' '+(item.marketPair?.split('/')[1]||''):'Cotação indisponível'),el('span',item.change24h!=null?pct(item.change24h)+' · 24h':'24h —',tone(item.change24h)));
   card.append(price);
   if(item.priceBrl!=null)card.append(el('small','≈ R$ '+num(item.priceBrl,8),'muted'));
   if(!live)card.append(el('small','Última confirmação: '+date(item.marketCheckedAt),'muted'));
  }
  if(Number.isFinite(item.listedAt)&&item.listedAt>0){
   card.append(el('small',item.listedAtSource==='first_candle'?'Primeiro candle do par':'Horário anunciado (abertura confirmada)','muted'));
   const datetime=el('div','','calendar-date');datetime.append(el('strong',calendarDate(item.listedAt)),el('span',calendarTime(item.listedAt)+' BRT'));card.append(datetime);
  }else card.append(el('small','Data inicial não verificada.','muted'));
  if(item.tradingPairs?.length)card.append(el('div','Pares Spot: '+item.tradingPairs.join(' · '),'calendar-pairs'));
  if(st==='listed'&&!item.tradingPairs?.includes(item.symbol+'/USDT'))card.append(el('small','Sem par USDT confirmado.','muted'));
  if(st==='inactive')card.append(el('small','Já negociada; nenhum par Spot ativo na última consulta.','muted'));
 }else{
  const datetime=el('div','','calendar-date');
  if(Number.isFinite(item.scheduledAt)&&item.scheduledAt>0){
   datetime.append(el('strong',calendarDate(item.scheduledAt)),el('span',calendarTime(item.scheduledAt)+' BRT'));card.append(datetime);
   if(st==='scheduled'){const c=el('div',countdown(item.scheduledAt),'calendar-countdown');c.dataset.time=item.scheduledAt;card.append(c);}else card.append(el('small','Horário previsto passou; abertura não confirmada.','muted'));
  }else card.append(el('div',st==='postponed'?'Nova data ainda não divulgada':st==='cancelled'?'Listagem cancelada':'Sem horário verificado','muted'));
  card.append(el('div',item.pairs?.length?item.pairs.join(' · '):'Pares a confirmar','calendar-pairs'));
  if(item.marketStatus!=='verified'||stale)card.append(el('small','Disponibilidade Spot não verificada agora.','muted'));
 }
 const a=el('a','Conferir anúncio oficial ↗');if(/^https:\/\/www\.binance\.com\/en\/support\/announcement\/detail\/[a-f0-9]{32}$/i.test(item.url)){a.href=item.url;a.target='_blank';a.rel='noopener noreferrer';a.title=item.title;card.append(a);}return card;
}
function renderCalendar(){
 if(!calendarData)return;
 const d=calendarData,marketStale=d.marketStatus!=='ok',rows=(d.upcoming||[]);
 const future=rows.filter(x=>x.status==='scheduled'&&x.scheduledAt>Date.now());
 const listed=(d.recent||[]).filter(x=>x.status==='listed');
 const other=[...(d.recent||[]).filter(x=>x.status!=='listed'),...rows.filter(x=>x.status!=='scheduled'||x.scheduledAt<=Date.now()).map(x=>x.status==='scheduled'?{...x,status:'elapsed'}:x)].sort((a,b)=>(b.scheduledAt??b.publishedAt??0)-(a.scheduledAt??a.publishedAt??0));
 $('listedCards').replaceChildren(...listed.map(x=>calendarCard(x,false,marketStale)));$('listedSection').hidden=!listed.length;$('listedCount').textContent='('+listed.length+')';
 $('upcomingCards').replaceChildren(...future.map((x,i)=>calendarCard(x,i===0,marketStale||d.announcementStatus==='stale')));$('upcomingCount').textContent='('+future.length+')';
 $('recentCards').replaceChildren(...other.map(x=>calendarCard(x,false,marketStale)));$('calendarHistory').hidden=!other.length;$('recentCount').textContent='('+other.length+')';
 const stale=d.status!=='ok'||marketStale;
 $('calendarStatus').textContent={ok:'Atualizado',partial:'Consulta parcial',stale:'Anúncios anteriores',unavailable:'Agenda indisponível'}[d.status]||'A confirmar';$('calendarStatus').className='pill '+(stale?'caution':'good');
 const message=marketStale?'Consulta Spot indisponível; nenhuma nova negociação foi confirmada.':d.status==='unavailable'?'Anúncios indisponíveis. Não há previsão verificada.':d.status==='stale'?'Anúncios anteriores; confira a fonte oficial.':!future.length?'Nenhuma próxima listagem com data confirmada nos anúncios consultados.':'';
 $('calendarEmpty').textContent=message;$('calendarEmpty').hidden=!message;
 $('calendarUpdated').textContent=(d.marketUpdatedAt?'Spot: '+date(d.marketUpdatedAt):'Spot: sem consulta')+' · '+(d.updatedAt?'Anúncios: '+date(d.updatedAt):'Anúncios indisponíveis')+' · atualização a cada 5 min';
}
async function loadCalendar(){
 if(calendarBusy||!data)return;calendarBusy=true;$('refreshCalendar').disabled=true;
 try{calendarData=await api('/upcoming');renderCalendar();}catch(e){if(calendarData){calendarData.status='stale';calendarData.marketStatus='stale';renderCalendar();}else{$('calendarStatus').textContent='Indisponível';$('calendarStatus').className='pill caution';$('calendarEmpty').hidden=false;$('calendarEmpty').textContent='Não foi possível consultar a agenda. Tente atualizar.';}}
 finally{calendarBusy=false;$('refreshCalendar').disabled=false;}
}
$('refreshCalendar').onclick=loadCalendar;
setInterval(()=>{if(!document.hidden&&calendarData){const elapsed=[...document.querySelectorAll('[data-time]')].some(n=>+n.dataset.time<=Date.now());if(elapsed)renderCalendar();else document.querySelectorAll('[data-time]').forEach(n=>{n.textContent=countdown(+n.dataset.time);});}},30000);
function refreshAccounts(){const val=$('account').value,accounts=data.accounts||[],signature=accounts.map(a=>a.id+':'+a.name).join('|');if($('account').dataset.signature!==signature){$('account').dataset.signature=signature;$('account').replaceChildren(...(accounts.length?accounts.map(a=>new Option(a.name,a.id)):[new Option('Nenhuma API ativa','')]));if(accounts.some(a=>String(a.id)===val))$('account').value=val;else accountInfo=null;}}
async function load(){if(loading)return;loading=true;try{data=await api();fx=data.fx>0?data.fx:null;$('fx').textContent=fx?'1 USDT ≈ '+money(fx):'Câmbio USDT/BRL indisponível';$('access').hidden=true;$('app').hidden=false;refreshAccounts();scan(data.scan);sync();render();}
 catch(e){if(!data||e.status===401||e.status===403){$('app').hidden=true;$('access').hidden=false;$('access').textContent=e.message;}else $('sessionNote').textContent='Atualização indisponível. Dados anteriores mantidos.';}
 finally{loading=false;}}
async function radar(){if(radarBusy||!data||!$('form').checkValidity())return;radarBusy=true;const v=settingsVersion;$('refreshRadar').disabled=true;try{const d=await api('/radar',settings());if(v!==settingsVersion)return;scan(d.scan);$('radarCards').replaceChildren(...d.pairs.sort((a,b)=>Number(b.ready)-Number(a.ready)||(b.volume||0)-(a.volume||0)).map(p=>{
 const a=el('article','','listing-candidate'+(p.ready?' ready':'')),header=el('header');header.append(el('b',pair(p.symbol)),el('span',p.ready?'Entrada elegível':'Aguardando','pill '+(p.ready?'good':'neutral')));a.append(header,el('p','Primeiro candle · '+date(p.listedAt)));
 const signals=el('div','','signals');for(const [k,val] of [['Correção',pct(p.correction)],['Recuperação',pct(p.rebound)],['Volume 24h',p.volume?num(p.volume/1000000,1)+' mi USDT':'—'],['BTC 15m',pct(p.btcChange)]]){const item=el('div',k);item.append(el('strong',val));signals.append(item);}a.append(signals,el('p',p.reason||'Aguardando dados'));return a;}));$('radarEmpty').hidden=d.pairs.length>0;$('radarEmpty').textContent=d.scan.unavailable?'Dados indisponíveis. O robô não inicia novas compras.':'Nenhuma listagem recente identificada para estes filtros. A busca continua.';
 }catch(e){$('radarEmpty').hidden=false;$('radarEmpty').textContent=e.message;}finally{radarBusy=false;$('refreshRadar').disabled=false;}}
$('refreshRadar').onclick=radar;
$('account').onchange=()=>{accountInfo=null;$('accountInfo').textContent='Consulte saldo e permissões.';$('grant').hidden=true;};
$('checkAccount').onclick=async()=>{const id=$('account').value;if(!id)return;$('checkAccount').disabled=true;try{const a=await api('/account?id='+encodeURIComponent(id));if(id!==$('account').value)return;accountInfo={...a,id,at:Date.now()};$('accountInfo').textContent=a.name+' · Livre: '+usd(a.available)+' · '+cash(+a.available)+' · '+(a.enabled?'Negociação autorizada':'Negociação não autorizada')+' · '+(a.canTrade?'Spot habilitado':'Spot não confirmado');$('grant').hidden=!a.canEnableReal;}catch(e){$('accountInfo').textContent=e.message;accountInfo=null;}finally{$('checkAccount').disabled=false;}};
$('grant').onclick=async()=>{if(!confirm('Autorizar Grid real para esta conta própria? Nenhuma ordem será enviada agora.'))return;try{await api('/grant',{accountId:$('account').value,confirmation:'LIBERAR GRID REAL'});$('checkAccount').click();}catch(e){$('accountInfo').textContent=e.message;}};
$('form').onsubmit=async e=>{e.preventDefault();if(action||!$('form').reportValidity())return;const c=settings(),m=mode;
 if(m==='real'){const id=$('account').value;if(!accountInfo||accountInfo.id!==id||Date.now()-accountInfo.at>120000||!accountInfo.canTrade||!accountInfo.enabled){$('actionStatus').textContent='Consulte e autorize a conta Binance antes de iniciar.';return;}
 if(prompt('Autorizar compras e vendas automáticas REAIS nesta conta? Capital '+(c.currency==='BRL'?money(c.capital):usd(c.capital))+'. '+(c.stop?'Stop inicial '+c.stop+'%.':'SEM stop inicial; pode haver perda elevada.')+' Gatilhos de lucro não garantem execução. Digite ATIVAR LISTAGENS REAL.')!=='ATIVAR LISTAGENS REAL')return;
 Object.assign(c,{accountId:id,confirmation:'ATIVAR LISTAGENS REAL'});}
 action=true;render();$('actionStatus').textContent='Registrando monitor…';try{const d=await api('/'+m,c);selected=d.session.id;$('actionStatus').textContent='Monitor iniciado. A entrada depende de uma correção e recuperação confirmadas.';await load();}catch(e){$('actionStatus').textContent=e.message;}finally{action=false;render();}};
$('stopSession').onclick=async()=>{const s=selectedSession(),m=mode;if(action||!active(s))return;if(m==='real'){if(prompt('Cancelar as ordens do robô? Eventuais moedas adquiridas ficarão na Binance sem a proteção cancelada. Digite ENCERRAR LISTAGENS REAL.')!=='ENCERRAR LISTAGENS REAL')return;}else if(!confirm('Encerrar este teste virtual?'))return;
 action=true;render();try{await api('/'+encodeURIComponent(s.id)+'/stop',{mode:m,confirmation:m==='real'?'ENCERRAR LISTAGENS REAL':''});await load();}catch(e){$('sessionNote').textContent=e.message;}finally{action=false;render();}};
if(!token){$('access').textContent='Entre na sua conta administrativa para acessar o laboratório.';const a=el('a',' Acessar painel','btn');a.href='/index.html';$('access').append(a);}else{load().then(()=>{radar();loadCalendar();});setInterval(()=>{if(!document.hidden)loadCalendar();},300000);setInterval(()=>{if(!document.hidden)load();},15000);setInterval(()=>{if(!document.hidden)radar();},60000);}
})();
