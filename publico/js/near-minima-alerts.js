(function(){
 'use strict';
 const button=document.getElementById('smNearAlertToggle'),status=document.getElementById('smNearAlertStatus');
 const test=document.getElementById('smNearAlertTest'),testStatus=document.getElementById('smNearAlertTestStatus');
 if(!button||!status||!test||!testStatus)return;
 let current=null,busy=false;
 async function request(method='GET',enabled){
  const token=localStorage.getItem('token');if(!token)throw Error('Entre novamente.');
  const r=await fetch('/api/notifications/near-minima',{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},cache:'no-store',signal:AbortSignal.timeout(20000),...(method==='PUT'?{body:JSON.stringify({enabled})}:{})});
  const d=await r.json();if(!r.ok||!d.success)throw Error(d.message||'Alertas indisponíveis.');return d;
 }
 function render(){
  button.disabled=busy||!current;
  test.disabled=busy||!current;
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
 test.addEventListener('click',async()=>{
  if(busy||!current)return;busy=true;render();testStatus.hidden=false;testStatus.textContent='Enviando teste aos aparelhos vinculados…';
  try{
   const token=localStorage.getItem('token');if(!token)throw Error('Entre novamente.');
   const r=await fetch('/api/notifications/near-minima/test',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},cache:'no-store',signal:AbortSignal.timeout(150000),body:'{}'});
   const d=await r.json();
   if(!r.ok||!d.success){testStatus.textContent=d.message||'Nenhum envio aceito.';return;}
   const summary=d.message+' Navegador: '+d.webCount+' · Android: '+d.nativeCount+'.';
   testStatus.textContent=summary;
   if(d.webCount&&Array.isArray(d.receiptIds)&&d.receiptIds.length){
    // Use existing signed delivery receipts; never claim display from
    // provider acceptance alone. Android FCM has no display receipt here.
    for(let attempt=0;attempt<5;attempt++){
     await new Promise(resolve=>setTimeout(resolve,2000));
     if(testStatus.textContent!==summary)break;
     const receipts=await Promise.all(d.receiptIds.slice(0,10).map(async id=>{
      try{const r=await fetch('/api/notifications/push/receipt/'+encodeURIComponent(id),{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(5000)});return r.ok?(await r.json()).receipt:null;}catch(_){return null;}
     }));
     const displayed=receipts.filter(x=>x?.phase==='displayed').length;
     if(displayed){testStatus.textContent=summary+' Exibição confirmada em '+displayed+' aparelho(s) web.';break;}
     if(attempt===4)testStatus.textContent=summary+' Exibição ainda não confirmada.';
    }
   }
  }catch(e){testStatus.textContent='Não foi possível confirmar o envio. Consulte a central antes de repetir.';}
  finally{busy=false;render();}
 });
 document.getElementById('smWorkspaceLows')?.addEventListener('click',refresh);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh();});
 setInterval(()=>{if(!document.hidden&&!document.getElementById('smNearLowPanel')?.hidden)void refresh();},60000);
 void refresh();
})();
