(()=>{
'use strict';
const $=id=>document.getElementById(id),fmt=(v,d=2)=>Number.isFinite(v)?v.toLocaleString('pt-BR',{minimumFractionDigits:d,maximumFractionDigits:d}):'—',
  usd=v=>Number.isFinite(v)?fmt(v)+' USDT':'—',pct=v=>Number.isFinite(v)?fmt(v)+'%':'—',date=t=>t?new Date(t).toLocaleString('pt-BR'):'—';
const API='/api/panel/grid-spot';
let fx=null,quote=null,sessions=[],selected=null,backtest=null,series='roi',busy=false,refreshing=false;
const labels={RUNNING:'Em execução',STOPPED:'Encerrado manualmente',STOP_LOSS:'Stop loss atingido',TAKE_PROFIT:'Meta atingida',TRAILING_STOP:'Proteção de recuo atingida',ACCESS_EXPIRED:'Acesso encerrado',BACKTEST_END:'Histórico concluído',INITIAL:'Compra inicial',GRID:'Grid'};
function brl(v){return Number.isFinite(v)&&fx>0?(v*fx).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}):'—';}
function put(id,t){$(id).textContent=t;}
function money(id,v){put(id,usd(v));if($(id+'Brl'))put(id+'Brl',brl(v));}
function color(id,v){$(id).classList.toggle('sm-green',v>0);$(id).classList.toggle('sm-red',v<0);}
function message(t,error=false){put('gsMessage',t);$('gsMessage').dataset.error=String(error);}
async function req(path,body){
 const token=localStorage.getItem('token');if(!token){location.replace('/login.html');throw Error('Sessão encerrada.');}
 const r=await fetch(API+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},cache:'no-store',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(25000)});
 if(r.status===401){location.replace('/login.html');throw Error('Sessão expirada.');}
 let j;try{j=await r.json();}catch(_){throw Error('Não foi possível conectar ao Grid Spot.');}
 if(!r.ok||!j.success)throw Error(j.message||'Falha na consulta.');return j;
}
function config(){const n=id=>Number($(id).value);return {mode:'paper',rangeMode:$('gsRangeMode').value,rangeLow:n('gsRangeLow'),rangeHigh:n('gsRangeHigh'),capital:n('gsCapital'),down:n('gsDown'),up:n('gsUp'),grids:n('gsGrids'),fee:n('gsFee'),stop:n('gsStop'),target:n('gsTarget'),trail:n('gsTrail'),trailStart:n('gsTrailStart'),stopPrice:n('gsStopPrice'),targetPrice:n('gsTargetPrice'),interval:$('gsInterval').value};}
function preview(){
 const c=config(),p=quote?.price;
 put('gsCapitalBrl',brl(c.capital));put('gsPerGrid',c.grids>0?usd(c.capital/c.grids)+' · '+brl(c.capital/c.grids):'—');
 const lo=c.rangeMode==='price'?c.rangeLow:p*(1-c.down/100),hi=c.rangeMode==='price'?c.rangeHigh:p*(1+c.up/100);put('gsLower',Number.isFinite(lo)?usd(lo)+' · '+brl(lo):'—');put('gsUpper',Number.isFinite(hi)?usd(hi)+' · '+brl(hi):'—');
 put('gsRangeLowBrl',brl(c.rangeLow));put('gsRangeHighBrl',brl(c.rangeHigh));
 const width=(hi-lo)/c.grids,fee=c.fee/100,net=den=>((1+width/den)*(1-fee)/(1+fee)-1)*100;
 put('gsYield',c.grids>0&&lo>0&&hi>lo?pct(net(hi-width))+' a '+pct(net(lo)):'—');
}
function setButtons(){const running=sessions.some(s=>s.status==='RUNNING');$('gsStart').disabled=busy||refreshing||!quote||Date.now()-quote.time>60000||running;$('gsBacktest').disabled=busy||refreshing;const current=sessions.find(s=>s.id===selected);$('gsStopBot').hidden=!!backtest||current?.status!=='RUNNING';$('gsStopBot').disabled=busy||refreshing;}
function current(){return backtest?.state||sessions.find(s=>s.id===selected)||null;}
function draw(){
 const s=current(),canvas=$('gsChart'),rect=canvas.getBoundingClientRect(),dpr=Math.min(window.devicePixelRatio||1,2);
 if(!rect.width)return;canvas.width=rect.width*dpr;canvas.height=rect.height*dpr;const ctx=canvas.getContext('2d');ctx.scale(dpr,dpr);
 const w=rect.width,h=rect.height,css=getComputedStyle(canvas),muted=css.getPropertyValue('--sm-muted').trim()||'#657488',border=css.getPropertyValue('--sm-border').trim()||'#ddd',green=css.getPropertyValue('--sm-green').trim()||'#087f62',red=css.getPropertyValue('--sm-red').trim()||'#b42948';
 const points=s?.points||[];ctx.font='11px Arial';ctx.fillStyle=muted;
 if(!points.length){ctx.textAlign='center';ctx.fillText('Nenhum dado para exibir',w/2,h/2);return;}
 const l=12,r=78,t=15,b=29,ww=w-l-r,hh=h-t-b,values=points.map(p=>series==='price'?p.price:series==='pnl'?p.equity-s.config.capital:(p.equity/s.config.capital-1)*100);
 const extras=series==='price'?[s.lower,s.upper]:[0],lo=Math.min(...values,...extras),hi=Math.max(...values,...extras),pad=(hi-lo)*.06||Math.abs(hi)*.01||1,min=lo-pad,max=hi+pad;
 const y=v=>t+(max-v)/(max-min)*hh,x=i=>l+(points.length<=1?ww/2:i/(points.length-1)*ww);
 for(let i=0;i<=4;i++){const value=min+(max-min)*i/4,yy=y(value);ctx.strokeStyle=border;ctx.setLineDash([]);ctx.beginPath();ctx.moveTo(l,yy);ctx.lineTo(w-r,yy);ctx.stroke();ctx.fillStyle=muted;ctx.textAlign='left';ctx.fillText(series==='roi'?pct(value):fmt(value),w-r+5,yy+3);}
 if(series==='price'&&s.status==='RUNNING'){for(const slot of s.slots){ctx.beginPath();ctx.setLineDash([4,5]);ctx.strokeStyle=slot.qty?red:green;ctx.globalAlpha=.55;ctx.moveTo(l,y(slot.qty?slot.high:slot.low));ctx.lineTo(w-r,y(slot.qty?slot.high:slot.low));ctx.stroke();}ctx.setLineDash([]);ctx.globalAlpha=1;}
 if(series!=='price'){ctx.strokeStyle=muted;ctx.setLineDash([4,4]);ctx.beginPath();ctx.moveTo(l,y(0));ctx.lineTo(w-r,y(0));ctx.stroke();ctx.setLineDash([]);}
 ctx.strokeStyle=series==='price'?'#d79b26':values.at(-1)>=0?green:red;ctx.lineWidth=2.4;ctx.beginPath();values.forEach((v,i)=>i?ctx.lineTo(x(i),y(v)):ctx.moveTo(x(i),y(v)));ctx.stroke();ctx.fillStyle=ctx.strokeStyle;ctx.beginPath();ctx.arc(x(values.length-1),y(values.at(-1)),4,0,Math.PI*2);ctx.fill();
 ctx.fillStyle=muted;ctx.textAlign='left';ctx.fillText(new Date(points[0].time).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}),l,h-7);ctx.textAlign='right';ctx.fillText(new Date(points.at(-1).time).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}),w-r,h-7);
}
function render(){
 const s=current();$('gsReturn').hidden=!backtest;$('gsSessions').disabled=!!backtest;
 put('gsResultTitle',backtest?'Resultado do backtest':s?'Grid BTC/USDT · '+(labels[s.status]||s.status):'Minha estratégia');
 put('gsPeriod',backtest?date(backtest.from)+' a '+date(backtest.to)+' · '+backtest.observations+' candles fechados disponíveis':s?'Início: '+date(s.startedAt)+' · Última amostra: '+date(s.lastTime):'Inicie uma simulação ou teste o histórico.');
 for(const [id,key] of [['gsEquity','equity'],['gsPnl','pnl'],['gsRealized','realized'],['gsGridProfit','gridProfit'],['gsFees','fees'],['gsCash','cash'],['gsHold','buyHold']]){money(id,s?.[key]);if(['pnl','realized','gridProfit','buyHold'].includes(key))color(id,s?.[key]);}
 put('gsRoi',pct(s?.roi));color('gsRoi',s?.roi);put('gsMdd',pct(s?.drawdown));put('gsTrades',s?s.buys+' / '+s.sells:'—');
 put('gsBase',s?fmt(s.base,8)+' BTC':'—');put('gsRange',s?fmt(s.lower)+' – '+usd(s.upper):'—');
 put('gsChartNote',s?(series==='price'?'Amostras de preço e níveis de compra/venda pendentes.': 'Patrimônio líquido estimado com taxa de venda; lucro de grid não garante lucro total.'): 'Sem histórico ainda.');
 const levels=$('gsLevels');levels.replaceChildren();
 if(s){for(const slot of [...s.slots].reverse()){const div=document.createElement('div'),side=slot.qty?'SELL':'BUY',title=document.createElement('b'),sub=document.createElement('span');div.className='gs-level';div.dataset.side=s.status==='RUNNING'?side:'';title.textContent=usd(slot.qty?slot.high:slot.low);sub.textContent=s.status==='RUNNING'?(slot.qty?'Venda virtual pendente':'Compra virtual pendente'):'Intervalo '+fmt(slot.low)+' – '+fmt(slot.high);div.append(title,sub);levels.append(div);}
 const outside=s.price<s.lower||s.price>s.upper;put('gsGridNote',s.status!=='RUNNING'?'Sessão encerrada; níveis inativos.':outside?'Preço fora da faixa; as grades continuam fixas.':'Ordens virtuais aguardando cruzamento de preço.');}
 else {const p=document.createElement('p');p.className='sm-muted';p.textContent='Configure a estratégia para ver os níveis.';levels.append(p);put('gsGridNote','Ordens virtuais aguardando cruzamento de preço.');}
 const tbody=$('gsEvents');tbody.replaceChildren();if(!s?.events.length){const tr=tbody.insertRow(),td=tr.insertCell();td.colSpan=7;td.textContent='Nenhuma operação simulada.';}
 else for(const e of [...s.events].reverse()){const tr=tbody.insertRow();[date(e.time),e.side==='BUY'?'Compra':'Venda',labels[e.reason]||e.reason,fmt(e.price),fmt(e.qty,8),fmt(e.fee,4),e.profit===null?'—':fmt(e.profit)].forEach(v=>{tr.insertCell().textContent=v;});tr.cells[1].className=e.side==='BUY'?'sm-green':'sm-red';}
 setButtons();draw();
}
function updateSessions(list){
 sessions=list;const control=$('gsSessions');control.replaceChildren();
 if(!list.length){const option=new Option('Nenhuma sessão','');control.add(option);selected=null;}
 else{if(!list.some(s=>s.id===selected))selected=list.find(s=>s.status==='RUNNING')?.id||list[0].id;for(const s of list)control.add(new Option(date(s.startedAt)+' · '+(labels[s.status]||s.status),s.id));control.value=selected;}
}
async function refresh(){
 if(refreshing||busy)return;refreshing=true;setButtons();
 const [q,ss]=await Promise.allSettled([req('/quote'),req('/sessions')]);
 if(q.status==='fulfilled'){quote=q.value.quote;fx=q.value.brl;money('gsPrice',quote.price);put('gsChange',pct(quote.change));color('gsChange',quote.change);put('gsConnection','Binance · '+new Date(quote.time).toLocaleTimeString('pt-BR'));$('gsConnection').dataset.live='true';}
 else{put('gsConnection','Cotação indisponível');$('gsConnection').dataset.live='false';quote=null;fx=null;money('gsPrice',null);put('gsChange','—');}
 if(ss.status==='fulfilled'){updateSessions(ss.value.sessions);const active=sessions.find(s=>s.status==='RUNNING');if(active&&Date.now()-active.lastTime>60000){put('gsConnection','Simulação aguardando cotação');$('gsConnection').dataset.live='false';}}
 else message(ss.reason.message||'Falha ao atualizar sessões.',true);
 refreshing=false;preview();render();
}
async function action(fn){if(busy||refreshing)return;busy=true;setButtons();message('Processando…');try{await fn();}catch(e){message(e.message,true);}finally{busy=false;setButtons();render();}}
$('gsRangeMode').addEventListener('change',()=>{
 const fixed=$('gsRangeMode').value==='price';$('gsPercentRange').hidden=fixed;$('gsPriceRange').hidden=!fixed;
 for(const id of ['gsRangeLow','gsRangeHigh'])$(id).disabled=!fixed;
 if(fixed&&quote){if(!$('gsRangeLow').value)$('gsRangeLow').value=(quote.price*(1-Number($('gsDown').value)/100)).toFixed(2);if(!$('gsRangeHigh').value)$('gsRangeHigh').value=(quote.price*(1+Number($('gsUp').value)/100)).toFixed(2);}
 preview();
});
$('gsForm').addEventListener('input',preview);
$('gsForm').addEventListener('submit',e=>{e.preventDefault();if($('gsStart').disabled)return;action(async()=>{const r=await req('/start',config());backtest=null;selected=r.session.id;updateSessions([r.session,...sessions]);message('Simulação iniciada. O servidor continua acompanhando mesmo quando você fecha a página.');});});
$('gsBacktest').addEventListener('click',()=>{if(!$('gsForm').reportValidity())return;action(async()=>{backtest=await req('/backtest',config());message('Backtest concluído. Resultado hipotético, sem ordens reais.');});});
$('gsStopBot').addEventListener('click',()=>{if(!selected||!confirm('Encerrar a simulação? O relatório será congelado na última cotação observada. Nenhuma venda real será enviada.'))return;action(async()=>{const r=await req('/'+selected+'/stop',{});updateSessions(sessions.map(s=>s.id===r.session.id?r.session:s));message('Simulação encerrada. Valores virtuais congelados.');});});
$('gsReturn').addEventListener('click',()=>{backtest=null;message('');render();});
$('gsSessions').addEventListener('change',e=>{selected=e.target.value;backtest=null;render();});
document.querySelectorAll('[data-series]').forEach(b=>b.addEventListener('click',()=>{series=b.dataset.series;document.querySelectorAll('[data-series]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));render();}));
new ResizeObserver(draw).observe($('gsChart'));new MutationObserver(draw).observe(document.documentElement,{attributes:true,attributeFilter:['data-cp-theme']});
preview();refresh();setInterval(refresh,15000);
})();
