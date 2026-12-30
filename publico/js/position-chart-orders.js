/* Explicit chart price selection; order validation and submission remain on the existing authenticated routes. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  function chartPrice(raw,format){
    const tick=Number(format?.minMove),precision=Number(format?.precision);
    if(!Number.isFinite(raw)||raw<=0||!Number.isFinite(tick)||tick<=0||!Number.isInteger(precision)||precision<0||precision>18)return null;
    const units=raw/tick;
    if(!Number.isSafeInteger(Math.round(units))||units<0.5)return null;
    const rounded=Math.round(units)*tick;
    return rounded>0?rounded.toFixed(precision):null;
  }
  const decimal=value=>String(value??'').trim().replace(',','.');
  const positive=value=>/^\d{1,24}(?:\.\d{1,18})?$/.test(decimal(value))&&Number(decimal(value))>0;
  // Match the server's 18-decimal fixed-point arithmetic. Floor quantities
  // instead of rounding up into unavailable balance or invalid lot sizes.
  const QTY_SCALE=10n**18n;
  const PORTIONS=[0,25,50,75,100];
  function sizeUnits(value){
    const raw=decimal(value);
    if(!/^\d{1,24}(?:\.\d{1,18})?$/.test(raw))throw Error('Valor decimal inválido');
    const [whole,fraction='']=raw.split('.');
    return BigInt(whole)*QTY_SCALE+BigInt(fraction.padEnd(18,'0'));
  }
  function optionalUnits(value){return value==null||value===''?0n:sizeUnits(value);}
  function sizeText(n){
    const fraction=String(n%QTY_SCALE).padStart(18,'0').replace(/0+$/,'');
    return String(n/QTY_SCALE)+(fraction?'.'+fraction:'');
  }
  function displayQuantity(n){
    const [whole,fraction]=sizeText(n).split('.');
    return whole.replace(/\B(?=(\d{3})+(?!\d))/g,'.')+(fraction?','+fraction:'');
  }
  function sizeRules(c,price){
    if(!c?.sizing)return null;
    try{
      const r=c.sizing,step=sizeUnits(r.step),free=sizeUnits(r.free),p=sizeUnits(price);
      if(step<=0n||p<=0n)return null;
      const maxQty=optionalUnits(r.maxQty),maxCost=optionalUnits(r.maxCost);
      let max=c.side==='BUY'?free*QTY_SCALE/p:free;
      if(maxQty>0n&&max>maxQty)max=maxQty;
      if(maxCost>0n){const costCap=maxCost*QTY_SCALE/p;if(max>costCap)max=costCap;}
      return {max:max-max%step,step,price:p,minQty:optionalUnits(r.minQty),minCost:optionalUnits(r.minCost)};
    }catch(_){return null;}
  }
  function setSizing(c,raw){
    try{
      if(sizeUnits(raw?.step)<=0n||sizeUnits(raw?.free)<0n)return;
      c.sizing=raw;
    }catch(_){/* Manual input stays available when rules are unavailable. */}
  }
  let attachment=null,selected=null,draft=null,context=null,preview=null,busy=false,submitting=false,dialog=null,alertPending=false;
  const references=new Map(),alertLines=new Map();let savedAlerts=[];
  const live=()=>!!attachment&&attachment.isCurrent();
  const valid=c=>!!c&&c===context&&attachment===c.chart&&live();
  const endpoint=(side,action)=>side==='BUY'?'/api/panel/spot-market/'+({options:'balances',preview:'preview',submit:'confirm'}[action]):'/api/panel/manual/order-'+action;
  const quote=c=>c?.quote||'USDT';
  const base=c=>c?.base||c?.symbol?.replace(/USDT$/,'')||'';
  const exchange=c=>c?.exchange||'binance';
  const venue=c=>c?.exchangeName||'Binance';
  const pair=c=>base(c)+' / '+quote(c);
  const permitted=(c,side,type='LIMIT')=>c?.canTrade?c.canTrade(side,type):true;
  const sideName=side=>side==='BUY'?'Compra':'Venda';
  const trigger=()=>$('operationChartOrderPlus'),menu=()=>$('operationChartOrderMenu');
  const menuOpen=()=>!menu().hidden;
  const orderName=c=>sideName(c.side)+(c.type==='STOP_MARKET'?' stop':' limite');
  const displayPrice=p=>String(p).replace('.',',');
  function axisWidth(){
    const width=Number(attachment?.chart.priceScale?.('right')?.width?.());
    return Number.isFinite(width)&&width>0?width:80;
  }
  function updateTrigger(){
    const ready=live()&&!!selected&&!busy&&!submitting;
    trigger().disabled=!ready;trigger().hidden=!selected||!live();
    trigger().setAttribute('aria-expanded',String(menuOpen()));
    $('operationChartOrderLine').hidden=!ready||!menuOpen();
    if(selected&&live())updateLevelLabel();
  }
  function selectedLevel(raw,y){
    if(!live()||busy||submitting||dialog?.open||menuOpen())return false;
    const price=chartPrice(raw,attachment.priceFormat);
    if(!price)return false;
    const host=$('operationChartOrderHost'),height=host.clientHeight;
    const priceY=attachment.series.priceToCoordinate?.(Number(price));
    const exactY=Number.isFinite(priceY)?priceY:y;
    if(!Number.isFinite(exactY)||exactY<0||exactY>height-20||height<40)return false;
    selected={price,y:exactY};
    host.style.setProperty('--cp-chart-axis-width',axisWidth()+'px');
    trigger().style.top=Math.max(22,Math.min(height-22,exactY))+'px';
    $('operationChartOrderLine').style.top=exactY+'px';
    updateTrigger();
    return true;
  }
  function crosshair(param){
    if(!live()||menuOpen()||dialog?.open||!param?.point||!Number.isFinite(param.point.y)||param.point.y<0)return;
    const raw=attachment.series.coordinateToPrice(param.point.y);
    if(raw!==null)selectedLevel(raw,param.point.y);
    // Keep the last valid level when the pointer leaves the canvas for
    // the floating plus; otherwise the action disappears before it can be clicked.
  }
  function click(param){
    if(menuOpen())closeMenu();
    crosshair(param);
  }
  function relativePrice(){
    const price=Number(selected?.price),last=Number(attachment?.currentPrice?.());
    const distance=price>0&&last>0&&Number.isFinite(price)&&Number.isFinite(last)?(price-last)/last*100:null;
    return Number.isFinite(distance)?distance:null;
  }
  function formatDistance(distance){
    if(distance===null)return '—';
    const value=Math.abs(distance)<0.005?0:distance;
    return (value>0?'+':'')+value.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})+'%';
  }
  function direction(distance){return distance===null||Math.abs(distance)<0.005?'flat':distance>0?'up':'down';}
  function updateLevelLabel(){
    const distance=relativePrice(),percent=$('operationChartOrderPercent'),formatted=formatDistance(distance);
    $('operationChartOrderPrice').textContent=displayPrice(selected.price);
    if(percent){percent.textContent=formatted;percent.dataset.direction=direction(distance);}
    trigger().setAttribute('aria-label','Ações no preço '+displayPrice(selected.price)+' '+quote(attachment)+'; '+(distance===null?'variação indisponível':formatted+' em relação ao preço atual'));
  }
  function refreshPrice(){
    if(!live())return;
    if(!selected){
      const last=Number(attachment.currentPrice?.());
      if(Number.isFinite(last)&&last>0)selectedLevel(last,attachment.series.priceToCoordinate?.(last));
    }
    updateTrigger();
    if(menuOpen())updateMenu();
  }
  function menuStatus(message='',error=false){
    const el=$('operationChartMenuStatus');el.textContent=message;el.dataset.error=String(error);el.hidden=!message;
    if(menuOpen())positionMenu();
  }
  function positionMenu(){
    if(!selected||!menuOpen())return;
    const height=$('operationChartOrderHost').clientHeight;
    const menuHeight=menu().offsetHeight||300;
    const below=selected.y+22,above=selected.y-menuHeight-22;
    const top=below+menuHeight<=height-4?below:above>=4?above:Math.max(4,Math.min(height-menuHeight-4,below));
    menu().style.top=top+'px';
  }
  function updateMenu(){
    if(!selected||!live())return;
    const distance=relativePrice(),below=distance!==null&&distance<0;
    $('operationChartOrderPair').textContent=pair(attachment);
    $('operationChartOrderMenuPrice').textContent=displayPrice(selected.price)+' '+quote(attachment);
    const d=$('operationChartOrderDistance');d.textContent=distance===null?'Preço de referência':formatDistance(distance)+' do preço atual';
    d.dataset.direction=direction(distance);
    $('operationChartMenuBuy').disabled=!permitted(attachment,'BUY');
    $('operationChartMenuSell').disabled=!permitted(attachment,'SELL');
    $('operationChartMenuStop').hidden=!below||exchange(attachment)!=='binance';
    $('operationChartMenuStop').disabled=!permitted(attachment,'SELL','STOP_MARKET');
    $('operationChartMenuAlert').hidden=attachment.allowAlert===false;
    $('operationChartMenuAlert').disabled=distance===null||alertPending||attachment.allowAlert===false;
    $('operationChartMenuAlertLabel').textContent=below?'Criar alerta de baixa (≤)':'Criar alerta de alta (≥)';
    $('operationChartMenuDrawLabel').textContent=references.has(selected.price)?'Remover linha horizontal':'Traçar linha horizontal';
    positionMenu();
  }
  function closeMenu(focus=false){
    menu().hidden=true;updateTrigger();
    if(focus&&!trigger().hidden)trigger().focus?.({preventScroll:true});
  }
  function toggleMenu(){
    if(menuOpen()){closeMenu();return;}
    if(!live()||!selected||busy||submitting||dialog?.open)return;
    menu().hidden=false;menuStatus();updateMenu();updateTrigger();
  }
  function choose(side,type='LIMIT'){
    if(!menuOpen()||!selected||!live()||busy||submitting)return;
    if(type==='STOP_MARKET'&&(side!=='SELL'||relativePrice()===null||relativePrice()>=0)){
      menuStatus('Selecione um disparo abaixo do preço atual.',true);return;
    }
    if(!permitted(attachment,side,type)){menuStatus('Selecione uma API ativa e um par negociável.',true);return;}
    const price=selected.price;closeMenu();openAt(side,price,type);
  }
  async function copyPrice(){
    if(!menuOpen()||!selected||!live())return;
    const price=selected.price;
    try{
      if(typeof navigator==='undefined'||!navigator.clipboard?.writeText)throw Error('Clipboard indisponível');
      await navigator.clipboard.writeText(price);
      if(menuOpen()&&selected?.price===price)menuStatus('Preço copiado.');
    }catch(_){if(menuOpen()&&selected?.price===price)menuStatus('Não foi possível copiar: '+price,true);}
  }
  function drawLine(){
    if(!menuOpen()||!selected||!live())return;
    const price=selected.price;
    try{
      if(references.has(price)){attachment.series.removePriceLine(references.get(price));references.delete(price);menuStatus('Linha removida.');}
      else{if(references.size>=20)throw Error('Remova uma linha antes de adicionar outra.');
        references.set(price,attachment.series.createPriceLine({price:Number(price),title:'REFERÊNCIA',color:'#8a789e',lineStyle:2,lineWidth:1,axisLabelVisible:true}));menuStatus('Linha de referência traçada neste gráfico.');}
      updateMenu();
    }catch(e){menuStatus(e.message||'Não foi possível alterar a linha.',true);}
  }
  function syncAlertLines(){
    if(!live())return;
    const enabled=exchange(attachment)==='binance'&&quote(attachment)==='USDT'&&attachment.allowAlert!==false;
    const wanted=new Map(enabled?savedAlerts.filter(a=>!a.triggeredAt&&a.symbol===attachment.symbol&&Number.isFinite(Number(a.target))&&Number(a.target)>0&&['above','below'].includes(a.direction)).map(a=>[String(a.id),a]):[]);
    for(const [id,line] of alertLines)if(!wanted.has(id)){try{attachment.series.removePriceLine(line);}catch(_){}alertLines.delete(id);}
    for(const [id,a] of wanted){
      const opts={price:Number(a.target),title:'ALERTA '+(a.direction==='above'?'↑':'↓'),color:'#9a6acd',lineStyle:2,lineWidth:1,axisLabelVisible:true};
      try{if(alertLines.has(id))alertLines.get(id).applyOptions(opts);else alertLines.set(id,attachment.series.createPriceLine(opts));}catch(_){}
    }
  }
  function setPriceAlerts(rows){savedAlerts=Array.isArray(rows)?rows:[];syncAlertLines();}
  async function createAlert(){
    if(!menuOpen()||!selected||!live()||alertPending||attachment.allowAlert===false)return;
    const distance=relativePrice();if(distance===null)return;
    const chart=attachment,price=selected.price;
    const direction=distance<0?'below':'above';
    alertPending=true;updateMenu();menuStatus('Criando alerta de preço…');
    try{
      const d=await chart.request('/api/panel/controls/alerts',{method:'POST',body:JSON.stringify({symbol:chart.symbol,direction,target:price})});
      if(!d?.success)throw Error(d?.message||'Não foi possível criar o alerta.');
      if(d.alert?.id)setPriceAlerts([...savedAlerts.filter(a=>a.id!==d.alert.id),{symbol:chart.symbol,direction,target:price,...d.alert}]);
      window.cpPriceAlerts?.reload?.();
      if(attachment===chart&&menuOpen()&&selected?.price===price)menuStatus('Alerta criado e salvo em Meus alertas. Use as notificações do celular.');
    }catch(e){if(attachment===chart&&menuOpen()&&selected?.price===price)menuStatus(e.message||'Não foi possível confirmar o alerta.',true);}
    finally{alertPending=false;if(menuOpen())updateMenu();}
  }
  function clearLine(){
    if(draft){try{draft.series.removePriceLine(draft.line);}catch(_){}draft=null;}
  }
  function showLine(c,price){
    if(!valid(c)||!positive(price))return clearLine();
    const options={price:Number(decimal(price)),title:'PRÉVIA '+orderName(c).toUpperCase(),color:c.side==='BUY'?'#087c61':'#ad344e',lineStyle:2,lineWidth:2,axisLabelVisible:true};
    try{
      if(draft?.series===c.chart.series)draft.line.applyOptions(options);
      else{clearLine();draft={series:c.chart.series,line:c.chart.series.createPriceLine(options)};}
    }catch(_){clearLine();}
  }
  function message(text,error=false){
    const e=$('cpChartOrderMessage');e.textContent=text;e.dataset.error=String(error);
  }
  function setBusy(value){
    busy=value;updateTrigger();
    for(const id of ['cpChartOrderReview','cpChartOrderEdit','cpChartOrderPrice','cpChartOrderQty','cpChartOrderConsent'])$(id).disabled=value;
    $('cpChartOrderClose').disabled=submitting;
    $('cpChartOrderConfirm').disabled=value||!$('cpChartOrderConsent').checked;
    syncQuantityControl();
  }
  function clearPreview(){
    preview=null;$('cpChartOrderSummary').hidden=true;$('cpChartOrderConfirmRow').hidden=true;
    $('cpChartOrderConsent').checked=false;$('cpChartOrderConfirm').disabled=true;
  }
  function close(){
    if(submitting)return;
    context=null;clearLine();clearPreview();setBusy(false);
    if(dialog.open)dialog.close();updateTrigger();
  }
  function make(){
    if(dialog)return;
    dialog=document.createElement('dialog');dialog.id='cp-chart-order-dialog';dialog.setAttribute('aria-labelledby','cpChartOrderTitle');
    dialog.innerHTML=`<header><h2 id="cpChartOrderTitle"></h2><button type="button" id="cpChartOrderClose">Fechar</button></header>
      <div class="cp-chart-order-body">
        <div id="cpChartOrderBalance" class="cp-chart-order-box" aria-live="polite"></div>
        <form id="cpChartOrderForm" hidden>
          <label><span id="cpChartOrderPriceLabel">Preço limite (USDT)</span><input id="cpChartOrderPrice" inputmode="decimal" autocomplete="off" required></label>
          <label><span>Quantidade (<span id="cpChartOrderAsset"></span>)</span><input id="cpChartOrderQty" inputmode="decimal" autocomplete="off" required placeholder="0"></label>
          <div id="cpChartOrderSizing" class="cp-chart-order-sizing" hidden>
            <div class="cp-chart-order-percent-head"><label for="cpChartOrderRange">Percentual do máximo negociável</label><output id="cpChartOrderPercent" for="cpChartOrderRange">0%</output></div>
            <input id="cpChartOrderRange" class="cp-chart-order-range" type="range" min="0" max="100" step="1" value="0" aria-label="Percentual da quantidade negociável" disabled>
            <div class="cp-chart-order-portions" role="group" aria-label="Selecionar percentual">
              <button type="button" id="cpChartOrderPct0" aria-pressed="false" disabled>0%</button>
              <button type="button" id="cpChartOrderPct25" aria-pressed="false" disabled>25%</button>
              <button type="button" id="cpChartOrderPct50" aria-pressed="false" disabled>50%</button>
              <button type="button" id="cpChartOrderPct75" aria-pressed="false" disabled>75%</button>
              <button type="button" id="cpChartOrderPct100" aria-pressed="false" disabled>100%</button>
            </div>
            <p id="cpChartOrderMaximum" class="cp-chart-order-maximum"></p>
            <p id="cpChartOrderSizingNote" class="cp-chart-order-sizing-note" role="status" hidden></p>
          </div>
          <div id="cpChartOrderEstimate" class="cp-chart-order-box"></div>
          <p class="cp-chart-order-muted" id="cpChartOrderHelp"></p>
          <button type="submit" id="cpChartOrderReview" class="cp-chart-order-primary">Revisar ordem</button>
        </form>
        <div id="cpChartOrderSummary" class="cp-chart-order-box" hidden></div>
        <div id="cpChartOrderConfirmRow" hidden>
          <label class="cp-chart-order-consent"><input type="checkbox" id="cpChartOrderConsent"><span>Confirmo os dados e autorizo o envio de uma ordem real à <span id="cpChartOrderVenue">Binance</span>.</span></label>
          <div class="cp-chart-order-buttons"><button type="button" id="cpChartOrderEdit">Editar</button><button type="button" id="cpChartOrderConfirm" class="cp-chart-order-primary" disabled>Confirmar ordem real</button></div>
        </div>
        <p id="cpChartOrderMessage" role="status" aria-live="polite"></p>
      </div>`;
    document.body.append(dialog);
    $('cpChartOrderClose').onclick=close;
    dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
    dialog.addEventListener('close',()=>{if(!dialog.open&&!submitting){context=null;clearLine();clearPreview();setBusy(false);}});
    $('cpChartOrderForm').onsubmit=review;
    $('cpChartOrderForm').oninput=event=>{
      const id=event.target?.id;
      if(id==='cpChartOrderRange'){selectPercent(event.target.value);return;}
      if(!valid(context)||busy)return;
      if(id==='cpChartOrderQty')context.percentSelection=null;
      clearPreview();syncQuantityControl(id==='cpChartOrderPrice');updateEstimate();
      if(id==='cpChartOrderPrice')showLine(context,$('cpChartOrderPrice').value);
      message('');
    };
    for(const n of PORTIONS)$('cpChartOrderPct'+n).onclick=()=>selectPercent(n);
    $('cpChartOrderConsent').onchange=()=>{$('cpChartOrderConfirm').disabled=busy||!$('cpChartOrderConsent').checked;};
    $('cpChartOrderEdit').onclick=()=>{clearPreview();$('cpChartOrderForm').hidden=false;message('');};
    $('cpChartOrderConfirm').onclick=submit;
  }
  function quoteAmount(value,c){
    const n=Number(value);if(!Number.isFinite(n)||n<0)return '—';
    const usdt=n.toLocaleString('pt-BR',{maximumFractionDigits:18})+' '+quote(c.chart);
    const fx=c.chart.fx?.();return fx>0?usdt+' (≈ '+(n*fx).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})+')':usdt+' (BRL indisponível)';
  }
  function syncQuantityControl(applyPercent=false){
    const c=context,wrap=$('cpChartOrderSizing'),range=$('cpChartOrderRange');
    wrap.hidden=!c?.sizing;
    const rule=valid(c)?sizeRules(c,$('cpChartOrderPrice').value):null;
    const available=!!rule&&rule.max>0n;
    const enabled=available&&!busy&&!submitting;
    range.disabled=!enabled;
    for(const n of PORTIONS)$('cpChartOrderPct'+n).disabled=!enabled;
    let amount=0n,note='',invalidQuantity=false;
    if(applyPercent&&rule&&c.percentSelection!==null){
      const raw=rule.max*BigInt(c.percentSelection)/100n;
      $('cpChartOrderQty').value=sizeText(raw-raw%rule.step);
    }
    const input=$('cpChartOrderQty').value;
    try{amount=input?sizeUnits(input):0n;}catch(_){invalidQuantity=true;}
    if(!rule){
      $('cpChartOrderMaximum').textContent=c?.sizing?'Informe um preço válido para calcular o máximo.':'';
    }else{
      $('cpChartOrderMaximum').textContent='Máximo por ordem: '+displayQuantity(rule.max)+' '+base(c.chart);
      if(rule.max<=0n)note='Saldo livre insuficiente para o incremento de quantidade do par.';
      else if(invalidQuantity)note='Informe uma quantidade decimal válida.';
      else if(amount>rule.max)note='Quantidade acima do máximo calculado com o saldo livre.';
      else if(amount>0n&&amount%rule.step!==0n)note='A quantidade precisa respeitar o incremento de '+sizeText(rule.step)+'.';
      else if(amount>0n&&rule.minQty>0n&&amount<rule.minQty)note='Quantidade abaixo do mínimo de '+sizeText(rule.minQty)+'.';
      else if(amount>0n&&rule.minCost>0n&&amount*rule.price/QTY_SCALE<rule.minCost)note='Total estimado abaixo do mínimo de '+sizeText(rule.minCost)+' '+quote(c.chart)+'.';
    }
    const above=available&&amount>rule.max;
    const ratio=available?Number((amount*100n+rule.max/2n)/rule.max):0;
    const percent=available&&c.percentSelection!==null?c.percentSelection:Math.max(0,Math.min(100,ratio));
    range.value=String(percent);range.style.setProperty('--cp-order-percent',percent+'%');
    $('cpChartOrderPercent').textContent=(above?'>100':percent)+'%';
    range.setAttribute('aria-valuetext',percent+' por cento do máximo negociável');
    for(const n of PORTIONS)$('cpChartOrderPct'+n).setAttribute('aria-pressed',String(!above&&!invalidQuantity&&available&&percent===n));
    const hint=$('cpChartOrderSizingNote');hint.textContent=note;hint.hidden=!note;
  }
  function selectPercent(value){
    const c=context,n=Number(value);
    if(!valid(c)||busy||submitting||!Number.isInteger(n)||n<0||n>100)return;
    const rule=sizeRules(c,$('cpChartOrderPrice').value);
    if(!rule||rule.max<=0n)return;
    c.percentSelection=n;clearPreview();syncQuantityControl(true);updateEstimate();message('');
  }
  function updateEstimate(){
    const c=context,p=$('cpChartOrderPrice').value,q=$('cpChartOrderQty').value;
    $('cpChartOrderEstimate').textContent=(c?.type==='STOP_MARKET'?'Total teórico no disparo: ':'Total bruto estimado: ')+(c&&positive(p)&&positive(q)?quoteAmount(Number(decimal(p))*Number(decimal(q)),c):'—');
  }
  async function call(c,action,body){
    const path=endpoint(c.side,action);
    const q={accountId:c.accountId,symbol:c.symbol,...(c.side==='BUY'?{exchange:exchange(c.chart)}:{})};
    const options=body?{method:'POST',body:JSON.stringify({...q,...body})}:{};
    if(typeof AbortSignal!=='undefined'&&AbortSignal.timeout)options.signal=AbortSignal.timeout(action==='submit'?90000:30000);
    const result=await c.chart.request(path+(body?'':'?'+new URLSearchParams(q)),options);
    if(!result?.success)throw new Error(result?.message||'Resposta não confirmada pela '+venue(c.chart)+'.');
    return result;
  }
  async function open(c,price){
    make();context=c;c.sizing=null;c.percentSelection=null;preview=null;dialog.dataset.side=c.side;
    $('cpChartOrderTitle').textContent=orderName(c)+' · '+pair(c.chart);
    $('cpChartOrderConfirm').textContent='Confirmar '+sideName(c.side).toLowerCase()+' real';
    $('cpChartOrderAsset').textContent=base(c.chart);$('cpChartOrderVenue').textContent=venue(c.chart);
    $('cpChartOrderPriceLabel').textContent=(c.type==='STOP_MARKET'?'Preço de disparo':'Preço limite')+' ('+quote(c.chart)+')';
    $('cpChartOrderHelp').textContent=c.type==='STOP_MARKET'?'Quando o mercado atingir o gatilho abaixo do preço atual, a Binance enviará uma venda a mercado. O preço da execução pode diferir do disparo.':'Ordem Spot limite. Se o preço for negociável agora, pode executar imediatamente. Caso contrário, permanece aberta até executar ou ser cancelada.';
    $('cpChartOrderForm').hidden=true;$('cpChartOrderBalance').textContent='Consultando saldo da API selecionada…';
    $('cpChartOrderPrice').value=price;$('cpChartOrderQty').value='';
    clearPreview();updateEstimate();message('');setBusy(true);
    if(!dialog.open)dialog.showModal();showLine(c,price);
    try{
      const d=await call(c,'options');if(!valid(c))return;
      if(c.side==='BUY'){
        if(!d.tradeEnabled)throw new Error('Negociação real indisponível para esta API.');
        if(!d.balances||!(Number(d.balances.quote)>0))throw new Error('Saldo livre de '+quote(c.chart)+' insuficiente.');
        c.accountName=d.accountName;
        setSizing(c,{free:d.balances.quote,step:d.rules?.step,maxQty:d.rules?.maxQty,minQty:d.rules?.minQty,maxCost:d.rules?.maxCost,minCost:d.rules?.minCost});
        $('cpChartOrderBalance').textContent=c.accountName+' · '+venue(c.chart)+' Spot\nSaldo livre: '+quoteAmount(d.balances.quote,c);
      }else{
        const o=d.options;if(!o?.available?.includes(c.type))throw new Error('Tipo de ordem indisponível neste par.');
        if(o.robotRunning)throw new Error('Pare o robô antes de criar uma ordem manual.');
        if(!(Number(o.free)>0))throw new Error('Sem saldo livre para vender; as ordens existentes não serão canceladas.');
        c.accountName=o.accountName;
        setSizing(c,{free:o.free,step:o.step,maxQty:o.maxQty,minQty:o.minQty,maxCost:c.type==='STOP_MARKET'?o.maxMarketNotional:o.maxNotional,minCost:c.type==='STOP_MARKET'?null:o.minNotional});
        $('cpChartOrderBalance').textContent=c.accountName+' · Binance Spot\nSaldo livre: '+o.free+' '+o.baseAsset+'\nSaldo bloqueado: '+o.locked+' '+o.baseAsset+'\nIncremento de quantidade: '+o.step;
      }
      $('cpChartOrderForm').hidden=false;
    }catch(e){if(valid(c)){$('cpChartOrderBalance').textContent='Não foi possível preparar a ordem.';message(e.message,true);}}
    finally{if(valid(c))setBusy(false);}
  }
  async function review(e){
    e.preventDefault();const c=context;if(!valid(c)||busy)return;
    const price=decimal($('cpChartOrderPrice').value),quantity=decimal($('cpChartOrderQty').value);
    if(!positive(price)||!positive(quantity)){message('Informe preço e quantidade válidos.',true);return;}
    clearPreview();message('Validando saldo e regras da '+venue(c.chart)+'…');setBusy(true);
    try{
      const d=await call(c,'preview',{type:c.type,quantity,...(c.type==='STOP_MARKET'?{stopPrice:price}:{price})});if(!valid(c))return;
      const p=d.preview;if(!p?.id||!(Number(p.expiresIn)>0))throw new Error('Prévia inválida. Nenhuma ordem enviada.');
      const v=c.side==='BUY'?{limit:p.price,qty:p.quantity,total:p.budget,last:p.last,base:p.base}:{limit:c.type==='STOP_MARKET'?p.params?.stopPrice:p.params?.price,qty:p.params?.quantity,total:p.estimated,last:p.price,base:p.baseAsset};
      if(!positive(v.limit)||!positive(v.qty)||!positive(v.last)||!positive(v.total))throw new Error('Prévia incompleta. Nenhuma ordem enviada.');
      const immediate=c.type==='LIMIT'&&(c.side==='BUY'?Number(v.limit)>=Number(v.last):Number(v.limit)<=Number(v.last));
      preview={id:p.id,expires:Date.now()+Number(p.expiresIn)*1000,context:c};
      showLine(c,v.limit);
      $('cpChartOrderSummary').textContent=[
        'Revise a ordem REAL · '+orderName(c).toUpperCase(),
        'Conta: '+p.accountName,'Par: '+c.symbol,(c.type==='STOP_MARKET'?'Preço de disparo: ':'Preço limite: ')+v.limit+' '+quote(c.chart),
        'Quantidade: '+v.qty+' '+v.base,'Total bruto: '+quoteAmount(v.total,c),
        'Preço atual na consulta: '+v.last+' '+quote(c.chart),
        c.type==='STOP_MARKET'?'O gatilho envia venda a mercado: o preço final não é garantido.':immediate?'Atenção: o limite pode permitir execução imediata.':'A execução depende de o mercado atingir um preço compatível.',
        'Taxas podem alterar o resultado. Prévia válida por '+p.expiresIn+' segundos.'
      ].join('\n');
      $('cpChartOrderForm').hidden=true;$('cpChartOrderSummary').hidden=false;$('cpChartOrderConfirmRow').hidden=false;message('Nenhuma ordem enviada ainda.');
    }catch(err){if(valid(c))message(err.message,true);}
    finally{if(valid(c))setBusy(false);}
  }
  async function submit(){
    const c=context,p=preview;
    if(!valid(c)||busy||!p||p.context!==c||!$('cpChartOrderConsent').checked)return;
    if(Date.now()>=p.expires){clearPreview();$('cpChartOrderForm').hidden=false;message('Prévia expirada. Revise novamente.',true);return;}
    clearPreview();submitting=true;setBusy(true);updateTrigger();message('Enviando uma única ordem real. Aguarde a confirmação…');
    try{
      const d=await call(c,'submit',{previewId:p.id,confirmation:c.side==='BUY'?'CONFIRMAR COMPRA REAL':'CONFIRMAR ORDEM REAL'});
      const order=c.side==='BUY'?d.order:d;
      if(!order||(!order.orderId&&!order.clientOrderId&&!order.id))throw new Error('Resposta sem identificador de ordem.');
      const state=c.side==='BUY'?order.state:order.status;
      const statusLabels={OPEN:'ABERTA',NEW:'ABERTA',PARTIAL:'PARCIALMENTE EXECUTADA',PARTIALLY_FILLED:'PARCIALMENTE EXECUTADA',FILLED:'EXECUTADA',ACEITA:'ACEITA',UNKNOWN:'SEM CONFIRMAÇÃO',SENDING:'EM ENVIO',REJECTED:'REJEITADA',CANCELLED:'CANCELADA',CANCELED:'CANCELADA',EXPIRED:'EXPIRADA'};
      const status=statusLabels[state]||state||'ACEITA';
      const id=order.orderId||order.clientOrderId||order.id;
      if(['UNKNOWN','SENDING','REJECTED','CANCELLED','CANCELED','EXPIRED'].includes(state))message('Situação da ordem: '+status+' · ID '+id+'. Consulte o histórico antes de tentar novamente.',true);
      else message('Resposta da '+venue(c.chart)+': '+status+' · ID '+id+'. Acompanhe a execução nas ordens.');
      if(live()&&attachment===c.chart)void Promise.resolve(c.chart.refresh()).catch(()=>{});
    }catch(e){message(e.message+' Confira as ordens e o histórico na '+venue(c.chart)+' antes de tentar novamente. Não houve reenvio automático.',true);}
    finally{clearLine();submitting=false;setBusy(false);updateTrigger();}
  }
  // Explicit quick action from another control; never submits an order.
  function openAt(side,raw,type='LIMIT'){
    if(!live()||busy||submitting||dialog?.open||!['BUY','SELL'].includes(side)||!['LIMIT','STOP_MARKET'].includes(type)||!permitted(attachment,side,type))return false;
    const price=chartPrice(Number(raw),attachment.priceFormat);
    if(!price||type==='STOP_MARKET'&&(side!=='SELL'||exchange(attachment)!=='binance'||!(Number(price)<Number(attachment.currentPrice?.()))))return false;
    if(side==='SELL'&&exchange(attachment)!=='binance')return false;
    const c={chart:attachment,side,type,accountId:attachment.accountId,symbol:attachment.symbol};
    closeMenu();void open(c,price);return true;
  }
  function detach(){
    if(attachment){
      attachment.chart.unsubscribeClick?.(click);attachment.chart.unsubscribeCrosshairMove?.(crosshair);
      for(const line of references.values())try{attachment.series.removePriceLine(line);}catch(_){}
      for(const line of alertLines.values())try{attachment.series.removePriceLine(line);}catch(_){}
    }
    references.clear();alertLines.clear();clearLine();attachment=null;selected=null;closeMenu();
    if(dialog?.open&&!submitting)close();
  }
  function attach(c){
    detach();attachment=c;syncAlertLines();
    c.chart.subscribeClick?.(click);c.chart.subscribeCrosshairMove?.(crosshair);
    // The most recent real price is the initial accessible target. Hover/click
    // moves it; a tap on mobile also selects a level without submitting anything.
    const initial=()=>{
      if(attachment!==c||selected||!live())return;
      const price=Number(c.currentPrice?.());selectedLevel(price,c.series.priceToCoordinate?.(price));
    };
    initial();if(!selected&&typeof requestAnimationFrame==='function')requestAnimationFrame(initial);
    updateTrigger();
  }
  if(!trigger()||!menu())return;
  trigger().onclick=toggleMenu;
  $('operationChartOrderDismiss').onclick=()=>closeMenu(true);
  $('operationChartMenuBuy').onclick=()=>choose('BUY');
  $('operationChartMenuSell').onclick=()=>choose('SELL');
  $('operationChartMenuStop').onclick=()=>choose('SELL','STOP_MARKET');
  $('operationChartMenuCopy').onclick=copyPrice;
  $('operationChartMenuDraw').onclick=drawLine;
  $('operationChartMenuAlert').onclick=createAlert;
  document.addEventListener('pointerdown',event=>{
    if(menuOpen()&&!menu().contains(event.target)&&!trigger().contains(event.target))closeMenu();
  });
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&menuOpen()){event.preventDefault();closeMenu(true);}
  });
  ($('operationChartTV')||$('smChart')).addEventListener('wheel',()=>{if(menuOpen())closeMenu();},{passive:true});
  window.cpChartOrders={attach,detach,openAt,refreshPrice,setPriceAlerts};
  // If the initial chart finished while deferred scripts loaded, bind it now.
  if(typeof bindOperationChartOrders==='function'&&typeof operationChartState!=='undefined'&&operationChartState&&typeof operationTVChart!=='undefined'&&operationTVChart)bindOperationChartOrders(operationChartState);
})();
