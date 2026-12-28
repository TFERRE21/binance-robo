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
    $('cpExchangeHint').textContent=editing?'Preencha as chaves apenas se desejar substituir as credenciais. Todas as chaves novas serão testadas.':'Use uma chave de leitura para carteira/simulação. Para robô real, habilite negociação Spot, nunca saques ou transferências.';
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
      actions.append(test,button('Robôs Spot',()=>openRobots(a)),button('Editar',()=>edit(a)),button(a.active?'Desativar':'Ativar',async()=>{await api('/accounts/'+encodeURIComponent(a.id),'PATCH',{active:!a.active});status('API atualizada.');await list();changed();}),button('Excluir',async()=>{if(!window.confirm('Remover a API '+a.name+' do CriptoPro? Isso não revoga a chave na corretora.'))return;await api('/accounts/'+encodeURIComponent(a.id),'DELETE');if(editing===a.id)reset();await list();status('API excluída. Revogue a chave na corretora se não for mais utilizá-la.');changed();}));
      item.append(actions);root.append(item);
    }
  }
  let botDialog,botTimer,botAccount,botState,botId=1;
  const botNames=['Básico','Médio','Premium','Avançado','Elite'];
  const botPath=()=>'/accounts/'+encodeURIComponent(botAccount.id);
  const usd=v=>Number(v||0).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:6});
  function field(label,type,initial,options){
    const wrap=node('label',label),el=document.createElement(type==='select'?'select':'input');
    if(type==='select')for(const [value,text] of options)el.add(new Option(text,value));
    else{el.type=type;el.required=true;el.step='any';}
    el.value=String(initial);wrap.append(el);return {wrap,el};
  }
  function renderBot(d){
    botState=d;
    const overview=botDialog.querySelector('[data-bot-summary]');
    overview.replaceChildren();
    const c=d.configs.find(x=>Number(x.robot_id)===botId);
    overview.append(node('strong',c?.running?'● Ligado':'● Parado'),node('p',c?.message||'Configure e salve antes de iniciar.','cp-insight-muted'));
    const table=botDialog.querySelector('[data-bot-positions]');table.replaceChildren();
    const positions=d.positions.filter(x=>Number(x.robot_id)===botId);
    if(!positions.length)table.append(node('p','Nenhuma posição registrada.','cp-insight-muted'));
    const statusNames={BUY_PENDING:'Compra em conciliação',OPEN:'Posição aberta',TP_PENDING:'Take Profit em conciliação',STOP_PENDING:'Stop Loss em conciliação',CLOSED:'Encerrada',REJECTED:'Não executada',REVIEW:'Revisão necessária',MANUAL:'Regularizada manualmente'};
    for(const p of positions){
      const item=node('article',null,'cp-exchange-item');
      item.append(node('strong',p.symbol+' · '+(p.mode==='live'?'Real':'Simulação')+' · '+(statusNames[p.status]||p.status)),
        node('p','Compra: '+usd(p.spent)+' USDT · Quantidade: '+usd(p.remaining)+' · Recebido: '+usd(p.proceeds)+' USDT','cp-insight-muted'),
        node('p',p.message,'cp-insight-muted'));
      if(p.status==='CLOSED')item.append(node('p','Resultado registrado: '+usd(Number(p.proceeds)-Number(p.spent))+' USDT (exclui taxas em outros ativos)','cp-insight-muted'));
      if(p.mode==='live')item.append(node('small','ID compra: '+p.buy_client_id+(p.exit_client_id?' · ID venda: '+p.exit_client_id:''),'cp-insight-muted'));
      if(!['CLOSED','REJECTED','MANUAL'].includes(p.status)&&!c?.running)item.append(button('Regularizar manualmente',async()=>{
        if(!window.confirm('Confirma que conferiu o saldo e todas as ordens desta posição diretamente na corretora, e que não deseja mais monitorá-la? Nenhuma ordem será criada ou cancelada nesta ação.'))return;
        const next=await api(botPath()+'/positions/'+p.id+'/review','POST',{accepted:true});renderBot(next);
      }));
      table.append(item);
    }
  }
  function buildBotForm(d){
    const root=botDialog.querySelector('[data-bot-form]');root.replaceChildren();
    const current=d.configs.find(x=>Number(x.robot_id)===botId);
    const mode=field('Modo','select',current?.mode||'paper',[['paper','Simulação (sem dinheiro real)'],['live',d.liveAvailable?'Real (ordens Spot)':'Real — ainda não liberado']]);
    if(!d.liveAvailable)mode.el.options[1].disabled=true;
    const strategy=field('Estratégia','select',current?.strategy=== 'rapido'?'rapido':'fixed',[['fixed',botNames[botId-1]],['rapido','Operações rápidas']]);
    const capital=field('Capital máximo (USDT)','number',current?.capital||100);
    const entry=field('Entrada (%)','number',current?.entry_percent||25);
    const tp=field('Take Profit (%)','number',current?.take_profit||2);
    const sl=field('Stop Loss (%) · 0 desativa','number',current?.stop_loss||(d.stopLoss?2:0));
    const operations=field('Operações simultâneas','number',current?.max_operations||1);
    const coins=field('Moedas analisadas','number',current?.max_coins||Math.min(20,d.maxCoins||20));
    const interval=field('Intervalo','select',current?.interval||'15m',['5m','15m','30m','1h','1h30','2h','2h30'].map(x=>[x,x]));
    const grid=node('div',null,'cp-exchange-form-grid');
    for(const f of [mode,strategy,capital,entry,tp,sl,operations,coins,interval])grid.append(f.wrap);
    root.append(grid);
    const consent=node('label',null,'cp-insight-muted'),cb=document.createElement('input');cb.type='checkbox';
    consent.append(cb,document.createTextNode(' Autorizei o modo selecionado; compreendo que o robô pode perder capital e que o Stop Loss depende do servidor, da API e da liquidez.'));
    root.append(consent);
    const actions=node('div',null,'cp-insight-tools');
    const error=botDialog.querySelector('[data-bot-error]');
    const action=(label,fn)=>{const b=button(label,async()=>{try{error.textContent='';await fn();}catch(e){error.textContent=e.message;}});return b;};
    actions.append(action('Salvar configuração',async()=>{
      botState=await api(botPath()+'/robots/'+botId+'/config','POST',{mode:mode.el.value,strategy:strategy.el.value,capital:capital.el.value,entryPercent:entry.el.value,takeProfit:tp.el.value,stopLoss:sl.el.value,maxOperations:operations.el.value,maxCoins:coins.el.value,interval:interval.el.value});renderBot(botState);buildBotForm(botState);
    }),action('Ligar robô',async()=>{
      if(!cb.checked)throw Error('Aceite o termo antes de iniciar.');
      if(mode.el.value!==(botState.configs.find(x=>Number(x.robot_id)===botId)?.mode))throw Error('Salve a configuração e confirme o modo antes de ligar.');
      if(mode.el.value==='live'&&!window.confirm('Autoriza este robô a enviar compras e vendas Spot REAIS na conta '+botAccount.name+'?'))return;
      renderBot(await api(botPath()+'/robots/'+botId+'/start','POST',{accepted:true}));buildBotForm(botState);
    }),action('Parar novas entradas',async()=>{renderBot(await api(botPath()+'/robots/'+botId+'/stop','POST',{}));buildBotForm(botState);}));
    root.append(actions);
  }
  async function openRobots(a){
    if(!botDialog){
      botDialog=document.createElement('dialog');botDialog.className='cp-exchange-dialog cp-robot-dialog';
      botDialog.innerHTML='<div class="cp-exchange-dialog-head"><div><h2 data-bot-title>Robôs Spot</h2><p>Configure por conta e acompanhe ordens individuais.</p></div><button type="button" class="cp-insight-btn" data-bot-close>Fechar</button></div><p class="cp-insight-muted">Para operar real: chave Spot com negociação, sem saques/transferências. Use uma conta exclusiva do robô. Parar novas entradas não cancela o Take Profit nem encerra posições.</p><div class="cp-exchange-form-grid"><label>Robô<select data-bot-select></select></label></div><div data-bot-summary class="cp-exchange-item"></div><div data-bot-form></div><p data-bot-error role="status" class="cp-insight-status"></p><h3>Posições e histórico</h3><div data-bot-positions></div>';
      document.body.append(botDialog);
      botDialog.querySelector('[data-bot-close]').onclick=()=>botDialog.close();
      botDialog.onclose=()=>{clearInterval(botTimer);botAccount=null;};
      botDialog.querySelector('[data-bot-select]').onchange=e=>{botId=Number(e.target.value);renderBot(botState);buildBotForm(botState);};
    }
    clearInterval(botTimer);botAccount=a;botId=1;
    botDialog.querySelector('[data-bot-title]').textContent='Robôs Spot · '+names[a.exchange]+' · '+a.name;
    if(!botDialog.open)botDialog.showModal();
    botDialog.querySelector('[data-bot-error]').textContent='Carregando...';
    botDialog.querySelector('[data-bot-form]').replaceChildren();
    botDialog.querySelector('[data-bot-positions]').replaceChildren();
    try{
      const d=await api(botPath()+'/robots');
      const select=botDialog.querySelector('[data-bot-select]');
      select.replaceChildren(...botNames.slice(0,d.maxRobots).map((n,i)=>new Option('Robô '+(i+1)+' · '+n,i+1)));
      renderBot(d);buildBotForm(d);botDialog.querySelector('[data-bot-error]').textContent='';
      botTimer=setInterval(async()=>{if(!botDialog.open||!botAccount)return;try{renderBot(await api(botPath()+'/robots'));}catch(_){}},15000);
    }catch(e){botDialog.querySelector('[data-bot-error]').textContent=e.message;}
  }
  async function open(preferred){
    const dialog=$('cpExchangeDialog');if(!dialog)return;
    if(!dialog.open)dialog.showModal();status('Carregando...');
    try{const d=await api('/catalog');catalog=d.exchanges;
      $('cpExchangeType').replaceChildren(...catalog.map(x=>new Option(x.name,x.id)));
      reset();if(catalog.some(x=>x.id===preferred)){$('cpExchangeType').value=preferred;fields();}await list();status('Até '+d.limit+' conexões adicionais. Configure os robôs Spot de cada conta no botão Robôs Spot.');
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
    document.querySelectorAll('[data-open-exchanges]').forEach(b=>b.addEventListener('click',()=>{document.getElementById('apiModal')?.classList.remove('open');const params=new URLSearchParams(location.search);open(params.get('manageApis')==='external'?params.get('corretora'):null);}));
    $('cpExchangeClose').addEventListener('click',()=>$('cpExchangeDialog').close());
    $('cpExchangeDialog').addEventListener('close',()=>{clearSecrets();reset();});
    $('cpExchangeType').addEventListener('change',fields);
    $('cpExchangeCancelEdit').addEventListener('click',reset);
    $('cpExchangeForm').addEventListener('submit',save);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
