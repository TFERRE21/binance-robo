(function(){
 'use strict';
 if(window.cpDashboardPage!=='testes')return;
 const $=id=>document.getElementById(id),form=$('cpGridTestForm'),runButton=$('cpGridTestRun'),compareButton=$('cpGridCompareRun'),panel=$('cpGridTest'),canvas=$('cpGridTestChart');
 if(!form||!panel||!canvas)return;
 let result=null,chartType='price',page=0,revision=0,busy=false,pairsLoaded=false,plot=null;
 const num=(v,n=2)=>v!=null&&Number.isFinite(Number(v))?Number(v).toLocaleString('pt-BR',{minimumFractionDigits:n,maximumFractionDigits:n}):'—';
 const quote=v=>v!=null&&Number.isFinite(Number(v))?Number(v).toLocaleString('pt-BR',{maximumFractionDigits:12}):'—';
 const money=v=>num(v)+' USDT',brl=v=>result?.brlRate!=null&&v!=null?'R$ '+num(v*result.brlRate):'R$ indisponível',percent=v=>num(v)+'%',tone=v=>v>0?'pnl-positive':v<0?'pnl-negative':'';
 const dt=t=>new Date(t).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
 const text=(tag,value,cls)=>{const x=document.createElement(tag);x.textContent=value;if(cls)x.className=cls;return x;};
 const status=(value,error=false)=>{$('cpGridTestStatus').textContent=value;$('cpGridTestStatus').classList.toggle('pnl-negative',error);};
 async function request(path,body){
  const r=await fetch('/api/panel/controls'+path,{method:body?'POST':'GET',...(body?{body:JSON.stringify(body)}:{}),headers:{Authorization:'Bearer '+localStorage.getItem('token'),'Content-Type':'application/json'},cache:'no-store'});
  const d=await r.json().catch(()=>({}));if(!r.ok||!d.success)throw Error(d.message||'Não foi possível consultar o histórico.');return d;
 }
 async function loadPairs(){
  if(pairsLoaded)return;pairsLoaded=true;
  try{const d=await request('/grid-pairs');$('cpGridPairs').replaceChildren(...d.pairs.map(p=>new Option(p.base+' / USDT',p.symbol)));$('cpGridPairStatus').textContent=d.pairs.length+' pares Spot disponíveis. Digite para pesquisar.';}
  catch(e){pairsLoaded=false;$('cpGridPairStatus').textContent='Você pode digitar o par manualmente (ex.: BTCUSDT).';}
 }
 function selectGrid(scroll){
  panel.hidden=false;$('cpEmaTest').hidden=true;$('cpGridStrategyCard').classList.add('selected');
  document.querySelectorAll('[data-cp-preset]').forEach(b=>b.closest('article').classList.remove('selected'));
  $('cpPresetStatus').textContent='Grid Spot selecionado. Informe o investimento e consulte o resultado histórico. Nenhuma ordem real será enviada.';
  void loadPairs();if(result)draw();if(scroll)panel.scrollIntoView({behavior:'smooth',block:'nearest'});
 }
 $('cpGridSelect').onclick=()=>selectGrid(true);
 function summary(){
  const absolute=$('cpGridRangeMode').value==='price';
  for(const [key,isPrice] of [['Down',false],['Up',false],['Low',true],['High',true]]){$('cpGrid'+key+'Label').hidden=absolute!==isPrice;$('cpGrid'+key).disabled=absolute!==isPrice;$('cpGrid'+key).required=absolute===isPrice;}
  $('cpGridCount').disabled=$('cpGridAuto').checked;
  $('cpGridSettingsSummary').textContent=(absolute?'Faixa em USDT':'−'+$('cpGridDown').value+'% / +'+$('cpGridUp').value+'%')+' · '+($('cpGridAuto').checked?'grids automáticos':$('cpGridCount').value+' grids')+' · '+num($('cpGridFee').value)+'% por lado';
 }
 function invalidate(){revision++;result=null;plot=null;$('cpGridTestResult').hidden=true;$('cpGridCompareResult').hidden=true;status('');summary();}
 form.addEventListener('input',invalidate);form.addEventListener('change',invalidate);
 document.querySelectorAll('[data-grid-amount]').forEach(b=>b.onclick=()=>{$('cpGridAmount').value=b.dataset.gridAmount;invalidate();});
 function payload(){
  const v=id=>Number($(id).value);
  const symbol=$('cpGridSymbol').value.trim().toUpperCase().replace(/\s*\/\s*/,'');
  return {mode:'paper',symbol,currency:$('cpGridCurrency').value,amount:v('cpGridAmount'),period:$('cpGridPeriod').value,rangeMode:$('cpGridRangeMode').value,rangeLow:v('cpGridLow'),rangeHigh:v('cpGridHigh'),down:v('cpGridDown'),up:v('cpGridUp'),grids:v('cpGridCount'),autoGrids:$('cpGridAuto').checked,fee:v('cpGridFee'),stop:v('cpGridStop'),target:v('cpGridTarget')};
 }
 function metric(title,value,detail,cls){
  const m=text('div','','cp-insight-metric');m.append(text('span',title),text('strong',value,cls),text('small',detail));return m;
 }
 function major(title,v,detail,cls){
  const m=text('div','','cp-grid-major');m.append(text('span',title),text('strong',brl(v),cls),text('small',money(v)+' · '+detail));if(result.brlRate==null){m.querySelector('strong').textContent=money(v);m.querySelector('small').textContent=detail;}return m;
 }
 const states={BACKTEST_END:'Período concluído',STOP_LOSS:'Stop virtual atingido',TAKE_PROFIT:'Meta virtual atingida'};
 function render(d){
  result=d;page=0;const s=d.state;
  $('cpGridResultTitle').textContent=s.config.symbol.replace(/USDT$/,' / USDT')+' · resultado hipotético';
  $('cpGridResultPeriod').textContent=dt(d.from)+' a '+dt(d.to)+' · '+d.observations+' fechamentos da Binance'+(s.lastTime<d.to?' · Simulação encerrada em '+dt(s.lastTime):'');
  $('cpGridResultState').textContent=states[s.status]||'Concluído';
  $('cpGridResultMain').replaceChildren(major('Investimento inicial',s.config.capital,'capital virtual'),major('Patrimônio final estimado',s.equity,'inclui custo estimado de saída'),major('Lucro / prejuízo total',s.pnl,percent(s.roi),tone(s.pnl)));
  $('cpGridResultStats').replaceChildren(
   metric('Rentabilidade',percent(s.roi),'Sobre o investimento inicial',tone(s.roi)),
   metric('Lucro dos ciclos completos',money(s.gridProfit),brl(s.gridProfit)+' · '+s.completedGridCycles+' ciclos',tone(s.gridProfit)),
   metric('Resultado realizado virtual',money(s.realized),brl(s.realized),tone(s.realized)),
   metric('Taxas estimadas totais',money(d.feesIncludingVirtualExit),brl(d.feesIncludingVirtualExit)+' · inclui possível liquidação'),
   metric('Compras / vendas',s.buys+' / '+s.sells,s.tradeCount+' operações virtuais'),
   metric('Queda máxima',percent(s.drawdown),'Sobre o pico de patrimônio observado'),
   metric('USDT virtual disponível',money(s.cash),brl(s.cash)),
   metric('Capital por grid',money(s.config.capital/s.config.grids),brl(s.config.capital/s.config.grids)+' · '+s.config.grids+' grids'+(d.request.autoGrids?' (automático)':'')));
  const buyHold=s.buyHold,delta=s.pnl-buyHold;
  $('cpGridResultCompare').replaceChildren(metric('Grid · resultado total',money(s.pnl),brl(s.pnl),tone(s.pnl)),metric('Comprar e manter o ativo',money(buyHold),brl(buyHold),tone(buyHold)),metric('Diferença Grid − manter',money(delta),brl(delta),tone(delta)));
  $('cpGridOrdersSummary').textContent='Ordens virtuais · '+s.tradeCount+' executadas no modelo';
  $('cpGridResultNote').textContent='O modelo usa os fechamentos consecutivos, compra virtual inicial e níveis aritméticos fixos; cruzamentos são estimados, sem garantir liquidez, execução, precisão de lote ou movimento intravela. O lucro dos ciclos não inclui posição em aberto. O patrimônio final estima venda ao último fechamento da estratégia, já descontando a taxa de saída. Comparação comprar e manter usa o mesmo encerramento da estratégia. '+(d.brlRate!=null?'R$ calculados pela cotação atual de '+num(d.brlRate,4)+' BRL/USDT, não pelo câmbio histórico. ':'Conversão para R$ indisponível. ')+(d.orderMin!=null?'Mínimo atual de ordem consultado: '+money(d.orderMin)+'. ':'')+'Resultados passados não garantem retorno futuro.';
  $('cpGridTestResult').hidden=false;setChart('price');renderOrders();
 }
 function renderOrders(){
  if(!result)return;const events=[...result.trades].reverse(),size=25,limit=Math.max(1,Math.ceil(events.length/size));page=Math.min(page,limit-1);
  const t=text('table','','cp-insight-table'),head=text('thead',''),r=text('tr','');['Data (Brasília)','Lado / motivo','Preço USDT','Quantidade','Taxa USDT','Resultado USDT'].forEach(v=>r.append(text('th',v)));head.append(r);t.append(head);
  const body=text('tbody',''),reasons={INITIAL:'Inicial',GRID:'Grid',STOP_LOSS:'Stop',TAKE_PROFIT:'Meta'};
  for(const e of events.slice(page*size,(page+1)*size)){const row=text('tr','');[dt(e.time),(e.side==='BUY'?'Compra':'Venda')+' · '+(reasons[e.reason]||e.reason),quote(e.price),quote(e.qty),quote(e.fee),e.profit!=null?num(e.profit):'—'].forEach((v,i)=>row.append(text('td',v,i===1?(e.side==='BUY'?'pnl-positive':'pnl-negative'):i===5?tone(e.profit):'')));body.append(row);}
  t.append(body);$('cpGridOrders').replaceChildren(t);$('cpGridOrdersPage').textContent='Página '+(page+1)+' de '+limit+' · '+events.length+' ordens mais recentes de '+result.state.tradeCount;$('cpGridOrdersPrev').disabled=page===0;$('cpGridOrdersNext').disabled=page>=limit-1;
 }
 $('cpGridOrdersPrev').onclick=()=>{page=Math.max(0,page-1);renderOrders();};$('cpGridOrdersNext').onclick=()=>{page++;renderOrders();};
 function setChart(kind){chartType=kind;document.querySelectorAll('[data-grid-chart]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.gridChart===kind)));$('cpGridChartLegend').textContent=kind==='price'?'Fechamentos e candles históricos · linhas de grid · ▲ compra virtual / ▼ venda virtual':'Linha de lucro/prejuízo líquido estimado · linha de referência zero · '+(result?.brlRate!=null?'valores em R$ (câmbio atual)':'valores em USDT');draw();}
 document.querySelectorAll('[data-grid-chart]').forEach(b=>b.onclick=()=>setChart(b.dataset.gridChart));
 function draw(){
  if(!result||panel.hidden||$('cpGridTestResult').hidden)return;
  const d=result,s=d.state,priceMode=chartType==='price',rows=d.chart,w=canvas.clientWidth||680,h=340,scale=Math.min(2,window.devicePixelRatio||1);
  canvas.width=Math.round(w*scale);canvas.height=h*scale;const ctx=canvas.getContext('2d');if(!ctx)return;ctx.scale(scale,scale);
  const style=getComputedStyle(document.documentElement),ink=style.getPropertyValue('--ink').trim()||'#182638',muted=style.getPropertyValue('--muted').trim()||'#607084',line=style.getPropertyValue('--line').trim()||'#d8e0e9';
  const pad={l:w<540?54:76,t:18,r:15,b:33},pw=w-pad.l-pad.r,ph=h-pad.t-pad.b,lo=d.from,hi=d.to,fx=d.brlRate??1;
  const vals=priceMode?[...rows.flatMap(r=>[r.high,r.low]),s.lower,s.upper]:[0,...d.series.map(p=>(p.equity-s.config.capital)*fx)];
  let min=Math.min(...vals),max=Math.max(...vals);const diff=max-min||Math.max(Math.abs(max)*.01,1e-12);min-=diff*.05;max+=diff*.05;const span=max-min;
  const x=t=>pad.l+(t-lo)/(hi-lo||1)*pw,y=v=>pad.t+(max-v)/span*ph;
  ctx.font='11px Arial';ctx.lineWidth=1;ctx.strokeStyle=line;ctx.fillStyle=muted;ctx.textAlign='right';
  for(let i=0;i<=4;i++){const v=min+span*i/4,q=y(v);ctx.beginPath();ctx.moveTo(pad.l,q);ctx.lineTo(w-pad.r,q);ctx.stroke();ctx.fillText(priceMode?Number(v).toPrecision(5):num(v),pad.l-6,q+4);}
  ctx.textAlign='center';for(let i=0;i<=Math.min(4,w<500?2:4);i++){const n=Math.min(4,w<500?2:4),t=lo+(hi-lo)*i/n;const label=new Date(t).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',...(d.request.period==='24h'?{hour:'2-digit',minute:'2-digit'}:{})});ctx.fillText(label,Math.min(w-35,Math.max(35,x(t))),h-10);}
  ctx.save();ctx.beginPath();ctx.rect(pad.l,pad.t,pw,ph);ctx.clip();
  if(priceMode){
   const n=s.config.grids,step=(s.upper-s.lower)/n,skip=Math.max(1,Math.ceil(n/18));
   for(let i=0;i<=n;i++)if(i===0||i===n||i%skip===0){ctx.strokeStyle=i===0?'#15956e':i===n?'#b63b55':'#b58b29';ctx.globalAlpha=i===0||i===n?.8:.25;ctx.setLineDash([4,4]);ctx.beginPath();ctx.moveTo(pad.l,y(s.lower+i*step));ctx.lineTo(w-pad.r,y(s.lower+i*step));ctx.stroke();}
   ctx.globalAlpha=1;ctx.setLineDash([]);
   const candleWidth=Math.max(1,Math.min(9,pw/rows.length*.66));
   if(pw/rows.length>=2){for(const p of rows){ctx.strokeStyle=ctx.fillStyle=p.close>=p.open?'#15956e':'#c43f61';const px=x(p.time);ctx.beginPath();ctx.moveTo(px,y(p.low));ctx.lineTo(px,y(p.high));ctx.stroke();ctx.fillRect(px-candleWidth/2,Math.min(y(p.open),y(p.close)),candleWidth,Math.max(1,Math.abs(y(p.open)-y(p.close))));}}
   else{ctx.strokeStyle=ink;ctx.lineWidth=1.25;ctx.beginPath();rows.forEach((p,i)=>i?ctx.lineTo(x(p.time),y(p.close)):ctx.moveTo(x(p.time),y(p.close)));ctx.stroke();}
   for(const m of d.markers){const px=x(m.time),py=y(m.price),buy=m.side==='BUY';ctx.fillStyle=buy?'#147c58':'#c0214c';ctx.globalAlpha=.82;ctx.beginPath();ctx.moveTo(px,py+(buy?-5:5));ctx.lineTo(px-4,py+(buy?3:-3));ctx.lineTo(px+4,py+(buy?3:-3));ctx.closePath();ctx.fill();}
   ctx.globalAlpha=1;
  }else{
   ctx.strokeStyle=muted;ctx.setLineDash([5,4]);ctx.beginPath();ctx.moveTo(pad.l,y(0));ctx.lineTo(w-pad.r,y(0));ctx.stroke();ctx.setLineDash([]);
   ctx.strokeStyle=s.pnl>=0?'#15956e':'#b63255';ctx.lineWidth=2;ctx.beginPath();d.series.forEach((p,i)=>{const v=(p.equity-s.config.capital)*fx;i?ctx.lineTo(x(p.time),y(v)):ctx.moveTo(x(p.time),y(v));});ctx.stroke();
  }
  if(s.lastTime<hi){ctx.strokeStyle='#be901d';ctx.lineWidth=1;ctx.setLineDash([3,3]);ctx.beginPath();ctx.moveTo(x(s.lastTime),pad.t);ctx.lineTo(x(s.lastTime),pad.t+ph);ctx.stroke();}
  ctx.restore();plot={lo,hi,pad,pw,w};
 }
 function detail(e){
  if(!plot||!result)return;const box=canvas.getBoundingClientRect(),pos=(e.clientX-box.left)*plot.w/box.width,ratio=Math.max(0,Math.min(1,(pos-plot.pad.l)/plot.pw)),t=plot.lo+ratio*(plot.hi-plot.lo);
  const r=result.chart[Math.round(ratio*(result.chart.length-1))],p=result.series.find(x=>x.time===r.time),marks=result.markers.filter(m=>m.time===r.time);
  $('cpGridChartDetail').textContent=dt(r.time)+' · Fechamento '+quote(r.close)+' USDT'+(p?' · P/L '+money(p.equity-result.state.config.capital)+' · '+brl(p.equity-result.state.config.capital):' · Estratégia já encerrada')+marks.map(m=>' · '+m.count+' '+(m.side==='BUY'?'compra(s)':'venda(s)')+' virtual(is)').join('');
 }
 canvas.addEventListener('pointermove',detail);canvas.addEventListener('click',detail);window.addEventListener('resize',draw);
 form.addEventListener('submit',async e=>{
  e.preventDefault();if(busy)return;
  // A closed advanced section can hide an invalid input; open before native validity feedback.
  if(!form.checkValidity()){$('cpGridAdvanced').open=true;form.reportValidity();return;}
  const v=payload(),rev=++revision;$('cpGridCompareResult').hidden=true;busy=true;runButton.disabled=true;compareButton.disabled=true;result=null;$('cpGridTestResult').hidden=true;status('Carregando candles fechados e simulando compras e vendas…');
  try{const d=await request('/grid-backtest',v);if(rev!==revision)return;render(d);status('Simulação concluída · nenhum dinheiro movimentado.');}
  catch(e){if(rev===revision){status(e.message,true);if(/grid|faixa|taxa|ordem/i.test(e.message))$('cpGridAdvanced').open=true;}}
  finally{busy=false;runButton.disabled=false;compareButton.disabled=false;}
 });
 form.addEventListener('invalid',()=>{$('cpGridAdvanced').open=true;},true);
 function compareRender(d){
  $('cpGridComparePeriod').textContent=d.symbol+' · '+dt(d.from)+' a '+dt(d.to)+' · '+d.observations+' fechamentos. R$ pelo câmbio atual'+(d.brlRate==null?' (indisponível).':'.');
  const table=text('table','','cp-insight-table'),head=text('thead',''),hr=text('tr','');
  ['Configuração','Faixa / grids','Resultado USDT','R$ est.','ROI','Queda máx.','Ciclos','Taxas USDT','Encerramento',''].forEach(v=>hr.append(text('th',v)));head.append(hr);table.append(head);
  const body=text('tbody','');
  for(const r of d.results){
   const tr=text('tr','');tr.append(text('td',r.label));
   if(!r.valid){const td=text('td',r.reason);td.colSpan=9;tr.append(td);}
   else{
    const c=r.config,range=c.rangeMode==='price'?quote(c.rangeLow)+' – '+quote(c.rangeHigh):'−'+num(c.down)+'% / +'+num(c.up)+'%';
    [range+' · '+c.grids+' grids',money(r.pnl),d.brlRate==null?'—':'R$ '+num(r.pnl*d.brlRate),percent(r.roi),percent(r.drawdown),String(r.cycles),money(r.fees),states[r.status]||r.status].forEach((v,i)=>tr.append(text('td',v,[1,2,3].includes(i)?tone(r.pnl):'')));
    const cell=text('td',''),b=text('button','Usar no teste','cp-insight-btn');b.type='button';b.onclick=()=>{
     $('cpGridRangeMode').value=c.rangeMode;$('cpGridDown').value=c.down;$('cpGridUp').value=c.up;
     if(c.rangeMode==='price'){$('cpGridLow').value=c.rangeLow;$('cpGridHigh').value=c.rangeHigh;}
     $('cpGridAuto').checked=false;$('cpGridCount').value=c.grids;invalidate();status('Configuração carregada no simulador. Execute o teste individual.');form.scrollIntoView({block:'nearest'});
    };cell.append(b);tr.append(cell);
   }body.append(tr);
  }table.append(body);$('cpGridCompareTable').replaceChildren(table);$('cpGridCompareResult').hidden=false;
 }
 compareButton.onclick=async()=>{
  if(busy)return;if(!form.checkValidity()){$('cpGridAdvanced').open=true;form.reportValidity();return;}
  const rev=++revision,v=payload();busy=true;runButton.disabled=true;compareButton.disabled=true;result=null;$('cpGridTestResult').hidden=true;$('cpGridCompareResult').hidden=true;status('Comparando configurações na mesma amostra histórica…');
  try{const d=await request('/grid-compare',v);if(rev!==revision)return;compareRender(d);status('Comparação virtual concluída.');}
  catch(e){if(rev===revision)status(e.message,true);}
  finally{busy=false;runButton.disabled=false;compareButton.disabled=false;}
 };
 // Only validated, non-executing parameters from the Radar are imported.
 if(typeof location!=='undefined'){
  const q=new URLSearchParams(location.search),pair=q.get('grid');
  if(pair&&/^[\p{L}\p{N}._-]{1,56}USDT$/u.test(pair))$('cpGridSymbol').value=pair;
  if(['BRL','USDT'].includes(q.get('currency')))$('cpGridCurrency').value=q.get('currency');
  for(const [key,id,min,max,integer] of [['amount','cpGridAmount',.01,1000000,false],['width','cpGridDown',.5,50,false],['width','cpGridUp',.5,50,false],['grids','cpGridCount',2,20,true],['fee','cpGridFee',0,1,false]]){
   const raw=q.get(key),n=Number(raw);if(raw!==null&&raw!==''&&Number.isFinite(n)&&n>=min&&n<=max&&(!integer||Number.isInteger(n))){$(id).value=String(n);if(key==='grids')$('cpGridAuto').checked=false;}
  }
 }
 summary();selectGrid(false);
})();
