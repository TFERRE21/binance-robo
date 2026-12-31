(function(){
 'use strict';
 const button=document.getElementById('smNearAlertToggle'),status=document.getElementById('smNearAlertStatus');
 if(!button||!status)return;
 let current=null,busy=false;
 async function request(method='GET',enabled){
  const token=localStorage.getItem('token');if(!token)throw Error('Entre novamente.');
  const r=await fetch('/api/notifications/near-minima',{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},cache:'no-store',signal:AbortSignal.timeout(20000),...(method==='PUT'?{body:JSON.stringify({enabled})}:{})});
  const d=await r.json();if(!r.ok||!d.success)throw Error(d.message||'Alertas indisponíveis.');return d;
 }
 function render(){
  button.disabled=busy||!current;
  if(!current)return;
  button.textContent=current.enabled?'Desativar alertas':'Ativar alertas';
  button.setAttribute('aria-pressed',String(current.enabled));
  const device=current.webDevices+current.nativeDevices;
  let message=!current.enabled?'Desativados.':!current.marketEnabled||!current.pushEnabled?'Ativados; libere notificações de mercado e push em Minha conta.':!device?'Ativados; vincule seu celular em Minha conta.':'Ativados · monitoramento no servidor, mesmo com o painel fechado.';
  if(current.enabled&&current.lastCheckedAt)message+=' Última análise: '+new Date(current.lastCheckedAt).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})+'.';
  status.textContent=message;
 }
 async function refresh(){
  if(busy)return;busy=true;render();
  try{current=await request();}catch(e){current=null;status.textContent=e.message;}
  finally{busy=false;render();}
 }
 button.addEventListener('click',async()=>{
  if(busy||!current)return;busy=true;render();
  try{current=await request('PUT',!current.enabled);}
  catch(e){current=null;status.textContent=e.message+' Atualize a tela para consultar.';}
  finally{busy=false;render();}
 });
 document.getElementById('smWorkspaceLows')?.addEventListener('click',refresh);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh();});
 setInterval(()=>{if(!document.hidden&&!document.getElementById('smNearLowPanel')?.hidden)void refresh();},60000);
 void refresh();
})();
