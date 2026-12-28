(function(){
 'use strict';const $=id=>document.getElementById(id),form=$('refAdminSettings'),save=form.querySelector('[type=submit]');let busy=false,authorized=false;save.disabled=true;
 const token=localStorage.getItem('token');if(!token){location.replace('/login.html');return;}
 const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;},money=x=>'R$ '+Number(x).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
 const status=(t,err=false)=>{$('refAdminStatus').textContent=t;$('refAdminStatus').classList.toggle('pnl-negative',err);};
 async function api(path='',method='GET',body){const r=await fetch('/api/admin/referrals'+path,{method,cache:'no-store',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});const d=await r.json().catch(()=>({}));if(!r.ok||!d.success)throw Error(d.message||'Acesso não autorizado ou serviço indisponível.');return d;}
 async function perform(fn){if(busy)return;busy=true;save.disabled=true;status('Processando…');try{await fn();}catch(e){status(e.message,true);}finally{busy=false;save.disabled=!authorized;}}
 const labels={PENDING:'Em análise',APPROVED:'Aprovada',REJECTED:'Recusada',PAID:'Quitada externamente'};
 function button(label,fn){const b=node('button',label,'cp-insight-btn');b.type='button';b.onclick=()=>perform(fn);return b;}
 async function load(){
  const d=await api();authorized=true;$('refAdminRate').value=d.program.rate;$('refAdminEnabled').checked=d.program.enabled;save.disabled=false;
  const host=$('refAdminRows');host.replaceChildren();if(!d.rows.length)host.append(node('p','Nenhuma indicação registrada.','cp-insight-muted'));
  for(const r of d.rows){const card=node('article',null,'cp-control-row'),info=node('div');info.append(node('strong',r.referrer+' → '+r.referred),node('p',(r.referred_email||'Conta removida')+' · '+new Date(r.created_at).toLocaleDateString('pt-BR')+' · '+(r.has_payment_record?'Registro de assinatura presente':'Sem registro de assinatura elegível')));card.append(info);
   if(r.commission_id){info.append(node('p',money(r.amount_brl)+' · '+labels[r.status]+' · '+r.provider+' · comprovante '+r.payment_ref));const actions=node('div',null,'ref-admin-actions');
    const review=(state,confirmation)=>async()=>{if(!confirm(state==='PAID'?'Confirma que o pagamento da comissão já foi realizado fora do CriptoPro?':'Confirma a revisão desta comissão?'))return;await api('/review/'+r.commission_id,'PUT',{status:state,confirmation});await load();status('Comissão atualizada.');};
    if(r.status==='PENDING')actions.append(button('Aprovar',review('APPROVED')),button('Recusar',review('REJECTED')));
    if(r.status==='APPROVED')actions.append(button('Registrar quitação externa',review('PAID','CONFIRMEI PAGAMENTO EXTERNO')),button('Recusar',review('REJECTED')));
    card.append(actions);
   }else if(d.program.enabled&&r.has_payment_record){
    const f=node('form',null,'ref-admin-record'),provider=node('select'),ref=node('input'),amount=node('input'),b=node('button','Registrar conferência','cp-insight-btn cp-control-primary');provider.append(new Option('Stripe','STRIPE'),new Option('Asaas','ASAAS'));ref.required=true;ref.maxLength=150;ref.placeholder='ID do pagamento real';amount.type='number';amount.min='.01';amount.max='10000000';amount.step='.01';amount.required=true;b.type='submit';
    for(const [label,input] of [['Provedor',provider],['Identificador do comprovante',ref],['Valor realmente recebido (R$)',amount]]){const l=node('label',label);l.append(input);f.append(l);}f.append(b);f.onsubmit=e=>{e.preventDefault();if(!confirm('Confirma que conferiu no provedor um pagamento real, em BRL, não estornado, correspondente à primeira assinatura elegível desta indicação?'))return;perform(async()=>{await api('/record/'+r.id,'POST',{provider:provider.value,paymentRef:ref.value,amount:amount.value,confirmation:'CONFIRMEI PAGAMENTO REAL'});await load();status('Comissão em análise registrada.');});};card.append(f);
   }
   host.append(card);
  }status('Última consulta atualizada · até 300 indicações recentes.');
 }
 form.onsubmit=e=>{e.preventDefault();perform(async()=>{if(!confirm('Salvar as condições do programa? Comissões já registradas não terão sua taxa alterada.')){await load();return;}await api('/settings','PUT',{enabled:$('refAdminEnabled').checked,rate:$('refAdminRate').value});await load();status('Configuração salva.');});};
 $('refAdminRefresh').onclick=()=>perform(load);perform(load);
})();
