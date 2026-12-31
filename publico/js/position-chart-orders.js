/* Explicit chart price selection; order validation and submission remain on the existing authenticated routes. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const lineStyle=opts=>globalThis.cpChartFills?.priceLine(opts)||opts;
  const createLine=(series,opts)=>globalThis.cpChartFills?globalThis.cpChartFills.createLine(series,opts):series.createPriceLine(opts);
  const removeLine=(series,line)=>globalThis.cpChartFills?globalThis.cpChartFills.removeLine(series,line):series.removePriceLine(line);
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
  function quantityStep(c){
    try{const step=sizeUnits(c?.sizing?.step||c?.chart?.quantityStep);if(step>0n)return step;}catch(_){}
    return 1n;
  }
  function activeSizing(c){
    if(!c)return null;
    if(c.mode!=='simulation')return c.sizing;
    if(!positive(c.virtualBalance))return null;
    return {free:decimal(c.virtualBalance),step:sizeText(quantityStep(c))};
  }
  function sizeRules(c,price){
    const sizing=activeSizing(c);if(!sizing)return null;
    try{
      const r=sizing,step=sizeUnits(r.step),free=sizeUnits(r.free),p=sizeUnits(price);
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
    trigger().disabled=!ready;trigger().hidden=!selected||!live()||selected.offscreen===true;
    trigger().setAttribute('aria-expanded',String(menuOpen()));
    $('operationChartOrderLine').hidden=!selected||!live()||selected.offscreen===true;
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
  function railCursor(height){
    if(!live()||!selected)return null;
    const y=attachment.series.priceToCoordinate(Number(selected.price));
    const visible=Number.isFinite(y)&&y>=0&&y<=height-2;
    selected.offscreen=!visible;
    trigger().hidden=!visible;$('operationChartOrderLine').hidden=!visible;
    const host=$('operationChartOrderHost'),axis=axisWidth()+'px';
    if(host.style.getPropertyValue('--cp-chart-axis-width')!==axis)host.style.setProperty('--cp-chart-axis-width',axis);
    if(!visible){if(menuOpen())closeMenu();return null;}
    selected.y=y;$('operationChartOrderLine').style.top=y+'px';
    return {node:trigger(),y,height:trigger().offsetHeight||34,color:'#c69b2e',title:'Preço selecionado',onPlace:()=>{if(menuOpen())positionMenu();}};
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
    const anchor=Number.parseFloat(trigger().style.top)||selected.y,half=(trigger().offsetHeight||34)/2+4;
    const below=anchor+half,above=anchor-menuHeight-half;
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
    const opportunity=$('operationChartMenuOpportunity');if(opportunity)opportunity.hidden=typeof attachment.addOpportunityTarget!=='function';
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
      if(references.has(price)){removeLine(attachment.series,references.get(price));references.delete(price);menuStatus('Linha removida.');}
      else{if(references.size>=20)throw Error('Remova uma linha antes de adicionar outra.');
        references.set(price,createLine(attachment.series,lineStyle({price:Number(price),title:'REFERÊNCIA',color:'#8a789e',lineStyle:2,lineWidth:1,axisLabelVisible:true})));menuStatus('Linha de referência traçada neste gráfico.');}
      updateMenu();
    }catch(e){menuStatus(e.message||'Não foi possível alterar a linha.',true);}
  }
  function syncAlertLines(){
    if(!live())return;
    const enabled=exchange(attachment)==='binance'&&quote(attachment)==='USDT'&&attachment.allowAlert!==false;
    const wanted=new Map(enabled?savedAlerts.filter(a=>!a.triggeredAt&&a.symbol===attachment.symbol&&Number.isFinite(Number(a.target))&&Number(a.target)>0&&['above','below'].includes(a.direction)).map(a=>[String(a.id),a]):[]);
    for(const [id,line] of alertLines)if(!wanted.has(id)){try{removeLine(attachment.series,line);}catch(_){}alertLines.delete(id);}
    for(const [id,a] of wanted){
      const opts=lineStyle({price:Number(a.target),title:'ALERTA '+(a.direction==='above'?'↑':'↓'),color:'#9a6acd',lineStyle:2,lineWidth:1,axisLabelVisible:true});
      try{if(alertLines.has(id))alertLines.get(id).applyOptions(opts);else alertLines.set(id,createLine(attachment.series,opts));}catch(_){}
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
    if(draft){try{removeLine(draft.series,draft.line);}catch(_){}draft=null;}
  }
  function showLine(c,price){
    if(!valid(c)||!positive(price))return clearLine();
    const options={price:Number(decimal(price)),title:(c.mode==='simulation'?'SIMULAÇÃO ':'PRÉVIA ')+orderName(c).toUpperCase(),color:c.side==='BUY'?'#087c61':'#ad344e',lineStyle:2,lineWidth:2,axisLabelVisible:true};
    try{
      if(draft?.series===c.chart.series)draft.line.applyOptions(options);
      else{clearLine();draft={series:c.chart.series,line:createLine(c.chart.series,options)};}
    }catch(_){clearLine();}
  }
  function message(text,error=false){
    const e=$('cpChartOrderMessage');e.textContent=text;e.dataset.error=String(error);
  }
  function setBusy(value){
    busy=value;updateTrigger();
    for(const id of ['cpChartOrderEdit','cpChartOrderPrice','cpChartOrderQty','cpChartOrderTotal','cpChartOrderSimBalance','cpChartOrderEntry','cpChartOrderConsent','cpChartOrderSimMode'])$(id).disabled=value;
    $('cpChartOrderRealMode').disabled=value||!context?.realReady;
    $('cpChartOrderReview').disabled=value||context?.mode!=='real'||!context?.realReady;
    $('cpChartOrderClose').disabled=submitting;
    $('cpChartOrderConfirm').disabled=value||context?.mode!=='real'||!context?.realReady||!$('cpChartOrderConsent').checked;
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
        <div class="cp-chart-order-mode" role="group" aria-label="Modo de negociação">
          <button type="button" id="cpChartOrderRealMode" aria-pressed="true">Ordem real</button>
          <button type="button" id="cpChartOrderSimMode" aria-pressed="false">Simular valores</button>
        </div>
        <div id="cpChartOrderBalance" class="cp-chart-order-box" aria-live="polite"></div>
        <form id="cpChartOrderForm" hidden>
          <label><span id="cpChartOrderPriceLabel">Preço limite (USDT)</span><input id="cpChartOrderPrice" inputmode="decimal" autocomplete="off" required></label>
          <label><span>Quantidade (<span id="cpChartOrderAsset"></span>)</span><input id="cpChartOrderQty" inputmode="decimal" autocomplete="off" required placeholder="0"></label>
          <label><span>Total (<span id="cpChartOrderTotalAsset"></span>)</span><input id="cpChartOrderTotal" inputmode="decimal" autocomplete="off" placeholder="0,00"></label>
          <label id="cpChartOrderSimBalanceRow" hidden><span>Saldo virtual (<span id="cpChartOrderSimAsset"></span>) · opcional</span><input id="cpChartOrderSimBalance" inputmode="decimal" autocomplete="off" placeholder="Informe para usar os percentuais"></label>
          <label id="cpChartOrderEntryRow" hidden><span>Preço de entrada simulado (<span id="cpChartOrderEntryAsset"></span>) · opcional</span><input id="cpChartOrderEntry" inputmode="decimal" autocomplete="off" placeholder="Para estimar ganho ou perda"></label>
          <div id="cpChartOrderSizing" class="cp-chart-order-sizing" hidden>
            <div class="cp-chart-order-percent-head"><label for="cpChartOrderRange"><span id="cpChartOrderPercentLabel">Percentual do máximo negociável</span></label><output id="cpChartOrderPercent" for="cpChartOrderRange">0%</output></div>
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
          <div id="cpChartOrderProfit" class="cp-chart-order-box" hidden></div>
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
      if(id==='cpChartOrderQty'||id==='cpChartOrderTotal'){context.percentSelection=null;context.lastSizingInput=id==='cpChartOrderTotal'?'total':'quantity';}
      if(id==='cpChartOrderSimBalance')context.virtualBalance=$('cpChartOrderSimBalance').value;
      clearPreview();
      if(context.lastSizingInput==='total'&&(id==='cpChartOrderTotal'||id==='cpChartOrderPrice'))quantityFromTotal(context);
      syncQuantityControl(id==='cpChartOrderPrice'||id==='cpChartOrderSimBalance');updateEstimate();
      if(id==='cpChartOrderPrice')showLine(context,$('cpChartOrderPrice').value);
      message('');
    };
    for(const n of PORTIONS)$('cpChartOrderPct'+n).onclick=()=>selectPercent(n);
    $('cpChartOrderRealMode').onclick=()=>{if(valid(context)&&!busy&&!submitting&&context.realReady&&context.mode!=='real'&&permitted(context.chart,context.side,context.type))setMode(context,'real',true);};
    $('cpChartOrderSimMode').onclick=()=>{if(valid(context)&&!busy&&!submitting&&context.mode!=='simulation')setMode(context,'simulation');};
    $('cpChartOrderConsent').onchange=()=>{$('cpChartOrderConfirm').disabled=busy||context?.mode!=='real'||!context?.realReady||!$('cpChartOrderConsent').checked;};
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
    const sizing=activeSizing(c);wrap.hidden=!sizing;
    const simulated=c?.mode==='simulation';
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
      $('cpChartOrderMaximum').textContent=sizing?'Informe um preço válido para calcular o máximo.':'';
    }else{
      $('cpChartOrderMaximum').textContent=(simulated?'Quantidade de referência: ':'Máximo por ordem: ')+displayQuantity(rule.max)+' '+base(c.chart);
      if(rule.max<=0n)note=simulated?'Saldo virtual abaixo do incremento de quantidade.':'Saldo livre insuficiente para o incremento de quantidade do par.';
      else if(invalidQuantity)note='Informe uma quantidade decimal válida.';
      else if(amount>rule.max)note=simulated?'Quantidade acima do saldo virtual informado.':'Quantidade acima do máximo calculado com o saldo livre.';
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
    c.percentSelection=n;c.lastSizingInput='quantity';clearPreview();syncQuantityControl(true);updateEstimate();message('');
  }
  function quantityFromTotal(c){
    const total=$('cpChartOrderTotal').value,price=$('cpChartOrderPrice').value;
    try{
      if(!positive(price)||!positive(total)){ $('cpChartOrderQty').value='';return;}
      const raw=sizeUnits(total)*QTY_SCALE/sizeUnits(price),step=quantityStep(c);
      $('cpChartOrderQty').value=sizeText(raw-raw%step);
    }catch(_){$('cpChartOrderQty').value='';}
  }
  function updateEstimate(){
    const c=context,p=$('cpChartOrderPrice').value,q=$('cpChartOrderQty').value,profit=$('cpChartOrderProfit');
    const validValues=!!c&&positive(p)&&positive(q),simulated=c?.mode==='simulation';
    let total=null;
    if(validValues)try{total=sizeText(sizeUnits(p)*sizeUnits(q)/QTY_SCALE);}catch(_){}
    if(c?.lastSizingInput!=='total')$('cpChartOrderTotal').value=total??(q==='0'?'0':'');
    $('cpChartOrderEstimate').textContent=(simulated?'Total simulado: ':c?.type==='STOP_MARKET'?'Total teórico no disparo: ':'Total bruto estimado: ')+(total!==null?quoteAmount(total,c):'—');
    const entry=$('cpChartOrderEntry').value;
    profit.hidden=!(simulated&&c.side==='SELL'&&validValues&&positive(entry));
    if(!profit.hidden){
      const entryUnits=sizeUnits(entry),delta=sizeUnits(p)-entryUnits,gain=delta*sizeUnits(q)/QTY_SCALE,pct=Number(delta)/Number(entryUnits)*100;
      profit.textContent='Resultado bruto simulado: '+(gain<0n?'−':gain>0n?'+':'')+quoteAmount(sizeText(gain<0n?-gain:gain),c)+' · '+(pct>0?'+':'')+pct.toFixed(2).replace('.',',')+'% (sem taxas)';
      profit.dataset.direction=gain<0n?'negative':gain>0n?'positive':'flat';
    }else profit.textContent='';
  }
  function setMode(c,mode,reset=false){
    if(!valid(c)||mode==='real'&&!c.realReady)return;
    clearPreview();c.mode=mode;dialog.dataset.mode=mode;
    const sim=mode==='simulation';c.percentSelection=null;
    if(reset){c.lastSizingInput='quantity';$('cpChartOrderQty').value='';$('cpChartOrderTotal').value='';}
    $('cpChartOrderRealMode').setAttribute('aria-pressed',String(!sim));$('cpChartOrderSimMode').setAttribute('aria-pressed',String(sim));
    $('cpChartOrderTitle').textContent=(sim?'Simulação de '+sideName(c.side).toLowerCase():orderName(c))+' · '+pair(c.chart);
    $('cpChartOrderSimBalanceRow').hidden=!sim;$('cpChartOrderEntryRow').hidden=!sim||c.side!=='SELL';
    $('cpChartOrderPercentLabel').textContent=sim?'Percentual do saldo virtual':'Percentual do máximo negociável';
    $('cpChartOrderBalance').textContent=(c.balanceText||'Dados reais de saldo não consultados.')+(sim?'\nSIMULAÇÃO · nenhuma ordem será enviada.'+(c.realReason?'\n'+c.realReason:''):'');
    $('cpChartOrderHelp').textContent=sim?'Valores hipotéticos, sem envio de ordem. Os resultados não incluem taxas nem garantem execução.':c.type==='STOP_MARKET'?'Quando o mercado atingir o gatilho abaixo do preço atual, a Binance enviará uma venda a mercado. O preço da execução pode diferir do disparo.':'Ordem Spot limite. Se o preço for negociável agora, pode executar imediatamente. Caso contrário, permanece aberta até executar ou ser cancelada.';
    $('cpChartOrderReview').hidden=sim;$('cpChartOrderForm').hidden=false;message('');setBusy(false);updateEstimate();showLine(c,$('cpChartOrderPrice').value);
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
  async function open(c,price,simulationOnly=false){
    make();context=c;c.sizing=null;c.percentSelection=null;c.realReady=false;c.realReason='';c.balanceText='';c.virtualBalance='';c.lastSizingInput='quantity';c.mode=simulationOnly?'simulation':'real';preview=null;dialog.dataset.side=c.side;dialog.dataset.mode=c.mode;
    $('cpChartOrderTitle').textContent=orderName(c)+' · '+pair(c.chart);
    $('cpChartOrderConfirm').textContent='Confirmar '+sideName(c.side).toLowerCase()+' real';
    $('cpChartOrderAsset').textContent=base(c.chart);$('cpChartOrderVenue').textContent=venue(c.chart);
    $('cpChartOrderTotalAsset').textContent=quote(c.chart);$('cpChartOrderSimAsset').textContent=c.side==='BUY'?quote(c.chart):base(c.chart);$('cpChartOrderEntryAsset').textContent=quote(c.chart);
    $('cpChartOrderPriceLabel').textContent=(c.type==='STOP_MARKET'?'Preço de disparo':'Preço limite')+' ('+quote(c.chart)+')';
    $('cpChartOrderForm').hidden=true;$('cpChartOrderBalance').textContent='Consultando saldo da API selecionada…';
    $('cpChartOrderPrice').value=price;$('cpChartOrderQty').value='';$('cpChartOrderTotal').value='';$('cpChartOrderSimBalance').value='';$('cpChartOrderEntry').value='';
    clearPreview();updateEstimate();message('');setBusy(true);
    if(!dialog.open)dialog.showModal();showLine(c,price);
    if(simulationOnly){
      c.realReason='Abra Comprar/Vender limite para consultar o saldo e preparar uma ordem real.';
      setMode(c,'simulation');return;
    }
    try{
      const d=await call(c,'options');if(!valid(c))return;
      if(c.side==='BUY'){
        if(!d.balances)throw new Error('Saldo da API indisponível.');
        c.accountName=d.accountName;
        setSizing(c,{free:d.balances.quote,step:d.rules?.step,maxQty:d.rules?.maxQty,minQty:d.rules?.minQty,maxCost:d.rules?.maxCost,minCost:d.rules?.minCost});
        c.balanceText=c.accountName+' · '+venue(c.chart)+' Spot\nSaldo livre: '+quoteAmount(d.balances.quote,c);
        if(!d.tradeEnabled)c.realReason='Negociação real indisponível para esta API.';
        else if(!(Number(d.balances.quote)>0))c.realReason='Saldo livre de '+quote(c.chart)+' insuficiente para compra real.';
        else c.realReady=true;
      }else{
        const o=d.options;if(!o)throw new Error('Saldo da API indisponível.');
        c.accountName=o.accountName;
        setSizing(c,{free:o.free,step:o.step,maxQty:o.maxQty,minQty:o.minQty,maxCost:c.type==='STOP_MARKET'?o.maxMarketNotional:o.maxNotional,minCost:c.type==='STOP_MARKET'?null:o.minNotional});
        c.balanceText=c.accountName+' · Binance Spot\nSaldo livre: '+o.free+' '+o.baseAsset+'\nSaldo bloqueado: '+o.locked+' '+o.baseAsset+'\nIncremento de quantidade: '+o.step;
        if(!(Number(o.free)>0))c.realReason='Sem saldo livre para vender; as ordens existentes não serão canceladas.';
        else if(o.robotRunning)c.realReason='Pare o robô antes de criar uma ordem real manual.';
        else if(!o.available?.includes(c.type))c.realReason='Tipo de ordem real indisponível neste par.';
        else c.realReady=true;
      }
      if(c.realReady&&!permitted(c.chart,c.side,c.type)){c.realReady=false;c.realReason='Negociação real indisponível neste momento.';}
      setMode(c,c.realReady?'real':'simulation');
    }catch(e){if(valid(c)){c.realReady=false;c.realReason=e.message;c.balanceText='Não foi possível consultar o saldo real.';setMode(c,'simulation');}}
    finally{if(valid(c))setBusy(false);}
  }
  async function review(e){
    e.preventDefault();const c=context;if(!valid(c)||busy)return;
    if(c.mode!=='real'||!c.realReady||!permitted(c.chart,c.side,c.type)){message('Somente simulação. Nenhuma ordem será enviada.');return;}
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
    if(!valid(c)||busy||c.mode!=='real'||!c.realReady||!permitted(c.chart,c.side,c.type)||!p||p.context!==c||!$('cpChartOrderConsent').checked)return;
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
  // Explicit local calculation; never calls a private account or order endpoint.
  function openSimulation(side,raw){
    if(!live()||busy||submitting||dialog?.open||!['BUY','SELL'].includes(side))return false;
    const price=chartPrice(Number(raw),attachment.priceFormat);if(!price)return false;
    closeMenu();void open({chart:attachment,side,type:'LIMIT',accountId:attachment.accountId,symbol:attachment.symbol},price,true);return true;
  }
  function detach(){
    if(attachment){
      globalThis.cpChartFills?.setRailCursor(attachment.series,null);
      attachment.chart.unsubscribeClick?.(click);attachment.chart.unsubscribeCrosshairMove?.(crosshair);
      for(const line of references.values())try{removeLine(attachment.series,line);}catch(_){}
      for(const line of alertLines.values())try{removeLine(attachment.series,line);}catch(_){}
    }
    references.clear();alertLines.clear();clearLine();attachment=null;selected=null;closeMenu();
    if(dialog?.open&&!submitting)close();
  }
  function attach(c){
    detach();attachment=c;syncAlertLines();
    globalThis.cpChartFills?.setRailCursor(c.series,railCursor);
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
  const opportunityMenu=$('operationChartMenuOpportunity');if(opportunityMenu)opportunityMenu.onclick=()=>{if(live()&&selected&&typeof attachment.addOpportunityTarget==='function'){const price=selected.price;closeMenu();attachment.addOpportunityTarget(price);}};
  document.addEventListener('pointerdown',event=>{
    if(menuOpen()&&!menu().contains(event.target)&&!trigger().contains(event.target))closeMenu();
  });
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&menuOpen()){event.preventDefault();closeMenu(true);}
  });
  ($('operationChartTV')||$('smChart')).addEventListener('wheel',()=>{if(menuOpen())closeMenu();},{passive:true});
  window.cpChartOrders={attach,detach,openAt,openSimulation,refreshPrice,setPriceAlerts};
  // If the initial chart finished while deferred scripts loaded, bind it now.
  if(typeof bindOperationChartOrders==='function'&&typeof operationChartState!=='undefined'&&operationChartState&&typeof operationTVChart!=='undefined'&&operationTVChart)bindOperationChartOrders(operationChartState);
})();
