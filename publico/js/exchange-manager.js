(function(){
  const $=id=>document.getElementById(id);
  const node=(tag,value,cls)=>{const x=document.createElement(tag);if(value!=null)x.textContent=value;if(cls)x.className=cls;return x;};
  const names={binance:'Binance',bybit:'Bybit',okx:'OKX',kucoin:'KuCoin',bitget:'Bitget'};
  let catalog=[],accounts=[],editing=null,busy=false;
  async function api(path,method='GET',body){
    const r=await fetch('/api/panel/exchanges'+path,{method,cache:'no-store',headers:{Authorization:'Bearer '+localStorage.getItem('token'),'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
    const d=await r.json().catch(()=>({}));if(!r.ok||!d.success)throw Error(d.message||'Não foi possível consultar as APIs.');return d;
  }
  function status(message){$('cpExchangeStatus').textContent=message;}
  function clearSecrets(){
    ['cpExchangeKey','cpExchangeSecret','cpExchangePass'].forEach(id=>$(id).value='');
  }
  function fields(){
    const spec=catalog.find(c=>c.id===$('cpExchangeType').value);
    $('cpExchangePassWrap').hidden=!spec?.passphrase;
    $('cpExchangePass').required=!!spec?.passphrase&&!editing;
    $('cpExchangeKey').required=!editing;$('cpExchangeSecret').required=!editing;
    $('cpExchangeScope').textContent=spec?.scope||'';
    $('cpExchangeHint').textContent=editing?'Preencha as chaves apenas se desejar substituir as credenciais. Todas as chaves novas serão testadas.':'Use uma chave exclusiva de leitura. Nunca habilite saques, transferências ou negociação para esta integração.';
  }
  function reset(){editing=null;$('cpExchangeForm').reset();clearSecrets();$('cpExchangeType').disabled=false;$('cpExchangeSave').textContent='Testar e cadastrar';$('cpExchangeCancelEdit').hidden=true;fields();}
  function edit(a){reset();editing=a.id;$('cpExchangeType').value=a.exchange;$('cpExchangeType').disabled=true;$('cpExchangeName').value=a.name;$('cpExchangeSave').textContent='Salvar alteração';$('cpExchangeCancelEdit').hidden=false;fields();$('cpExchangeName').focus();}
  function button(label,fn){const b=node('button',label,'cp-insight-btn');b.type='button';b.addEventListener('click',async()=>{b.disabled=true;try{await fn();}catch(e){status(e.message);}finally{b.disabled=false;}});return b;}
  function changed(){document.dispatchEvent(new CustomEvent('cp-exchanges-changed'));}
  async function list(){
    const d=await api('/accounts');accounts=d.accounts;
    const root=$('cpExchangeList');root.replaceChildren();
    if(!accounts.length){root.append(node('p','Nenhuma API de outra corretora cadastrada.','cp-insight-muted'));return;}
    for(const a of accounts){
      const item=node('article',null,'cp-exchange-item'),heading=node('div',null,'cp-exchange-item-head'),left=node('div');
      left.append(node('strong',names[a.exchange]+' · '+a.name),node('small',a.scope));
      heading.append(left,node('span',a.active?'Ativa':'Desativada','cp-exchange-badge'));item.append(heading);
      const actions=node('div',null,'cp-insight-tools');
      const test=button('Testar',async()=>{const d=await api('/accounts/'+encodeURIComponent(a.id)+'/test');status(a.name+': '+d.message+' · '+d.assets+' ativo(s) com saldo.');});test.disabled=!a.active;
      actions.append(test,button('Editar',()=>edit(a)),button(a.active?'Desativar':'Ativar',async()=>{await api('/accounts/'+encodeURIComponent(a.id),'PATCH',{active:!a.active});status('API atualizada.');await list();changed();}),button('Excluir',async()=>{if(!window.confirm('Remover a API '+a.name+' do CriptoPro? Isso não revoga a chave na corretora.'))return;await api('/accounts/'+encodeURIComponent(a.id),'DELETE');if(editing===a.id)reset();await list();status('API excluída. Revogue a chave na corretora se não for mais utilizá-la.');changed();}));
      item.append(actions);root.append(item);
    }
  }
  async function open(){
    const dialog=$('cpExchangeDialog');if(!dialog)return;
    if(!dialog.open)dialog.showModal();status('Carregando...');
    try{const d=await api('/catalog');catalog=d.exchanges;
      $('cpExchangeType').replaceChildren(...catalog.map(x=>new Option(x.name,x.id)));
      reset();await list();status('Até '+d.limit+' conexões adicionais, exclusivas para acompanhamento.');
    }catch(e){status(e.message);}
  }
  async function save(event){
    event.preventDefault();if(busy)return;
    const spec=catalog.find(c=>c.id===$('cpExchangeType').value);
    if(!spec)return;
    busy=true;$('cpExchangeSave').disabled=true;status(editing?'Salvando credenciais...':'Verificando a conexão...');
    const payload={name:$('cpExchangeName').value.trim()};
    const newKeys=$('cpExchangeKey').value||$('cpExchangeSecret').value||$('cpExchangePass').value;
    if(!editing||newKeys){payload.apiKey=$('cpExchangeKey').value;payload.apiSecret=$('cpExchangeSecret').value;if(spec.passphrase)payload.passphrase=$('cpExchangePass').value;}
    try{
      if(editing)await api('/accounts/'+encodeURIComponent(editing),'PATCH',payload);
      else await api('/accounts','POST',{...payload,exchange:spec.id});
      reset();await list();status('API cadastrada/atualizada. Os dados da conta aparecerão na carteira.');changed();
    }catch(e){status(e.message);}
    finally{clearSecrets();busy=false;$('cpExchangeSave').disabled=false;}
  }
  function init(){
    if(!$('cpExchangeDialog'))return;
    document.querySelectorAll('[data-open-exchanges]').forEach(b=>b.addEventListener('click',()=>{document.getElementById('apiModal')?.classList.remove('open');open();}));
    $('cpExchangeClose').addEventListener('click',()=>$('cpExchangeDialog').close());
    $('cpExchangeDialog').addEventListener('close',()=>{clearSecrets();reset();});
    $('cpExchangeType').addEventListener('change',fields);
    $('cpExchangeCancelEdit').addEventListener('click',reset);
    $('cpExchangeForm').addEventListener('submit',save);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
