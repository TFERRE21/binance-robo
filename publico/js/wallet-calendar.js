(function(){
 'use strict';
 const page=window.cpDashboardPage,mini=page==='overview';if(!mini&&page!=='planejamento')return;
 const $=id=>document.getElementById(id),scope=$(mini?'cpWalletOverviewScope':'cpWalletScope'),grid=$(mini?'cpWalletOverviewGrid':'cpWalletGrid'),totals=$(mini?'cpWalletOverviewTotals':'cpWalletTotals'),statusBox=$(mini?'cpWalletOverviewStatus':'cpWalletCalendarStatus');
 if(!scope||!grid)return;
 const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;},
 number=(v,d=2)=>v==null||!Number.isFinite(Number(v))?'—':Number(v).toLocaleString('pt-BR',{minimumFractionDigits:d,maximumFractionDigits:d}),
 usd=v=>v==null?'—':number(v)+' USDT',brl=v=>v==null?'—':'R$ '+number(v),signed=(v,fn)=>v==null?'—':(v>0?'+':'')+fn(v),pct=v=>v==null?'—':signed(v,number)+'%',tone=v=>v>0?'pnl-positive':v<0?'pnl-negative':'',
 dt=v=>v?new Date(v).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}):'—',
 dayLabel=d=>d?d.slice(8)+'/'+d.slice(5,7):'—',
 source=v=>v==='binance_snapshot'?'Registro histórico Binance (conversão estimada)':'Saldo consultado da corretora';
 function monthNow(){const p=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'}).formatToParts(new Date());return p.find(x=>x.type==='year').value+'-'+p.find(x=>x.type==='month').value;}
 function status(t,e=false){statusBox.textContent=t;statusBox.classList.toggle('pnl-negative',e);}
 async function api(path,method='GET',body){const r=await fetch('/api/panel/controls'+path,{method,cache:'no-store',headers:{Authorization:'Bearer '+localStorage.getItem('token'),'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});const d=await r.json().catch(()=>({}));if(!r.ok||!d.success)throw Error(d.message||'Consulta indisponível.');return d;}
 const metric=(label,value,detail,cls)=>{const n=node('div',null,'cp-insight-metric');n.append(node('span',label),node('strong',value,cls),node('small',detail||''));return n;};
 let current=null,revision=0,scopeList=[],userSelected=false;
 const params=new URLSearchParams(location.search);
 if(!mini){$('cpWalletMonth').value=/^20\d\d-(0[1-9]|1[0-2])$/.test(params.get('month')||'')&&params.get('month')<=monthNow()?params.get('month'):monthNow();$('cpWalletMonth').max=monthNow();}
 const month=()=>mini?monthNow():$('cpWalletMonth').value;
 const query=(refresh=false)=>'?'+new URLSearchParams({month:month(),scope:scope.value||'all',refresh:refresh?'1':'0'});
 const detailLink=(id,m)=>'/index.html?'+new URLSearchParams({pagina:'planejamento',scope:id||'all',month:m});
 function invalidate(){current=null;grid.replaceChildren();totals.replaceChildren();if(!mini){$('cpWalletDay').hidden=true;$('cpWalletGoalSave').disabled=true;$('cpWalletGoalRemove').disabled=true;$('cpWalletCsv').disabled=true;$('cpWalletGoalProgress').replaceChildren();$('cpWalletCoverage').textContent='';$('cpWalletImport').hidden=!scopeList.find(x=>x.id===scope.value)?.canImport;}}
 async function readScopes(preferred){
  const d=await api('/wallet-scopes');scopeList=d.scopes;
  scope.replaceChildren(...scopeList.map(x=>new Option((x.exchange==='all'?'':x.exchange.toUpperCase()+' · ')+x.name,x.id)));
  const saved=preferred||params.get('scope')||('binance:'+localStorage.getItem('selected_binance_account'));
  if(scopeList.some(x=>x.id===saved))scope.value=saved;
  else if(scopeList.filter(x=>!x.legacySpot&&x.id!=='all').length===1)scope.value=scopeList.find(x=>!x.legacySpot&&x.id!=='all').id;
  else if(scopeList.length)scope.value='all';
  else scope.append(new Option('Nenhuma API ativa',''));
 }
 // Only visual presentation merges the two series. Never compute a change
 // by subtracting a historical Spot balance from a consolidated balance.
 const historicalLabel=h=>h?.scope?.exchange==='binance'?'Histórico Spot':'Histórico anterior';
 function shownRows(d){
  const rows=new Map((d.historical?.daily||[]).map(r=>[r.day,{...r,historical:true,scopeId:d.historical.scope.id}]));
  for(const r of d.daily)rows.set(r.day,{...r,historical:false,scopeId:d.scope?.id});
  return rows;
 }
 function changeMetric(label,r,coverage=''){
  const v=r?.changeBrl??null,u=r?.change??null;
  const range=r?.from&&r?.to?dayLabel(r.from)+' a '+dayLabel(r.to):'';
  const details=[u!==null?signed(u,usd)+' · '+pct(v!==null?r.percentBrl:r.percent):'Sem base comparável',coverage,range,r&&r.complete===false?'Período parcial':''].filter(Boolean).join(' · ');
  return metric(label,v!==null?signed(v,brl):signed(u,usd),details,tone(v??u));
 }
 function render(d){
  current=d;
  const historical=d.historical,oldLabel=historicalLabel(historical),last=d.latest||historical?.latest,today=d.todayEntry,base=d.baselineDay;
  const oldBalance=!d.latest&&!!historical?.latest;
  const ownCoverage=d.scope?.legacySpot?historicalLabel(d):d.scope?.exchange==='binance'?'Consolidado':'Carteira consultada';
  const hasAmount=r=>r?.change!==null&&r?.change!==undefined;
  const yesterday=d.recent?.yesterday||historical?.recent?.yesterday;
  // Prefer a complete consolidated interval; otherwise use an independent
  // complete historical interval, or the available partial interval.
  const ownWeek=d.recent?.week,oldWeek=historical?.recent?.week;
  const useOldWeek=!!oldWeek&&(!ownWeek||(!ownWeek.complete&&oldWeek.complete));
  const week=useOldWeek?oldWeek:ownWeek;
  const monthEnd=d.month+'-'+String(d.days).padStart(2,'0'),expectedEnd=monthEnd<d.today?monthEnd:d.today;
  const ownMonth={change:d.monthChange,changeBrl:d.monthChangeBrl,percent:d.monthPercent,percentBrl:d.monthPercentBrl,from:base,to:d.latest?.day,complete:d.completeThroughLatest&&d.latest?.day===expectedEnd};
  const oldMonth={change:historical?.monthChange,changeBrl:historical?.monthChangeBrl,percent:historical?.monthPercent,percentBrl:historical?.monthPercentBrl,from:historical?.baselineDay,to:historical?.latest?.day,complete:historical?.completeThroughLatest&&historical?.latest?.day===expectedEnd};
  const useOldMonth=!hasAmount(ownMonth)&&hasAmount(oldMonth);
  const monthValue=useOldMonth?oldMonth:ownMonth;
  const rows=shownRows(d);
  totals.replaceChildren(
   metric('Patrimônio registrado',last?.totalBrl!=null?brl(last.totalBrl):usd(last?.totalUsdt),[usd(last?.totalUsdt),last?dayLabel(last.day):'',oldBalance?oldLabel:ownCoverage].filter(Boolean).join(' · ')),
   ...(d.month===d.today.slice(0,7)?[
    changeMetric('Variação de hoje',today,ownCoverage),
    changeMetric('Ontem',yesterday,d.recent?.yesterday?ownCoverage:yesterday?oldLabel:ownCoverage),
    changeMetric('Últimos 7 dias',week,useOldWeek?oldLabel:ownCoverage)
   ]:[]),
   changeMetric('Variação no mês',hasAmount(monthValue)?monthValue:null,useOldMonth?oldLabel:ownCoverage),
   ...(!mini?[metric('Dias com saldo registrado',String(rows.size),historical?.daily.length?'Inclui histórico identificado':base?'Base: '+dayLabel(base):'Sem base de comparação')]:[]));
  if(mini)$('cpWalletOpen').href=detailLink(d.scope?.id,d.month);
  grid.replaceChildren(...['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'].map(x=>node('div',x,'cp-cal-weekday')));
  const offset=new Date(d.month+'-01T00:00:00Z').getUTCDay();
  for(let i=0;i<offset;i++)grid.append(node('div',null,'cp-cal-day empty'));
  for(let n=1;n<=d.days;n++){
   const day=d.month+'-'+String(n).padStart(2,'0'),r=rows.get(day),val=r?.changeBrl??null,change=r?.change??null,sign=val??change;
   const cell=node(r?(mini||r.historical?'a':'button'):'div',null,'cp-cal-day'+(day>d.today?' future':r&&sign===null?' partial':sign>0?' win':sign<0?' loss':''));
   cell.append(node('b',String(n)));
   if(r){
    if(mini||r.historical){cell.href=detailLink(r.scopeId,d.month)+'&day='+day;cell.style.textDecoration='none';cell.style.color='var(--ink)';}else{cell.type='button';cell.setAttribute('aria-pressed','false');cell.onclick=()=>{grid.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b===cell)));showDay(r);};}
    cell.append(node('strong',val!==null?signed(val,brl):change!==null?signed(change,usd):'—','cp-wallet-day-value '+tone(sign)),node('small',pct(val!==null?r.percentBrl:r.percent),'cp-cal-return'));
    if(r.historical)cell.append(node('small',historical.scope.exchange==='binance'?'Spot':'Hist.'));
    else if(!mini)cell.append(node('small',r.day===d.today?'Parcial':r.change===null?'Sem base':r.flow!==null?'Ajuste no detalhe':'Variação'));
    cell.title=day+' · '+(r.historical?oldLabel:ownCoverage)+' · '+source(r.source)+' · '+dt(r.observedAt);
   }else cell.append(node('small','—'));
   grid.append(cell);
  }
  if(!d.scope){status('Cadastre uma API ativa para acompanhar o calendário.');return;}
  const label=(d.scope.exchange==='all'?'':d.scope.exchange.toUpperCase()+' · ')+d.scope.name;
  const refresh=d.refreshStatus==='partial'?' · Leitura incompleta; mantendo registros anteriores.':d.refreshStatus==='unavailable'?' · Nova consulta indisponível.':'';
  status(label+(!d.scope.legacySpot&&d.scope.exchange==='binance'?' · Total das carteiras':'')+(d.latest?' · Último saldo '+dt(d.latest.observedAt):' · Aguardando primeiras leituras.')+(historical?.daily.length?' · Dias anteriores recuperados ('+oldLabel+'); valores não somados ao consolidado.':'')+refresh);
  if(!mini){
   $('cpWalletCoverage').textContent=d.scope.coverage+' · Variação entre últimas leituras de cada dia (Brasília); inclui movimentações. R$ usa as cotações das leituras, inclusive câmbio. Percentual na moeda exibida. '+(d.completeThroughLatest?'':'O mês tem lacunas ou começa após o dia inicial. ')+(base?'Comparação do mês desde '+dayLabel(base)+'. ':'')+'Dias identificados como Spot/Hist. são registros anteriores à consolidação. Não se misturam ao patrimônio atual; clique no dia para abrir seu escopo original. Importações Spot usam BTC convertido por cotação histórica aproximada; dados ausentes não são preenchidos com zero.';
   $('cpWalletGoalCurrency').value=d.goal?.currency||'BRL';$('cpWalletGoalTarget').value=d.goal?.target??'';
   const g=$('cpWalletGoalProgress');g.replaceChildren();if(d.goal){const v=d.goal.currency==='BRL'?d.monthChangeBrl:d.monthChange,fmt=d.goal.currency==='BRL'?brl:usd;g.append(node('strong','Meta: '+fmt(d.goal.target)),node('p',v===null?'Ainda sem base comparável.':signed(v,fmt)+' · '+pct(v/d.goal.target*100)+' da meta'));if(!d.completeThroughLatest)g.append(node('small','Meta comparada apenas ao período disponível.'));if(v!==null){const p=node('progress');p.max=100;p.value=Math.max(0,Math.min(100,v/d.goal.target*100));g.append(p);}}else g.append(node('p','Nenhuma meta da carteira definida neste mês.'));
   $('cpWalletGoalSave').disabled=false;$('cpWalletGoalRemove').disabled=!d.goal;$('cpWalletCsv').disabled=!rows.size;$('cpWalletImport').hidden=!d.scope.canImport;
   const selected=params.get('day');if(selected&&rows.has(selected)&&!rows.get(selected).historical)showDay(rows.get(selected));
  }
 }
 async function load(refresh=false){
  const rev=++revision;invalidate();status('Consultando dados da carteira…');
  try{const d=await api('/wallet-calendar'+query(refresh));if(rev!==revision)return;render(d);}
  catch(e){if(rev===revision)status(e.message,true);}
 }
 function showDay(r){
  if(!current)return;const d=current,h=$('cpWalletDay'),stats=node('div',null,'cp-insight-grid');
  stats.append(metric('Saldo registrado',brl(r.totalBrl),usd(r.totalUsdt)),metric('Variação do saldo',signed(r.changeBrl,brl),signed(r.change,usd)+' · '+pct(r.changeBrl!==null?r.percentBrl:r.percent),tone(r.changeBrl??r.change)),metric('Resultado ajustado*',signed(r.adjusted,usd),r.flow===null?'Movimentações não confirmadas':r.adjustedBrl!=null?'R$ est. ao câmbio final: '+signed(r.adjustedBrl,brl):'Sem câmbio BRL',tone(r.adjusted)));
  h.replaceChildren(node('h3','Dia '+dayLabel(r.day)),stats,node('p',source(r.source)+' · de '+dt(r.previousAt)+' até '+dt(r.observedAt)+(r.previousSource?' · Base: '+source(r.previousSource):''),'cp-wallet-day-info'));
  if(r.change!==null&&r.day<d.today){
   const box=node('form',null,'cp-control-form cp-wallet-day-form'),lbl=node('label','Movimentações líquidas no intervalo (USDT)'),input=node('input');input.type='number';input.step='any';input.min='-1000000000';input.max='1000000000';input.required=true;input.placeholder='0 se não houve entradas/saídas';input.value=r.flow??'';lbl.append(input);
   const b=node('button','Confirmar movimentações','cp-insight-btn cp-control-primary');b.type='submit';box.append(lbl,b);box.onsubmit=async e=>{e.preventDefault();if(!box.reportValidity()||current!==d)return;if(!confirm('Confirma o valor líquido de todos os depósitos, retiradas e transferências para fora/dentro deste escopo entre as duas leituras? Zero somente se não houve movimentações.'))return;b.disabled=true;try{await api('/wallet-flow','PUT',{scope:d.scope.id,day:r.day,startAt:r.previousAt,endAt:r.observedAt,netUsdt:Number(input.value)});await load(false);if(current?.scope?.id===d.scope.id){const row=current.daily.find(x=>x.day===r.day);if(row)showDay(row);}}catch(e){status(e.message,true);}finally{b.disabled=false;}};
   if(r.flow!==null){const clear=node('button','Remover ajuste','cp-insight-btn');clear.type='button';clear.onclick=async()=>{if(!confirm('Remover movimentações informadas?'))return;try{await api('/wallet-flow?'+new URLSearchParams({scope:d.scope.id,day:r.day}),'DELETE');await load();}catch(e){status(e.message,true);}};box.append(clear);}
   h.append(box,node('p','* Resultado ajustado = variação USDT menos entradas líquidas informadas (+ entradas, − saídas). Inclui valorização não realizada, não é lucro realizado ou informe fiscal.','cp-insight-muted'));
  }else h.append(node('p',r.day===d.today?'O dia atual permanece parcial. Concilie movimentações após o encerramento.':'Necessário saldo no dia anterior para comparar.','cp-insight-muted'));
  h.hidden=false;
 }
 scope.onchange=()=>{userSelected=true;load(true);};
 if(!mini){
  $('cpWalletMonth').onchange=()=>load(false);
  $('cpWalletForm').onsubmit=e=>{e.preventDefault();load(true);};
  $('cpWalletImport').onclick=async()=>{if(!current?.scope||!current.scope.canImport)return;const id=current.scope.id,b=$('cpWalletImport');b.disabled=true;status('Importando registros recentes da Binance…');try{const x=await api('/wallet-import','POST',{scope:id});if(scope.value===id){await load(false);status(x.imported+' dia(s) novos importados de '+x.available+' registros retornados. '+(x.valued<x.available?'Algumas cotações não estavam disponíveis.':''));}}catch(e){status('Importação indisponível. '+e.message,true);}finally{b.disabled=false;}};
  $('cpWalletGoalForm').onsubmit=async e=>{e.preventDefault();if(!current?.scope)return;try{await api('/wallet-goal','PUT',{scope:current.scope.id,month:current.month,currency:$('cpWalletGoalCurrency').value,target:$('cpWalletGoalTarget').value});await load();}catch(e){status(e.message,true);}};
  $('cpWalletGoalRemove').onclick=async()=>{if(!current?.scope||!confirm('Remover esta meta?'))return;try{await api('/wallet-goal?'+new URLSearchParams({scope:current.scope.id,month:current.month}),'DELETE');await load();}catch(e){status(e.message,true);}};
  $('cpWalletCsv').onclick=()=>{if(!current)return;const cols=['Dia','Escopo','Horário da leitura (UTC)','Fonte','Saldo USDT','Saldo BRL','Variação USDT','Variação BRL','Variação % USDT','Variação % BRL','Movimentações informadas USDT','Resultado ajustado USDT'],v=n=>n==null?'':String(n).replace('.',','),lines=[...shownRows(current).values()].sort((a,b)=>a.day.localeCompare(b.day)).map(r=>[r.day,r.historical?historicalLabel(current.historical):current.scope.name,r.observedAt,r.source,v(r.totalUsdt),v(r.totalBrl),v(r.change),v(r.changeBrl),v(r.percent),v(r.percentBrl),v(r.flow),v(r.adjusted)]);const url=URL.createObjectURL(new Blob(['\uFEFF'+[cols,...lines].map(x=>x.map(c=>'"'+String(c).replace(/"/g,'""')+'"').join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));const a=node('a');a.href=url;a.download='CriptoPro-carteira-'+current.month+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);};
 }else{
  window.addEventListener('cp-wallet-account',e=>{const id='binance:'+e.detail;if(scopeList.some(x=>x.id===id)){userSelected=false;scope.value=id;load(true);}});
  setInterval(()=>{if(!document.hidden&&scope.value)load(true);},120000);
 }
 readScopes().then(()=>{if(!userSelected)load(true);}).catch(e=>status(e.message,true));
})();
