(()=>{
'use strict';
const $=id=>document.getElementById(id),fmt=(v,d=2)=>Number.isFinite(v)?v.toLocaleString('pt-BR',{minimumFractionDigits:d,maximumFractionDigits:d}):'—',
  usd=v=>Number.isFinite(v)?fmt(v)+' USDT':'—',pct=v=>Number.isFinite(v)?fmt(v)+'%':'—',date=t=>t?new Date(t).toLocaleString('pt-BR'):'—';
const API='/api/panel/grid-spot';
const priceFmt=v=>Number.isFinite(v)?fmt(v,Math.abs(v)>=1?2:Math.min(12,Math.max(2,Math.ceil(-Math.log10(Math.abs(v)||1))+3))):'—',priceUsd=v=>Number.isFinite(v)?priceFmt(v)+' USDT':'—';
const baseOf=s=>String(s||'BTCUSDT').slice(0,-4),pairLabel=s=>baseOf(s)+'/USDT';
let pair='BTCUSDT',pairs=[],accounts=[],quoteGeneration=0,catalogReady=false,canEnableReal=false,accountBalance=null,accountGeneration=0,balanceLoading=false,catalogAt=0,catalogLoading=false,catalogError=false,pairSignature='',highlightsSignature='';
let pairAssets=new Map(),assetInfo=null,assetsLoading=false;
let fx=null,quote=null,sessions=[],selected=null,backtest=null,series='market',busy=false,refreshing=false,runMode='live';
let marketInterval='1h',candles=[],candlesAt=null,marketLoading=false,marketError=false,marketGeneration=0,model=null,chartInfo=null;
const labels={RUNNING:'Em execução',STOPPED:'Encerrado manualmente',STOP_LOSS:'Stop loss atingido',TAKE_PROFIT:'Meta atingida',TRAILING_STOP:'Proteção de recuo atingida',ACCESS_EXPIRED:'Acesso encerrado',BACKTEST_END:'Histórico concluído',STOPPING:'Cancelando ordens',REVIEW:'Requer conferência na Binance',INITIAL:'Compra inicial',GRID:'Grid'};
function brl(v){return Number.isFinite(v)&&fx>0?(v*fx).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}):'—';}
function brlPrecise(v,signed=false){
 if(!Number.isFinite(v)||!Number.isFinite(fx)||fx<=0)return '—';
 const amount=v*fx,abs=Math.abs(amount);if(!Number.isFinite(abs))return '—';
 const digits=abs>0&&abs<.01?Math.min(18,Math.max(2,Math.ceil(-Math.log10(abs))+2)):2;
 const sign=amount<0?'−':signed&&amount>0?'+':'';
 if(abs>0&&abs<1e-18)return sign+'< R$ 0,000000000000000001';
 return sign+abs.toLocaleString('pt-BR',{style:'currency',currency:'BRL',minimumFractionDigits:2,maximumFractionDigits:digits});
}
function signedPct(v){
 if(!Number.isFinite(v))return '—';
 const abs=Math.abs(v),sign=v<0?'−':v>0?'+':'';
 if(abs>0&&abs<.005)return sign+'< 0,01%';
 return sign+fmt(abs)+'%';
}
function put(id,t){$(id).textContent=t;}
function money(id,v){put(id,usd(v));if($(id+'Brl'))put(id+'Brl',brl(v));}
function color(id,v){$(id).classList.toggle('sm-green',v>0);$(id).classList.toggle('sm-red',v<0);}
function message(t,error=false){put('gsMessage',t);$('gsMessage').dataset.error=String(error);}
async function fetchJson(url,body){
 const token=localStorage.getItem('token');if(!token){location.replace('/login.html');throw Error('Sessão encerrada.');}
 const r=await fetch(url,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},cache:'no-store',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(25000)});
 if(r.status===401){location.replace('/login.html');throw Error('Sessão expirada.');}
 let j;try{j=await r.json();}catch(_){throw Error('Não foi possível conectar ao Grid Spot.');}
 if(!r.ok||!j.success)throw Error(j.message||'Falha na consulta.');return j;
}
const req=(path,body)=>fetchJson(API+path,body);
function config(){const n=id=>Number($(id).value),fixed=$('gsRangeMode').value==='price',down=n('gsDown'),up=n('gsUp');return {mode:'paper',symbol:pair,rangeMode:$('gsRangeMode').value,rangeLow:n('gsRangeLow'),rangeHigh:n('gsRangeHigh'),capital:n('gsCapital'),down:fixed&&!(down>=.5&&down<=50)?5:down,up:fixed&&!(up>=.5&&up<=100)?5:up,grids:n('gsGrids'),fee:n('gsFee'),stop:n('gsStop'),target:n('gsTarget'),trail:n('gsTrail'),trailStart:n('gsTrailStart'),stopPrice:n('gsStopPrice'),targetPrice:n('gsTargetPrice'),interval:$('gsInterval').value};}
function realBody(){const protect=$('gsProtectReal').checked;return {...config(),mode:'real',accountId:$('gsAccount').value,stop:protect?Number($('gsRealStop').value):0,target:protect?Number($('gsRealTarget').value):0,trail:0,stopPrice:0,targetPrice:0,confirmation:'INICIAR GRID REAL',...(protect?{protectionConfirmation:'AUTORIZAR VENDA AUTOMATICA DO GRID'}:{})};}
function setPressed(selector,predicate){document.querySelectorAll(selector).forEach(b=>b.setAttribute('aria-pressed',String(predicate(b))));}
const active=s=>GridPortfolio.active(s);
const availableBalance=()=>accountBalance?.available??null;
function current(){return backtest?.state||sessions.find(s=>s.id===selected)||null;}
function preview(){
 const c=runMode==='real'?realBody():config(),p=quote?.price;model=GridPreview.estimate(c,p);
 if(runMode==='real'&&model.slots.length)for(const slot of model.slots)slot.side=p>slot.low?'BUY':'WAIT';
 const {lower,upper,perGrid,minYield,maxYield,outside,error,marker}=model;
 const protecting=runMode==='real'&&$('gsProtectReal').checked;
 $('gsRealStop').disabled=$('gsRealTarget').disabled=!protecting;
 put('gsRealProtectionSummary',protecting?'SL '+(c.stop?fmt(c.stop,1)+'%':'off')+' · TP '+(c.target?fmt(c.target,1)+'%':'off'):'Desativada');
 put('gsRealStopValue',protecting&&c.stop?usd(-c.capital*c.stop/100)+' · '+brl(-c.capital*c.stop/100):'Desativado');
 put('gsRealTargetValue',protecting&&c.target?usd(c.capital*c.target/100)+' · '+brl(c.capital*c.target/100):'Desativado');
 put('gsCapitalBrl',brl(c.capital));put('gsPerGrid',perGrid!==null?usd(perGrid*(runMode==='real'?.98:1))+' · '+brl(perGrid*(runMode==='real'?.98:1)):'—');
 put('gsLower',lower!==null?priceUsd(lower)+' · '+brl(lower):'—');put('gsUpper',upper!==null?priceUsd(upper)+' · '+brl(upper):'—');
 put('gsRangeLowBrl',brl(c.rangeLow));put('gsRangeHighBrl',brl(c.rangeHigh));
 put('gsYield',minYield!==null?pct(minYield)+' – '+pct(maxYield):'—');color('gsYield',minYield);
 let warning=error||(!quote&&runMode!=='history'?'Aguardando cotação atual.':outside&&runMode!=='history'?'O preço atual precisa estar dentro da faixa.':'');
 put('gsValidation',warning);$('gsValidation').dataset.error=String(!!(error||outside&&runMode!=='history'));
 put('gsPreviewLower',priceUsd(lower));put('gsPreviewUpper',priceUsd(upper));
 $('gsRangeMarker').hidden=marker===null;$('gsRangeMarker').style.left=(marker??0)+'%';
 put('gsRangeHint',marker===null?'Aguardando faixa e cotação':outside?'Preço fora da faixa':priceFmt(p)+' USDT · preço atual');
 put('gsGridValue',Number.isInteger(c.grids)?c.grids+' grids':'—');$('gsGridSlider').value=Math.max(2,Math.min(runMode==='real'?20:100,Number.isInteger(c.grids)?c.grids:2));
 put('gsAdvancedSummary','SL '+(c.stop?fmt(c.stop,1)+'%':'off')+' · TP '+(c.target?fmt(c.target,1)+'%':'off')+' · Taxa '+fmt(c.fee,2)+'%'+(c.trail?' · Recuo '+fmt(c.trail,1)+'%':'')+(c.stopPrice||c.targetPrice?' · Limites por preço':''));
 setPressed('[data-capital]',b=>Number(b.dataset.capital)===c.capital);
 setPressed('[data-range]',b=>Number(b.dataset.range)===c.down&&c.down===c.up);
 setButtons();filterPairs();renderLevels();draw();
}
function setButtons(){
 const real=runMode==='real',count=sessions.filter(s=>active(s)&&(real?s.config.mode==='real':s.config.mode!=='real')).length,
  limited=count>=5,duplicate=real&&(accountBalance?.activeSymbols?.includes(pair)||sessions.some(s=>active(s)&&s.config.mode==='real'&&String(s.config.accountId)===$('gsAccount').value&&s.config.symbol===pair)),running=limited||duplicate,stale=!quote||Date.now()-quote.time>60000;
 const robot=accountBalance?.robotState,robotsActive=!!(robot?.activeRobotIds?.length||robot?.engineRunning);
 const robotMessage=balanceLoading?'Consultando situação dos robôs...':!robot?'Situação dos robôs ainda não confirmada.':robot.activeRobotIds?.length?'Robô(s) '+robot.activeRobotIds.map(id=>'#'+id).join(', ')+' ligado(s) nesta API.':robot.engineRunning?'Um motor ainda está encerrando. Aguarde alguns segundos.':'Nenhum robô ativo nesta conta.'+(robot.openPositions>0?' '+robot.openPositions+' posições registradas anteriormente serão preservadas.':'');
 put('gsRobotState',robotMessage);$('gsRobotState').dataset.idle=robot&&!balanceLoading?String(!robotsActive):'';$('gsRefreshAccount').disabled=busy||balanceLoading||!$('gsAccount').value;
 const unlocked=accountBalance?.enabled===true,needsActivation=real&&!unlocked&&canEnableReal&&!!$('gsAccount').value;
 const noReal=real&&(!unlocked||robotsActive||balanceLoading||fitCapital()===null||!accountBalance?.canTrade||Number(availableBalance())<Number($('gsCapital').value)||Number($('gsGrids').value)>20);
 $('gsRealAccess').hidden=!needsActivation;
 $('gsEnableReal').disabled=busy||refreshing||balanceLoading||fitCapital()===null||accountBalance?.canTrade!==true||accountBalance?.canEnableReal!==true;
 put('gsRealAccessNote',balanceLoading?'Consultando permissões da API...':!accountBalance?'Não foi possível confirmar o saldo e as permissões da API.':!accountBalance.canTrade?'Habilite a permissão de negociação Spot da API Binance.':'Libere apenas '+accountBalance.name+'. Nenhuma ordem é enviada nesta etapa.');
 $('gsStart').disabled=busy||refreshing||!catalogReady||stale||running||!!model?.error||!!model?.outside||noReal;
 $('gsBacktest').disabled=busy||refreshing||!catalogReady||!!model?.error;
 $('gsGridMinus').disabled=Number($('gsGrids').value)<=2;
 $('gsGridPlus').disabled=Number($('gsGrids').value)>=(real?20:100);
 for(const card of $('gsHighlights').children)if(card.dataset.symbol)card.disabled=busy;
 $('gsAccount').disabled=busy;$('gsPair').disabled=busy||!catalogReady;$('gsPairSearch').disabled=busy;
 const s=current(),actual=s?.config.mode==='real';
 $('gsStopBot').hidden=!!backtest||!(actual?['RUNNING','STOPPING','REVIEW'].includes(s.status):s?.status==='RUNNING');$('gsStopBot').disabled=busy||refreshing||s?.status==='STOPPING';
 put('gsStopBot',actual?'Encerrar / cancelar ordens':'Encerrar');
 put('gsRunHint',real&&balanceLoading?'Consultando saldo e permissões da Binance.':real&&!accountBalance?'Saldo e permissões da conta ainda não confirmados.':real&&!unlocked?(needsActivation?'Libere o modo real na conta selecionada acima.':'Modo real bloqueado pela configuração do servidor.'):real&&!accountBalance?.canTrade?'API sem permissão Spot confirmada.':real&&robotsActive?robotMessage+' Atualize a situação depois de desligar.':real&&fitCapital()===null?'Confirme o saldo livre atualizado.':real&&Number(availableBalance())<Number($('gsCapital').value)?'Saldo disponível para um novo grid insuficiente.':runMode!=='history'&&running?(duplicate?'Já existe um grid real deste par nesta conta. Escolha outra moeda.':'Limite de 5 estratégias simultâneas neste modo.'):runMode!=='history'&&stale?'Uma cotação recente é necessária.':'');
}
function setMode(mode){
 if(busy)return;runMode=mode;const real=mode==='real';setPressed('[data-run-mode]',b=>b.dataset.runMode===mode);
 $('gsStart').hidden=mode==='history';$('gsBacktest').hidden=mode!=='history';$('gsHistorySettings').hidden=mode!=='history';
 $('gsRealInfo').hidden=!real;$('gsAdvanced').hidden=real;$('gsRealProtection').hidden=!real;$('gsRealProtection').open=real;$('gsModeBadge').dataset.real=String(real);
 put('gsModeBadge',real?'● OPERAÇÃO REAL':mode==='history'?'BACKTEST':'● SIMULAÇÃO');put('gsCapitalLabel',real?'Investimento real':'Investimento virtual');
 put('gsCapitalHint',real?'Saldo da conta selecionada':'Somente simulação');put('gsStart',real?'Iniciar grid real':'Iniciar simulação');
 put('gsSafe',real?'Ordens reais na Binance após confirmação.':'✓ Sem uso do saldo real ou da sua chave API.');
 put('gsGridLimits',real?'2–20':'2–100');$('gsGrids').max=real?'20':'100';$('gsGridSlider').max=real?'20':'100';if(real&&Number($('gsGrids').value)>20)$('gsGrids').value='20';
 if(real&&!accountBalance&&!balanceLoading)loadAccountBalance();preview();
}
function setSeries(value){
 if(value!=='market'&&!current())value='market';
 series=value;setPressed('[data-series]',b=>b.dataset.series===series);
 $('gsMarketPeriods').hidden=series!=='market';$('gsPreviewLegend').hidden=series!=='market';$('gsPreviewRange').hidden=series!=='market';
 $('gsChartHover').hidden=true;
 if(series==='market'&&!candles.length&&!marketLoading)loadMarket();
 renderLevels();draw();
}
async function loadMarket(){
 const generation=++marketGeneration,interval=marketInterval,symbol=pair;
 marketLoading=true;marketError=false;draw();
 try{
  const d=await req('/candles?symbol='+encodeURIComponent(symbol)+'&interval='+encodeURIComponent(interval));
  if(generation!==marketGeneration)return;
  const rows=GridPreview.normalizeCandles(d.rows);
  if(!rows.length)throw Error('Histórico de mercado indisponível.');
  candles=rows;candlesAt=Number(d.updatedAt)||Date.now();
 }catch(_){if(generation!==marketGeneration)return;marketError=true;}
 finally{if(generation===marketGeneration){marketLoading=false;draw();}}
}
function canvasState(){
 const canvas=$('gsChart'),rect=canvas.getBoundingClientRect();
 if(!rect.width||!rect.height)return null;
 const dpr=Math.min(window.devicePixelRatio||1,2);canvas.width=Math.round(rect.width*dpr);canvas.height=Math.round(rect.height*dpr);
 const ctx=canvas.getContext('2d');if(!ctx)return null;ctx.scale(dpr,dpr);
 const css=getComputedStyle(canvas),token=(name,fallback)=>css.getPropertyValue(name).trim()||fallback;
 return {canvas,ctx,w:rect.width,h:rect.height,muted:token('--sm-muted','#657488'),border:token('--sm-border','#ddd'),green:token('--sm-green','#087f62'),red:token('--sm-red','#b42948'),accent:token('--sm-accent','#c19624')};
}
function axes(g,min,max,dates,formatter){
 const {ctx,w,h,muted,border}=g,l=9,r=w<420?74:91,t=25,b=27,ww=Math.max(1,w-l-r),hh=Math.max(1,h-t-b);
 const pad=(max-min)*.07||Math.abs(max)*.01||1;min-=pad;max+=pad;
 const y=v=>t+(max-v)/(max-min)*hh,x=i=>l+(i+.5)*ww/dates.length;
 ctx.font='11px Arial';ctx.lineWidth=1;ctx.textAlign='left';
 for(let i=0;i<=4;i++){const v=min+(max-min)*i/4,yy=y(v);ctx.strokeStyle=border;ctx.setLineDash([]);ctx.beginPath();ctx.moveTo(l,yy);ctx.lineTo(w-r,yy);ctx.stroke();ctx.fillStyle=muted;ctx.fillText(formatter(v),w-r+5,yy+3);}
 ctx.textAlign='center';ctx.fillStyle=muted;
 const n=dates.length,parts=w<470?3:5;for(let i=0;i<parts;i++){const idx=Math.min(n-1,Math.floor((n-1)*i/(parts-1)));ctx.fillText(new Date(dates[idx]).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}),Math.max(47,Math.min(w-r-43,x(idx))),h-8);}
 return {l,r,t,b,ww,hh,x,y,n};
}
function line(g,a,value,color,dash=[4,5],alpha=1){
 const {ctx,w}=g;ctx.strokeStyle=color;ctx.globalAlpha=alpha;ctx.lineWidth=1;ctx.setLineDash(dash);ctx.beginPath();ctx.moveTo(a.l,a.y(value));ctx.lineTo(w-a.r,a.y(value));ctx.stroke();ctx.setLineDash([]);ctx.globalAlpha=1;
}
function draw(){
 const g=canvasState();if(!g)return;chartInfo=null;const {ctx,w,h,green,red,accent,muted}=g;
 const empty=$('gsChartEmpty');empty.hidden=true;
 if(series==='market'){
  if(!candles.length){empty.hidden=false;empty.textContent=marketLoading?'Carregando candles da Binance...':'Candles indisponíveis. Tente outro intervalo ou aguarde.';put('gsChartNote','Prévia da configuração · preços reais da Binance.');return;}
  const range=model?.slots.length?[model.lower,model.upper]:[],values=candles.flatMap(b=>[b.low,b.high]).concat(range),a=axes(g,Math.min(...values),Math.max(...values),candles.map(c=>c.time),priceFmt);
  if(range.length){
   ctx.fillStyle=accent;ctx.globalAlpha=.055;ctx.fillRect(a.l,a.y(model.upper),a.ww,a.y(model.lower)-a.y(model.upper));ctx.globalAlpha=1;
   const stride=Math.max(1,Math.ceil(model.slots.length/14));model.slots.forEach((s,i)=>{if(i>0&&i%stride===0)line(g,a,s.low,accent,[3,5],.28);});
   line(g,a,model.lower,green,[5,4],.9);line(g,a,model.upper,red,[5,4],.9);
  }
  const width=Math.max(1,Math.min(9,a.ww/candles.length*.65));
  candles.forEach((bar,i)=>{const col=bar.close>=bar.open?green:red,xx=a.x(i);ctx.strokeStyle=col;ctx.fillStyle=col;ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(xx,a.y(bar.high));ctx.lineTo(xx,a.y(bar.low));ctx.stroke();ctx.fillRect(xx-width/2,Math.min(a.y(bar.open),a.y(bar.close)),width,Math.max(1,Math.abs(a.y(bar.open)-a.y(bar.close))));});
  chartInfo={...a,rows:candles,kind:'market'};
  const stamp=candlesAt?' · '+new Date(candlesAt).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}):'';
  put('gsChartNote',(marketError?'Último histórico disponível':('Binance · '+marketInterval+' · prévia da faixa'))+stamp);
  return;
 }
 const s=current(),points=s?.points||[];
 if(!points.length){empty.hidden=false;empty.textContent='Nenhum histórico da simulação.';put('gsChartNote','Sem histórico ainda.');return;}
 const values=points.map(p=>series==='price'?p.price:series==='pnl'?p.equity-s.config.capital:(p.equity/s.config.capital-1)*100);
 const extras=series==='price'?[s.lower,s.upper]:[0],a=axes(g,Math.min(...values,...extras),Math.max(...values,...extras),points.map(p=>p.time),v=>series==='roi'?pct(v):series==='price'?priceFmt(v):fmt(v));
 if(series==='price'){line(g,a,s.lower,green,[5,4],.8);line(g,a,s.upper,red,[5,4],.8);if(s.status==='RUNNING'){const stride=Math.max(1,Math.ceil(s.slots.length/14));s.slots.forEach((slot,i)=>{if(i%stride===0)line(g,a,slot.qty?slot.high:slot.low,slot.qty?red:green,[4,5],.4);});}}
 else line(g,a,0,muted,[4,4],.5);
 const col=series==='price'?accent:values.at(-1)>=0?green:red;
 ctx.strokeStyle=col;ctx.lineWidth=2;ctx.beginPath();values.forEach((v,i)=>i?ctx.lineTo(a.x(i),a.y(v)):ctx.moveTo(a.x(i),a.y(v)));ctx.stroke();
 ctx.fillStyle=col;ctx.beginPath();ctx.arc(a.x(values.length-1),a.y(values.at(-1)),3.5,0,Math.PI*2);ctx.fill();
 chartInfo={...a,rows:points,values,kind:series};
 put('gsChartNote',pairLabel(s.config.symbol)+' · '+(series==='price'?'Amostras da sessão e limites da grade.':s.config.mode==='real'?'Patrimônio estimado; consulte a nota da sessão para detalhes das taxas e parciais.':'Patrimônio líquido estimado · sem ordens reais.'));
}
function renderLevels(){
 const s=series==='market'?null:current(),actual=s?.config.mode==='real',slots=s?[...s.slots].map(slot=>({...slot,side:actual?(slot.order?.side||(slot.qty?'SELL':'WAIT')):slot.qty?'SELL':'BUY'})):model?.slots||[];
 const levels=$('gsLevels');levels.replaceChildren();put('gsLevelCount',slots.length?slots.length+' grids':'—');
 if(!slots.length){const p=document.createElement('p');p.className='sm-muted';p.textContent='Defina a faixa e aguarde a cotação para ver os níveis.';levels.append(p);put('gsGridNote','Prévia da configuração atual.');return;}
 for(const slot of [...slots].reverse()){
  const div=document.createElement('div'),title=document.createElement('b'),sub=document.createElement('span');div.className='gs-level';
  const active=!s||s.status==='RUNNING';div.dataset.side=active?slot.side||'':'';
  title.textContent=priceUsd(actual&&slot.order?Number(slot.order.price):active&&slot.side==='SELL'?slot.high:slot.low);
  sub.textContent=actual?(slot.order?slot.order.side+' · '+slot.order.status+' · '+(slot.order.id||slot.order.clientId)+(slot.order.filled?' · executado '+slot.order.filled:''):slot.lastOrder?slot.lastOrder.side+' · '+slot.lastOrder.status:'Aguardando nível') : !s&&runMode==='real'?(slot.side==='BUY'?'Prévia · Compra limite':'Aguardando preço acima do nível'):active&&slot.side?(s?'':'Prévia · ')+(slot.side==='SELL'?'Venda virtual':'Compra virtual'):'Intervalo '+priceFmt(slot.low)+' – '+priceFmt(slot.high);
  div.append(title,sub);levels.append(div);
 }
 put('gsGridNote',actual?'Ordens vinculadas à estratégia · estado informado pela corretora.':!s?'Prévia da configuração atual · níveis não executados.':s.status!=='RUNNING'?'Sessão encerrada; níveis inativos.':s.price<s.lower||s.price>s.upper?'Preço fora da faixa; as grades continuam fixas.':'Ordens virtuais aguardando cruzamento de preço.');
}
// Preserve exchange tick/lot precision for known order strings, rather than
// rendering every price above 1 USDT with two decimals.
function decimalDisplay(value){
 if(value===null||value===undefined||value===''||!Number.isFinite(Number(value)))return '—';
 const exact=String(value);
 if(/^\d+(?:\.\d+)?$/.test(exact)){
  const [whole,frac='']=exact.split('.');const f=frac.replace(/0+$/,'');
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g,'.')+(f?','+f:'');
 }
 return Number(value).toLocaleString('pt-BR',{maximumFractionDigits:18});
}
function renderRealOrders(s){
 const actual=s?.config.mode==='real';$('gsRealOrders').hidden=!actual;
 const body=$('gsOrderRows');body.replaceChildren();
 if(!actual)return;
 const rows=GridPreview.realOrderRows(s),asset=baseOf(s.config.symbol),open=rows.filter(r=>r.kind==='open'||r.kind==='partial').length;
 put('gsOrderLevels',rows.length+' grids');put('gsOrdersPlanned',String(rows.filter(r=>r.kind==='planned').length));
 put('gsOrdersOpen',String(open));put('gsOrdersPartial',String(rows.filter(r=>r.kind==='partial').length));
 put('gsOrdersExecuted',String(s.tradeCount||0));
 put('gsOrdersNote',(s.status==='REVIEW'?'Últimos estados registrados; estratégia em revisão, não há novos envios. ':s.status==='STOPPING'?(s.exitReason?'Proteção em andamento; cancelamento e saída do saldo do grid. ':'Cancelamento em andamento; nenhuma nova ordem planejada. '):s.status==='RUNNING'?'Acompanhe a confirmação de cada ordem. ':'Histórico dos níveis; estratégia inativa. ')+'Parciais fazem parte das ordens abertas. Última amostra: '+date(s.lastTime)+'.');
 const line=(cell,tag,value,cls)=>{const el=document.createElement(tag);el.textContent=value;if(cls)el.className=cls;cell.append(el);return el;};
 const sideName=side=>side==='SELL'?'Venda':'Compra';
 const priceCell=(tr,v,side)=>{const td=tr.insertCell();td.dataset.side=side;line(td,'strong',decimalDisplay(v)+' USDT');line(td,'small',brlPrecise(v===null||v===undefined||v===''?NaN:Number(v)));};
 if(!rows.length){const td=body.insertRow().insertCell();td.colSpan=8;td.textContent='Nenhum nível registrado.';return;}
 for(const r of rows){
  const tr=body.insertRow();tr.insertCell().textContent='#'+(r.index+1);
  const result=tr.insertCell(),p=r.result;
  result.className='gs-level-result';
  if(p?.value!==null&&Number.isFinite(p?.value)){
   const trend=p.value>0?'sm-green':p.value<0?'sm-red':'';
   line(result,'strong',brlPrecise(p.value,true),trend);
   line(result,'strong',signedPct(p.roi),trend);
   line(result,'small',p.state==='open'?'Acumulado · estimado':'Acumulado · sem posição');
   if(Number.isFinite(p.openValue)){
    const op=line(result,'small','Em aberto: '+brlPrecise(p.openValue,true)+' ('+signedPct(p.openRoi)+')','gs-open-result');
    op.dataset.trend=p.openValue>0?'positive':p.openValue<0?'negative':'neutral';
   }
  }else{
   line(result,'strong','—');line(result,'small',p?.state==='waiting'?'Sem execução conciliada':p?.state==='pending'?'Aguardando conciliação':p?.state==='global-exit'?'Saída global · veja o resultado total':'Resultado indisponível');
  }
  if(p?.pending)line(result,'small',p.partial?'Parcial / execução a conciliar':'Envio ainda não confirmado','gs-result-warning');
  priceCell(tr,r.buyPrice,'BUY');priceCell(tr,r.sellPrice,'SELL');
  const status=tr.insertCell();status.dataset.side=r.side;
  line(status,'strong',sideName(r.side)+' · '+decimalDisplay(r.limit)+' USDT');
  const badge=line(status,'span',r.status,'gs-order-status');badge.dataset.kind=r.kind;
  if(r.orderId)line(status,'small','Binance #'+r.orderId);else if(r.clientId)line(status,'small','ID local '+r.clientId);
  const amount=tr.insertCell();
  if(r.quantity!==null){line(amount,'strong',(r.estimated?'≈ ':'')+(r.estimated?Number(r.quantity).toLocaleString('pt-BR',{maximumFractionDigits:10}):decimalDisplay(r.quantity))+' '+asset);line(amount,'small',(r.estimated?'Estimado: ':'')+priceUsd(r.amount));line(amount,'small',brl(r.amount));}
  else line(amount,'strong','—');
  const executed=tr.insertCell();line(executed,'strong',r.filled===null?'—':decimalDisplay(r.filled)+' '+asset);
  if(r.filled===null&&r.kind==='pending')line(executed,'small','Não confirmada');
  else if(r.filled===null&&r.kind==='planned')line(executed,'small','Não enviada');
  const previous=tr.insertCell();
  if(r.previous){
   line(previous,'strong',sideName(r.previous.side));const b=line(previous,'span',r.previous.status,'gs-order-status');b.dataset.kind=r.previous.kind;
   if(r.previous.filled!==null)line(previous,'small','Executado: '+decimalDisplay(r.previous.filled)+' '+asset);if(r.previous.id)line(previous,'small','Binance #'+r.previous.id);
  }else line(previous,'small','Nenhuma ainda');
 }
}
function render(){
 GridPortfolio.render($('gsPortfolio'),sessions,{selected,fx,onSelect:selectSession,disabled:busy});
 const s=current(),actual=s?.config.mode==='real';$('gsReturn').hidden=!backtest;$('gsSessions').disabled=!!backtest;
 $('gsSessionEmpty').hidden=!!s;$('gsSessionStats').hidden=!s;$('gsReport').hidden=!s;
 document.querySelectorAll('[data-series]').forEach(b=>{b.disabled=b.dataset.series!=='market'&&!s;});
 if(series!=='market'&&!s)setSeries('market');
 put('gsResultTitle',backtest?'Backtest · '+pairLabel(s?.config.symbol):s?(actual?'Real · ':'Simulação · ')+pairLabel(s.config.symbol)+' · '+(labels[s.status]||s.status):'Minhas estratégias');
 put('gsSessionNote',actual?'Conta: '+s.accountName+(s.exit?.order?' · Saída #'+(s.exit.order.id||s.exit.order.clientId)+' '+s.exit.order.status:'')+' · '+(s.note||((s.config.stop||s.config.target)?'Proteção global ativa: SL '+s.config.stop+'% · TP '+s.config.target+'%. Patrimônio estimado com taxas e parciais confirmadas.':'Acompanhamento das execuções confirmadas. Compras parciais ainda não conciliadas no patrimônio. Taxas em outros ativos não deduzidas do P/L.')):'');
 put('gsEquityLabel',actual?'Patrimônio estimado do grid':'Patrimônio virtual líquido');put('gsCashLabel',actual?'Capital contábil USDT (inclui ordens)':'Saldo virtual USDT');put('gsBaseLabel',actual?'Moeda adquirida pelo grid':'Saldo virtual da moeda');put('gsFeesLabel',actual?'Taxas estimadas em USDT':'Taxas simuladas');put('gsHoldLabel',actual?'Comparação indisponível':'Comparação: manter moeda');
 put('gsPeriod',backtest?date(backtest.from)+' a '+date(backtest.to)+' · '+backtest.observations+' candles fechados disponíveis':s?'Início: '+date(s.startedAt)+' · Última amostra: '+date(s.lastTime):'Acompanhe seus resultados aqui.');
 for(const [id,key] of [['gsEquity','equity'],['gsPnl','pnl'],['gsRealized','realized'],['gsGridProfit','gridProfit'],['gsFees','fees'],['gsCash','cash'],['gsHold','buyHold']]){money(id,s?.[key]);if(['pnl','realized','gridProfit','buyHold'].includes(key))color(id,s?.[key]);}
 put('gsRoi',pct(s?.roi));color('gsRoi',s?.roi);put('gsMdd',pct(s?.drawdown));put('gsTrades',s?s.buys+' / '+s.sells:'—');
 put('gsBase',s?fmt(s.base,8)+' '+baseOf(s.config.symbol):'—');put('gsRange',s?priceFmt(s.lower)+' – '+priceUsd(s.upper):'—');
 renderRealOrders(s);
 const tbody=$('gsEvents');tbody.replaceChildren();put('gsEventCount',(s?.tradeCount||0)+' operações');put('gsEventNote',actual?'Execuções conciliadas da Binance, com taxas e quantidade efetivamente negociada (até as últimas 150 operações).':'Operações da simulação / do backtest.');
 if(!s?.events.length){const tr=tbody.insertRow(),td=tr.insertCell();td.colSpan=8;td.textContent=actual?'Nenhuma execução conciliada ainda. Confira as ordens abertas acima.':'Nenhuma operação registrada.';}
 else for(const e of [...s.events].reverse()){const tr=tbody.insertRow(),price=Number(e.price),amount=price*Number(e.qty);
  [date(e.time),e.side==='BUY'?'Compra':'Venda',(labels[e.reason]||e.reason)+(e.orderId?' · #'+e.orderId:''),(Number.isFinite(price)?decimalDisplay(Number(price.toPrecision(12)))+' USDT':'—')+'\n'+brl(price),decimalDisplay(e.qty)+' '+baseOf(s.config.symbol),usd(amount)+'\n'+brl(amount),fmt(e.fee,4)+' USDT'+(e.otherFees?Object.entries(e.otherFees).map(([a,v])=>' + '+v+' '+a).join(''):'')+'\n'+brl(e.fee),e.profit===null?'—':usd(e.profit)+'\n'+brl(e.profit)].forEach(v=>{tr.insertCell().textContent=v;});tr.cells[1].className=e.side==='BUY'?'sm-green':'sm-red';}
 setButtons();renderLevels();draw();
}
function selectSession(id){
 if(busy)return;selected=id;backtest=null;const s=current();$('gsSessions').value=id;if(s){choosePair(s.config.symbol);setSeries(s.config.mode==='real'?'price':'roi');}else setSeries('market');render();
}
function updateSessions(list){
 sessions=list;const control=$('gsSessions');control.replaceChildren();
 if(!list.length){control.add(new Option('Nenhuma sessão',''));selected=null;}
 else{if(!list.some(s=>s.id===selected))selected=list.find(s=>['RUNNING','STOPPING','REVIEW'].includes(s.status))?.id||list[0].id;for(const s of list)control.add(new Option((s.config.mode==='real'?'REAL · '+s.accountName+' · ':'SIM · ')+pairLabel(s.config.symbol)+' · '+date(s.startedAt)+' · '+(labels[s.status]||s.status),s.id));control.value=selected;}
}
function renderQuote(q){
 quote=q?.quote||null;fx=q?.brl??fx;
 put('gsPrice',priceUsd(quote?.price));put('gsPriceBrl',brl(quote?.price));put('gsChange',pct(quote?.change));color('gsChange',quote?.change||0);
 put('gsConnection',quote?'Binance · '+new Date(quote.time).toLocaleTimeString('pt-BR'):'Cotação indisponível');$('gsConnection').dataset.live=String(!!quote);
 if(quote&&$('gsRangeMode').value==='price'){
  if(!$('gsRangeLow').value)$('gsRangeLow').value=inputPrice(quote.price*(1-config().down/100));
  if(!$('gsRangeHigh').value)$('gsRangeHigh').value=inputPrice(quote.price*(1+config().up/100));
 }
}
const inputPrice=v=>Number(v.toPrecision(12)).toString();
async function refreshQuote(){
 const generation=++quoteGeneration,symbol=pair;
 try{const q=await req('/quote?symbol='+encodeURIComponent(symbol));if(generation===quoteGeneration&&q.quote.symbol===symbol)renderQuote(q);}
 catch(_){if(generation===quoteGeneration)renderQuote(null);}
 if(generation===quoteGeneration){preview();render();}
}
async function refresh(){
 if(refreshing||busy)return;refreshing=true;setButtons();
 await Promise.allSettled([catalogReady?refreshQuote():Promise.resolve(),req('/sessions').then(ss=>updateSessions(ss.sessions)).catch(e=>message(e.message||'Falha ao atualizar sessões.',true))]);
 refreshing=false;preview();render();
}
function displayPair(){
 put('gsCoin',baseOf(pair)==='BTC'?'₿':baseOf(pair).slice(0,3));put('gsPairTitle',pairLabel(pair));put('gsPairSubtitle','Binance Spot · '+baseOf(pair));put('gsConfigPair','Aritmético · '+pairLabel(pair));
 $('gsChart').setAttribute('aria-label','Gráfico '+pairLabel(pair)+' e níveis do grid');
}
function fitCapital(){
 if(!accountBalance||Date.now()-accountBalance.receivedAt>120000)return null;
 try{return GridPreview.capitalFor(availableBalance(),Number($('gsCapital').value));}catch(_){return null;}
}
function renderWallet(){
 const free=accountBalance&&Date.now()-accountBalance.receivedAt<=120000?availableBalance()===null?null:Number(availableBalance()):null;
 put('gsWalletBalance',free!==null?usd(free):balanceLoading?'Consultando...':'Indisponível');
 put('gsWalletBrl',free!==null?brl(free):'—');
 $('gsUseBalance').disabled=busy||balanceLoading||free===null||free<10;$('gsSplit').disabled=busy||balanceLoading||free===null||free<20;
 if(accountBalance)put('gsRealBalance',accountBalance.name+' · Livre na Binance: '+usd(Number(accountBalance.free))+' · Reservado no saldo livre: '+usd(Number(accountBalance.reserved||0))+' · Disponível para novos grids: '+(availableBalance()===null?'—':usd(Number(availableBalance())))+'.');
}
function renderHighlights(classified=[],only=false,recent=false,onlyGrid=false){
 const gridView=$('gsHighlightSort').value==='grid'||onlyGrid;
 const list=!recent?[]:gridView?classified.filter(x=>x.quality.kind==='favorable'&&(!only||x.fit.status==='eligible')).sort((a,b)=>GridPairs.compare(a.p,b.p,pairAssets,'cap',recent)).slice(0,6):GridPreview.topGainers(classified,only);
 put('gsHighlightsTitle',gridView?'Favoráveis ao Grid · triagem 24h':'Maiores altas de preço · 24h');
 put('gsHighlightsNote',gridView?'Condições compatíveis com a faixa e as grades; não prevê lucro.':'Variação na Binance, não lucro realizado do grid.');
 const status=!catalogReady?(catalogError?'Catálogo indisponível':'Consultando mercado...'):!recent?'Cotações indisponíveis ou desatualizadas':(gridView?'Favoráveis ao Grid'+(only?' e compatíveis com saldo':''):only?'Compatíveis com seu saldo':'Todos os pares')+' · '+new Date(catalogAt).toLocaleTimeString('pt-BR');
 if($('gsHighlightsStatus').textContent!==status)put('gsHighlightsStatus',status);
 const empty=!catalogReady?(catalogError?'Não foi possível consultar as moedas. Aguardando nova tentativa.':'Aguardando catálogo Spot...'):!recent?'Aguardando atualização das cotações.':gridView?'Nenhum par favorável nos filtros atuais. Ajuste a faixa ou aguarde novos dados.':only?'Nenhuma alta com compatibilidade confirmada nesta configuração.':'Nenhum par com alta de preço disponível.';
 const signature=JSON.stringify([empty,gridView,fx,pair,list.map(({p,fit,quality})=>[p.symbol,p.price,p.change,fit.status,fit.reason,quality?.kind,quality?.reason])]);
 if(signature===highlightsSignature)return;
 highlightsSignature=signature;const row=$('gsHighlights');
 if(!list.length){const msg=document.createElement('p');msg.className='gs-highlights-empty';msg.textContent=empty;row.replaceChildren(msg);return;}
 row.replaceChildren(...list.map(({p,fit,quality})=>{
  const card=document.createElement('button');card.type='button';card.className='gs-highlight-card';card.dataset.symbol=p.symbol;card.dataset.fit=fit.status;
  card.setAttribute('aria-pressed',String(p.symbol===pair));card.disabled=busy;card.title=fit.reason;
  const name=document.createElement('strong');name.className='gs-highlight-name';name.textContent=pairLabel(p.symbol);
  const gain=document.createElement('strong');gain.className='gs-highlight-gain';gain.textContent=signedPct(p.change);gain.dataset.trend=GridPairs.trend(p,recent).kind;
  const price=document.createElement('span');price.className='gs-highlight-price';price.textContent=priceUsd(Number(p.price))+' · '+brl(Number(p.price));
  const badge=document.createElement('span');badge.className='gs-highlight-fit';badge.textContent=fit.status==='eligible'?'✓ Cabe no saldo':fit.status==='insufficient'?'Fora dos limites':'Não verificado';
  const qualityBadge=document.createElement('span');qualityBadge.className='gs-highlight-quality';qualityBadge.dataset.quality=quality.kind;qualityBadge.textContent=quality.short;qualityBadge.title=quality.reason;
  card.append(name,gain,price,badge,qualityBadge);card.addEventListener('click',()=>{if(busy)return;$('gsPairSearch').value='';choosePair(p.symbol);});return card;
 }));
}
function filterPairs(){
 renderWallet();
 if(!catalogReady){renderHighlights();return;}
 const c=config(),capital=fitCapital(),recent=Date.now()-catalogAt<120000,term=$('gsPairSearch').value,only=$('gsOnlyAffordable').checked===true,onlyGrid=$('gsOnlyGrid').checked===true,sort=$('gsPairSort').value||'cap';
 if(assetInfo&&Date.now()-Number(assetInfo.updatedAt)>86400000)pairAssets=new Map();
 // Absolute price limits belong to one asset; the other pairs are neutral until percentage mode is used.
 const classified=pairs.map(p=>{
  const selected=p.symbol===pair,price=selected&&quote?.symbol===pair&&Date.now()-quote.time<60000?quote.price:Number(p.price);
  const fit=!recent?{status:'unknown',reason:'Catálogo precisa de atualização.'}:c.rangeMode==='price'&&!selected?{status:'unknown',reason:'Use faixa percentual para comparar outros pares.'}:GridPreview.affordability(c,p,capital,price);
  return {p,fit,quality:GridPairs.screen(p,c,recent,selected)};
 });
 renderHighlights(classified,only,recent,onlyGrid);
 const rank={eligible:0,insufficient:1,unknown:2};
 classified.sort((a,b)=>(sort==='grid'?GridPairs.qualityCompare(a.quality,b.quality):sort==='fit'?rank[a.fit.status]-rank[b.fit.status]:0)||GridPairs.compare(a.p,b.p,pairAssets,sort,recent));
 const eligible=classified.filter(x=>x.fit.status==='eligible').length,unknown=classified.filter(x=>x.fit.status==='unknown').length,selected=classified.find(x=>x.p.symbol===pair);
 const matches=classified.filter(({p,fit,quality})=>(!only||fit.status==='eligible')&&(!onlyGrid||quality.kind==='favorable')&&GridPairs.matches(p,term,pairAssets));
 const list=selected&&!matches.includes(selected)?[selected,...matches]:matches;
 const signature=JSON.stringify(list.map(({p,fit,quality})=>[p.symbol,fit.status,fit.reason,GridPairs.optionLabel(p,pairAssets,recent),quality.kind,quality.reason]));
 const el=$('gsPair');
 if(signature!==pairSignature){
  el.replaceChildren(...list.map(({p,fit,quality})=>{
   const icon=fit.status==='eligible'?'🟢 ':fit.status==='insufficient'?'⚪ ':'';
   const option=new Option(icon+GridPairs.optionLabel(p,pairAssets,recent)+' · '+quality.short+(fit.status==='eligible'?' · Cabe no saldo':''),p.symbol);
   option.dataset.fit=fit.status;option.dataset.quality=quality.kind;option.title=fit.reason+' '+quality.reason;return option;
  }));pairSignature=signature;
 }
 el.value=pair;el.disabled=!catalogReady||busy;el.dataset.fit=selected?.fit.status||'unknown';
 const direction=GridPairs.trend(selected?.p,recent),selectedPrice=quote?.symbol===pair&&Date.now()-quote.time<60000?quote.price:recent&&selected?.p.price!=null?Number(selected.p.price):null;
 $('gsPairTrend').dataset.trend=direction.kind;put('gsPairTrend',direction.label);
 put('gsPairMarket',(selectedPrice>0?priceUsd(selectedPrice)+' · '+brlPrecise(selectedPrice)+' · ':'')+(selected?GridPairs.capLabel(selected.p,pairAssets):'Capitalização não disponível'));
 const capStatus=GridPairs.status(assetInfo,pairAssets);
 put('gsCapStatus',capStatus);
 const quality=selected?.quality||GridPairs.screen(null,c,false);
 $('gsGridQuality').dataset.quality=quality.kind;put('gsGridQualityLabel',quality.kind==='favorable'?quality.label+' · triagem 24h':'Grid · '+quality.label);
 put('gsGridQualityReason',quality.reason);put('gsGridQualityMetrics',GridPairs.qualityMetrics(quality));
 const favorable=classified.filter(x=>x.quality.kind==='favorable'),confirmed=favorable.filter(x=>x.fit.status==='eligible').length;
 put('gsGridQualityCount',favorable.length+' favoráveis na triagem · '+confirmed+' também compatíveis com o saldo.');
 put('gsPairCount',matches.length+' de '+pairs.length+' pares Spot com USDT'+(recent?' · '+new Date(catalogAt).toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo'}):' · Cotações aguardando atualização')+(selected&&!matches.includes(selected)?' · Par atual mantido na lista.':''));
 const summary=capital===null?'Não foi possível confirmar o saldo livre.':eligible+' pares compatíveis com '+usd(capital)+' · '+c.grids+' grids.';
 put('gsFitSummary',summary+(capital!==null&&unknown?' '+unknown+' sem dados suficientes.':'')+(capital!==null&&capital<Number($('gsCapital').value)?' Ajuste o investimento com “Usar saldo”.':'')+(c.rangeMode==='price'?' Faixa fixa: somente o par atual é avaliado.':''));
 $('gsFitSummary').dataset.fit=eligible?'eligible':'unknown';
 put('gsPairFit',selected?pairLabel(pair)+' · '+selected.fit.reason:'');$('gsPairFit').dataset.fit=selected?.fit.status||'unknown';
}
async function loadPairAssets(){
 if(assetsLoading)return;assetsLoading=true;
 try{assetInfo=await fetchJson('/api/panel/spot-market/assets?exchange=binance');pairAssets=GridPairs.assetsFrom(assetInfo);}
 catch(_){if(!assetInfo)assetInfo={status:'unavailable'};pairAssets=GridPairs.assetsFrom(assetInfo);}
 finally{assetsLoading=false;filterPairs();}
}
async function loadPairs(){
 if(catalogLoading)return;catalogLoading=true;
 try{const d=await req('/pairs');const next=[...d.pairs].sort((a,b)=>GridPairs.compare(a,b,pairAssets));if(!next.length)throw Error('Catálogo vazio.');
  const initial=!catalogReady,changed=!next.some(p=>p.symbol===pair);
  pairs=next;catalogAt=Date.now();catalogError=false;
  if(changed){pair=pairs[0].symbol;quote=null;candles=[];candlesAt=null;quoteGeneration++;marketGeneration++;marketLoading=false;for(const id of ['gsRangeLow','gsRangeHigh'])$(id).value='';for(const id of ['gsStopPrice','gsTargetPrice'])$(id).value='0';}
  catalogReady=true;filterPairs();displayPair();
  if(initial||changed){await refreshQuote();loadMarket();}
 }catch(_){catalogError=true;if(!catalogReady){put('gsPairCount','Catálogo indisponível. Atualize a página.');preview();}else{catalogAt=0;filterPairs();}}
 finally{catalogLoading=false;}
}
async function loadAccounts(){
 try{const d=await req('/accounts');accounts=d.accounts||[];canEnableReal=d.canEnableReal===true;const a=$('gsAccount'),preferred=localStorage.getItem('selected_binance_account')||'';
  a.replaceChildren(...(accounts.length?accounts.map(x=>new Option(x.name,String(x.id))):[new Option('Nenhuma conta ativa','')]));
  a.value=accounts.some(x=>String(x.id)===preferred)?preferred:String(accounts[0]?.id||'');
  accountChanged();
 }catch(_){put('gsAccountStatus','Não foi possível consultar contas Binance.');}
}
function accountChanged(){
 const a=accounts.find(x=>String(x.id)===$('gsAccount').value);put('gsAccountStatus',a?'Conta selecionada: '+a.name+' · Binance':'Cadastre uma API Binance no painel.');accountBalance=null;accountGeneration++;balanceLoading=false;filterPairs();loadAccountBalance();setButtons();
}
async function loadAccountBalance(){
 const generation=++accountGeneration,id=$('gsAccount').value;balanceLoading=!!id;setButtons();
 if(!id){accountBalance=null;put('gsRealBalance','Selecione uma conta Binance.');filterPairs();return;}
 if(!accountBalance)put('gsRealBalance','Consultando saldo livre...');renderWallet();
 try{const d=await req('/account-status?accountId='+encodeURIComponent(id));if(generation!==accountGeneration)return;
  if(d.free==null||d.available==null||!Number.isFinite(Number(d.available))||Number(d.available)<0)throw Error('Saldo não confirmado.');
  accountBalance={...d,receivedAt:Date.now()};
 }catch(e){if(generation===accountGeneration){accountBalance=null;put('gsRealBalance',e.message);}}
 if(generation===accountGeneration){balanceLoading=false;filterPairs();setButtons();}
}
$('gsEnableReal').addEventListener('click',()=>{
 if($('gsEnableReal').disabled||runMode!=='real'||!accountBalance)return;
 const id=$('gsAccount').value,name=accountBalance.name;
 if(!confirm('LIBERAR GRID REAL apenas na conta '+name+'? Esta etapa verifica as permissões e não envia ordens. A operação real só começa após outra confirmação. Confirma?'))return;
 action(async()=>{const d=await req('/real-access',{accountId:id,confirmation:'LIBERAR GRID REAL'});
  if($('gsAccount').value!==id)return;
  await loadAccountBalance();preview();message('Modo real liberado para '+d.name+'. Confira os parâmetros e confirme o início separadamente.');
 });
});
$('gsRefreshAccount').addEventListener('click',()=>{if(!$('gsRefreshAccount').disabled)loadAccountBalance();});
$('gsAccount').addEventListener('change',accountChanged);
$('gsPairSearch').addEventListener('input',filterPairs);
$('gsPairSort').addEventListener('change',filterPairs);
$('gsOnlyGrid').addEventListener('change',filterPairs);
$('gsHighlightSort').addEventListener('change',filterPairs);
$('gsOnlyAffordable').addEventListener('change',filterPairs);
$('gsUseBalance').addEventListener('click',()=>{if(busy||balanceLoading||!accountBalance||Date.now()-accountBalance.receivedAt>120000)return;const cap=GridPreview.capitalFor(availableBalance(),1000000);if(cap!==null&&cap>=10){$('gsCapital').value=cap.toFixed(2);preview();}});
$('gsSplit').onclick=()=>{const count=Number($('gsSplitCount').value),free=GridPreview.capitalFor(availableBalance(),1000000);if(busy||balanceLoading||free===null||Date.now()-accountBalance.receivedAt>120000)return;const cap=Math.floor(free/count*100)/100;if(cap<10){message('Capital por estratégia abaixo de 10 USDT.',true);return;}$('gsCapital').value=cap.toFixed(2);preview();message('Capital sugerido: '+usd(cap)+' por estratégia. Revise cada moeda e inicie individualmente; nenhuma ordem enviada.');};
function choosePair(next){
 if(busy||!pairs.some(p=>p.symbol===next))return;
 if(next===pair){setSeries('market');filterPairs();return;}
 pair=next;quoteGeneration++;marketGeneration++;quote=null;candles=[];candlesAt=null;marketLoading=false;marketError=false;
 for(const id of ['gsRangeLow','gsRangeHigh'])$(id).value='';
 for(const id of ['gsStopPrice','gsTargetPrice'])$(id).value='0';
 displayPair();renderQuote(null);setSeries('market');preview();refreshQuote();
}
$('gsPair').addEventListener('change',()=>choosePair($('gsPair').value));
async function action(fn){
 if(busy||refreshing)return;busy=true;setButtons();message('Processando…');try{await fn();}catch(e){message(e.message,true);}finally{busy=false;setButtons();render();}
}
$('gsRangeMode').addEventListener('change',()=>{
 const fixed=$('gsRangeMode').value==='price';$('gsPercentRange').hidden=fixed;$('gsPriceRange').hidden=!fixed;$('gsRangePresets').hidden=fixed;
 for(const id of ['gsRangeLow','gsRangeHigh'])$(id).disabled=!fixed;
 for(const id of ['gsDown','gsUp'])$(id).disabled=fixed;
 if(fixed&&quote){if(!$('gsRangeLow').value)$('gsRangeLow').value=inputPrice(quote.price*(1-config().down/100));if(!$('gsRangeHigh').value)$('gsRangeHigh').value=inputPrice(quote.price*(1+config().up/100));}
 preview();
});
$('gsForm').addEventListener('input',e=>{if(e.target.id==='gsGridSlider')$('gsGrids').value=e.target.value;preview();});
$('gsForm').addEventListener('invalid',e=>{if($('gsAdvanced').contains(e.target))$('gsAdvanced').open=true;},true);
document.querySelectorAll('[data-run-mode]').forEach(b=>b.addEventListener('click',()=>setMode(b.dataset.runMode)));
document.querySelectorAll('[data-capital]').forEach(b=>b.addEventListener('click',()=>{$('gsCapital').value=b.dataset.capital;preview();}));
document.querySelectorAll('[data-range]').forEach(b=>b.addEventListener('click',()=>{$('gsDown').value=b.dataset.range;$('gsUp').value=b.dataset.range;preview();}));
function changeGrids(delta){$('gsGrids').value=Math.min(runMode==='real'?20:100,Math.max(2,(Number($('gsGrids').value)||2)+delta));preview();}
$('gsGridMinus').addEventListener('click',()=>changeGrids(-1));$('gsGridPlus').addEventListener('click',()=>changeGrids(1));
function runBacktest(){if($('gsBacktest').disabled||!$('gsForm').reportValidity())return;action(async()=>{backtest=await req('/backtest',config());setSeries('roi');message('Backtest concluído. Resultado hipotético, sem ordens reais.');});}
$('gsForm').addEventListener('submit',e=>{e.preventDefault();if(runMode==='history'){runBacktest();return;}if($('gsStart').disabled)return;const real=runMode==='real',body=real?realBody():config();if(real&&!confirm('INICIAR GRID REAL na conta '+accountBalance.name+'? Par '+pairLabel(pair)+', capital '+usd(body.capital)+', '+body.grids+' grades. Ordens reais serão enviadas à Binance. '+(body.stop||body.target?'Proteção global: stop '+body.stop+'%, meta '+body.target+'%. Ao atingir um limite, autoriza venda a mercado apenas do saldo adquirido pelo grid, sem garantia de preço.':'Sem venda automática a mercado.')+' Confirma?'))return;action(async()=>{const r=await req('/start',body);backtest=null;selected=r.session.id;updateSessions([r.session,...sessions]);if(real)await loadAccountBalance();setSeries(real?'price':'roi');message(real?'Grid real registrado. Acompanhe abaixo as ordens confirmadas pela Binance.':'Simulação iniciada. O servidor continua acompanhando mesmo quando você fecha a página.');});});
$('gsBacktest').addEventListener('click',runBacktest);
$('gsReport').addEventListener('click',()=>{const s=current();if(!s||typeof GridReport==='undefined')return;GridReport.open(GridReport.build(s,{fx,backtest:!!backtest,orderRows:s.config.mode==='real'?GridPreview.realOrderRows(s):[]}));});
$('gsStopBot').addEventListener('click',()=>{const s=current(),real=s?.config.mode==='real';if(!selected||!confirm(real?'Cancelar somente as ordens de '+pairLabel(s.config.symbol)+' na conta '+s.accountName+'? Isso não inicia novas vendas; uma venda já enviada pode executar. Moedas restantes permanecem na carteira.':'Encerrar a simulação? O relatório será congelado na última cotação observada. Nenhuma venda real será enviada.'))return;action(async()=>{const r=await req('/'+selected+'/stop',real?{confirmation:'ENCERRAR GRID REAL'}:{});updateSessions(sessions.map(s=>s.id===r.session.id?r.session:s));if(real)await loadAccountBalance();message(real?'Cancelamento solicitado. Aguarde a confirmação de todas as ordens.':'Simulação encerrada. Valores virtuais congelados.');});});
$('gsReturn').addEventListener('click',()=>{backtest=null;message('');setSeries(current()?'roi':'market');render();});
$('gsSessions').addEventListener('change',e=>{selectSession(e.target.value);});
document.querySelectorAll('[data-series]').forEach(b=>b.addEventListener('click',()=>setSeries(b.dataset.series)));
document.querySelectorAll('[data-market-interval]').forEach(b=>b.addEventListener('click',()=>{if(marketInterval===b.dataset.marketInterval)return;marketInterval=b.dataset.marketInterval;candles=[];candlesAt=null;setPressed('[data-market-interval]',x=>x===b);$('gsChartHover').hidden=true;loadMarket();}));
$('gsChart').addEventListener('pointermove',e=>{
 const a=chartInfo;if(!a)return;const rect=$('gsChart').getBoundingClientRect(),xx=e.clientX-rect.left;
 if(xx<a.l||xx>a.l+a.ww){$('gsChartHover').hidden=true;return;}
 const i=Math.max(0,Math.min(a.rows.length-1,Math.floor((xx-a.l)/a.ww*a.rows.length))),r=a.rows[i];
 $('gsChartHover').textContent=date(r.time)+(a.kind==='market'?' · A '+priceFmt(r.open)+' · Máx '+priceFmt(r.high)+' · Mín '+priceFmt(r.low)+' · F '+priceFmt(r.close):' · '+(a.kind==='roi'?pct(a.values[i]):usd(a.values[i])));
 $('gsChartHover').hidden=false;
});$('gsChart').addEventListener('pointerleave',()=>{$('gsChartHover').hidden=true;});
new ResizeObserver(draw).observe($('gsChart'));new MutationObserver(draw).observe(document.documentElement,{attributes:true,attributeFilter:['data-cp-theme']});
preview();loadAccounts();loadPairs();loadPairAssets();refresh();setInterval(()=>{if(!document.hidden)loadPairAssets();},300000);setInterval(refresh,15000);setInterval(()=>{if(!busy&&!document.hidden&&!balanceLoading)loadAccountBalance();},60000);setInterval(()=>{if(!busy&&!document.hidden)loadPairs();},60000);setInterval(()=>{if(series==='market'&&!marketLoading&&!document.hidden)loadMarket();},30000);
})();
