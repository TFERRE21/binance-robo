(()=>{
'use strict';
const $=id=>document.getElementById(id),fmt=(v,d=2)=>Number.isFinite(v)?v.toLocaleString('pt-BR',{minimumFractionDigits:d,maximumFractionDigits:d}):'—',
  usd=v=>Number.isFinite(v)?fmt(v)+' USDT':'—',pct=v=>Number.isFinite(v)?fmt(v)+'%':'—',date=t=>t?new Date(t).toLocaleString('pt-BR'):'—';
const API='/api/panel/grid-spot';
let fx=null,quote=null,sessions=[],selected=null,backtest=null,series='market',busy=false,refreshing=false,runMode='live';
let marketInterval='1h',candles=[],candlesAt=null,marketLoading=false,marketError=false,marketGeneration=0,model=null,chartInfo=null;
const labels={RUNNING:'Em execução',STOPPED:'Encerrado manualmente',STOP_LOSS:'Stop loss atingido',TAKE_PROFIT:'Meta atingida',TRAILING_STOP:'Proteção de recuo atingida',ACCESS_EXPIRED:'Acesso encerrado',BACKTEST_END:'Histórico concluído',INITIAL:'Compra inicial',GRID:'Grid'};
function brl(v){return Number.isFinite(v)&&fx>0?(v*fx).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}):'—';}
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
function config(){const n=id=>Number($(id).value),fixed=$('gsRangeMode').value==='price',down=n('gsDown'),up=n('gsUp');return {mode:'paper',rangeMode:$('gsRangeMode').value,rangeLow:n('gsRangeLow'),rangeHigh:n('gsRangeHigh'),capital:n('gsCapital'),down:fixed&&!(down>=.5&&down<=50)?5:down,up:fixed&&!(up>=.5&&up<=100)?5:up,grids:n('gsGrids'),fee:n('gsFee'),stop:n('gsStop'),target:n('gsTarget'),trail:n('gsTrail'),trailStart:n('gsTrailStart'),stopPrice:n('gsStopPrice'),targetPrice:n('gsTargetPrice'),interval:$('gsInterval').value};}
function setPressed(selector,predicate){document.querySelectorAll(selector).forEach(b=>b.setAttribute('aria-pressed',String(predicate(b))));}
function current(){return backtest?.state||sessions.find(s=>s.id===selected)||null;}
function preview(){
 const c=config(),p=quote?.price;model=GridPreview.estimate(c,p);
 const {lower,upper,perGrid,minYield,maxYield,outside,error,marker}=model;
 put('gsCapitalBrl',brl(c.capital));put('gsPerGrid',perGrid!==null?usd(perGrid)+' · '+brl(perGrid):'—');
 put('gsLower',lower!==null?usd(lower)+' · '+brl(lower):'—');put('gsUpper',upper!==null?usd(upper)+' · '+brl(upper):'—');
 put('gsRangeLowBrl',brl(c.rangeLow));put('gsRangeHighBrl',brl(c.rangeHigh));
 put('gsYield',minYield!==null?pct(minYield)+' – '+pct(maxYield):'—');color('gsYield',minYield);
 let warning=error||(!quote&&runMode==='live'?'Aguardando cotação atual.':outside&&runMode==='live'?'O preço atual precisa estar dentro da faixa.':'');
 put('gsValidation',warning);$('gsValidation').dataset.error=String(!!(error||outside&&runMode==='live'));
 put('gsPreviewLower',usd(lower));put('gsPreviewUpper',usd(upper));
 $('gsRangeMarker').hidden=marker===null;$('gsRangeMarker').style.left=(marker??0)+'%';
 put('gsRangeHint',marker===null?'Aguardando faixa e cotação':outside?'Preço fora da faixa':fmt(p)+' USDT · preço atual');
 put('gsGridValue',Number.isInteger(c.grids)?c.grids+' grids':'—');$('gsGridSlider').value=Math.max(2,Math.min(100,Number.isInteger(c.grids)?c.grids:2));
 put('gsAdvancedSummary','SL '+(c.stop?fmt(c.stop,1)+'%':'off')+' · TP '+(c.target?fmt(c.target,1)+'%':'off')+' · Taxa '+fmt(c.fee,2)+'%'+(c.trail?' · Recuo '+fmt(c.trail,1)+'%':'')+(c.stopPrice||c.targetPrice?' · Limites por preço':''));
 setPressed('[data-capital]',b=>Number(b.dataset.capital)===c.capital);
 setPressed('[data-range]',b=>Number(b.dataset.range)===c.down&&c.down===c.up);
 setButtons();renderLevels();draw();
}
function setButtons(){
 const running=sessions.some(s=>s.status==='RUNNING'),stale=!quote||Date.now()-quote.time>60000;
 $('gsStart').disabled=busy||refreshing||stale||running||!!model?.error||!!model?.outside;
 $('gsBacktest').disabled=busy||refreshing||!!model?.error;
 $('gsGridMinus').disabled=Number($('gsGrids').value)<=2;
 $('gsGridPlus').disabled=Number($('gsGrids').value)>=100;
 const s=current();
 $('gsStopBot').hidden=!!backtest||s?.status!=='RUNNING';$('gsStopBot').disabled=busy||refreshing;
 put('gsRunHint',runMode==='live'&&running?'Já existe uma simulação ativa. Encerre a atual para iniciar outra.':runMode==='live'&&stale?'A simulação ao vivo precisa de uma cotação recente.':'');
}
function setMode(mode){
 runMode=mode;setPressed('[data-run-mode]',b=>b.dataset.runMode===mode);
 $('gsStart').hidden=mode!=='live';$('gsBacktest').hidden=mode!=='history';$('gsHistorySettings').hidden=mode!=='history';
 preview();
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
 const generation=++marketGeneration,interval=marketInterval;
 marketLoading=true;marketError=false;draw();
 try{
  const d=await fetchJson('/api/panel/market/candles?symbol=BTCUSDT&interval='+encodeURIComponent(interval));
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
  const range=model?.slots.length?[model.lower,model.upper]:[],values=candles.flatMap(b=>[b.low,b.high]).concat(range),a=axes(g,Math.min(...values),Math.max(...values),candles.map(c=>c.time),v=>fmt(v,0));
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
 const extras=series==='price'?[s.lower,s.upper]:[0],a=axes(g,Math.min(...values,...extras),Math.max(...values,...extras),points.map(p=>p.time),v=>series==='roi'?pct(v):fmt(v,series==='price'?0:2));
 if(series==='price'){line(g,a,s.lower,green,[5,4],.8);line(g,a,s.upper,red,[5,4],.8);if(s.status==='RUNNING'){const stride=Math.max(1,Math.ceil(s.slots.length/14));s.slots.forEach((slot,i)=>{if(i%stride===0)line(g,a,slot.qty?slot.high:slot.low,slot.qty?red:green,[4,5],.4);});}}
 else line(g,a,0,muted,[4,4],.5);
 const col=series==='price'?accent:values.at(-1)>=0?green:red;
 ctx.strokeStyle=col;ctx.lineWidth=2;ctx.beginPath();values.forEach((v,i)=>i?ctx.lineTo(a.x(i),a.y(v)):ctx.moveTo(a.x(i),a.y(v)));ctx.stroke();
 ctx.fillStyle=col;ctx.beginPath();ctx.arc(a.x(values.length-1),a.y(values.at(-1)),3.5,0,Math.PI*2);ctx.fill();
 chartInfo={...a,rows:points,values,kind:series};
 put('gsChartNote',series==='price'?'Amostras da sessão e limites da grade.':'Patrimônio líquido estimado · sem ordens reais.');
}
function renderLevels(){
 const s=series==='market'?null:current(),slots=s?[...s.slots].map(slot=>({...slot,side:slot.qty?'SELL':'BUY'})):model?.slots||[];
 const levels=$('gsLevels');levels.replaceChildren();put('gsLevelCount',slots.length?slots.length+' grids':'—');
 if(!slots.length){const p=document.createElement('p');p.className='sm-muted';p.textContent='Defina a faixa e aguarde a cotação para ver os níveis.';levels.append(p);put('gsGridNote','Prévia da configuração atual.');return;}
 for(const slot of [...slots].reverse()){
  const div=document.createElement('div'),title=document.createElement('b'),sub=document.createElement('span');div.className='gs-level';
  const active=!s||s.status==='RUNNING';div.dataset.side=active?slot.side||'':'';
  title.textContent=usd(active&&slot.side==='SELL'?slot.high:slot.low);
  sub.textContent=active&&slot.side?(s?'':'Prévia · ')+(slot.side==='SELL'?'Venda virtual':'Compra virtual'):'Intervalo '+fmt(slot.low)+' – '+fmt(slot.high);
  div.append(title,sub);levels.append(div);
 }
 put('gsGridNote',!s?'Prévia da configuração atual · níveis não executados.':s.status!=='RUNNING'?'Sessão encerrada; níveis inativos.':s.price<s.lower||s.price>s.upper?'Preço fora da faixa; as grades continuam fixas.':'Ordens virtuais aguardando cruzamento de preço.');
}
function render(){
 const s=current();$('gsReturn').hidden=!backtest;$('gsSessions').disabled=!!backtest;
 $('gsSessionEmpty').hidden=!!s;$('gsSessionStats').hidden=!s;
 document.querySelectorAll('[data-series]').forEach(b=>{b.disabled=b.dataset.series!=='market'&&!s;});
 if(series!=='market'&&!s)setSeries('market');
 put('gsResultTitle',backtest?'Resultado do backtest':s?'Grid BTC/USDT · '+(labels[s.status]||s.status):'Minhas simulações');
 put('gsPeriod',backtest?date(backtest.from)+' a '+date(backtest.to)+' · '+backtest.observations+' candles fechados disponíveis':s?'Início: '+date(s.startedAt)+' · Última amostra: '+date(s.lastTime):'Acompanhe seus resultados aqui.');
 for(const [id,key] of [['gsEquity','equity'],['gsPnl','pnl'],['gsRealized','realized'],['gsGridProfit','gridProfit'],['gsFees','fees'],['gsCash','cash'],['gsHold','buyHold']]){money(id,s?.[key]);if(['pnl','realized','gridProfit','buyHold'].includes(key))color(id,s?.[key]);}
 put('gsRoi',pct(s?.roi));color('gsRoi',s?.roi);put('gsMdd',pct(s?.drawdown));put('gsTrades',s?s.buys+' / '+s.sells:'—');
 put('gsBase',s?fmt(s.base,8)+' BTC':'—');put('gsRange',s?fmt(s.lower)+' – '+usd(s.upper):'—');
 const tbody=$('gsEvents');tbody.replaceChildren();put('gsEventCount',(s?.tradeCount||0)+' operações');
 if(!s?.events.length){const tr=tbody.insertRow(),td=tr.insertCell();td.colSpan=7;td.textContent='Nenhuma operação simulada.';}
 else for(const e of [...s.events].reverse()){const tr=tbody.insertRow();[date(e.time),e.side==='BUY'?'Compra':'Venda',labels[e.reason]||e.reason,fmt(e.price),fmt(e.qty,8),fmt(e.fee,4),e.profit===null?'—':fmt(e.profit)].forEach(v=>{tr.insertCell().textContent=v;});tr.cells[1].className=e.side==='BUY'?'sm-green':'sm-red';}
 setButtons();renderLevels();draw();
}
function updateSessions(list){
 sessions=list;const control=$('gsSessions');control.replaceChildren();
 if(!list.length){control.add(new Option('Nenhuma sessão',''));selected=null;}
 else{if(!list.some(s=>s.id===selected))selected=list.find(s=>s.status==='RUNNING')?.id||list[0].id;for(const s of list)control.add(new Option(date(s.startedAt)+' · '+(labels[s.status]||s.status),s.id));control.value=selected;}
}
async function refresh(){
 if(refreshing||busy)return;refreshing=true;setButtons();
 const [q,ss]=await Promise.allSettled([req('/quote'),req('/sessions')]);
 if(q.status==='fulfilled'){quote=q.value.quote;fx=q.value.brl;money('gsPrice',quote.price);put('gsChange',pct(quote.change));color('gsChange',quote.change);put('gsConnection','Binance · '+new Date(quote.time).toLocaleTimeString('pt-BR'));$('gsConnection').dataset.live='true';}
 else{put('gsConnection','Cotação indisponível');$('gsConnection').dataset.live='false';quote=null;fx=null;money('gsPrice',null);put('gsChange','—');color('gsChange',0);}
 if(ss.status==='fulfilled'){updateSessions(ss.value.sessions);const active=sessions.find(s=>s.status==='RUNNING');if(active&&Date.now()-active.lastTime>60000){put('gsConnection','Simulação aguardando cotação');$('gsConnection').dataset.live='false';}}
 else message(ss.reason.message||'Falha ao atualizar sessões.',true);
 refreshing=false;preview();render();
}
async function action(fn){
 if(busy||refreshing)return;busy=true;setButtons();message('Processando…');try{await fn();}catch(e){message(e.message,true);}finally{busy=false;setButtons();render();}
}
$('gsRangeMode').addEventListener('change',()=>{
 const fixed=$('gsRangeMode').value==='price';$('gsPercentRange').hidden=fixed;$('gsPriceRange').hidden=!fixed;$('gsRangePresets').hidden=fixed;
 for(const id of ['gsRangeLow','gsRangeHigh'])$(id).disabled=!fixed;
 for(const id of ['gsDown','gsUp'])$(id).disabled=fixed;
 if(fixed&&quote){if(!$('gsRangeLow').value)$('gsRangeLow').value=(quote.price*(1-config().down/100)).toFixed(2);if(!$('gsRangeHigh').value)$('gsRangeHigh').value=(quote.price*(1+config().up/100)).toFixed(2);}
 preview();
});
$('gsForm').addEventListener('input',e=>{if(e.target.id==='gsGridSlider')$('gsGrids').value=e.target.value;preview();});
$('gsForm').addEventListener('invalid',e=>{if($('gsAdvanced').contains(e.target))$('gsAdvanced').open=true;},true);
document.querySelectorAll('[data-run-mode]').forEach(b=>b.addEventListener('click',()=>setMode(b.dataset.runMode)));
document.querySelectorAll('[data-capital]').forEach(b=>b.addEventListener('click',()=>{$('gsCapital').value=b.dataset.capital;preview();}));
document.querySelectorAll('[data-range]').forEach(b=>b.addEventListener('click',()=>{$('gsDown').value=b.dataset.range;$('gsUp').value=b.dataset.range;preview();}));
function changeGrids(delta){$('gsGrids').value=Math.min(100,Math.max(2,(Number($('gsGrids').value)||2)+delta));preview();}
$('gsGridMinus').addEventListener('click',()=>changeGrids(-1));$('gsGridPlus').addEventListener('click',()=>changeGrids(1));
function runBacktest(){if($('gsBacktest').disabled||!$('gsForm').reportValidity())return;action(async()=>{backtest=await req('/backtest',config());setSeries('roi');message('Backtest concluído. Resultado hipotético, sem ordens reais.');});}
$('gsForm').addEventListener('submit',e=>{e.preventDefault();if(runMode==='history'){runBacktest();return;}if($('gsStart').disabled)return;action(async()=>{const r=await req('/start',config());backtest=null;selected=r.session.id;updateSessions([r.session,...sessions]);setSeries('roi');message('Simulação iniciada. O servidor continua acompanhando mesmo quando você fecha a página.');});});
$('gsBacktest').addEventListener('click',runBacktest);
$('gsStopBot').addEventListener('click',()=>{if(!selected||!confirm('Encerrar a simulação? O relatório será congelado na última cotação observada. Nenhuma venda real será enviada.'))return;action(async()=>{const r=await req('/'+selected+'/stop',{});updateSessions(sessions.map(s=>s.id===r.session.id?r.session:s));message('Simulação encerrada. Valores virtuais congelados.');});});
$('gsReturn').addEventListener('click',()=>{backtest=null;message('');setSeries(current()?'roi':'market');render();});
$('gsSessions').addEventListener('change',e=>{selected=e.target.value;backtest=null;setSeries(current()?'roi':'market');render();});
document.querySelectorAll('[data-series]').forEach(b=>b.addEventListener('click',()=>setSeries(b.dataset.series)));
document.querySelectorAll('[data-market-interval]').forEach(b=>b.addEventListener('click',()=>{if(marketInterval===b.dataset.marketInterval)return;marketInterval=b.dataset.marketInterval;candles=[];candlesAt=null;setPressed('[data-market-interval]',x=>x===b);$('gsChartHover').hidden=true;loadMarket();}));
$('gsChart').addEventListener('pointermove',e=>{
 const a=chartInfo;if(!a)return;const rect=$('gsChart').getBoundingClientRect(),xx=e.clientX-rect.left;
 if(xx<a.l||xx>a.l+a.ww){$('gsChartHover').hidden=true;return;}
 const i=Math.max(0,Math.min(a.rows.length-1,Math.floor((xx-a.l)/a.ww*a.rows.length))),r=a.rows[i];
 $('gsChartHover').textContent=date(r.time)+(a.kind==='market'?' · A '+fmt(r.open)+' · Máx '+fmt(r.high)+' · Mín '+fmt(r.low)+' · F '+fmt(r.close):' · '+(a.kind==='roi'?pct(a.values[i]):usd(a.values[i])));
 $('gsChartHover').hidden=false;
});$('gsChart').addEventListener('pointerleave',()=>{$('gsChartHover').hidden=true;});
new ResizeObserver(draw).observe($('gsChart'));new MutationObserver(draw).observe(document.documentElement,{attributes:true,attributeFilter:['data-cp-theme']});
preview();refresh();loadMarket();setInterval(refresh,15000);setInterval(()=>{if(series==='market'&&!marketLoading&&!document.hidden)loadMarket();},30000);
})();
