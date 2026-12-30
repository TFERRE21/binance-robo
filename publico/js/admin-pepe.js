(function(){
 'use strict';
 const $=id=>document.getElementById(id),el=(tag,text,cls)=>{const x=document.createElement(tag);x.textContent=text??'';if(cls)x.className=cls;return x;};
 const n=(v,d=2)=>v==null||!Number.isFinite(Number(v))?'—':Number(v).toLocaleString('pt-BR',{maximumFractionDigits:d,minimumFractionDigits:Math.min(d,2)}),price=v=>n(v,10),brl=v=>v==null?'—':'R$ '+n(v),usdt=v=>v==null?'—':n(v)+' USDT',pct=v=>v==null?'—':(v>0?'+':'')+n(v)+'%',tone=v=>v>0?'positive':v<0?'negative':'',date=v=>v?new Date(v).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}):'—';
 let mode='paper',data=null,fx=null,selected=null,loading=false,action=false,liveAccount=null,study=null,marketBars=[],marketQuote=null,chartView='market',chartLayout=null,chartInterval='5m',marketRange=null,chartRequest=0,chartError='',marketSymbol='PEPEUSDT',catalog=[],previewOnly=false,analysisRequest=0;
 let catalogAt=0,catalogLoading=false,catalogFailed=false,pairAssets=new Map(),assetInfo=null,assetsLoading=false,pairSignature='',sessionSignature='';
 const periods=['1m','3m','5m','15m','30m','1h','2h','3h','4h','6h','8h','12h','1d'];
 $('rangeInterval').replaceChildren(...periods.map(k=>new Option(k,k)));$('rangeInterval').value='5m';
 $('marketPeriods').replaceChildren(...periods.map(k=>{const b=el('button',k);b.type='button';b.dataset.period=k;b.setAttribute('aria-pressed',String(k===chartInterval));b.onclick=()=>{if(chartInterval===k)return;chartInterval=k;marketBars=[];marketRange=null;chartError='';changeChart('market');loadChart();};return b;}));
 const token=localStorage.getItem('token');
 const themeKey='criptopro_theme_v3';
 function setTheme(theme){const dark=theme==='dark';document.documentElement.dataset.cpTheme=dark?'dark':'light';$('themeToggle').textContent=dark?'☀ Claro':'☾ Escuro';$('themeToggle').setAttribute('aria-label',dark?'Mudar para tema claro':'Mudar para tema escuro');}
 setTheme(localStorage.getItem(themeKey));
 $('themeToggle').onclick=()=>{const next=document.documentElement.dataset.cpTheme==='dark'?'light':'dark';localStorage.setItem(themeKey,next);setTheme(next);marketChart();};
 window.addEventListener('storage',e=>{if(e.key===themeKey){setTheme(e.newValue);marketChart();}});
 const currentSession=()=>data?.[mode]?.find(s=>s.id===selected)||null;
 const asset=k=>String(k||'PEPEUSDT').replace(/USDT$/,'');
 const label=k=>asset(k)+'/USDT';
 function filterPairs(value=$('labSymbol').value){
  const term=$('labPairSearch').value,recent=Date.now()-catalogAt<120000,sort=$('labPairSort').value||'cap',onlyGrid=$('labOnlyGrid').checked===true,c={...settings(),rangeMode:'percent'};
  if(assetInfo&&Date.now()-Number(assetInfo.updatedAt)>86400000)pairAssets=new Map();
  const qualityByPair=new Map(catalog.map(p=>[p.symbol,GridPairs.screen(p,c,recent)]));
  const qualityFor=p=>qualityByPair.get(p.symbol)||GridPairs.screen(p,c,false);
  const selectedPair=catalog.find(p=>p.symbol===value),matches=catalog.filter(p=>(!onlyGrid||qualityFor(p).kind==='favorable')&&GridPairs.matches(p,term,pairAssets)).sort((a,b)=>(sort==='grid'?GridPairs.qualityCompare(qualityFor(a),qualityFor(b)):0)||GridPairs.compare(a,b,pairAssets,sort,recent));
  const list=value&&!matches.some(p=>p.symbol===value)?[selectedPair||{symbol:value,base:asset(value)},...matches]:matches;
  const signature=JSON.stringify(list.map(p=>[p.symbol,GridPairs.optionLabel(p,pairAssets,recent),qualityFor(p).kind,qualityFor(p).reason]));
  if(signature!==pairSignature){$('labSymbol').replaceChildren(...list.map(p=>{const quality=qualityFor(p),o=new Option(GridPairs.optionLabel(p,pairAssets,recent)+' · '+quality.short,p.symbol);o.dataset.trend=GridPairs.trend(p,recent).kind;o.dataset.quality=quality.kind;o.title=quality.reason;return o;}));pairSignature=signature;}
  $('labSymbol').value=value;
  const quality=selectedPair?qualityFor(selectedPair):GridPairs.screen(null,c,false);
  $('labGridQuality').dataset.quality=quality.kind;$('labGridQualityLabel').textContent=quality.kind==='favorable'?quality.label+' · triagem 24h':'Grid · '+quality.label;
  $('labGridQualityReason').textContent=quality.reason;$('labGridQualityMetrics').textContent=GridPairs.qualityMetrics(quality);
  $('labGridQualityCount').textContent=[...qualityByPair.values()].filter(q=>q.kind==='favorable').length+' favoráveis na triagem · não garante lucro.';
  const direction=GridPairs.trend(selectedPair,recent),q=marketSymbol===value&&marketQuote&&Date.now()-marketQuote.time<60000?marketQuote.price:recent&&selectedPair?.price!=null?Number(selectedPair.price):null;
  $('labPairTrend').dataset.trend=direction.kind;$('labPairTrend').textContent=direction.label;
  $('labPairMarket').textContent=(q>0?price(q)+' USDT'+(fx>0?' · R$ '+price(q*fx):'')+' · ':'')+(selectedPair?GridPairs.capLabel(selectedPair,pairAssets):'Capitalização não disponível');
  $('labCapStatus').textContent=GridPairs.status(assetInfo,pairAssets);
  $('labPairStatus').textContent=catalogFailed?'Catálogo ou cotações indisponíveis. Sessões existentes continuam acessíveis.':catalogAt?matches.length+' de '+catalog.length+' pares Spot com USDT · '+new Date(catalogAt).toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo'})+(value&&!matches.some(p=>p.symbol===value)?' · Par atual mantido.':''):'Consultando pares Spot…';
 }
 async function loadPairs(){if(catalogLoading)return;catalogLoading=true;try{const d=await api('/pairs');catalog=d.pairs.filter(p=>p.limit);if(!catalog.length)throw Error('Catálogo vazio');catalogAt=Date.now();catalogFailed=false;}catch(e){catalogAt=0;catalogFailed=true;}finally{catalogLoading=false;filterPairs();}}
 async function loadPairAssets(){if(assetsLoading)return;assetsLoading=true;try{assetInfo=await api('/api/panel/spot-market/assets?exchange=binance');pairAssets=GridPairs.assetsFrom(assetInfo);}catch(e){if(!assetInfo)assetInfo={status:'unavailable'};pairAssets=GridPairs.assetsFrom(assetInfo);}finally{assetsLoading=false;filterPairs();}}
 function setMarketSymbol(k){if(!k||marketSymbol===k)return;marketSymbol=k;chartRequest++;analysisRequest++;marketBars=[];marketRange=null;marketQuote=null;chartError='';$('price').textContent='—';$('priceBrl').textContent='Consultando…';$('labPairTitle').textContent='Grid inteligente · '+label(k)+' · Binance Spot';$('labCoin').textContent=asset(k).slice(0,3);$('mapTitle').textContent='Mapa de operações · '+asset(k);$('radarMetrics').replaceChildren();$('studyMetrics').replaceChildren();pill('marketSignal','unavailable','Consultando');marketChart();analysis();loadChart();}
 $('labPairSearch').oninput=()=>filterPairs();$('labPairSort').onchange=()=>filterPairs();$('labOnlyGrid').onchange=()=>filterPairs();$('labSymbol').onchange=()=>{selected=null;previewOnly=true;setMarketSymbol($('labSymbol').value);filterPairs();render();};
 function selectLab(id){selected=id;previewOnly=false;const s=currentSession();if(s){filterPairs(s.config.symbol);setMarketSymbol(s.config.symbol);changeChart(GridPortfolio.active(s)?'market':'session');}render();}

 const chartButtons=()=>document.querySelectorAll('[data-chart]');
 function changeChart(view){chartView=view;chartButtons().forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.chart===view)));$('chartTooltip').hidden=true;marketChart();}
 chartButtons().forEach(b=>b.onclick=()=>changeChart(b.dataset.chart));
 $('allLevels').onchange=()=>marketChart();
 async function api(path='',body){const r=await fetch(path.startsWith('/api/')?path:'/api/admin/pepe-lab'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},cache:'no-store',...(path.startsWith('/api/')?{signal:AbortSignal.timeout(30000)}:{}),...(body?{body:JSON.stringify(body)}:{})}),d=await r.json().catch(()=>({}));if(!r.ok||!d.success)throw Error(d.message||'Consulta indisponível.');return d;}
 const fields=['initial','reserve','drop','down','up','grids','fee','target','stop','maxAtr','rsiMin','rsiMax','protectMin'];
 function settings(){return {...(mode==='paper'&&$('rotation').checked?{rotation:true,rotationMinCap:Number($('rotationMinCap').value)}:{}),symbol:$('labSymbol').value,currency:$('currency').value,trend:$('trend').value,adaptive:$('adaptive').checked,dynamicRange:$('dynamicRange').checked,rangeInterval:$('rangeInterval').value,...Object.fromEntries(fields.map(id=>[id,Number($(id).value)])),stop:$('stopEnabled').checked?Number($('stop').value):0};}
 function metric(label,value,sub='',cls=''){const x=el('div','','metric');x.append(el('span',label),el('strong',value,cls),el('small',sub));return x;}
 function applySettings(c){if(!c)return;filterPairs(c.symbol||'PEPEUSDT');for(const id of fields)if(c[id]!==undefined&&!(id==='stop'&&c[id]===0))$(id).value=c[id];$('stopEnabled').checked=c.stop!==0;syncStop();$('currency').value=c.currency;$('trend').value=c.trend;$('adaptive').checked=c.adaptive===true;$('dynamicRange').checked=c.dynamicRange===true;$('rangeInterval').value=c.rangeInterval||'5m';$('rotation').checked=mode==='paper'&&c.rotation===true;$('rotationMinCap').value=String(c.rotationMinCap||1e9);syncRotationOptions();capital();filterPairs();}
  $('findOpportunity').onclick=async()=>{
  if(action||!validForm())return;
  const requestedMode=mode,button=$('findOpportunity'),status=$('opportunityStatus');
  button.disabled=true;status.textContent='Classificando moedas e verificando candles, BTC e capital…';
  try{
   const c=settings(),d=await api('/opportunity',{...c,rotationMinCap:Number($('rotationMinCap').value)}),o=d.opportunity;
   if(mode!==requestedMode)return;
   selected=null;previewOnly=true;filterPairs(o.symbol);setMarketSymbol(o.symbol);changeChart('market');render();
   status.textContent=label(o.symbol)+' · Cap. US$ '+n(o.cap/1e9)+' bi · RSI '+n(d.analysis.rsi,1)+' · ATR '+pct(d.analysis.atr)+' · '+o.checked+' de '+o.eligible+' pares favoráveis conferidos · '+date(o.at)+'. Revise e inicie o robô.';
  }catch(e){status.textContent=e.message;}finally{button.disabled=false;}
 };
 function cash(v,s){const rate=s?.config?.lab?.fx||fx;return rate>0&&v!=null?brl(v*rate):'R$ —';}
 function capital(){const c=settings(),u=c.currency==='BRL'?brl:usdt,total=c.initial+c.reserve,amount=c.currency==='BRL'&&fx>0?usdt(total/fx):c.currency==='USDT'&&fx>0?brl(total*fx):'Câmbio indisponível';
 $('capitalSummary').textContent='Total: '+u(total)+' · '+amount+'\nMeta: '+u(total*c.target/100)+(c.stop>0?' · Perda limite: '+u(total*c.stop/100):' · Stop loss desativado');
 }
 function syncStop(){
  const enabled=$('stopEnabled').checked;
  $('stop').disabled=!enabled;$('stopField').hidden=!enabled;
  $('stopHint').textContent=enabled?'Encerra ao atingir o limite de perda configurado.':'Sem saída automática por perda. O capital pode sofrer quedas maiores.';
 }
 function syncRotationOptions(){$('rotationSettings').hidden=mode!=='paper'||!$('rotation').checked;}
 function switchMode(m){if(mode===m)return;mode=m;selected=null;previewOnly=false;$('realControls').hidden=m!=='real';$('rotationConfig').hidden=m==='real';syncRotationOptions();$('backtestPanel').hidden=m==='real';$('start').textContent=m==='real'?'Ativar operação real':'Iniciar simulação';$('sessionTitle').textContent=m==='real'?'Resultado real':'Resultado da simulação';$('modeLabel').textContent=m==='real'?'Dinheiro real':'Virtual';$('modeLabel').className='pill '+(m==='real'?'caution':'neutral');$('modeNote').textContent=m==='real'?'Exige simulação prévia com os mesmos parâmetros.':'Sem dinheiro real · continua com a página fechada.';render();}
 $('paperOverview').onclick=()=>switchMode('paper');$('realOverview').onclick=()=>switchMode('real');$('settings').oninput=e=>{if(e.target.id==='stopEnabled')syncStop();capital();if(['grids','down','up','fee'].includes(e.target.id))filterPairs();if(e.target.id==='rotation'){syncRotationOptions();$('backtestStatus').textContent=$('rotation').checked?'Rotação disponível só na simulação ao vivo.':'';}};
 $('copyPaper').onclick=()=>{const c=data?.paper?.find(s=>s.config.symbol===$('labSymbol').value)?.config?.lab?.settings;if(!c)return $('actionStatus').textContent='Nenhuma simulação encontrada para este par.';applySettings(c);$('actionStatus').textContent='Parâmetros copiados. A elegibilidade será validada pelo servidor.';};
 $('suggest').onclick=async()=>{if(!validForm())return;$('suggest').disabled=true;$('suggestStatus').textContent='Analisando volatilidade e filtros…';try{const d=await api('/suggest',settings());applySettings(d.settings);$('suggestStatus').textContent=d.settings.grids+' grids · faixa −'+n(d.settings.down,1)+'% / +'+n(d.settings.up,1)+'% · reserva na queda de '+n(d.settings.drop,1)+'%. Revise e inicie.';}catch(e){$('suggestStatus').textContent=e.message;}finally{$('suggest').disabled=false;}};
 function validForm(){const x=$('settings');if(!x.checkValidity()){$('advanced').open=true;return x.reportValidity();}return true;}
 $('settings').addEventListener('invalid',()=>{$('advanced').open=true;},true);
 function marketChart(){
  const canvas=$('marketChart'),s=currentSession(),roi=chartView==='roi',eq=chartView==='equity'||roi,m=PepeChart.model(s,marketBars,marketQuote,chartView),rect=canvas.getBoundingClientRect(),empty=$('marketChartEmpty');chartLayout=null;
  const isMarket=chartView==='market',activeRange=s?.lab?.range,configured=s?.config?.lab?.settings?.dynamicRange;
  $('marketTimebar').hidden=!isMarket;$('rangeStrip').hidden=!isMarket;
  $('marketPeriods').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.period===chartInterval)));
  const range=marketRange,ref=marketQuote?.price;
  $('rangeMin').textContent=range?price(range.low)+' USDT':'—';$('rangeMax').textContent=range?price(range.high)+' USDT':'—';
  $('rangeMarker').style.left=(range&&ref?Math.max(0,Math.min(100,(ref-range.low)/(range.high-range.low||1)*100)):50)+'%';
  $('marketWindow').textContent=chartError||(range?'48 candles · '+chartInterval+' · '+date(range.at):'Carregando '+chartInterval+'…');
  const labels={observing:'Observando',stable:'Sem alteração necessária',paused:'Filtro de mercado pausou ajustes',unavailable:'Dados indisponíveis · novas compras aguardam',canceling:'Conciliando cancelamentos',updated:'Níveis atualizados'};
  $('rangeSummary').textContent=configured?'Grid dinâmico · '+s.config.lab.settings.rangeInterval+' · '+(labels[activeRange?.status]||'Aguardando análise')+' · Faixa das ordens: '+price(s.lower)+' – '+price(s.upper)+' USDT'+(activeRange?.adjustedAt?' · Último ajuste: '+date(activeRange.adjustedAt)+' (#'+activeRange.revision+')':''):(s?'Grid fixo · Faixa das ordens: '+price(s.lower)+' – '+price(s.upper)+' USDT':'Selecione a faixa dinâmica na configuração do robô.');
  const css=getComputedStyle(canvas),color=name=>css.getPropertyValue(name).trim(),palette={buy:color('--green'),sell:color('--red'),entry:color('--entry'),reserve:color('--reserve'),current:color('--chart-line'),range:color('--muted')},muted=color('--muted'),border=color('--border'),panel=color('--chart-bg');
  const map=$('chartMap'),items=[m.buy,m.sell,m.entry,m.reserve],titles=['Próxima compra / nível','Alvo de venda','Entrada média','Gatilho da reserva'];
  if(eq&&s){map.replaceChildren(metric('Retorno total',pct(s.roi),cash(s.pnl,s),tone(s.roi)),metric('Resultado realizado',cash(s.realized,s),usdt(s.realized)),metric('Patrimônio',cash(s.equity,s),usdt(s.equity)),metric('Queda máxima',pct(s.drawdown),'Desde o início'));}else map.replaceChildren(...items.map((v,i)=>metric(titles[i],v?price(v.price):'—',v?(v.status||v.label)+(fx>0?' · R$ '+n(v.price*fx,10):''):'Sem nível definido',v?.kind==='buy'?'positive':v?.kind==='sell'?'negative':'')));
  $('chartContext').textContent=roi?'Retorno acumulado sobre o capital inicial':eq?'Evolução patrimonial da sessão selecionada':chartView==='session'?'Amostras registradas pelo servidor · sessão selecionada':(s?'Candles Binance '+chartInterval+' · '+(mode==='real'?'Operação real':'Simulação virtual'):'Candles Binance '+chartInterval+' · sem sessão selecionada');
  $('chartLegend').hidden=eq;$('allLevels').disabled=eq;
  const pts=eq?[...(s?.rotation?.equityPoints||[]),...(s?.points||[])].slice(-720).filter(p=>Number.isFinite(p.equity)&&Number.isFinite(p.time)).map(p=>({time:p.time,close:roi?100*(p.equity/s.config.capital-1):p.equity})):m.rows;
  if(pts.length<2||!rect.width||!rect.height){empty.hidden=false;empty.textContent=pts.length<2?'Aguardando amostras suficientes para este gráfico.':'Gráfico indisponível.';return;}empty.hidden=true;
  const w=rect.width,h=rect.height,dpr=Math.min(devicePixelRatio||1,2);canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);const c=canvas.getContext('2d');if(!c)return;c.scale(dpr,dpr);
  const left=10,right=w<500?100:155,top=18,bottom=30,gw=Math.max(10,w-left-right),gh=h-top-bottom,first=pts[0].time,last=pts.at(-1).time,span=Math.max(1,last-first);
  const lines=eq&&s?[{price:roi?0:s.config.capital,kind:'current',label:roi?'Ponto de equilíbrio':'Capital inicial',confirmed:false}]:[...m.lines,...(isMarket&&range?[{price:range.low,kind:'range',label:'Mín. recente',confirmed:false},{price:range.high,kind:'range',label:'Máx. recente',confirmed:false}]:[])];
  const extra=eq?[]:$('allLevels').checked?m.all:[],values=pts.flatMap(b=>[b.low??b.close,b.high??b.close]).concat(lines.map(v=>v.price),extra.map(v=>v.price),eq?[]:m.eventsInView.map(v=>v.price));
  const low=Math.min(...values),high=Math.max(...values),pad=Math.max((high-low)*.07,Math.abs(high)*.002,roi?.05:1e-14),min=low-pad,max=high+pad,x=t=>left+(t-first)/span*gw,y=v=>top+(max-v)/(max-min)*gh;
  const fmt=roi?pct:eq?v=>n(v,2)+' U':price; c.font='11px system-ui';c.lineWidth=1;c.textAlign='left';
  for(let i=0;i<=4;i++){const v=min+(max-min)*i/4,yy=y(v);c.strokeStyle=border;c.beginPath();c.moveTo(left,yy);c.lineTo(left+gw,yy);c.stroke();c.fillStyle=muted;c.fillText(fmt(v),left+gw+6,yy+3);}
  const ticks=w<500?3:5;c.fillStyle=muted;c.textAlign='center';for(let i=0;i<ticks;i++){const t=first+span*i/(ticks-1),label=new Date(t).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',...(span>86400000?{day:'2-digit',month:'2-digit'}:{}),hour:'2-digit',minute:'2-digit'});c.fillText(label,Math.max(28,Math.min(left+gw-20,x(t))),h-10);}
  function hline(v,alpha=.7){c.globalAlpha=alpha;c.strokeStyle=palette[v.kind]||palette.current;c.setLineDash(v.confirmed?[]:[5,4]);c.beginPath();c.moveTo(left,y(v.price));c.lineTo(left+gw,y(v.price));c.stroke();c.setLineDash([]);c.globalAlpha=1;}
  extra.forEach(l=>hline(l,.22));lines.forEach(l=>hline(l,.85));
  const candleWidth=Math.max(1,Math.min(9,gw/pts.length*.7)),candle=chartView==='market'&&pts.some(b=>b.open!=null);
  if(candle){for(const b of pts){if(b.open==null)continue;const col=b.close>=b.open?palette.buy:palette.sell,xx=x(b.time);c.strokeStyle=col;c.fillStyle=col;c.beginPath();c.moveTo(xx,y(b.high));c.lineTo(xx,y(b.low));c.stroke();c.fillRect(xx-candleWidth/2,Math.min(y(b.open),y(b.close)),candleWidth,Math.max(1,Math.abs(y(b.open)-y(b.close))));}}
  else{c.strokeStyle=eq?(s?.pnl>=0?palette.buy:palette.sell):palette.current;c.lineWidth=2;c.beginPath();pts.forEach((b,i)=>i?c.lineTo(x(b.time),y(b.close)):c.moveTo(x(b.time),y(b.close)));c.stroke();}
  const lastPoint=pts.at(-1);c.fillStyle=palette.current;c.beginPath();c.arc(x(lastPoint.time),y(lastPoint.close),3.5,0,Math.PI*2);c.fill();
  const marks=eq?[]:m.eventsInView;
  for(const e of marks){const xx=x(e.time),yy=y(e.price),buy=e.side==='BUY',dir=buy?-1:1,col=buy?palette.buy:palette.sell;c.fillStyle=col;c.strokeStyle=panel;c.lineWidth=1.5;c.beginPath();c.moveTo(xx,yy+dir*7);c.lineTo(xx-5,yy-dir*4);c.lineTo(xx+5,yy-dir*4);c.closePath();c.fill();c.stroke();}
  // Keep price labels readable even when levels are close together.
  const sorted=lines.map(l=>({...l,yy:y(l.price)})).sort((a,b)=>a.yy-b.yy),spacing=22;
  sorted.forEach((l,i)=>{l.ly=Math.max(top+8,l.yy,i?sorted[i-1].ly+spacing:top+8);});
  if(sorted.length&&sorted.at(-1).ly>h-bottom-7){sorted.at(-1).ly=h-bottom-7;for(let i=sorted.length-2;i>=0;i--)sorted[i].ly=Math.min(sorted[i].ly,sorted[i+1].ly-spacing);}
  c.font='10px system-ui';c.textAlign='left';
  for(const l of sorted){const col=palette[l.kind]||palette.current,title=w<500?({buy:'COMPRA',sell:l.label==='Alvo após compra'?'ALVO COND.':'VENDA',entry:'ENTRADA',reserve:'RESERVA',current:roi?'ZERO':eq?'CAPITAL':'ATUAL',range:l.label.startsWith('Mín')?'MÍN.':'MÁX.'})[l.kind]:l.label;
   c.strokeStyle=col;c.lineWidth=1;c.beginPath();c.moveTo(left+gw,l.yy);c.lineTo(left+gw+4,l.ly);c.stroke();c.fillStyle=panel;c.fillRect(left+gw+4,l.ly-10,right-6,20);c.strokeRect(left+gw+4,l.ly-10,right-8,20);c.fillStyle=col;c.fillText(title,left+gw+7,l.ly-1);c.fillText(fmt(l.price),left+gw+7,l.ly+8);}
  chartLayout={pts,x,y,left,gw,marks,eq,roi};$('chartNote').textContent=roi?'Retorno acumulado (%) · linha de equilíbrio em 0%. Toque para ver o resultado em reais.':eq?'Patrimônio estimado em USDT · linha de capital inicial.':(m.eventsInView.length+' execução(ões) registrada(s) neste intervalo. Linhas representam ordens / alvos, não previsão de preço ou horário. '+(s?.config?.mode==='real'?'Parciais ainda não conciliadas não são marcadas.':'Execuções virtuais quando em simulação.'));
 }
 $('marketChart').addEventListener('pointermove',e=>{
  const a=chartLayout,tip=$('chartTooltip');if(!a){tip.hidden=true;return;}const rect=$('marketChart').getBoundingClientRect(),xx=e.clientX-rect.left,yy=e.clientY-rect.top;
  const marker=a.marks.find(p=>Math.hypot(a.x(p.time)-xx,a.y(p.price)-yy)<13);
  if(marker){tip.textContent=date(marker.time)+' · '+(marker.side==='BUY'?'Compra':'Venda')+' · '+price(marker.price)+' USDT'+(marker.profit!=null?' · Resultado '+cash(marker.profit,currentSession()):'');tip.hidden=false;return;}
  if(xx<a.left||xx>a.left+a.gw){tip.hidden=true;return;}
  const b=a.pts.reduce((best,p)=>Math.abs(a.x(p.time)-xx)<Math.abs(a.x(best.time)-xx)?p:best,a.pts[0]);
  tip.textContent=date(b.time)+' · '+(a.roi?pct(b.close)+' · '+cash(b.close*currentSession().config.capital/100,currentSession()):a.eq?usdt(b.close)+' · '+cash(b.close-currentSession().config.capital,currentSession()):b.open!=null?'A '+price(b.open)+' / M '+price(b.high)+' / m '+price(b.low)+' / F '+price(b.close):price(b.close)+' USDT');tip.hidden=false;
 });$('marketChart').addEventListener('pointerleave',()=>{$('chartTooltip').hidden=true;});
 function chart(){marketChart();}
 const statuses={RUNNING:'Em execução',STOPPING:'Cancelando e conciliando',REVIEW:'Requer conferência na Binance',STOPPED:'Encerrado',STOP_LOSS:'Limite de perda acionado',DAILY_TARGET:'Objetivo diário atingido',TAKE_PROFIT:'Meta atingida',BACKTEST_END:'Fim do histórico',ACCESS_EXPIRED:'Acesso encerrado'};
 const signalLabels={normal:'Normal',caution:'Cautela',defense:'Defesa ativa',cooldown:'Aguardando recuperação',unavailable:'Dados indisponíveis'};
 const signalTone=l=>l==='normal'?'good':['caution','cooldown'].includes(l)?'caution':l==='defense'?'bad':'neutral';
 function pill(id,level,fallback){const a=$(id);a.textContent=signalLabels[level]||fallback;a.className='pill '+signalTone(level);}
 function stateMetrics(s){
  const pnl=metric('Lucro / prejuízo total',cash(s.pnl,s),pct(s.roi)+' · '+usdt(s.pnl),tone(s.pnl));if(s.pnl<0)pnl.classList.add('loss');
  const split=s.realizedBreakdown;
  return [pnl,metric('Patrimônio estimado',cash(s.equity,s),usdt(s.equity)),
  metric('Ganhos realizados',split?cash(split.gain,s):'—',split?usdt(split.gain):'Histórico anterior','positive'),
  metric('Perdas realizadas',split?cash(split.loss,s):'—',split?usdt(split.loss):'Histórico anterior','negative'),
  metric('Resultado realizado',cash(s.realized,s),usdt(s.realized),tone(s.realized)),
  metric('Hoje',pct(s.lab?.dayReturn),cash((s.lab?.dayReturn||0)*(s.lab?.dayStart||0)/100,s),tone(s.lab?.dayReturn)),
  metric('Queda máxima',n(s.drawdown)+'%','Desde o início'),
  metric('Compras / vendas',String(s.buys)+' / '+String(s.sells),'Ciclos: '+s.completedGridCycles),
  metric('Taxas registradas',cash(s.fees,s),usdt(s.fees)+(s.otherFeeValue?' + taxas em outros ativos':'')),
  metric('Reserva',s.lab?.released?'Liberada':'Protegida',cash(s.config.lab.reserve,s))];
 }
 function overview(){for(const m of ['paper','real']){const total=GridPortfolio.totals(data?.[m]||[]),node=$(m+'Overview');node.classList.toggle('active',mode===m);node.disabled=action;node.setAttribute('aria-pressed',String(mode===m));const v=node.querySelector('strong');v.textContent=total.count?cash(total.pnl):'—';v.className=tone(total.pnl);node.querySelector('small').textContent=total.count?pct(total.roi)+' · '+cash(total.capital)+' alocado · '+total.count+' ativo(s) · Realizado '+cash(total.realized):'Nenhuma sessão ativa';}}
 function defense(s){
  const enabled=s?.config?.lab?.settings?.adaptive,def=s?.lab?.defense;pill('defenseStatus',def?.level,enabled?'Aguardando análise':s?'Modo manual':'Sem sessão');
  $('defenseReason').textContent=def?def.reason+(def.buyPaused?' · Compras pausadas':' · Compras conforme sinais'):enabled?'Monitoramento ainda não iniciado.':s?'Esta sessão não usa defesa adaptativa.':'Ative a defesa ao criar o robô.';
  const log=$('actionLog');log.replaceChildren();const names={SIGNAL:'Mudança de mercado',PAUSE_BUY:'Cancelar compra pendente',RANGE_ENABLED:'Faixa dinâmica ativada',RANGE_UPDATED:'Faixa dinâmica atualizada',RANGE_CANCEL_BUY:'Reposicionar compra pendente',REPRICE_SELL:'Solicitação de ajuste de venda',CANCEL_CONFIRMED:'Estado confirmado',SELL_SENDING:'Envio de nova venda',SELL_ADJUSTED:'Venda ajustada'};
  for(const a of [...(s?.lab?.actions||[])].reverse().slice(0,8)){const line=el('div','','action-row'),body=el('div');body.append(el('b',(names[a.kind]||a.kind)+(a.slot!=null?' · Grid #'+(a.slot+1):'')));if(a.from||a.to)body.append(el('span',(a.from?price(a.from):'—')+' → '+(a.to?price(a.to):'—')+' USDT'));if(a.reason||a.status)body.append(el('span',[a.reason,a.status].filter(Boolean).join(' · ')));line.append(body,el('small',date(a.time)));log.append(line);}
 }
 function renderRotation(s){
 const r=s?.rotation;$('rotationPanel').hidden=!r;if(!r)return;
 const states={monitoring:'Monitorando',unavailable:'Dados indisponíveis',no_candidate:'Sem substituta',confirming:'Confirmando troca',cooldown:'Intervalo / limite diário',waiting_profit:'Aguardando saída sem perda',candidate_blocked:'Substituta indisponível',risk_limit:'Limite de risco',ready:'Verificando saída'};
 $('rotationStatus').textContent=states[r.status]||r.status;$('rotationStatus').className='pill '+(r.status==='monitoring'?'good':'caution');
 $('rotationMetrics').replaceChildren(metric('Moeda atual',label(s.config.symbol),r.cap?'Cap. US$ '+n(r.cap/1e9)+' bi':'Cap. não confirmada'),metric('Possível substituta',r.candidate?label(r.candidate):'—',r.candidateCap?'Cap. US$ '+n(r.candidateCap/1e9)+' bi':'Aguardando triagem'),metric('Trocas hoje',r.daily+' / 3',r.total+' no total'),metric('Confirmações',r.bad+' / 3',r.pauseBuys?'Compras pausadas':'Compras conforme filtros'));
 $('rotationReason').textContent=r.reason+(r.status==='waiting_profit'?' · Resultado estimado na troca: '+cash(r.exitPnl,s)+' · estoque: '+cash(r.inventoryPnl,s):'')+' · Verificação: '+date(r.lastCheckedAt);
 $('rotationHistory').replaceChildren(...[...r.history].reverse().map(h=>{const tr=el('tr');tr.append(el('td',date(h.at)),el('td',label(h.from)+' → '+label(h.to)),el('td',cash(h.pnl,s),tone(h.pnl)),el('td',cash(h.capital,s)));return tr;}));
}
 function render(){
 if(!data)return;overview();const rows=data[mode]||[],picker=$('sessionPicker'),old=selected;
 selected=previewOnly?null:rows.some(s=>s.id===old)?old:rows.find(GridPortfolio.active)?.id||rows[0]?.id||null;
 const choices=rows.map(s=>[s.id,label(s.config.symbol)+' · '+(s.accountName?s.accountName+' · ':'')+(statuses[s.status]||s.status)+' · '+date(s.startedAt)]),signature=JSON.stringify([mode,choices]);if(signature!==sessionSignature){picker.replaceChildren(new Option('Selecionar sessão…',''),...choices.map(([id,title])=>new Option(title,id)));sessionSignature=signature;}picker.hidden=!rows.length;picker.value=selected||'';const s=rows.find(s=>s.id===selected);
 if(s&&s.config.symbol!==marketSymbol){filterPairs(s.config.symbol);setMarketSymbol(s.config.symbol);}
 GridPortfolio.render($('labPortfolio'),rows,{selected,fx,modeFilter:mode,onSelect:selectLab,disabled:action});
 const count=rows.filter(GridPortfolio.active).length;$('resetPaper').hidden=mode!=='paper'||!rows.length;$('resetPaper').disabled=action;$('labActiveCount').textContent=count+' de 5 ativos · '+(mode==='paper'?'Simulação':'Real · limite compartilhado com Grid Spot');$('newLab').disabled=action||count>=5||(mode==='real'&&!data.realAllowed);$('sessionTitle').textContent=(mode==='real'?'Resultado real':'Resultado da simulação')+(s?' · '+label(s.config.symbol):'');$('start').disabled=action||count>=5||(mode==='real'&&!data.realAllowed);$('start').title=count>=5?'Limite de cinco sessões ativas atingido.':'';$('sessionMetrics').replaceChildren();$('sessionSecondaryMetrics').replaceChildren();$('orders').replaceChildren();$('events').replaceChildren();$('stopSession').hidden=!s||!['RUNNING','STOPPING','REVIEW'].includes(s.status);$('stopSession').disabled=action||s?.status==='STOPPING';

 $('applyRange').hidden=mode!=='paper'||s?.status!=='RUNNING';$('applyRange').disabled=action;
 $('rangeConfigStatus').textContent=s?.status==='RUNNING'?(s.config.lab.settings.dynamicRange?'Sessão em '+s.config.lab.settings.rangeInterval+' · período do gráfico é independente.':'Sessão existente usa faixa fixa. '+(mode==='paper'?'Aplique a faixa dinâmica acima.':'Não altera sessão real ativa.')):'';
 renderRotation(s);defense(s);$('sessionExtras').hidden=!s;$('pepeReport').hidden=!s;
 chartButtons().forEach(b=>b.disabled=b.dataset.chart!=='market'&&!s);if(!s&&chartView!=='market')changeChart('market');
 if(!s){$('sessionStatus').textContent=previewOnly?'Prévia do par · configure ou selecione um robô.':'Nenhuma sessão iniciada.';$('sessionDetails').textContent='';$('sessionChart').hidden=true;$('ordersNote').textContent='Aguardando sessão.';marketChart();return;}
 $('sessionStatus').textContent=(statuses[s.status]||s.status)+' · '+(mode==='real'?(s.accountName||'Binance'):'Mercado ao vivo virtual')+' · '+date(s.lastTime);
 const metrics=stateMetrics(s);$('sessionMetrics').append(...[0,1,4,5].map(i=>metrics[i]));$('sessionSecondaryMetrics').append(...[2,3,6,7,8,9].map(i=>metrics[i]));chart(s);
 const confirmed=s.lab?.released?'Liberada em '+date(s.lab.releasedAt):'Aguardando '+asset(s.config.symbol)+' ≤ '+price(s.lab?.trigger)+' USDT';$('sessionDetails').textContent=confirmed+'\nStop loss: '+(s.config.stop>0?pct(-s.config.stop):'Desativado')+'\nFiltro: '+(s.lab?.buyBlocked||'Novas compras elegíveis conforme preços')+(mode==='paper'&&s.rotation?'\nRotação virtual: métricas acumuladas, ordens e execuções do par atual. Não habilita operação real.':mode==='paper'?'\nTeste observado: '+n((s.observedMs||0)/60000,1)+' de 30 min mínimos; '+s.observations+' observações. Exige ao menos uma compra simulada.':'\n'+(s.note||'Execuções conciliadas. Ganhos/perdas realizados não incluem taxas cobradas em outros ativos; patrimônio considera taxas avaliadas.'));
 $('ordersNote').textContent=mode==='real'?'Últimos registros da Binance. Resultado por nível estimado, sem parciais a conciliar, taxas externas ou saída global.':'Ordens virtuais; resultado por nível estimado após taxa de saída, sem fila real.';
 for(const x of [...s.slots].reverse()){const tr=el('tr');const orderNames={NEW:'Aberta na Binance',PARTIALLY_FILLED:'Parcial',SENDING:'Aguardando confirmação',SIMULATED_OPEN:'Virtual aberta',FILLED:'Executada',CANCELED:'Cancelada'};let state=x.order?((orderNames[x.order.status]||x.order.status)+' · '+(x.order.side==='BUY'?'Compra':'Venda')):x.tranche==='reserve'&&!s.lab.released?'Reserva bloqueada':x.phase==='WAIT_SELL'?'Venda prevista':'Compra prevista';
 const sell=el('td',price(x.sellPrice),Number(x.sellPrice)<Number(x.originalSellPrice||x.high)?'positive':'');if(Number(x.sellPrice)<Number(x.originalSellPrice||x.high))sell.append(el('small','Original: '+price(x.originalSellPrice||x.high)));
 const status=el('td',state,x.order?.side==='BUY'?'positive':x.order?.side==='SELL'?'negative':'');if(x.order?.cancelIntent)status.append(el('small','Cancelamento solicitado'));if(x.order?.id)status.append(el('small','#'+x.order.id));if(x.lastOrder)status.append(el('small','Anterior: '+(orderNames[x.lastOrder.status]||x.lastOrder.status)));
 const r=GridReport.levelResult(s,x),result=el('td',r?cash(r.value,s):'—',r?tone(r.value):'');if(r)result.append(el('small',pct(r.roi)+(x.order?.status==='PARTIALLY_FILLED'?' · parcial pendente':' · estimado')));
 const qty=el('td',x.order?n(x.order.quantity,4)+' '+asset(s.config.symbol):'—');if(x.order?.filled!=null)qty.append(el('small','Exec.: '+n(x.order.filled,4)));
 tr.append(el('td','#'+(x.index+1)+' · '+(x.tranche==='reserve'?'Reserva':'Inicial')),result,el('td',price(x.buyPrice)),sell,el('td',cash(x.budget,s)),qty,status);$('orders').append(tr);}
 for(const e of [...s.events].reverse().slice(0,60)){const tr=el('tr');for(const [v,c] of [[date(e.time),''],[e.side==='BUY'?'Compra':e.reason==='ADAPTIVE_EXIT'?'Venda · defesa':'Venda',e.side==='BUY'?'positive':''],[price(e.price),''],[n(e.qty,4),''],[e.profit==null?'—':usdt(e.profit)+' · '+cash(e.profit,s),tone(e.profit)]])tr.append(el('td',v,c));$('events').append(tr);}
 }
 $('newLab').onclick=()=>{if(action||$('newLab').disabled)return;selected=null;previewOnly=true;changeChart('market');render();$('configPanel').scrollIntoView({block:'start',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});$('labSymbol').focus({preventScroll:true});};
 $('sessionPicker').onchange=()=>{if($('sessionPicker').value)selectLab($('sessionPicker').value);else{selected=null;previewOnly=true;render();}};
 $('pepeReport').onclick=()=>{const s=currentSession();if(s)GridReport.open(GridReport.build(s,{fx:s.config.lab?.fx||fx,lab:true}));};
 async function refresh(){if(loading)return;loading=true;try{data=await api();$('accessStatus').hidden=true;$('labApp').hidden=false;const account=$('account'),old=account.value;if(!account.options.length||JSON.stringify(Array.from(account.options).map(o=>o.value))!==JSON.stringify(data.accounts.map(a=>String(a.id)))){account.replaceChildren(...data.accounts.map(a=>new Option(a.name,String(a.id))));if(data.accounts.some(a=>String(a.id)===old))account.value=old;}render();}catch(e){if(!data){$('accessStatus').textContent=e.message;$('labApp').hidden=true;}else $('actionStatus').textContent=e.message;}finally{loading=false;}}
 async function analysis(){const seq=++analysisRequest,k=marketSymbol;try{const d=await api('/analysis?symbol='+encodeURIComponent(k));if(seq!==analysisRequest||d.symbol!==marketSymbol)return;fx=d.fx;$('fxRate').textContent=fx>0?'1 USDT = R$ '+n(fx,4)+' · Binance · '+new Date(d.asOf).toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo'}):'Câmbio USDT/BRL indisponível';study=d.analysis;marketQuote={price:Number(d.price),time:Number(d.asOf)||Date.now()};$('price').textContent=price(d.price)+' USDT';$('priceBrl').textContent=(fx>0?'R$ '+n(d.price*fx,10):'Sem câmbio')+' · '+pct(Number(d.change));const a=d.analysis,m=a.market;pill('marketSignal',m?.level,'Indisponível');$('radarMetrics').replaceChildren(metric(asset(k)+' · 1 minuto',pct(m?.pepe?.one),pct(m?.pepe?.three)+' em 3 min',tone(m?.pepe?.one)),metric('BTC · 1 minuto',pct(m?.btc?.one),pct(m?.btc?.three)+' em 3 min',tone(m?.btc?.one)),metric('Mercado em baixa',m?.breadth==null?'—':m.breadth+' / 3','ETH · SOL · BNB',m?.breadth>=2?'negative':''),metric('Volatilidade',n(a.atr)+'%',m?.reason||'ATR 5 min'));$('studyMetrics').replaceChildren(metric('Tendência',({bullish:'Alta',bearish:'Baixa',neutral:'Lateral'})[a.trend],'EMA 9 / 21'),metric('RSI (14)',n(a.rsi),'Força recente'),metric('ATR (14)',pct(a.atr),'Volatilidade'),metric('Suporte',price(a.support),'USDT · 4 h'),metric('Resistência',price(a.resistance),'USDT · 4 h'),metric('Volume relativo',a.volumeRatio==null?'—':n(a.volumeRatio)+'×','Contra últimos 20 candles'));$('studyStatus').textContent='Último candle fechado: '+date(a.at);capital();filterPairs();overview();render();}catch(e){if(seq!==analysisRequest)return;$('studyStatus').textContent=e.message;marketQuote=null;$('priceBrl').textContent='Última cotação · atualização indisponível';$('fxRate').textContent='Último câmbio · atualização indisponível';marketChart();pill('marketSignal','unavailable','Indisponível');$('radarMetrics').replaceChildren(metric('Mercado','—','Dados indisponíveis'));}}
 async function loadChart(){
  const seq=++chartRequest,k=chartInterval,symbol=marketSymbol;try{const d=await api('/chart?interval='+encodeURIComponent(k)+'&symbol='+encodeURIComponent(symbol));if(seq!==chartRequest||k!==chartInterval||d.symbol!==marketSymbol)return;marketBars=d.bars||[];marketRange=d.range;chartError='';}
  catch(e){if(seq!==chartRequest||k!==chartInterval)return;marketBars=[];marketRange=null;chartError=e.message;}
  marketChart();
 }
 $('refreshAnalysis').onclick=()=>{analysis();loadChart();};
 $('applyRange').onclick=()=>{const s=currentSession();if(mode!=='paper'||s?.status!=='RUNNING')return;const k=$('rangeInterval').value;if(!confirm('Aplicar faixa dinâmica de '+k+' a esta simulação? Os resultados existentes serão preservados, mas o período de qualificação para o real recomeça.'))return;$('dynamicRange').checked=true;perform(()=>api('/'+s.id+'/range',{rangeInterval:k}));};
 $('account').onchange=()=>{liveAccount=null;$('accountInfo').textContent='Consulte a conta selecionada.';$('grant').hidden=true;};
 $('checkAccount').onclick=async()=>{try{const id=$('account').value;if(!id)throw Error('Nenhuma conta própria ativa.');const d=await api('/account?id='+encodeURIComponent(id));if(id!==$('account').value)return;liveAccount={...d,id,at:Date.now()};$('accountInfo').textContent=d.name+' · Livre para novos grids: '+usdt(Number(d.available))+' · '+cash(Number(d.available))+' · Reserva de outros grids: '+usdt(Number(d.reserved||0))+' · '+(d.canTrade?'Spot habilitado':'Sem confirmação de negociação')+' · '+(d.enabled?'Grid autorizado':'Grid não autorizado');$('grant').hidden=!d.canEnableReal;}catch(e){liveAccount=null;$('accountInfo').textContent=e.message;}};
 $('labSplit').onclick=()=>{if(!liveAccount||liveAccount.id!==$('account').value||Date.now()-liveAccount.at>120000||liveAccount.available==null)return $('actionStatus').textContent='Consulte o saldo atualizado antes de dividir.';const c=settings(),rate=c.currency==='BRL'?fx:1,total=Math.floor(Number(liveAccount.available)*rate/Number($('labSplitCount').value)*100)/100;const initial=Math.floor(total*c.initial/(c.initial+c.reserve)*100)/100,reserve=Math.floor((total-initial)*100)/100;if(!(initial>=1&&reserve>=1))return $('actionStatus').textContent='Saldo ou câmbio insuficiente para dividir.';$('initial').value=initial.toFixed(2);$('reserve').value=reserve.toFixed(2);capital();$('actionStatus').textContent='Capital sugerido para um robô, mantendo a proporção da reserva. Revise cada estratégia; nenhuma ordem enviada.';};
 $('grant').onclick=async()=>{if(!confirm('Autorizar negociação Grid real nesta API própria? Nenhuma ordem será enviada agora.'))return;try{await api('/grant',{accountId:$('account').value,confirmation:'LIBERAR GRID REAL'});$('checkAccount').click();}catch(e){$('accountInfo').textContent=e.message;}};
 async function perform(fn){if(action)return;action=true;render();$('actionStatus').textContent='Processando…';try{const response=await fn();if(response?.session){selected=response.session.id;previewOnly=false;} $('actionStatus').textContent='Solicitação registrada.';await refresh();if(mode==='real')$('checkAccount').click();}catch(e){$('actionStatus').textContent=e.message;}finally{action=false;render();}}
 $('settings').onsubmit=e=>{e.preventDefault();if(action||!validForm())return;const c=settings(),m=mode;if(m==='real'){
  if(!data?.realAllowed||!$('account').value)return $('actionStatus').textContent='Selecione uma conta Binance própria autorizada.';
  if(liveAccount?.id===$('account').value&&Date.now()-liveAccount.at<120000&&liveAccount.activeSymbols?.includes(c.symbol))return $('actionStatus').textContent='Já existe um grid real deste par nesta conta. Escolha outro par ou conta.';
  const phrase=prompt('ATENÇÃO: operação com dinheiro real. O motor pode comprar e vender '+label(c.symbol)+' automaticamente, cancelar e substituir ordens próprias se a defesa ou faixa dinâmica estiver ativa, e perder capital. Autorize os limites, a saída automática e o capital de '+c.initial+' + '+c.reserve+' '+c.currency+'. Digite ATIVAR GRID REAL.');
  if(phrase!=='ATIVAR GRID REAL')return;
  perform(()=>api('/real',{...c,accountId:$('account').value,confirmation:phrase}));
 }else perform(()=>api('/paper',c));};
 $('resetPaper').onclick=async()=>{
  if(mode!=='paper'||action||!confirm('Encerrar e arquivar todas as simulações do laboratório para começar com resultados zerados?'))return;
  action=true;render();$('resetStatus').textContent='Reiniciando…';
  try{
   const d=await api('/reset-paper',{confirmation:'ZERAR SIMULACOES'});
   selected=null;previewOnly=true;data.paper=[];changeChart('market');await refresh();render();
   $('resetStatus').textContent=d.archived+' simulação(ões) arquivada(s). Crie um novo robô para iniciar do zero.';
  }catch(e){$('resetStatus').textContent=e.message;}
  finally{action=false;render();}
 };
 $('stopSession').onclick=()=>{if(!selected)return;const m=mode,id=selected;if(!confirm(m==='real'?'Cancelar apenas as ordens de '+label(currentSession()?.config.symbol)+' na conta '+(currentSession()?.accountName||'Binance')+'? A moeda adquirida permanece na carteira.':'Encerrar simulação?'))return;perform(()=>api('/'+id+'/stop',{mode:m,confirmation:m==='real'?'ENCERRAR GRID REAL':'STOP'}));};
 $('backtest').onclick=async()=>{if($('rotation').checked){$('backtestStatus').textContent='Rotação disponível apenas na simulação ao vivo.';return;}if(!validForm())return;$('backtest').disabled=true;$('backtestStatus').textContent='Executando histórico sem dinheiro real…';$('backtestMetrics').replaceChildren();$('backtestComparison').replaceChildren();try{const d=await api('/backtest',{...settings(),hours:Number($('hours').value)});$('backtestStatus').textContent=(statuses[d.state.status]||d.state.status)+' · '+date(d.state.startedAt)+' a '+date(d.state.lastTime)+' · '+d.source;$('backtestMetrics').append(...stateMetrics(d.state));const reportBtn=el('button','Compartilhar / PDF','btn');reportBtn.type='button';reportBtn.onclick=()=>GridReport.open(GridReport.build(d.state,{fx:d.state.config.lab?.fx||d.fx||fx,lab:true,backtest:true}));$('backtestComparison').append(reportBtn);const table=el('table'),head=el('tr');for(const x of ['Objetivo diário','Resultado','ROI','Queda máxima','Ciclos','Encerramento'])head.append(el('th',x));table.append(head);for(const v of d.comparison||[]){const tr=el('tr');for(const x of [pct(v.target),cash(v.pnl,d.state),pct(v.roi),pct(v.drawdown),String(v.cycles),statuses[v.status]||v.status])tr.append(el('td',x));table.append(tr);}$('backtestComparison').append(el('p','Comparação no mesmo histórico (não é previsão de rentabilidade).','muted'),table);}catch(e){$('backtestStatus').textContent=e.message;}finally{$('backtest').disabled=false;}};
 new ResizeObserver(()=>marketChart()).observe($('marketChart'));syncRotationOptions();syncStop();capital();if(!token){$('accessStatus').textContent='Entre no CriptoPro com sua conta administrativa.';return;}refresh().then(()=>{if(data){loadPairs();loadPairAssets();analysis();loadChart();}});setInterval(()=>{if(data&&!document.hidden)loadPairs();},60000);setInterval(()=>{if(data&&!document.hidden)loadPairAssets();},300000);setInterval(()=>{if(data&&!document.hidden)refresh();},15000);setInterval(()=>{if(data&&!document.hidden){analysis();if(chartView==='market')loadChart();}},15000);
})();
