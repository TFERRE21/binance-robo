(function(){
  'use strict';
  const $=id=>document.getElementById(id),root=$('accountSecurity');
  if(!root)return;
  const path='/api/auth/security';
  let busy=false,loaded=false,enabled=false,configured=false,legacy=true,setupTimer=null,deadline=0,serverExpiry=null,qrVisible=false;
  const status=(message,error=false)=>{
    for(const id of ['cpSecurityStatus','cpMfaInlineStatus']){const el=$(id);el.textContent=id==='cpMfaInlineStatus'&&!configured?'':message;el.classList.toggle('pnl-negative',error);}
  };
  const node=(tag,message)=>{const el=document.createElement(tag);el.textContent=message;return el;};
  const when=v=>v?new Date(v).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}):'—';
  async function call(url='',options={}){
    const r=await fetch(path+url,{...options,headers:{Authorization:'Bearer '+localStorage.getItem('token'),'Content-Type':'application/json'},cache:'no-store'});
    const d=await r.json().catch(()=>({}));if(!r.ok||!d.success){const e=Error(d.message||'Não foi possível consultar a segurança.');e.code=d.code;throw e;}return d;
  }
  const post=(url,body={})=>call(url,{method:'POST',body:JSON.stringify(body)});
  const password=()=>$('cpSecurityPassword').value;
  const creds=()=>({password:password(),code:$('cpSecurityCode').value.trim()});
  const clear=()=>{$('cpSecurityPassword').value='';$('cpSecurityCode').value='';$('cpMfaActivationCode').value='';};
  function eraseQr(){
    const canvas=$('cpMfaQr');canvas.width=1;canvas.height=1;canvas.hidden=true;
    $('cpMfaSecret').textContent='';$('cpMfaManual').open=false;qrVisible=false;
  }
  function stopTimer(){if(setupTimer!==null){clearInterval(setupTimer);setupTimer=null;}}
  function clearSetup(){configured=false;serverExpiry=null;deadline=0;stopTimer();eraseQr();$('cpMfaActivationCode').value='';$('cpMfaCountdown').textContent='';$('cpMfaInlineStatus').textContent='';}
  function drawQr(data){
    eraseQr();$('cpMfaSecret').textContent=data.secret||'';qrVisible=!!data.secret;
    const rows=data.qr,canvas=$('cpMfaQr');
    if(!Array.isArray(rows)||rows.length<21||rows.length>177||!rows.every(r=>typeof r==='string'&&r.length===rows.length&&/^[01]+$/.test(r))){$('cpMfaManual').open=true;return;}
    const scale=5;canvas.width=canvas.height=(rows.length+8)*scale;const ctx=canvas.getContext('2d');if(!ctx){$('cpMfaManual').open=true;return;}
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#111';rows.forEach((r,y)=>[...r].forEach((v,x)=>{if(v==='1')ctx.fillRect((x+4)*scale,(y+4)*scale,scale,scale);}));canvas.hidden=false;
  }
  function expire(){
    clearSetup();clear();controls();status('Tempo de configuração esgotado. Configure novamente e substitua o cadastro anterior no autenticador.');
  }
  function tick(){
    if(!configured)return;
    const seconds=Math.max(0,Math.ceil((deadline-Date.now())/1000));
    $('cpMfaCountdown').textContent='Expira em '+Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
    if(seconds===0)expire();
  }
  function pending(data){
    const ms=Number(data.pendingRemainingMs),expiry=Number(data.pendingExpiresAt);
    if(!Number.isFinite(ms)||ms<=0||!Number.isFinite(expiry)||expiry<=0){clearSetup();return false;}
    if(serverExpiry!==expiry){eraseQr();$('cpMfaActivationCode').value='';}
    configured=true;serverExpiry=expiry;
    deadline=Date.now()+Math.min(ms,600000);
    stopTimer();tick();if(configured)setupTimer=setInterval(tick,1000);return configured;
  }
  async function activity(){
    const b=$('cpActivityRefresh');if(b.disabled)return;b.disabled=true;$('cpActivityStatus').textContent='Consultando…';
    try{const d=await call('/activity');const list=$('cpActivityList');list.replaceChildren(...d.events.map(e=>{const r=node('div','');r.className='cp-security-session';const info=node('div','');info.append(node('strong',e.title),node('small',e.device+' · '+when(e.createdAt)));r.append(info);return r;}));$('cpActivityStatus').textContent=d.events.length?'Histórico atualizado.':'Nenhuma atividade registrada ainda.';}
    catch(e){$('cpActivityStatus').textContent=e.message;}finally{b.disabled=false;}
  }
  $('cpActivityRefresh').onclick=activity;
  $('cpMfaCopy').onclick=async()=>{if(!qrVisible||!configured||busy)return;try{await navigator.clipboard.writeText($('cpMfaSecret').textContent);status('Chave copiada. Não compartilhe.');}catch(_){status('Selecione a chave e copie manualmente.');}};
  function controls(){
    $('cpMfaSetup').hidden=enabled||legacy||configured;
    $('cpMfaDisable').hidden=!enabled||legacy;
    $('cpMfaRecovery').hidden=!enabled||legacy;
    $('cpMfaInstructions').hidden=!configured||enabled||legacy;
    $('cpMfaQrContent').hidden=!qrVisible;
    $('cpMfaResume').hidden=qrVisible;
    $('cpSecurityPasswordBox').hidden=legacy;
    $('cpSecurityCodeBox').hidden=legacy||!enabled;
    $('cpSecurityRevokeOthers').disabled=busy||legacy||configured;
    if(loaded&&!enabled)$('cpMfaRecoveryCount').textContent=configured?'O QR Code foi criado, mas a proteção ainda não está ativa. Confirme o código abaixo.':'Proteja o login com um código temporário do aplicativo autenticador.';
    $('cpMfaBadge').textContent=!loaded?'Verificando…':enabled?'2FA ativado':configured?'Aguardando confirmação':'2FA desativado';
    $('cpMfaBadge').classList.toggle('cp-security-enabled',enabled);
    root.querySelectorAll('button[data-security-action]').forEach(b=>b.disabled=busy||!loaded);
    $('cpMfaActivationCode').disabled=busy||!configured;
  }
  function render(data){
    enabled=data.enabled===true;legacy=data.legacy===true;loaded=true;
    if(enabled||legacy)clearSetup();else pending(data);
    $('cpMfaRecoveryCount').textContent=enabled?data.recoveryRemaining+' códigos de recuperação restantes.':configured?'O QR Code foi criado, mas a proteção ainda não está ativa. Confirme o código abaixo.':'Proteja o login com um código temporário do aplicativo autenticador.';
    $('cpSecurityLegacy').hidden=!legacy;
    const list=$('cpSecuritySessions');list.replaceChildren();
    if(!data.sessions.length)list.append(node('p','Nenhuma sessão nova registrada.'));
    for(const session of data.sessions){
      const card=node('div','');card.className='cp-security-session';
      const info=node('div','');info.append(node('strong',session.device+(session.current?' · Este aparelho':'')),node('small','Última atividade: '+when(session.last_seen)+' · Expira: '+when(session.expires_at)));card.append(info);
      if(!session.current){const b=node('button','Encerrar');b.type='button';b.className='btn';b.addEventListener('click',()=>{if(confirm('Encerrar este acesso? Os robôs não serão desligados.'))work(async()=>{await call('/sessions/'+encodeURIComponent(session.id),{method:'DELETE'});render(await call());status('Sessão encerrada.');});});card.append(b);}
      list.append(card);
    }
    controls();void activity();
  }
  async function work(fn){
    if(busy)return;busy=true;controls();status('Processando…');
    try{await fn();}
    catch(e){
      if(e.code==='SETUP_EXPIRED'){clearSetup();clear();try{render(await call());}catch(_){}}
      if(e.code==='INVALID_CODE'){$('cpMfaActivationCode').value='';}
      status(e.message,true);
    }finally{busy=false;controls();}
  }
  function requirePassword(){if(password())return true;status('Digite sua senha atual no campo acima.',true);$('cpSecurityPassword').focus();return false;}
  function refreshedStatus(){status(configured?'Configuração pendente. Digite sua senha atual e o código do autenticador para ativar.':'Atualizado.');}
  $('cpSecurityRefresh').addEventListener('click',()=>work(async()=>{render(await call());refreshedStatus();}));
  async function setup(resumeOnly){
    if(!requirePassword())return;
    await work(async()=>{
      const d=await post('/setup',{password:password(),resumeOnly});
      if(!pending(d))throw Error('Configuração expirada. Inicie novamente.');
      drawQr(d);controls();status('QR pronto. Agora digite o código de seis números ao lado e confirme.');
    });
  }
  $('cpMfaSetup').addEventListener('click',()=>setup(false));
  $('cpMfaShowQr').addEventListener('click',()=>setup(true));
  $('cpMfaCancel').addEventListener('click',()=>{if(configured&&confirm('Cancelar esta configuração? O QR atual não poderá ser usado para ativar. Você poderá gerar um novo.'))work(async()=>{
    await post('/cancel-setup');clearSetup();clear();render(await call());status('Configuração cancelada. Clique em Configurar 2FA para gerar um novo QR Code.');
  });});
  $('cpMfaActivationCode').addEventListener('input',()=>{const el=$('cpMfaActivationCode');el.value=el.value.replace(/[^0-9]/g,'').slice(0,6);});
  $('cpMfaActivationForm').addEventListener('submit',async e=>{
    e.preventDefault();if(!configured||busy||legacy||enabled)return;
    const field=$('cpMfaActivationCode'),code=field.value.trim();
    if(!/^\d{6}$/.test(code)){status('Digite os seis dígitos atuais do autenticador.',true);field.focus();return;}
    if(!requirePassword())return;
    await work(async()=>{
      const d=await post('/enable',{password:password(),code});
      clearSetup();enabled=true;clear();$('cpRecoveryCodes').replaceChildren(...d.codes.map(c=>node('li',c)));$('cpRecoveryBox').hidden=false;
      $('cpMfaRecoveryCount').textContent=d.codes.length+' códigos de recuperação restantes.';controls();
      status('2FA ativado com sucesso! Guarde os códigos de recuperação.');
      $('cpRecoveryBox').scrollIntoView({block:'nearest',behavior:'smooth'});try{render(await call());}catch(_){}
    });
    if(configured)field.focus();
  });
  $('cpRecoveryDone').addEventListener('click',()=>{if(confirm('Você guardou os códigos em local seguro? Eles não serão exibidos novamente.')){$('cpRecoveryCodes').replaceChildren();$('cpRecoveryBox').hidden=true;}});
  $('cpMfaRecovery').addEventListener('click',()=>{if(confirm('Gerar novos códigos? Os códigos antigos deixarão de funcionar.'))work(async()=>{
    const d=await post('/recovery-codes',creds());clear();$('cpRecoveryCodes').replaceChildren(...d.codes.map(c=>node('li',c)));$('cpRecoveryBox').hidden=false;
    status('Novos códigos gerados. Guarde-os em local seguro.');try{render(await call());}catch(_){}
  });});
  $('cpMfaDisable').addEventListener('click',()=>{if(confirm('Desativar a proteção em duas etapas? Outros acessos serão encerrados.'))work(async()=>{await post('/disable',creds());clear();enabled=false;clearSetup();$('cpRecoveryBox').hidden=true;$('cpRecoveryCodes').replaceChildren();render(await call());status('2FA desativado.');});});
  $('cpSecurityRevokeOthers').addEventListener('click',()=>{if(!configured&&confirm('Encerrar todos os outros acessos, inclusive sessões antigas? Os robôs continuarão funcionando.'))work(async()=>{await post('/revoke-others');render(await call());status('Outras sessões encerradas.');});});
  controls();
  function load(){if(!loaded)work(async()=>{render(await call());refreshedStatus();});}
  if('IntersectionObserver' in window)new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting))load();}).observe(root);else load();
})();
