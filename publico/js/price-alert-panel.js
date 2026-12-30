/* Shared persisted price alerts: Mercado Spot and Posições abertas. */
(()=>{
  'use strict';
  const root=document.getElementById('cpChartAlerts');if(!root)return;
  const $=id=>document.getElementById(id),el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=String(text);return n;};
  let rows=[],loaded=false,epoch=0,loading=false,deviceEpoch=0;
  const status=(message,error=false)=>{const n=$('cpChartAlertStatus');n.textContent=message;n.dataset.error=String(error);};
  const decimal=v=>v!=null&&Number.isFinite(Number(v))&&Number(v)>0?Number(v).toLocaleString('pt-BR',{maximumFractionDigits:18})+' USDT':'—';
  const date=v=>v&&Number.isFinite(Date.parse(v))?new Date(v).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'America/Sao_Paulo'}):'—';
  async function api(path,options={}){
    const token=localStorage.getItem('token');if(!token)throw Error('Entre novamente para acompanhar seus alertas.');
    const r=await fetch(path,{...options,cache:'no-store',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},signal:AbortSignal.timeout(20000)});
    const d=await r.json().catch(()=>({}));if(!r.ok||!d.success)throw Error(d.message||'Não foi possível consultar os alertas.');return d;
  }
  function delivery(a){
    if(!a.triggeredAt)return 'Aguardando condição';
    if(a.pushState==='accepted'||a.nativeState==='accepted')return 'Push aceito pelo provedor';
    if(['pending','sending'].includes(a.pushState))return 'Enviando notificação';
    if(a.pushState==='disabled')return 'Notificações desativadas';
    if(a.pushState==='no_device'||a.nativeState==='no_device')return 'Sem aparelho vinculado ou habilitado';
    if(a.pushState==='unavailable'||a.nativeState==='not_configured')return 'Canal push indisponível';
    if(a.pushState==='unknown')return 'Envio sem confirmação';
    if(a.pushState==='failed'||a.nativeState==='provider_error')return 'Falha no envio';
    return 'Registrado na central';
  }
  function render(){
    const active=rows.filter(a=>!a.triggeredAt),hit=rows.filter(a=>a.triggeredAt),choice=$('cpChartAlertFilter').value;
    $('cpChartAlertActive').textContent=loaded?String(active.length):'—';$('cpChartAlertHit').textContent=loaded?String(hit.length):'—';
    const list=$('cpChartAlertList');list.replaceChildren();
    const shown=choice==='active'?active:choice==='hit'?hit:rows;
    for(const a of shown){
      const item=el('article','cp-price-alert-row'),main=el('div','cp-price-alert-main'),name=el('div','cp-price-alert-name');
      const title=el('b','',String(a.symbol).replace(/USDT$/,' / USDT')),badge=el('span','cp-price-alert-badge',a.triggeredAt?'Atingido':'Ativo');badge.dataset.hit=String(!!a.triggeredAt);name.append(title,badge);
      const target=el('strong','cp-price-alert-target',(a.direction==='above'?'≥ ':'≤ ')+decimal(a.target));
      const observation=el('small','',a.checkedAt?'Última leitura: '+decimal(a.price)+' · '+date(a.checkedAt):'Aguardando primeira leitura');
      const deliveryLabel=el('small','',a.triggeredAt?delivery(a)+' · '+date(a.triggeredAt):'Aviso único quando atingir o preço');
      main.append(name,target,observation,deliveryLabel);
      const actions=el('div','cp-price-alert-actions'),view=el('a','cp-price-alert-button','Ver gráfico');
      view.href='/mercado.html?symbol='+encodeURIComponent(a.symbol)+'#operationChartOrderHost';
      const remove=el('button','cp-price-alert-button cp-price-alert-remove','Excluir');remove.type='button';
      remove.setAttribute('aria-label','Excluir alerta de '+a.symbol+' em '+decimal(a.target));
      remove.addEventListener('click',()=>void removeAlert(a,remove));actions.append(view,remove);item.append(main,actions);list.append(item);
    }
    if(!shown.length)list.append(el('p','cp-price-alert-empty',!loaded?'Consultando seus alertas…':rows.length?'Nenhum alerta neste filtro.':'Ainda não há alertas. Selecione um preço no gráfico e toque em + → Criar alerta.'));
    window.cpChartOrders?.setPriceAlerts?.(rows);
  }
  async function reload(){
    const generation=++epoch;loading=true;$('cpChartAlertRefresh').disabled=true;
    try{const d=await api('/api/panel/controls/alerts');if(generation!==epoch)return;rows=Array.isArray(d.alerts)?d.alerts:[];loaded=true;render();status('Atualizado '+new Date().toLocaleTimeString('pt-BR')+'.');}
    catch(e){if(generation===epoch){status(e.message+' · Última lista mantida.',true);if(!loaded)$('cpChartAlertList').textContent='Não foi possível carregar os alertas.';}}
    finally{if(generation===epoch){loading=false;$('cpChartAlertRefresh').disabled=false;}}
  }
  async function removeAlert(a,button){
    if(!window.confirm('Excluir este alerta de preço?'))return;button.disabled=true;
    try{const d=await api('/api/panel/controls/alerts/'+encodeURIComponent(a.id),{method:'DELETE'});if(!d.removed)throw Error('Alerta não encontrado ou já excluído.');
      // Invalidate an older request that may still contain this alert.
      epoch++;rows=rows.filter(r=>r.id!==a.id);render();await reload();status('Alerta excluído.');}
    catch(e){status(e.message,true);button.disabled=false;}
  }
  async function deviceStatus(){
    const generation=++deviceEpoch,n=$('cpChartAlertDevice');
    try{
      const [prefs,push,channels]=await Promise.all([api('/api/notifications/preferences'),api('/api/notifications/push/status',{method:'POST',body:JSON.stringify({endpoint:null})}),api('/api/notifications/channels/status')]);
      if(generation!==deviceEpoch)return;
      const p=prefs.preferences||{},web=push.configured?Number(push.devices)||0:0,native=channels.native?.configured?Number(channels.native.devices)||0:0;
      const message=p.market_alert===false||p.push_enabled===false?'Alertas de mercado ou push desativados. Ative nas preferências.':web+native>0?'Push habilitado · '+web+' vínculo(s) web e '+native+' Android. Confira o teste no celular.':'Sem aparelho habilitado para receber. Ative no celular.';
      n.textContent=message;n.dataset.ready=String(p.market_alert!==false&&p.push_enabled!==false&&web+native>0);
    }catch(_){if(generation===deviceEpoch){n.textContent='Não foi possível verificar as notificações. Consulte as configurações.';n.dataset.ready='false';}}
  }
  $('cpChartAlertRefresh').addEventListener('click',()=>{void reload();void deviceStatus();});
  $('cpChartAlertFilter').addEventListener('change',render);
  window.cpPriceAlerts={reload};
  render();void reload();void deviceStatus();
  const visible=()=>!document.hidden&&root.getClientRects().length>0;
  setInterval(()=>{if(visible()&&!loading)void reload();},15000);
  setInterval(()=>{if(visible())void deviceStatus();},60000);
  document.addEventListener('visibilitychange',()=>{if(visible()){void reload();void deviceStatus();}});
})();
