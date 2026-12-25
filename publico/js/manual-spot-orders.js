/* CriptoPro: venda Spot manual e proteção automática. */
(function(){
  "use strict";
  const labels={LIMIT:"Limite",MARKET:"Mercado (saldo livre)",STOP_LIMIT:"Stop Limit",STOP_MARKET:"Stop Market",TRAILING_STOP:"Trailing Stop imediato",TRAILING_PROFIT:"Automatizar proteção de lucro",OCO:"OCO (alvo + stop)"};
  const descriptions={
    LIMIT:"A ordem permanece aberta até encontrar comprador no preço limite ou melhor.",
    MARKET:"Venda imediatamente pelo melhor preço disponível. O preço final pode variar.",
    STOP_LIMIT:"Quando o preço cair até o disparo, a corretora envia uma ordem limite. O preenchimento não é garantido.",
    STOP_MARKET:"Quando o preço cair até o disparo, a corretora envia uma venda a mercado.",
    TRAILING_STOP:"Começa a acompanhar o preço após o envio. Vende a mercado quando recuar a porcentagem definida desde a máxima.",
    TRAILING_PROFIT:"A ordem fica na Binance aguardando o preço de ativação calculado pela meta. Depois acompanha as máximas e vende a mercado após o recuo configurado. A meta é bruta, não lucro garantido.",
    OCO:"Cria um alvo acima do preço atual e um stop limite abaixo. Quando uma perna executa, a outra é cancelada."
  };
  let dialog, context, generation=0, busy=false, preview=null;
  const $=id=>document.getElementById(id);
  const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const trim=s=>String(s??"").replace(/(\.\d*?[1-9])0+$|\.0+$/,"$1");
  const brlFormat=new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL",minimumFractionDigits:2,maximumFractionDigits:2});
  const quoteFormat=new Intl.NumberFormat("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:8});
  function projectionHtml(p){
    if(!p.profit?.projection)return "";
    const pr=p.profit.projection, q=pr.quote, b=pr.brl, asset=p.quoteAsset;
    function primary(key){
      const n=Number(b?b[key]:q[key]);
      return b||asset==="BRL"?brlFormat.format(n):quoteFormat.format(n)+" "+asset;
    }
    function other(key){return b&&asset!=="BRL"?quoteFormat.format(Number(q[key]))+" "+asset:"";}
    function card(title,key){
      const n=Number(b?b[key]:q[key]);
      return `<div class="cp-profit-stat"><span class="cp-muted">${esc(title)}</span><strong class="${n<0?"cp-error":"cp-success"}">${esc(primary(key))}</strong>${other(key)?`<small class="cp-muted">${esc(other(key))}</small>`:""}</div>`;
    }
    const feePct=quoteFormat.format(Number(pr.feeRate)*100);
    const source={symbol:"taxas do par consultadas na Binance, sem desconto BNB",account:"taxa padrão da conta, sem desconto BNB",configured:"taxa de referência configurada na plataforma"}[pr.feeSource]||"taxa estimada";
    return `<div class="cp-profit-projection"><strong>Simulação de resultado</strong><div class="cp-profit-grid">${card("Lucro bruto na ativação","grossAtActivation")}${card("Lucro líquido após recuo","netAfterRetreat")}</div>
      <div class="cp-profit-detail"><span>Recuo de ${esc(Number(p.params.trailingDelta)/100)}% sobre o valor da posição</span><strong>− ${esc(primary("retreatLoss"))}</strong></div>
      <div class="cp-profit-detail"><span>Lucro bruto após recuo</span><strong>${esc(primary("grossAfterRetreat"))}</strong></div>
      <div class="cp-profit-detail"><span>Taxa estimada de venda (${esc(feePct)}%)</span><strong>− ${esc(primary("sellFee"))}</strong></div>
      <div class="cp-muted">Preço teórico de disparo: ${esc(trim(pr.exitPrice))} ${esc(asset)}. Estimativa se a máxima for o próprio preço de ativação; ${esc(source)}. O líquido desconta a taxa projetada da venda, não impostos pessoais ou outros custos não incorporados ao preço médio. Câmbio e execução podem variar.</div></div>`;
  }
  function make(){
    if(dialog)return;
    document.head.insertAdjacentHTML("beforeend",`<style>
      #cp-spot-dialog{width:min(580px,calc(100vw - 24px));max-height:calc(100dvh - 32px);overflow:auto;margin:auto;border:1px solid #dce1e8;border-radius:16px;padding:0;color:#172436;background:#fff;box-shadow:0 18px 64px #0c172b40;font:14px Arial,sans-serif}
      #cp-spot-dialog::backdrop{background:#14203388}
      #cp-spot-dialog *{box-sizing:border-box}
      #cp-spot-dialog [hidden]{display:none!important}
      #cp-spot-dialog .cp-header{display:flex;justify-content:space-between;align-items:center;padding:18px 20px;border-bottom:1px solid #dce1e8}
      #cp-spot-dialog h2{font-size:19px;margin:0}
      #cp-spot-dialog .cp-content{padding:18px 20px;display:grid;gap:14px}
      #cp-spot-dialog .cp-muted{font-size:12px;color:#637184;line-height:1.5}
      #cp-spot-dialog .cp-fields{display:grid;grid-template-columns:1fr 1fr;gap:12px}
      #cp-spot-dialog label{display:grid;gap:6px;font-weight:700;font-size:12px}
      #cp-spot-dialog select,#cp-spot-dialog input{font:14px Arial;width:100%;padding:11px 10px;border:1px solid #d5dde7;border-radius:8px;background:#f8fafc;color:inherit}
      #cp-spot-dialog button{border:1px solid #d5dde7;border-radius:8px;background:#f8fafc;color:inherit;padding:10px 12px;font-size:12px;font-weight:700;cursor:pointer}
      #cp-spot-dialog button:disabled{opacity:.5;cursor:not-allowed}
      #cp-spot-dialog .cp-primary{background:#b4233e;border-color:#b4233e;color:white;min-height:42px}
      #cp-spot-dialog .cp-auto{background:#a06b00;border-color:#a06b00;color:white}
      #cp-spot-dialog .cp-box{border:1px solid #e0e5ec;background:#f6f8fb;border-radius:10px;padding:12px;line-height:1.55;overflow-wrap:anywhere}
      #cp-spot-dialog .cp-profit-projection{display:grid;gap:8px;margin:12px 0;padding:12px;border:1px solid #d4e2de;border-radius:10px;background:#fff}
      #cp-spot-dialog .cp-profit-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
      #cp-spot-dialog .cp-profit-stat{display:grid;gap:3px;padding:10px;border:1px solid #dce5e2;background:#f7faf9;border-radius:8px}
      #cp-spot-dialog .cp-profit-stat strong{font-size:19px;font-variant-numeric:tabular-nums;line-height:1.2}
      #cp-spot-dialog .cp-profit-detail{display:flex;justify-content:space-between;align-items:start;gap:12px;font-size:12px}
      #cp-spot-dialog .cp-profit-detail strong{text-align:right;white-space:nowrap}
      html[data-cp-theme="dark"] #cp-spot-dialog .cp-profit-projection,html[data-cp-theme="dark"] #cp-spot-dialog .cp-profit-stat{background:#151f2c;border-color:#344355}
      @media(max-width:380px){#cp-spot-dialog .cp-profit-grid{grid-template-columns:1fr}}
      #cp-spot-dialog .cp-percent{display:flex;gap:6px}
      #cp-spot-dialog .cp-percent button{flex:1}
      #cp-spot-dialog .cp-error{color:#b4233e;font-weight:700;line-height:1.5}
      #cp-spot-dialog .cp-success{color:#047857;font-weight:700;line-height:1.5}
      #cp-spot-dialog .cp-actions{display:flex;gap:8px}
      #cp-spot-dialog .cp-actions button{flex:1}
      html[data-cp-theme="dark"] #cp-spot-dialog{background:#151f2c;color:#eaf0f7;border-color:#344355}
      html[data-cp-theme="dark"] #cp-spot-dialog .cp-box,html[data-cp-theme="dark"] #cp-spot-dialog input,html[data-cp-theme="dark"] #cp-spot-dialog select,html[data-cp-theme="dark"] #cp-spot-dialog button:not(.cp-primary):not(.cp-auto){background:#202c3b;border-color:#344355}
      html[data-cp-theme="dark"] #cp-spot-dialog .cp-muted{color:#adbacb}
      html[data-cp-theme="dark"] #cp-spot-dialog .cp-error{color:#ff9baf}
      html[data-cp-theme="dark"] #cp-spot-dialog .cp-success{color:#64d8a7}
      @media(max-width:480px){#cp-spot-dialog .cp-content{padding:14px}#cp-spot-dialog .cp-fields{grid-template-columns:1fr}}
      </style>`);
    dialog=document.createElement("dialog");dialog.id="cp-spot-dialog";
    dialog.innerHTML=`<div class="cp-header"><h2 id="cp-spot-title">Criar ordem de venda</h2><button id="cp-spot-close" aria-label="Fechar">Fechar</button></div>
      <div class="cp-content">
      <div id="cp-spot-data" class="cp-box" aria-live="polite"></div>
      <form id="cp-spot-form" hidden class="cp-content" style="padding:0">
      <label>Tipo de ordem<select id="cp-spot-type"></select></label>
      <div id="cp-spot-description" class="cp-muted"></div>
      <label>Quantidade a vender<input id="cp-spot-qty" inputmode="decimal" autocomplete="off" required placeholder="0"></label>
      <div class="cp-percent">${[25,50,75,100].map(p=>`<button type="button" data-cp-percent="${p}">${p}%</button>`).join("")}</div>
      <div class="cp-fields">
        <label id="cp-spot-price-wrap" hidden>Preço limite<input id="cp-spot-price" inputmode="decimal" autocomplete="off"></label>
        <label id="cp-spot-stop-wrap" hidden>Preço de disparo<input id="cp-spot-stop" inputmode="decimal" autocomplete="off"></label>
        <label id="cp-spot-tp-wrap" hidden>Preço alvo<input id="cp-spot-tp" inputmode="decimal" autocomplete="off"></label>
        <label id="cp-spot-mode-wrap" hidden>Meta de lucro<select id="cp-spot-mode"><option value="BRL">Em reais (R$)</option><option value="PERCENT">Em percentual (%)</option></select></label>
        <label id="cp-spot-target-wrap" hidden>Valor da meta<input id="cp-spot-target" inputmode="decimal" autocomplete="off" placeholder="100"></label>
        <label id="cp-spot-trailing-wrap" hidden>Recuo desde a máxima (%)<input id="cp-spot-trailing" inputmode="decimal" autocomplete="off" placeholder="3"></label>
      </div>
      <div class="cp-muted">Somente saldo livre na Binance. Nenhuma ordem existente será cancelada. O robô não deve gerenciar a mesma posição durante a proteção manual.</div>
      <button type="submit" id="cp-spot-review" class="cp-primary">Revisar ordem</button>
      </form>
      <div id="cp-spot-summary" class="cp-box" hidden></div>
      <div id="cp-spot-confirm-row" class="cp-actions" hidden><button id="cp-spot-confirm" class="cp-primary">Confirmar ordem real</button><button id="cp-spot-edit">Editar</button></div>
      <div id="cp-spot-message" role="status" aria-live="polite"></div>
      <div id="cp-spot-unavailable" class="cp-muted" hidden></div>
      </div>`;
    document.body.appendChild(dialog);
    $("cp-spot-close").onclick=()=>{if(!busy)dialog.close();};
    dialog.addEventListener("cancel",e=>{if(busy)e.preventDefault();});
    $("cp-spot-type").onchange=()=>{setFields();clearPreview();};
    $("cp-spot-form").addEventListener("input",clearPreview);
    $("cp-spot-form").onsubmit=review;
    dialog.querySelectorAll("[data-cp-percent]").forEach(b=>b.onclick=()=>fillPercent(Number(b.dataset.cpPercent)));
    $("cp-spot-confirm").onclick=submit;
    $("cp-spot-edit").onclick=()=>{clearPreview();$("cp-spot-form").hidden=false;};
  }
  function message(s,ok=false){const e=$("cp-spot-message");e.textContent=s||"";e.className=ok?"cp-success":"cp-error";}
  function setBusy(v){busy=v;for(const id of ["cp-spot-close","cp-spot-review","cp-spot-confirm","cp-spot-edit"])$(id).disabled=v;}
  function clearPreview(){preview=null;$("cp-spot-summary").hidden=true;$("cp-spot-confirm-row").hidden=true;message("");}
  function setFields(){
    const t=$("cp-spot-type").value;
    const fields={price:["LIMIT","STOP_LIMIT","OCO"],stop:["STOP_LIMIT","STOP_MARKET","OCO"],tp:["OCO"],mode:["TRAILING_PROFIT"],target:["TRAILING_PROFIT"],trailing:["TRAILING_STOP","TRAILING_PROFIT"]};
    for(const [f,types] of Object.entries(fields)){$("cp-spot-"+f+"-wrap").hidden=!types.includes(t);$( "cp-spot-"+f).required=types.includes(t);}
    $("cp-spot-description").textContent=descriptions[t]||"";
    $("cp-spot-review").textContent=t==="TRAILING_PROFIT"?"Revisar automação":"Revisar ordem";
    $("cp-spot-review").className=t==="TRAILING_PROFIT"?"cp-auto":"cp-primary";
  }
  function fillPercent(percent){
    if(!context?.options)return;
    // Exact decimal amount, rounded down to lot-size (and market step if stricter).
    const units=s=>{const [a,b=""]=String(s||"0").split(".");return BigInt(a||"0")*10n**18n+BigInt(b.padEnd(18,"0").slice(0,18));};
    const represent=n=>trim(String(n/10n**18n)+"."+String(n%10n**18n).padStart(18,"0"));
    const o=context.options;
    let q=units(o.free)*BigInt(percent)/100n, step=units(o.step),max=units(o.maxQty);
    if($("cp-spot-type").value==="MARKET"){
      const ms=units(o.marketStep),mm=units(o.marketMax);
      if(ms>0n&&step>0n){const gcd=(a,b)=>b===0n?a:gcd(b,a%b);step=step*ms/gcd(step,ms);}else if(ms>0n)step=ms;
      if(mm>0n&&(max===0n||mm<max))max=mm;
    }
    if(max>0n&&q>max)q=max;
    if(step>0n)q-=q%step;
    $("cp-spot-qty").value=represent(q);clearPreview();
  }
  const canceling=new Set();
  window.cancelPositionOrder=async function(symbol,orderId,positionId){
    const accountId=String(selectedAccountId||""),target=!!positionId,key=accountId+":"+symbol+":"+(positionId||orderId);
    if(!accountId||!/^\d+$/.test(String(positionId||orderId))||canceling.has(key))return;
    const prompt=target?"Desativar o alvo automático de "+symbol+"? Nenhuma moeda será vendida; o stop loss não será alterado. Pare os robôs desta API primeiro.":"Cancelar a ordem de venda "+orderId+" de "+symbol+"? Uma ordem OCO pode cancelar ambas as pernas. A moeda permanecerá na carteira e poderá ficar sem proteção. Pare os robôs desta API primeiro.";
    if(!confirm(prompt)||String(selectedAccountId)!==accountId)return;
    canceling.add(key);
    try{
      const r=await apiFetch("/api/panel/manual/order-cancel",{method:"POST",body:JSON.stringify({accountId,symbol,orderId,positionId,confirmation:target?"DESATIVAR ALVO DO ROBO":"CANCELAR ORDEM REAL"})});
      alert(r.message||"Cancelamento confirmado.");
    }catch(e){alert(e.message);}
    finally{canceling.delete(key);if(String(selectedAccountId)===accountId)await updateOperationRealtime().catch(()=>{});}
  };
  window.cancelManualSpotOrder=window.cancelPositionOrder;
  window.openManualSpotOrder=async function(symbol,automatic=false){
    if(busy)return;
    make();clearPreview();
    const accountId=String(selectedAccountId||"");
    if(!accountId){alert("Selecione uma API Binance.");return;}
    const marker=++generation;
    context={accountId,symbol,options:null};
    $("cp-spot-title").textContent=(automatic?"Automatizar proteção · ":"Criar ordem · ")+symbol;
    $("cp-spot-form").reset();$("cp-spot-form").hidden=true;$("cp-spot-unavailable").hidden=true;
    $("cp-spot-data").textContent="Consultando a Binance...";
    if(!dialog.open)dialog.showModal();
    try{
      const d=await apiFetch("/api/panel/manual/order-options?accountId="+encodeURIComponent(accountId)+"&symbol="+encodeURIComponent(symbol));
      if(marker!==generation||!dialog.open)return;
      const o=d.options;context.options=o;
      $("cp-spot-data").innerHTML=`<strong>${esc(o.accountName)} · ${esc(symbol)}</strong><br>Preço atual: ${esc(trim(o.ticker))} ${esc(o.quoteAsset)}<br>Saldo livre: ${esc(trim(o.free))} ${esc(o.baseAsset)}<br>Saldo bloqueado: ${esc(trim(o.locked))} ${esc(o.baseAsset)}<br><span class="cp-muted">Incremento de preço: ${esc(trim(o.tick))} · quantidade: ${esc(trim(o.step))}</span>`;
      $("cp-spot-type").replaceChildren(...Object.entries(labels).filter(([k])=>o.available.includes(k)).map(([k,v])=>new Option(v,k)));
      if(o.robotRunning){message("O robô está gerenciando esta posição. Pare-o antes de criar uma ordem manual.");return;}
      if(Number(o.free)<=0){message("Não existe saldo livre para uma nova ordem. Consulte as ordens abertas na Binance.");return;}
      if(!o.available.length){message("Nenhum tipo de ordem suportado para o par.");return;}
      if(automatic&&!o.available.includes("TRAILING_PROFIT")){message("A Binance não oferece proteção por meta de lucro neste par.");return;}
      $("cp-spot-type").value=automatic?"TRAILING_PROFIT":o.available.includes("LIMIT")?"LIMIT":o.available[0];
      $("cp-spot-mode").value=o.quoteAsset==="USDT"?"BRL":"PERCENT";$("cp-spot-mode").options[0].disabled=o.quoteAsset!=="USDT";
      $("cp-spot-form").hidden=false;setFields();fillPercent(100);
      const missing=Object.keys(labels).filter(k=>!o.available.includes(k)).map(k=>labels[k]);
      $("cp-spot-unavailable").textContent=(missing.length?"Indisponíveis no par: "+missing.join(", ")+". ":"")+"TWAP, POV e ordens escalonadas não estão disponíveis neste painel.";
      $("cp-spot-unavailable").hidden=false;
    }catch(e){if(marker===generation){$("cp-spot-data").textContent="Não foi possível carregar as informações.";message(e.message);}}
  };
  async function review(e){
    e.preventDefault();if(busy||!context?.options)return;
    if(String(selectedAccountId)!==context.accountId){message("A conta selecionada mudou. Feche e abra novamente.");return;}
    clearPreview();setBusy(true);
    const t=$("cp-spot-type").value;
    const body={accountId:context.accountId,symbol:context.symbol,type:t,quantity:$("cp-spot-qty").value,price:$("cp-spot-price").value,stopPrice:$("cp-spot-stop").value,takeProfit:$("cp-spot-tp").value,trailingPercent:$("cp-spot-trailing").value,targetMode:$("cp-spot-mode").value,target:$("cp-spot-target").value};
    try{
      const d=await apiFetch("/api/panel/manual/order-preview",{method:"POST",body:JSON.stringify(body)});preview=d.preview;const p=preview.params;
      const lines=[["Conta",preview.accountName],["Par",p.symbol],["Tipo",labels[t]],["Quantidade",p.quantity+" "+preview.baseAsset],["Preço atual",preview.price+" "+preview.quoteAsset],[t==="TRAILING_PROFIT"?"Valor da posição na ativação (bruto)":"Valor bruto estimado",preview.estimated+" "+preview.quoteAsset]];
      if(p.price)lines.push(["Preço limite",p.price]);if(p.stopPrice)lines.push([t==="TRAILING_PROFIT"?"Preço de ativação":"Disparo",p.stopPrice]);
      if(p.abovePrice)lines.push(["Alvo",p.abovePrice],["Stop",p.belowStopPrice],["Limite do stop",p.belowPrice]);
      if(p.trailingDelta)lines.push(["Recuo desde a máxima",(Number(p.trailingDelta)/100)+"%"]);
      if(preview.profit){const a=preview.profit;lines.push(["Meta bruta",a.mode==="BRL"?"R$ "+a.target:a.target+"%"],["Entrada média estimada",trim(a.entry)]);if(a.fx)lines.push(["USDT/BRL fixado na prévia",trim(a.fx)]);}
      $("cp-spot-summary").innerHTML="<strong>Confira a ordem real</strong><br>"+lines.map(([k,v])=>esc(k)+": <strong>"+esc(v)+"</strong>").join("<br>")+projectionHtml(preview)+"<br><span class='cp-muted'>"+(t==="TRAILING_PROFIT"?"A Binance fica aguardando a ativação; o saldo poderá ficar comprometido. O lucro pode cair abaixo da meta devido ao recuo, taxas, câmbio e execução. Antes da ativação não há proteção contra quedas. ":"")+"A prévia expira em 2 minutos. Nenhuma ordem foi enviada ainda.</span>";
      $("cp-spot-form").hidden=true;$("cp-spot-summary").hidden=false;$("cp-spot-confirm-row").hidden=false;
      $("cp-spot-confirm").textContent=t==="TRAILING_PROFIT"?"Automatizar na Binance":"Confirmar venda real";
    }catch(e){message(e.message);}finally{setBusy(false);}
  }
  async function submit(){
    if(busy||!preview)return;
    if(String(selectedAccountId)!==context.accountId){message("A conta selecionada mudou. Ordem não enviada.");return;}
    const id=preview.id;preview=null;setBusy(true);$("cp-spot-confirm-row").hidden=true;
    try{
      const d=await apiFetch("/api/panel/manual/order-submit",{method:"POST",body:JSON.stringify({accountId:context.accountId,symbol:context.symbol,previewId:id,confirmation:"CONFIRMAR ORDEM REAL"})});
      message("Ordem aceita pela Binance. ID: "+(d.orderListId??d.orderId??d.clientOrderId)+". Acompanhe até a execução.",true);
      $("cp-spot-summary").hidden=true;
      if(typeof updateOperationRealtime==="function")updateOperationRealtime().catch(()=>{});
    }catch(e){message(e.message+" Confira suas ordens antes de criar outra.");}finally{setBusy(false);}
  }
})();
