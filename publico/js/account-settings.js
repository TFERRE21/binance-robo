(function(){
  const notificationToken = localStorage.getItem("token");
  if(!notificationToken)return;
  const prefIds=["notifyPush","notifyBuy","notifySell","notifyMarket","notifyEmail","notifyWhatsapp"];
  let preferencesReady=false,preferencesBusy=false,channels={};
  function syncPreferenceControls(){
    for(const id of prefIds)document.getElementById(id).disabled=!preferencesReady||preferencesBusy;
    document.getElementById("saveNotificationButton").disabled=!preferencesReady||preferencesBusy;
    document.getElementById("cpEmailTest").disabled=!preferencesReady||!channels.email;
    document.getElementById("cpWhatsappTest").disabled=!preferencesReady||!channels.whatsapp;
  }

  function notificationApi(url, options={}){
    return fetch(url, {
      ...options,
      headers:{
        ...(options.headers || {}),
        "Authorization":"Bearer " + notificationToken,
        "Content-Type":"application/json"
      },
      cache:"no-store"
    });
  }

  function uint8FromBase64Url(base64){
    const padding="=".repeat((4-base64.length%4)%4);
    const raw=atob((base64+padding).replace(/-/g,"+").replace(/_/g,"/"));
    const out=new Uint8Array(raw.length);
    for(let i=0;i<raw.length;i++) out[i]=raw.charCodeAt(i);
    return out;
  }

  function notificationMessage(text, type){
    const el=document.getElementById("notificationMessage");
    if(!el) return;
    el.textContent=text || "";
    el.className="notification-message" + (type ? " " + type : "");
  }

  async function loadCriptoProNotifications(){
    if(preferencesBusy)return;
    preferencesReady=false;preferencesBusy=true;syncPreferenceControls();
    const retry=document.getElementById("reloadNotificationButton");
    retry.hidden=true;
    try{
      const r=await notificationApi("/api/notifications/preferences");
      const d=await r.json();
      if(!r.ok || !d.success) throw new Error(d.message || "Não foi possível carregar as preferências.");
      const p=d.preferences;
      if(!p||!["push_enabled","buy_alert","sell_alert","market_alert","email_enabled","whatsapp_enabled"].every(key=>typeof p[key]==="boolean"))throw Error("Preferências indisponíveis. Tente novamente.");
      const push=document.getElementById("notifyPush");
      const buy=document.getElementById("notifyBuy");
      const sell=document.getElementById("notifySell");
      const market=document.getElementById("notifyMarket");
      if(push) push.checked=p.push_enabled !== false;
      if(buy) buy.checked=p.buy_alert !== false;
      if(sell) sell.checked=p.sell_alert !== false;
      if(market) market.checked=p.market_alert !== false;
      document.getElementById("notifyEmail").checked=p.email_enabled===true;
      document.getElementById("notifyWhatsapp").checked=p.whatsapp_enabled===true;
      channels=d.channels||{};
      document.getElementById("cpChannelStatus").textContent="E-mail: "+(channels.email?"configurado":"não configurado")+" · WhatsApp: "+(channels.whatsapp?"configurado":"não configurado")+" · Android nativo: "+(channels.native?"configurado":"aguardando Firebase");
      preferencesReady=true;
      notificationMessage("","");
    }catch(e){
      retry.hidden=false;
      notificationMessage(e.message,"error");
    }finally{preferencesBusy=false;syncPreferenceControls();}
  }

  async function saveCriptoProNotifications(){
    if(!preferencesReady||preferencesBusy)throw Error("Carregue as preferências antes de salvar.");
    preferencesBusy=true;syncPreferenceControls();
    try{
    const r=await notificationApi("/api/notifications/preferences",{
      method:"PUT",
      body:JSON.stringify({
        pushEnabled:document.getElementById("notifyPush")?.checked !== false,
        whatsappEnabled:document.getElementById("notifyWhatsapp")?.checked===true,
        emailEnabled:document.getElementById("notifyEmail")?.checked===true,
        buyAlert:document.getElementById("notifyBuy")?.checked !== false,
        sellAlert:document.getElementById("notifySell")?.checked !== false,
        marketAlert:document.getElementById("notifyMarket")?.checked !== false
      })
    });
    const d=await r.json();
    if(!r.ok || !d.success) throw new Error(d.message || "Não foi possível salvar.");
    notificationMessage("Preferências de notificações salvas.","success");
    }finally{preferencesBusy=false;syncPreferenceControls();}
  }

  function pushSupported(){
    return window.isSecureContext && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  }
  async function getLocalPushSubscription(){
    if(!pushSupported())return null;
    const reg=await navigator.serviceWorker.getRegistration("/");
    return reg?reg.pushManager.getSubscription():null;
  }
  function describeReceipt(receipt){
    if(!receipt)return "Sem comprovante de entrega.";
    const stamp=receipt.displayedAt||receipt.receivedAt||receipt.acceptedAt||receipt.createdAt;
    const time=stamp?new Date(stamp).toLocaleTimeString("pt-BR"):"";
    const lines={
      displayed:"Notificação criada pelo navegador. Se não apareceu na barra, verifique notificações do Chrome, Não Perturbe e canais silenciosos.",
      display_failed:"O navegador recebeu a mensagem, mas não conseguiu criar a notificação ("+(receipt.reason||"erro")+"). Verifique a permissão do navegador.",
      received:"Mensagem recebida pelo navegador; aguardando exibição.",
      accepted:"Provedor aceitou, mas o aparelho ainda não confirmou o recebimento.",
      provider_failed:"Envio rejeitado pelo provedor ("+(receipt.providerStatus||receipt.reason||"erro")+"). Reconecte o aparelho.",
      pending:"Aguardando resposta do provedor."
    };
    return (lines[receipt.phase]||"Situação desconhecida.")+(time?" · "+time:"");
  }
  function showReceipt(receipt){
    const el=document.getElementById("pushReceiptStatus");
    if(!el)return;
    el.textContent=describeReceipt(receipt);
    el.className="notification-message"+(receipt?.phase==="displayed"?" success":receipt?.phase==="display_failed"||receipt?.phase==="provider_failed"?" error":"");
  }
  async function refreshDeviceStatus(){
    const el=document.getElementById("pushDeviceStatus");
    if(!el)return;
    if(!pushSupported()){
      el.textContent="Este navegador não permite push. No iPhone, adicione o site à Tela de Início e abra por ela; no Android, use o Chrome.";
      return;
    }
    try{
      const local=await getLocalPushSubscription();
      const r=await notificationApi("/api/notifications/push/status",{method:"POST",body:JSON.stringify({endpoint:local?.endpoint||null})});
      const d=await r.json();
      if(!r.ok||!d.success)throw new Error(d.message||"Falha na verificação.");
      const device=Notification.permission==="denied"?"Permissão bloqueada nas configurações do navegador":d.currentDevice&&Notification.permission==="granted"?"Este aparelho está vinculado":"Este aparelho ainda não está vinculado";
      el.textContent=(d.configured?device:"Servidor de push não configurado")+" · "+d.devices+" aparelho(s) cadastrado(s)";
      if(d.latest)showReceipt(d.latest);
    }catch(e){el.textContent="Não foi possível verificar o aparelho.";}
  }
  async function ensurePushWorker(){
    const registration=await navigator.serviceWorker.register("/sw.js",{scope:"/",updateViaCache:"none"});
    await registration.update().catch(()=>{});
    const waiting=registration.installing||registration.waiting;
    if(waiting&&waiting.state!=="activated"){
      await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{waiting.removeEventListener("statechange",check);reject(new Error("Atualização do serviço de push demorou. Reabra o painel."));},15000);
        function check(){
          if(waiting.state==="activated"||waiting.state==="redundant"){clearTimeout(timer);waiting.removeEventListener("statechange",check);if(waiting.state==="redundant")reject(new Error("Não foi possível atualizar o serviço de notificações."));else resolve();}
        }
        waiting.addEventListener("statechange",check);check();
      });
    }
    let timer;
    return Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error("Serviço de notificações não ativado. Reabra o painel.")),15000);})]).finally(()=>clearTimeout(timer));
  }
  async function enableCriptoProPush(force=false){
    if(!pushSupported())throw new Error("Use o Chrome no Android ou o aplicativo da Tela de Início no iPhone.");
    const permission=Notification.permission==="granted"?"granted":await Notification.requestPermission();
    if(permission!=="granted")throw new Error("Permita notificações do site e do Chrome nas configurações do Android.");
    const keyResponse=await notificationApi("/api/notifications/vapid-public-key");
    const keyData=await keyResponse.json();
    if(!keyResponse.ok||!keyData.success)throw new Error(keyData.message||"Push ainda não configurado no servidor.");
    const serverKey=uint8FromBase64Url(keyData.publicKey);
    const registration=await ensurePushWorker();
    let subscription=await registration.pushManager.getSubscription();
    const oldKey=subscription?.options?.applicationServerKey;
    if(subscription&&(force||subscription.expirationTime&&subscription.expirationTime<=Date.now()||oldKey&&String(new Uint8Array(oldKey))!==String(serverKey))){
      const endpoint=subscription.endpoint;
      await subscription.unsubscribe();
      const removal=await notificationApi("/api/notifications/push/unsubscribe",{method:"POST",body:JSON.stringify({endpoint})});
      if(!removal.ok)throw new Error("Não foi possível remover o vínculo anterior. Tente ativar novamente.");
      subscription=null;
    }
    if(!subscription)subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:serverKey});
    const r=await notificationApi("/api/notifications/push/subscribe",{method:"POST",body:JSON.stringify({subscription:subscription.toJSON()})});
    const d=await r.json();
    if(!r.ok||!d.success)throw new Error(d.message||"Não foi possível vincular o aparelho.");
    document.getElementById("notifyPush").checked=true;
    notificationMessage(force?"Aparelho reconectado com nova inscrição. Toque em Testar recebimento.":"Aparelho vinculado. Toque em Testar recebimento.","success");
    await refreshDeviceStatus();
  }
  async function testLocalNotification(){
    if(!pushSupported())throw new Error("Use o Chrome no Android.");
    const permission=Notification.permission==="granted"?"granted":await Notification.requestPermission();
    if(permission!=="granted")throw new Error("O Chrome ou o Android está bloqueando a permissão de notificação.");
    const registration=await ensurePushWorker();
    await registration.showNotification("CriptoPro · Teste local",{body:"Teste direto do navegador, sem depender do servidor. Se aparecer, o Android permite notificações.",tag:"criptopro-local-"+Date.now(),icon:"/icons/criptopro-192.png",data:{url:"/index.html#notificationInbox"}});
    notificationMessage("O navegador criou o teste local. Se não estiver na barra de notificações, verifique os canais, as permissões e o modo Não Perturbe do Android.","");
  }
  async function waitForReceipt(id){
    if(!id)return;
    for(let i=0;i<15;i++){
      try{
        const r=await notificationApi("/api/notifications/push/receipt/"+encodeURIComponent(id));
        const d=await r.json();
        if(r.ok&&d.receipt){showReceipt(d.receipt);if(["displayed","display_failed","provider_failed"].includes(d.receipt.phase))return;}
      }catch(_){}
      await new Promise(resolve=>setTimeout(resolve,2000));
    }
    // Não confundir aceitação do provedor com entrega. O status também
    // será atualizado quando o cliente retornar ao painel.
    const el=document.getElementById("pushReceiptStatus");
    if(el)el.textContent+=" Ainda sem confirmação final. Aguarde ou reconecte e teste novamente.";
  }
  async function testCriptoProNotification(mode="push"){
    const subscription=await getLocalPushSubscription();
    if(!subscription||Notification.permission!=="granted")throw new Error("Ative as notificações neste aparelho antes de testar.");
    await ensurePushWorker();
    const preview=document.getElementById("notificationPreview");
    if(preview){preview.hidden=true;preview.textContent="";}
    notificationMessage(mode==="summary"?"Consultando saldos e operações reais...":"Enviando teste ao aparelho vinculado...","");
    const r=await notificationApi("/api/notifications/test",{method:"POST",body:JSON.stringify({endpoint:subscription.endpoint,mode})});
    const d=await r.json().catch(()=>({}));
    if(d.inboxSaved)refreshInbox();
    if(preview&&d.preview&&mode==="summary"){preview.textContent=d.preview;preview.hidden=false;}
    if(!r.ok||!d.success){if(d.receiptId)await waitForReceipt(d.receiptId);throw new Error(d.message||"Não foi possível enviar o teste.");}
    notificationMessage(d.message+" O teste também está salvo na central.","");
    await waitForReceipt(d.receiptId);
    await refreshDeviceStatus();
  }

  let inboxItems=[],inboxUnread=0,inboxLoading=null,inboxLoaded=false,inboxStale=false,lastRender="";
  function normalizeSearch(value){return String(value??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();}
  function renderInbox(resetScroll=false){
    const status=document.getElementById("cpInboxStatus"),list=document.getElementById("cpInboxList");
    if(!inboxLoaded||!status||!list)return;
    const q=normalizeSearch(document.getElementById("cpInboxSearch").value),kind=document.getElementById("cpInboxKind").value||"all",onlyUnread=document.getElementById("cpInboxOnlyUnread").checked;
    const filtered=inboxItems.filter(item=>{
      const itemKind=String(item.kind||"");
      const group=itemKind==="summary_test"?"test":itemKind;
      return (!onlyUnread||!item.read_at)&&(kind==="all"||group===kind)&&(!q||normalizeSearch(item.title+" "+item.body).includes(q));
    });
    status.textContent=(inboxStale?"Último histórico disponível · ":"")+(inboxUnread?inboxUnread+" não lida(s)":"Nenhuma não lida")+" · "+filtered.length+" de "+inboxItems.length+" alertas exibidos";
    const signature=JSON.stringify([filtered,kind,q,onlyUnread]);
    if(signature===lastRender&&!resetScroll)return;
    lastRender=signature;
    const scroll=resetScroll?0:list.scrollTop;
    const states={accepted:"Aceito pelo provedor (não confirma exibição)",disabled:"Desativado",no_device:"Sem aparelho vinculado",unavailable:"Push indisponível",failed:"Falha no push",pending:"Aguardando envio",not_configured:"Não configurado",provider_error:"Falha no provedor",rate_limited_or_duplicate:"Limite ou duplicado",no_destination:"Sem contato"};
    const labels={buy:"Compra",sell:"Venda",market:"Mercado",summary:"Resumo",test:"Teste",summary_test:"Teste de resumo"};
    const fragment=document.createDocumentFragment();
    if(!filtered.length){const empty=document.createElement("p");empty.className="cp-inbox-empty";empty.textContent=inboxItems.length?"Nenhum alerta corresponde aos filtros.":"Nenhuma notificação registrada ainda.";fragment.append(empty);}
    for(const item of filtered){
      const row=document.createElement("article");row.className="cp-inbox-item"+(item.read_at?"":" unread");
      const title=document.createElement("strong");title.textContent=item.title;
      const stamp=document.createElement("small");const date=new Date(item.created_at);
      stamp.textContent=(labels[item.kind]||"Alerta")+" · "+(Number.isNaN(date.getTime())?"Data indisponível":date.toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"}))+" · "+(states[item.push_state]||"Na central")+(item.read_at?"":" · Não lida");
      const body=document.createElement("p");body.textContent=item.body;
      const channelLine=document.createElement("small");
      channelLine.textContent=[["E-mail",item.email_state],["WhatsApp",item.whatsapp_state],["Android",item.native_state]].filter(([,value])=>value&&value!=="not_requested"&&value!=="disabled").map(([name,value])=>name+": "+(states[value]||value)).join(" · ");
      row.append(title,stamp,body);if(channelLine.textContent)row.append(channelLine);fragment.append(row);
    }
    list.replaceChildren(fragment);list.scrollTop=scroll;
  }
  function refreshInbox(){
    if(inboxLoading)return inboxLoading;
    inboxLoading=(async()=>{
      const status=document.getElementById("cpInboxStatus");
      try{
        const countOnly=!!window.cpDashboardPage&&window.cpDashboardPage!=="conta";
        const r=await notificationApi("/api/notifications/inbox"+(countOnly?"?countOnly=1":"")),d=await r.json();
        if(!r.ok||!d.success||!Array.isArray(d.items))throw Error(d.message||"Histórico indisponível.");
        inboxItems=d.items;inboxUnread=Math.max(0,Number(d.unread)||0);inboxLoaded=true;inboxStale=false;
        document.querySelectorAll(".cp-unread").forEach(el=>{el.textContent=inboxUnread>99?"99+":String(inboxUnread);el.hidden=!inboxUnread;});
        document.getElementById("cpInboxRead").disabled=!inboxUnread;
        if(!countOnly)renderInbox();
      }catch(e){
        inboxStale=true;
        if(inboxLoaded)renderInbox();
        else status.textContent=e.message;
      }finally{inboxLoading=null;}
    })();
    return inboxLoading;
  }
  async function reloadInboxAfterChange(){
    if(inboxLoading)await inboxLoading;
    await refreshInbox();
  }
  async function markInboxRead(){
    const r=await notificationApi("/api/notifications/inbox/read",{method:"POST"});
    if(!r.ok)throw Error("Não foi possível marcar como lidas.");
    await reloadInboxAfterChange();
  }
  async function testInbox(){
    const r=await notificationApi("/api/notifications/test",{method:"POST",body:JSON.stringify({inboxOnly:true,mode:"push"})});
    const d=await r.json();if(!r.ok||!d.success)throw Error(d.message||"Falha no teste.");
    document.getElementById("cpInboxTestStatus").textContent=d.message;await reloadInboxAfterChange();
  }
  async function testChannel(channel){
    const r=await notificationApi("/api/notifications/channels/test",{method:"POST",body:JSON.stringify({channel})});
    const data=await r.json().catch(()=>({}));if(data.inboxSaved)refreshInbox();
    notificationMessage(data.message||"Canal indisponível.",r.ok&&data.success?"":"error");
  }
  let initialized=false;
  function setupCriptoProNotifications(){
    if(initialized)return;initialized=true;
    const top=document.getElementById("notificationsTopButton");
    if(top)top.addEventListener("click",()=>{
      if(window.cpDashboardPage&&window.cpDashboardPage!=="conta"){window.cpOpenDashboardPage("conta","notificationInbox");return;}
      if(location.hash==="#notificationInbox")document.getElementById("notificationInbox").scrollIntoView({behavior:"smooth",block:"start"});
      else location.hash="notificationInbox";
    });
    function bind(button,action,errorTarget="notificationMessage"){
      if(!button)return;
      button.addEventListener("click",async()=>{
        if(button.disabled)return;
        button.disabled=true;
        try{await action();}catch(e){
          if(errorTarget==="notificationMessage")notificationMessage(e.message,"error");
          else document.getElementById(errorTarget).textContent=e.message;
        }finally{
          button.disabled=button.id==="cpInboxRead"?!inboxUnread:button.id==="cpEmailTest"?!preferencesReady||!channels.email:button.id==="cpWhatsappTest"?!preferencesReady||!channels.whatsapp:button.id==="saveNotificationButton"?!preferencesReady||preferencesBusy:false;
        }
      });
    }
    bind(document.getElementById("saveNotificationButton"),saveCriptoProNotifications);
    bind(document.getElementById("reloadNotificationButton"),loadCriptoProNotifications);
    bind(document.getElementById("enablePushButton"),()=>enableCriptoProPush(false));
    bind(document.getElementById("reconnectPushButton"),()=>enableCriptoProPush(true));
    bind(document.getElementById("testLocalPushButton"),testLocalNotification);
    bind(document.getElementById("testPushDeliveryButton"),()=>testCriptoProNotification("push"));
    bind(document.getElementById("testNotificationButton"),()=>testCriptoProNotification("summary"));
    bind(document.getElementById("cpEmailTest"),()=>testChannel("email"));
    bind(document.getElementById("cpWhatsappTest"),()=>testChannel("whatsapp"));
    bind(document.getElementById("cpInboxRead"),markInboxRead,"cpInboxStatus");
    bind(document.getElementById("cpInboxRefresh"),refreshInbox,"cpInboxStatus");
    bind(document.getElementById("cpInboxTest"),testInbox,"cpInboxTestStatus");
    for(const id of prefIds)document.getElementById(id).addEventListener("change",()=>notificationMessage("Alterações pendentes. Salve as preferências.",""));
    document.getElementById("cpInboxSearch").addEventListener("input",()=>renderInbox(true));
    for(const id of ["cpInboxKind","cpInboxOnlyUnread"])document.getElementById(id).addEventListener("change",()=>renderInbox(true));
    const accountPage=!window.cpDashboardPage||window.cpDashboardPage==="conta";
    if(accountPage){loadCriptoProNotifications();refreshDeviceStatus();}
    refreshInbox();
    document.addEventListener("visibilitychange",()=>{if(!document.hidden){if(accountPage)refreshDeviceStatus();refreshInbox();}});
    setInterval(()=>{if(!document.hidden)refreshInbox();},30000);
  }

  window.setupCriptoProNotifications=setupCriptoProNotifications;
  if(document.readyState==="loading"){
    document.addEventListener("DOMContentLoaded",setupCriptoProNotifications);
  }else{
    setupCriptoProNotifications();
  }
})();

(function(){
  const accountToken=localStorage.getItem("token");
  if(!accountToken)return;
  let loaded=false,busy=false;
  const byId=id=>document.getElementById(id);
  function setBusy(value){
    busy=value;byId("accountPhone").disabled=busy||!loaded;byId("saveAccountPhone").disabled=busy||!loaded;
    byId("reloadAccountPhone").disabled=busy;
  }
  async function accountRequest(url,options={}){
    const r=await fetch(url,{...options,headers:{...(options.headers||{}),"Authorization":"Bearer "+accountToken,"Content-Type":"application/json"},cache:"no-store"});
    const d=await r.json();
    if(!r.ok||!d.success||!d.user)throw Error(d.message||"Não foi possível consultar a conta.");
    return d;
  }
  function accountPhoneMessage(text,type){
    const el=byId("accountPhoneMessage");el.textContent=text||"";el.className="message"+(type?" "+type:"");
  }
  async function loadAccountPhone(){
    if(window.cpDashboardPage&&window.cpDashboardPage!=="conta")return;
    if(busy)return;
    loaded=false;setBusy(true);byId("reloadAccountPhone").hidden=true;
    try{
      const d=await accountRequest("/api/auth/me"),u=d.user;
      byId("cpAccountName").textContent=u.name||"Não informado";
      byId("cpAccountEmail").textContent=u.email||"Não informado";
      byId("cpAccountState").textContent=u.active===true?"Cadastro ativo":u.active===false?"Cadastro inativo":"Não informado";
      byId("accountPhone").value=u.whatsapp||"";
      loaded=true;accountPhoneMessage("","");
    }catch(e){
      for(const id of ["cpAccountName","cpAccountEmail","cpAccountState"])byId(id).textContent="Indisponível";
      byId("reloadAccountPhone").hidden=false;accountPhoneMessage(e.message,"error");
    }finally{setBusy(false);}
  }
  async function saveAccountPhone(){
    if(busy||!loaded)return;
    const phone=byId("accountPhone").value.trim();
    if(phone&&!/^[+\d().\s-]+$/.test(phone)){accountPhoneMessage("Informe um telefone válido, com DDD.","error");return;}
    setBusy(true);
    try{
      const d=await accountRequest("/api/auth/me/phone",{method:"PUT",body:JSON.stringify({whatsapp:phone})});
      byId("accountPhone").value=d.user.whatsapp||"";
      accountPhoneMessage(d.message||"Telefone atualizado.","success");
    }catch(e){accountPhoneMessage(e.message,"error");}
    finally{setBusy(false);}
  }
  byId("accountPhoneForm").addEventListener("submit",event=>{event.preventDefault();void saveAccountPhone();});
  byId("reloadAccountPhone").addEventListener("click",loadAccountPhone);
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",loadAccountPhone);
  else loadAccountPhone();
})();
