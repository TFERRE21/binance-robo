(function(){
  const $=id=>document.getElementById(id), root=$('accountSecurity');
  if(!root)return;
  const path='/api/auth/security';let busy=false,loaded=false,enabled=false,configured=false,legacy=true,setupTimer=null;
  const status=(text,error=false)=>{$('cpSecurityStatus').textContent=text;$('cpSecurityStatus').classList.toggle('pnl-negative',error);};
  const node=(tag,text)=>{const el=document.createElement(tag);el.textContent=text;return el;};
  const when=v=>v?new Date(v).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}):'—';
  async function call(url='',options={}){
    const r=await fetch(path+url,{...options,headers:{Authorization:'Bearer '+localStorage.getItem('token'),'Content-Type':'application/json'},cache:'no-store'});
    const d=await r.json().catch(()=>({}));if(!r.ok||!d.success)throw Error(d.message||'Não foi possível consultar a segurança.');return d;
  }
  function clearQr(){if(setupTimer){clearTimeout(setupTimer);setupTimer=null;}const canvas=$('cpMfaQr');canvas.width=1;canvas.height=1;canvas.hidden=true;}
  function drawQr(rows){clearQr();if(!Array.isArray(rows)||rows.length<21||rows.length>177||!rows.every(r=>typeof r==='string'&&r.length===rows.length&&/^[01]+$/.test(r)))return;const canvas=$('cpMfaQr'),scale=5;canvas.width=canvas.height=(rows.length+8)*scale;const ctx=canvas.getContext('2d');if(!ctx)return;ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#111';rows.forEach((r,y)=>[...r].forEach((v,x)=>{if(v==='1')ctx.fillRect((x+4)*scale,(y+4)*scale,scale,scale);}));canvas.hidden=false;}
  async function activity(){const b=$('cpActivityRefresh');if(b.disabled)return;b.disabled=true;$('cpActivityStatus').textContent='Consultando…';try{const d=await call('/activity');const list=$('cpActivityList');list.replaceChildren(...d.events.map(e=>{const r=node('div','');r.className='cp-security-session';const info=node('div','');info.append(node('strong',e.title),node('small',e.device+' · '+when(e.createdAt)));r.append(info);return r;}));$('cpActivityStatus').textContent=d.events.length?'Histórico atualizado.':'Nenhuma atividade registrada ainda.';}catch(e){$('cpActivityStatus').textContent=e.message;}finally{b.disabled=false;}}
  $('cpActivityRefresh').onclick=activity;
  $('cpMfaCopy').onclick=async()=>{try{await navigator.clipboard.writeText($('cpMfaSecret').textContent);status('Chave copiada. Não compartilhe.');}catch(_){status('Selecione a chave e copie manualmente.');}};
  function controls(){
    $('cpMfaSetup').hidden=enabled||legacy||configured;
    $('cpMfaDisable').hidden=!enabled||legacy;
    $('cpMfaRecovery').hidden=!enabled||legacy;
    $('cpMfaFinish').hidden=!configured;
    $('cpMfaCancel').hidden=!configured;
    $('cpSecurityPasswordBox').hidden=legacy;
    $('cpSecurityCodeBox').hidden=legacy||(!enabled&&!configured);
    $('cpSecurityRevokeOthers').disabled=busy||legacy;
    root.querySelectorAll('button[data-security-action]').forEach(b=>b.disabled=busy||!loaded);
  }
  function render(data){
    enabled=data.enabled;legacy=data.legacy;loaded=true;
    $('cpMfaBadge').textContent=enabled?'2FA ativado':'2FA desativado';
    $('cpMfaBadge').classList.toggle('cp-security-enabled',enabled);
    $('cpMfaRecoveryCount').textContent=enabled?data.recoveryRemaining+' códigos de recuperação restantes.':'Proteja o login com um código temporário do aplicativo autenticador.';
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
    try{await fn();}catch(e){status(e.message,true);}
    finally{busy=false;controls();}
  }
  const post=(url,body={})=>call(url,{method:'POST',body:JSON.stringify(body)});
  const creds=()=>({password:$('cpSecurityPassword').value,code:$('cpSecurityCode').value.trim()});
  const clear=()=>{$('cpSecurityPassword').value='';$('cpSecurityCode').value='';};
  $('cpSecurityRefresh').addEventListener('click',()=>work(async()=>{render(await call());status('Atualizado.');}));
  $('cpMfaSetup').addEventListener('click',()=>work(async()=>{
    const d=await post('/setup',creds());$('cpMfaSecret').textContent=d.secret;drawQr(d.qr);$('cpMfaInstructions').hidden=false;configured=true;setupTimer=setTimeout(()=>{if(configured){configured=false;clearQr();$('cpMfaSecret').textContent='';$('cpMfaInstructions').hidden=true;clear();controls();status('Configuração expirada. Inicie novamente.');}},600000);status('Cadastre a chave no autenticador e confirme o código.');controls();
  }));
  $('cpMfaCancel').addEventListener('click',()=>work(async()=>{
    await post('/cancel-setup');configured=false;$('cpMfaSecret').textContent='';clearQr();$('cpMfaInstructions').hidden=true;clear();render(await call());status('Configuração cancelada. Você pode iniciar de novo.');
  }));
  $('cpMfaFinish').addEventListener('click',()=>work(async()=>{
    const d=await post('/enable',creds());configured=false;enabled=true;$('cpMfaSecret').textContent='';clearQr();$('cpMfaInstructions').hidden=true;clear();
    $('cpRecoveryCodes').replaceChildren(...d.codes.map(c=>node('li',c)));$('cpRecoveryBox').hidden=false;controls();
    status('2FA ativo. Guarde os códigos antes de sair desta página.');try{render(await call());}catch(_){}
  }));
  $('cpRecoveryDone').addEventListener('click',()=>{if(confirm('Você guardou os códigos em local seguro? Eles não serão exibidos novamente.')){$('cpRecoveryCodes').replaceChildren();$('cpRecoveryBox').hidden=true;}});
  $('cpMfaRecovery').addEventListener('click',()=>{if(confirm('Gerar novos códigos? Os códigos antigos deixarão de funcionar.'))work(async()=>{
    const d=await post('/recovery-codes',creds());clear();$('cpRecoveryCodes').replaceChildren(...d.codes.map(c=>node('li',c)));$('cpRecoveryBox').hidden=false;
    status('Novos códigos gerados. Guarde-os em local seguro.');try{render(await call());}catch(_){}
  });});
  $('cpMfaDisable').addEventListener('click',()=>{if(confirm('Desativar a proteção em duas etapas? Outros acessos serão encerrados.'))work(async()=>{await post('/disable',creds());clear();enabled=false;configured=false;$('cpRecoveryBox').hidden=true;$('cpRecoveryCodes').replaceChildren();render(await call());status('2FA desativado.');});});
  $('cpSecurityRevokeOthers').addEventListener('click',()=>{if(confirm('Encerrar todos os outros acessos, inclusive sessões antigas? Os robôs continuarão funcionando.'))work(async()=>{await post('/revoke-others');render(await call());status('Outras sessões encerradas.');});});
  controls();root.querySelectorAll('button[data-security-action]').forEach(b=>b.disabled=true);$('cpSecurityRevokeOthers').disabled=true;
  function load(){if(!loaded)work(async()=>{render(await call());status('Atualizado.');});}
  if('IntersectionObserver' in window)new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting))load();}).observe(root);else load();
})();
