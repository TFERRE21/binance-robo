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
  let attachment=null,picking=null,draft=null,context=null,preview=null,busy=false,submitting=false,dialog=null;
  const live=()=>!!attachment&&attachment.isCurrent();
  const valid=c=>!!c&&c===context&&attachment===c.chart&&live();
  const endpoint=(side,action)=>side==='BUY'?'/api/panel/spot-market/'+({options:'balances',preview:'preview',submit:'confirm'}[action]):'/api/panel/manual/order-'+action;
  const sideName=side=>side==='BUY'?'Compra':'Venda';
  function hint(message){$('operationChartOrderHint').textContent=message;}
  function buttons(){
    const enabled=live()&&!submitting;
    for(const side of ['BUY','SELL']){
      const button=$(side==='BUY'?'operationChartBuy':'operationChartSell');
      button.disabled=!enabled;button.setAttribute('aria-pressed',String(picking===side));
    }
    $('operationChartCancelPick').hidden=!picking;$('operationChartCurrentPick').hidden=!picking;
    $('operationChartOrderTools').dataset.picking=String(!!picking);
    $('operationChartTV').classList.toggle('cp-chart-order-picking',!!picking);
  }
  function clearLine(){
    if(draft){try{draft.series.removePriceLine(draft.line);}catch(_){}draft=null;}
  }
  function showLine(c,price){
    if(!valid(c)||!positive(price))return clearLine();
    const options={price:Number(decimal(price)),title:'PRÉVIA '+sideName(c.side).toUpperCase(),color:c.side==='BUY'?'#087c61':'#ad344e',lineStyle:2,lineWidth:2,axisLabelVisible:true};
    try{
      if(draft?.series===c.chart.series)draft.line.applyOptions(options);
      else{clearLine();draft={series:c.chart.series,line:c.chart.series.createPriceLine(options)};}
    }catch(_){clearLine();}
  }
  function cancelPick(){
    picking=null;buttons();
    hint(live()?'Escolha compra ou venda para marcar o preço no gráfico.':'Aguardando gráfico da posição.');
  }
  function selectSide(side){
    if(!live()||busy||submitting)return;
    if(picking===side){cancelPick();return;}
    picking=side;buttons();
    hint('Clique ou toque no nível de preço para '+(side==='BUY'?'comprar':'vender')+'. Nenhuma ordem será enviada ainda.');
  }
  function choose(raw){
    if(!picking||!live()||busy||submitting)return;
    const price=chartPrice(raw,attachment.priceFormat);
    if(!price){hint('Preço inválido. Selecione outro nível do gráfico.');return;}
    const c={chart:attachment,side:picking,accountId:attachment.accountId,symbol:attachment.symbol};
    cancelPick();void open(c,price);
  }
  function click(param){
    if(!picking||!live()||!param?.point||!Number.isFinite(param.point.y)||param.point.y<0)return;
    const raw=attachment.series.coordinateToPrice(param.point.y);
    if(raw!==null)choose(raw);
  }
  function message(text,error=false){
    const e=$('cpChartOrderMessage');e.textContent=text;e.dataset.error=String(error);
  }
  function setBusy(value){
    busy=value;
    for(const id of ['cpChartOrderReview','cpChartOrderEdit','cpChartOrderPrice','cpChartOrderQty','cpChartOrderConsent'])$(id).disabled=value;
    $('cpChartOrderClose').disabled=submitting;
    $('cpChartOrderConfirm').disabled=value||!$('cpChartOrderConsent').checked;
  }
  function clearPreview(){
    preview=null;$('cpChartOrderSummary').hidden=true;$('cpChartOrderConfirmRow').hidden=true;
    $('cpChartOrderConsent').checked=false;$('cpChartOrderConfirm').disabled=true;
  }
  function close(){
    if(submitting)return;
    context=null;clearLine();clearPreview();setBusy(false);
    if(dialog.open)dialog.close();
  }
  function make(){
    if(dialog)return;
    dialog=document.createElement('dialog');dialog.id='cp-chart-order-dialog';dialog.setAttribute('aria-labelledby','cpChartOrderTitle');
    dialog.innerHTML=`<header><h2 id="cpChartOrderTitle"></h2><button type="button" id="cpChartOrderClose">Fechar</button></header>
      <div class="cp-chart-order-body">
        <div id="cpChartOrderBalance" class="cp-chart-order-box" aria-live="polite"></div>
        <form id="cpChartOrderForm" hidden>
          <label>Preço limite (USDT)<input id="cpChartOrderPrice" inputmode="decimal" autocomplete="off" required></label>
          <label><span>Quantidade (<span id="cpChartOrderAsset"></span>)</span><input id="cpChartOrderQty" inputmode="decimal" autocomplete="off" required placeholder="0"></label>
          <div id="cpChartOrderEstimate" class="cp-chart-order-box"></div>
          <p class="cp-chart-order-muted">Ordem Spot limite. Se o preço for negociável agora, pode executar imediatamente. Caso contrário, permanece aberta até executar ou ser cancelada.</p>
          <button type="submit" id="cpChartOrderReview" class="cp-chart-order-primary">Revisar ordem</button>
        </form>
        <div id="cpChartOrderSummary" class="cp-chart-order-box" hidden></div>
        <div id="cpChartOrderConfirmRow" hidden>
          <label class="cp-chart-order-consent"><input type="checkbox" id="cpChartOrderConsent">Confirmo os dados e autorizo o envio de uma ordem real à Binance.</label>
          <div class="cp-chart-order-buttons"><button type="button" id="cpChartOrderEdit">Editar</button><button type="button" id="cpChartOrderConfirm" class="cp-chart-order-primary" disabled>Confirmar ordem real</button></div>
        </div>
        <p id="cpChartOrderMessage" role="status" aria-live="polite"></p>
      </div>`;
    document.body.append(dialog);
    $('cpChartOrderClose').onclick=close;
    dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
    dialog.addEventListener('close',()=>{if(!dialog.open&&!submitting){context=null;clearLine();clearPreview();setBusy(false);}});
    $('cpChartOrderForm').onsubmit=review;
    $('cpChartOrderForm').addEventListener('input',()=>{clearPreview();updateEstimate();if(context)showLine(context,$('cpChartOrderPrice').value);message('');});
    $('cpChartOrderConsent').onchange=()=>{$('cpChartOrderConfirm').disabled=busy||!$('cpChartOrderConsent').checked;};
    $('cpChartOrderEdit').onclick=()=>{clearPreview();$('cpChartOrderForm').hidden=false;message('');};
    $('cpChartOrderConfirm').onclick=submit;
  }
  function quoteAmount(value,c){
    const n=Number(value);if(!Number.isFinite(n)||n<0)return '—';
    const usdt=n.toLocaleString('pt-BR',{maximumFractionDigits:8})+' USDT';
    const fx=c.chart.fx?.();return fx>0?usdt+' (≈ '+(n*fx).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})+')':usdt+' (BRL indisponível)';
  }
  function updateEstimate(){
    const c=context,p=$('cpChartOrderPrice').value,q=$('cpChartOrderQty').value;
    $('cpChartOrderEstimate').textContent='Total bruto estimado: '+(c&&positive(p)&&positive(q)?quoteAmount(Number(decimal(p))*Number(decimal(q)),c):'—');
  }
  async function call(c,action,body){
    const path=endpoint(c.side,action);
    const q={accountId:c.accountId,symbol:c.symbol,...(c.side==='BUY'?{exchange:'binance'}:{})};
    const options=body?{method:'POST',body:JSON.stringify({...q,...body})}:{};
    if(typeof AbortSignal!=='undefined'&&AbortSignal.timeout)options.signal=AbortSignal.timeout(action==='submit'?90000:30000);
    const result=await c.chart.request(path+(body?'':'?'+new URLSearchParams(q)),options);
    if(!result?.success)throw new Error(result?.message||'Resposta não confirmada pela Binance.');
    return result;
  }
  async function open(c,price){
    make();context=c;preview=null;dialog.dataset.side=c.side;
    $('cpChartOrderTitle').textContent=sideName(c.side)+' limite · '+c.symbol.replace(/USDT$/,' / USDT');
    $('cpChartOrderConfirm').textContent='Confirmar '+sideName(c.side).toLowerCase()+' real';
    $('cpChartOrderAsset').textContent=c.symbol.replace(/USDT$/,'');
    $('cpChartOrderForm').hidden=true;$('cpChartOrderBalance').textContent='Consultando saldo da API selecionada…';
    $('cpChartOrderPrice').value=price;$('cpChartOrderQty').value='';
    clearPreview();updateEstimate();message('');setBusy(true);
    if(!dialog.open)dialog.showModal();showLine(c,price);
    try{
      const d=await call(c,'options');if(!valid(c))return;
      if(c.side==='BUY'){
        if(!d.tradeEnabled)throw new Error('Negociação real indisponível para esta API.');
        if(!d.balances||!(Number(d.balances.quote)>0))throw new Error('Saldo livre de USDT insuficiente.');
        c.accountName=d.accountName;
        $('cpChartOrderBalance').textContent=c.accountName+' · Binance Spot\nSaldo livre: '+quoteAmount(d.balances.quote,c);
      }else{
        const o=d.options;if(!o?.available?.includes('LIMIT'))throw new Error('Ordem limite indisponível neste par.');
        if(o.robotRunning)throw new Error('Pare o robô antes de criar uma ordem manual.');
        if(!(Number(o.free)>0))throw new Error('Sem saldo livre para vender; as ordens existentes não serão canceladas.');
        c.accountName=o.accountName;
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
    clearPreview();message('Validando saldo e regras da Binance…');setBusy(true);
    try{
      const d=await call(c,'preview',{type:'LIMIT',price,quantity});if(!valid(c))return;
      const p=d.preview;if(!p?.id||!(Number(p.expiresIn)>0))throw new Error('Prévia inválida. Nenhuma ordem enviada.');
      const v=c.side==='BUY'?{limit:p.price,qty:p.quantity,total:p.budget,last:p.last,base:p.base}:{limit:p.params?.price,qty:p.params?.quantity,total:p.estimated,last:p.price,base:p.baseAsset};
      if(!positive(v.limit)||!positive(v.qty)||!positive(v.last)||!positive(v.total))throw new Error('Prévia incompleta. Nenhuma ordem enviada.');
      const immediate=c.side==='BUY'?Number(v.limit)>=Number(v.last):Number(v.limit)<=Number(v.last);
      preview={id:p.id,expires:Date.now()+Number(p.expiresIn)*1000,context:c};
      showLine(c,v.limit);
      $('cpChartOrderSummary').textContent=[
        'Revise a ordem REAL · '+sideName(c.side).toUpperCase()+' LIMITE',
        'Conta: '+p.accountName,'Par: '+c.symbol,'Preço limite: '+v.limit+' USDT',
        'Quantidade: '+v.qty+' '+v.base,'Total bruto: '+quoteAmount(v.total,c),
        'Preço atual na consulta: '+v.last+' USDT',
        immediate?'Atenção: o limite pode permitir execução imediata.':'A execução depende de o mercado atingir um preço compatível.',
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
    clearPreview();submitting=true;setBusy(true);buttons();message('Enviando uma única ordem real. Aguarde a confirmação…');
    try{
      const d=await call(c,'submit',{previewId:p.id,confirmation:c.side==='BUY'?'CONFIRMAR COMPRA REAL':'CONFIRMAR ORDEM REAL'});
      const order=c.side==='BUY'?d.order:d;
      if(!order||(!order.orderId&&!order.clientOrderId&&!order.id))throw new Error('Resposta sem identificador de ordem.');
      const state=c.side==='BUY'?order.state:order.status;
      const statusLabels={OPEN:'ABERTA',NEW:'ABERTA',PARTIAL:'PARCIALMENTE EXECUTADA',PARTIALLY_FILLED:'PARCIALMENTE EXECUTADA',FILLED:'EXECUTADA',ACEITA:'ACEITA',UNKNOWN:'SEM CONFIRMAÇÃO',SENDING:'EM ENVIO',REJECTED:'REJEITADA',CANCELLED:'CANCELADA',CANCELED:'CANCELADA',EXPIRED:'EXPIRADA'};
      const status=statusLabels[state]||state||'ACEITA';
      const id=order.orderId||order.clientOrderId||order.id;
      if(['UNKNOWN','SENDING','REJECTED','CANCELLED','CANCELED','EXPIRED'].includes(state))message('Situação da ordem: '+status+' · ID '+id+'. Consulte o histórico antes de tentar novamente.',true);
      else message('Resposta da Binance: '+status+' · ID '+id+'. Acompanhe a execução nas ordens.');
      if(live()&&attachment===c.chart)void Promise.resolve(c.chart.refresh()).catch(()=>{});
    }catch(e){message(e.message+' Confira as ordens e o histórico na Binance antes de tentar novamente. Não houve reenvio automático.',true);}
    finally{clearLine();submitting=false;setBusy(false);buttons();}
  }
  function detach(){
    if(attachment)attachment.chart.unsubscribeClick?.(click);
    clearLine();attachment=null;picking=null;buttons();hint('Aguardando gráfico da posição.');
    if(dialog?.open&&!submitting)close();
  }
  function attach(c){
    detach();attachment=c;c.chart.subscribeClick?.(click);buttons();cancelPick();
  }
  $('operationChartBuy').onclick=()=>selectSide('BUY');
  $('operationChartSell').onclick=()=>selectSide('SELL');
  $('operationChartCancelPick').onclick=cancelPick;
  $('operationChartCurrentPick').onclick=()=>choose(attachment?.currentPrice());
  window.cpChartOrders={attach,detach};
  // If the initial chart finished while deferred scripts loaded, bind it now.
  if(typeof bindOperationChartOrders==='function'&&typeof operationChartState!=='undefined'&&operationChartState&&typeof operationTVChart!=='undefined'&&operationTVChart)bindOperationChartOrders(operationChartState);
})();
