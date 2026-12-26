(()=>{
'use strict';
const $=id=>document.getElementById(id),put=(id,t)=>{$(id).textContent=t;};
let method='PIX',state=null,loading=false;
const labels={PIX:'Pix',CARD:'Cartão de crédito'};
const amount=value=>{
  const v=String(value).trim();
  if(!/^\d{1,9}(?:[,.]\d{1,2})?$/.test(v))return null;
  const [whole,cents='']=v.replace(',','.').split('.');
  const n=Number(whole)*100+Number(cents.padEnd(2,'0'));
  return Number.isSafeInteger(n)&&n>0?n:null;
};
const brl=n=>(n/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
function render(){
  const info=state?.methods?.find(m=>m.id===method);
  document.querySelectorAll('[data-method]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.method===method)));
  $('dpPixInfo').hidden=method!=='PIX';$('dpCardInfo').hidden=method!=='CARD';
  put('dpSelectedMethod',labels[method]);put('dpMethodReason',info?.reason||'Aguardando confirmação da infraestrutura financeira.');
  $('dpContinue').disabled=true; // No live checkout is connected in this release.
  put('dpContinue','Depósito real indisponível');
  put('dpFee','A confirmar');put('dpNet','—');put('dpTotal','—');
  const raw=$('dpAmount').value,n=amount(raw);
  $('dpAmount').closest('.dp-amount').dataset.invalid=String(!!raw&&n===null);
  $('dpAmount').setAttribute('aria-invalid',String(!!raw&&n===null));
  put('dpValue',n===null?'R$ 0,00':brl(n));
  put('dpAmountHint',raw&&n===null?'Informe um valor positivo com até dois decimais.':'Os limites e taxas serão informados pelo parceiro financeiro. O valor escolhido é apenas informativo enquanto o serviço está bloqueado.');
  document.querySelectorAll('[data-value]').forEach(b=>b.setAttribute('aria-pressed',String(n===Number(b.dataset.value)*100)));
}
async function refresh(){
  if(loading)return;
  let token=null;try{token=localStorage.getItem('token');}catch(_){}
  if(!token){location.replace('/login.html');return;}
  loading=true;state=null;$('dpRefresh').disabled=true;
  put('dpAvailability','Verificando disponibilidade...');put('dpAvailabilityNote','Nenhum pagamento será iniciado nesta consulta.');
  put('dpPixStatus','Indisponível');put('dpCardStatus','Indisponível');render();
  try{
    const response=await fetch('/api/exchange-platform/real/deposits/status',{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(15000)});
    if(response.status===401){location.replace('/login.html');return;}
    const data=await response.json().catch(()=>null);
    if(!response.ok||!data?.success||data.deposits?.mode!=='REAL'||!Array.isArray(data.deposits.methods))throw Error(data?.message||'Falha na consulta.');
    state=data.deposits;put('dpAccount',data.account||'Minha conta');
    // Even an unexpected enabled flag cannot show a live payment button.
    put('dpAvailability','Depósitos reais aguardando ativação');
    put('dpAvailabilityNote','Pix: integração empresarial em preparação. Cartão: aprovação do processador pendente. Nenhum pagamento foi iniciado.');
    put('dpPixStatus','Aguardando parceiro');put('dpCardStatus','Aguardando aprovação');
  }catch(e){state=null;put('dpAvailability','Não foi possível consultar a disponibilidade');put('dpAvailabilityNote',e.message+' Nenhum pagamento foi iniciado.');}
  finally{loading=false;$('dpRefresh').disabled=false;render();}
}
document.querySelectorAll('[data-method]').forEach(b=>b.addEventListener('click',()=>{method=b.dataset.method;render();}));
document.querySelectorAll('[data-value]').forEach(b=>b.addEventListener('click',()=>{$('dpAmount').value=b.dataset.value+',00';render();}));
$('dpAmount').addEventListener('input',render);$('dpRefresh').addEventListener('click',refresh);
render();refresh();
})();
