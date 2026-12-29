/* CriptoPro: small, local support knowledge base with optional server AI. No account credentials. */
(function(root,factory){
 const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else api.mount(root.document,root);
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const exchanges={binance:'Binance',bybit:'Bybit',okx:'OKX',kucoin:'KuCoin',bitget:'Bitget'};
 const normalize=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
 const link=(label,url)=>({label,url});
 const guide=id=>link('Passo a passo '+exchanges[id],'/index.html?pagina=guias#guia-'+id);
 function answerQuestion(q){
  const t=normalize(q);
  // Do not make generic account guides appear to diagnose a specific live order or account failure.
  if(/(erro|falha|nao consigo|nao funciona|recus|nao execut|nao vende|nao compr|sumi|sumiu|perdi|nao aparece)/.test(t))return null;
  const id=Object.keys(exchanges).find(k=>new RegExp('\\b'+k+'\\b').test(t));
  if(id&&(/(conect|config|cadastr|api|guia|chave|permiss)/.test(t)||t===id)){
   const custom=['okx','kucoin','bitget'].includes(id)?' Guarde também a passphrase criada na corretora.':'';
   return {text:'Para conectar '+exchanges[id]+':\n1. Na corretora, crie uma API com permissão de leitura e, somente se quiser negociar, permissão Spot. Não habilite saques.'+custom+'\n2. No CriptoPro, acesse Minhas APIs e selecione '+exchanges[id]+'.\n3. Siga o guia, valide a conexão e confira seu saldo. Nunca envie chaves pelo chat.',links:[guide(id),link('Minhas APIs','/index.html?pagina=apis')]};
  }
  if(/(corretora|exchanges|configurar api|conectar api|criar api)/.test(t)&&!id)return {text:'O CriptoPro permite conectar Binance, Bybit, OKX, KuCoin e Bitget. Escolha a corretora para ver o guia. As contas reais e simuladas são separadas.',links:Object.keys(exchanges).map(guide)};
  if(/(diferenc|estrategia|tipos)/.test(t)&&/rob[oô]|grid/.test(t))return {text:'Os robôs de estratégia procuram sinais para entrada e saída. O Grid Spot utiliza níveis de preço para comprar e vender em uma faixa. As opções e limites dependem do plano, da corretora e do modo. Teste com dados históricos antes de ativar uma estratégia real; não há lucro garantido.',links:[link('Testar estratégias','/index.html?pagina=testes'),link('Grid Spot','/grid-spot.html'),link('Meus robôs','/index.html?pagina=robos')]};
  if(/rob[oô]/.test(t)&&/funcion|como|config|iniciar/.test(t))return {text:'O robô utiliza os parâmetros configurados por você para procurar entradas elegíveis e gerenciar saídas. Conecte a API, consulte o saldo disponível e revise os limites de risco antes de iniciar. A automação pode ter perdas; não envia saques.',links:[link('Meus robôs','/index.html?pagina=robos'),link('Controle de risco','/index.html?pagina=risco')]};
  if(/(pagamento|assinatura|plano|mensalidade)/.test(t))return {text:'Consulte os planos e condições disponíveis na página Planos. Em Minha conta, você pode gerenciar a assinatura. Para cobrança específica ou pagamento não reconhecido, abra um chamado; não envie dados de cartão aqui.',links:[link('Ver planos','/planos.html'),link('Minha conta','/index.html?pagina=conta')]};
  if(/(2fa|autenticador|dois fatores|seguranca)/.test(t))return {text:'Em Minha conta, abra Autenticação em dois fatores. Escaneie o QR Code com um autenticador e confirme no site com o código temporário. Guarde os códigos de recuperação em local seguro. Nunca compartilhe a senha, o QR ou os códigos.',links:[link('Configurar segurança','/index.html?pagina=conta#accountSecurity')]};
  if(/(calendario|meta mensal|rentabilidade|patrimonio)/.test(t))return {text:'Em Calendário e metas, escolha a conta da corretora para acompanhar o saldo e a variação entre as leituras diárias. Depósitos e retiradas influenciam essa variação. Dias sem histórico ficam sem comparação.',links:[link('Calendário e metas','/index.html?pagina=planejamento')]};
  if(/grid/.test(t)&&/como|simul|test|funcion/.test(t))return {text:'Em Grid Spot, escolha o par, o capital e as grades. No simulador, teste a configuração com dados do mercado sem movimentar saldo real.',links:[link('Radar de pares','/index.html?pagina=radar'),link('Testar Grid','/index.html?pagina=testes')]};
  if(/(pequenos saldos|poeira|dust|converter saldo)/.test(t))return {text:'Em Pequenos saldos, consulte os ativos elegíveis. Revise a lista e a estimativa de conversão para USDT antes de confirmar. A corretora define mínimos e taxas. Saldos protegidos e posições gerenciadas não devem ser convertidos.',links:[link('Pequenos saldos','/index.html?pagina=saldos')]};
  if(/(ldusdt|saldo bloqueado|usdt livre|saldo spot)/.test(t))return {text:'Patrimônio inclui os ativos avaliados. USDT Spot livre é o saldo de USDT que pode ser usado em ordens. LDUSDT, ativos de rendimento e saldo bloqueado não são equivalentes a USDT livre. Confira as carteiras na sua corretora.',links:[link('Carteira','/index.html?pagina=carteira')]};
  if(/(notifica|alerta)/.test(t))return {text:'Em Minha conta, configure os alertas e os dispositivos. Selecione as notificações desejadas e permita o recebimento no navegador ou aplicativo. Teste a entrega.',links:[link('Configurar alertas','/index.html?pagina=conta#notificationsCard')]};
  if(/(cancelar ordem|ordem limite|ordem a mercado)/.test(t))return {text:'Ordem limite define um preço e pode permanecer aberta ou executar parcialmente. Ordem a mercado tenta executar ao preço disponível e pode ter deslizamento. Cancelar uma ordem aberta não desfaz execuções anteriores. Confira as ordens e quantidades antes de confirmar.',links:[link('Posições abertas','/index.html?pagina=posicoes')]};
  return null;
 }
 const fallback=()=>({text:'Não consegui consultar o atendimento automático agora. Você pode usar os guias de API ou abrir um chamado para que a equipe analise sua dúvida. Não compartilhe informações confidenciais.',links:[link('Guias de API','/index.html?pagina=guias'),link('Abrir chamado','/suporte.html')]});
 function mount(doc,win){
  if(!doc)return;
  function init(){
   if(doc.getElementById('supportChatBox'))return;
   const style=doc.createElement('style');style.textContent=`
    #supportChatButton{position:fixed;right:20px;bottom:24px;width:52px;height:52px;border:0;border-radius:50%;background:#145fba;color:#fff;font-size:23px;z-index:99999;cursor:pointer;box-shadow:0 6px 20px #0003}
    #supportChatButton[hidden],#supportChatBox[hidden]{display:none!important}
    #supportChatBox{--chat-bg:var(--surface,#fff);--chat-ink:var(--ink,#182638);--chat-soft:var(--soft,#f1f4f9);--chat-line:var(--line,#dce2eb);position:fixed;right:20px;bottom:24px;width:min(390px,calc(100vw - 24px));height:min(610px,calc(var(--chat-vh,100dvh) - 48px));display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--chat-line);border-radius:16px;background:var(--chat-bg);color:var(--chat-ink);font:14px/1.5 system-ui,sans-serif;box-shadow:0 14px 44px #0004;z-index:100000;box-sizing:border-box}
    #supportChatBox *{box-sizing:border-box} #supportChatBox button{font:inherit;cursor:pointer}
    .cp-chat-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 15px;background:#145fba;color:#fff;flex:none}.cp-chat-head strong{font-size:16px}.cp-chat-head small{display:block;color:#e1edff;font-size:12px}
    #supportCloseButton{width:38px;min-height:38px;background:#ffffff18;color:#fff;border:0;border-radius:9px;font-size:24px!important}
    .cp-chat-topics{padding:10px 12px;border-bottom:1px solid var(--chat-line);overflow:auto;max-height:38%;flex:none;background:var(--chat-bg)}
    .cp-chat-topics summary{cursor:pointer;font-weight:700;font-size:13px}.cp-chat-quick{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
    #supportChatBox .supportQuickButton{border:1px solid var(--chat-line);background:var(--chat-soft);color:var(--chat-ink);padding:7px 10px;border-radius:8px;font-size:12px;min-height:35px}
    #supportMessages{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;background:var(--chat-soft);padding:12px;display:flex;flex-direction:column;gap:10px}
    .cp-chat-bubble{white-space:pre-wrap;overflow-wrap:anywhere;max-width:94%;padding:10px 12px;border:1px solid var(--chat-line);border-radius:12px;background:var(--chat-bg);color:var(--chat-ink);align-self:flex-start}
    .cp-chat-user{align-self:flex-end;background:#145fba;border-color:#145fba;color:#fff}.cp-chat-links{display:flex;flex-wrap:wrap;gap:6px;margin-top:9px;white-space:normal}
    .cp-chat-links a{font-size:12px;color:var(--chat-ink);text-decoration:none;border:1px solid var(--chat-line);border-radius:7px;padding:6px 8px;background:var(--chat-soft)}
    .cp-chat-bottom{flex:none;border-top:1px solid var(--chat-line);background:var(--chat-bg);padding:8px 10px}
    #supportTicketButton{display:block;text-align:center;color:var(--chat-ink);text-decoration:none;background:var(--chat-soft);border:1px solid var(--chat-line);border-radius:8px;padding:7px;font-size:12px;font-weight:700;margin-bottom:8px}
    #supportForm{display:flex;gap:8px;margin:0}#supportInput{flex:1;min-width:0;min-height:44px;padding:8px 10px;font:inherit;font-size:16px;border:1px solid var(--chat-line);border-radius:9px;background:var(--chat-bg);color:var(--chat-ink)}
    #supportSendButton{width:48px;min-height:44px;border:0;border-radius:9px;background:#145fba;color:#fff;font-weight:700}#supportSendButton:disabled{opacity:.6}
    @media(max-width:720px){#supportChatButton{right:12px;bottom:calc(16px + env(safe-area-inset-bottom))}.cp-mobile-ready #supportChatButton{bottom:calc(80px + env(safe-area-inset-bottom))!important}#supportChatBox{right:8px;left:8px;width:auto;bottom:auto;top:calc(var(--chat-vtop,0px) + 8px);height:calc(var(--chat-vh,100dvh) - 16px - var(--chat-nav,0px) - env(safe-area-inset-bottom));max-height:none;border-radius:13px}.cp-chat-head{padding:9px 12px}.cp-chat-topics{max-height:35%;padding:8px 10px}.cp-chat-bottom{padding:7px 9px}#supportMessages{padding:10px}}
   `;doc.head.append(style);
   const launcher=doc.createElement('button');launcher.id='supportChatButton';launcher.type='button';launcher.textContent='💬';launcher.setAttribute('aria-label','Abrir suporte CriptoPro');launcher.setAttribute('aria-expanded','false');
   const box=doc.createElement('section');box.id='supportChatBox';box.hidden=true;box.setAttribute('role','dialog');box.setAttribute('aria-label','Suporte CriptoPro');
   box.innerHTML='<div class="cp-chat-head"><div><strong>CriptoPro · Suporte</strong><small>Guias e atendimento</small></div><button id="supportCloseButton" type="button" aria-label="Fechar suporte">×</button></div><details class="cp-chat-topics" id="supportTopics" open><summary>Escolha um assunto</summary><div class="cp-chat-quick" id="supportQuick"></div></details><div id="supportMessages" role="log" aria-live="polite"></div><div class="cp-chat-bottom"><a id="supportTicketButton">Abrir chamado de suporte</a><form id="supportForm"><input id="supportInput" type="text" autocomplete="off" maxlength="1000" placeholder="Digite sua dúvida..." aria-label="Digite sua dúvida"><button id="supportSendButton" type="submit" aria-label="Enviar mensagem">➤</button></form></div>';
   doc.body.append(launcher,box);const $=x=>doc.getElementById(x),messages=$('supportMessages'),input=$('supportInput'),send=$('supportSendButton'),quick=$('supportQuick'),topics=$('supportTopics');
   $('supportTicketButton').href='/suporte.html?origem='+encodeURIComponent(win.location.pathname+win.location.search);
   let busy=false,history=[];
   const remember=(role,content)=>{history.push({role,content});history=history.slice(-6);};
   function bubble(value,user=false,links=[]){const n=doc.createElement('div');n.className='cp-chat-bubble'+(user?' cp-chat-user':'');n.textContent=value;if(links.length){const actions=doc.createElement('div');actions.className='cp-chat-links';for(const l of links){if(typeof l.url!=='string'||!/^\/(?:index\.html|grid-spot\.html|planos\.html|suporte\.html)(?:[?#]|$)/.test(l.url))continue;const a=doc.createElement('a');a.href=l.url;a.textContent=l.label;actions.append(a);}n.append(actions);}messages.append(n);messages.scrollTop=messages.scrollHeight;return n;}
   bubble('Olá! Como podemos ajudar? Escolha a corretora ou digite sua dúvida, inclusive assuntos gerais. Perguntas livres podem ser processadas por IA. Nunca compartilhe senhas, chaves de API ou códigos.');
   for(const [label,q] of [...Object.entries(exchanges).map(([id,name])=>[name,'Como conectar '+name+'?']),['Robôs','Qual a diferença dos robôs?'],['Grid Spot','Como funciona o Grid Spot?'],['Pagamento','Como funciona o pagamento?'],['2FA','Como configurar 2FA?'],['Calendário','Como funciona o calendário?']]){
    const b=doc.createElement('button');b.type='button';b.className='supportQuickButton';b.textContent=label;b.onclick=()=>ask(q);quick.append(b);
   }
   function viewport(){const v=win.visualViewport,h=v?.height||win.innerHeight;box.style.setProperty('--chat-vh',h+'px');box.style.setProperty('--chat-vtop',(v?.offsetTop||0)+'px');box.style.setProperty('--chat-nav',doc.documentElement.classList.contains('cp-mobile-ready')&&win.innerHeight-h<140?'76px':'0px');}
   function open(){viewport();box.hidden=false;launcher.hidden=true;launcher.setAttribute('aria-expanded','true');$('supportCloseButton').focus();messages.scrollTop=messages.scrollHeight;}
   function close(){box.hidden=true;launcher.hidden=false;launcher.setAttribute('aria-expanded','false');input.blur();launcher.focus();}
   launcher.onclick=open;$('supportCloseButton').onclick=close;box.addEventListener('keydown',e=>{if(e.key==='Escape')close();});win.addEventListener('resize',viewport);win.visualViewport?.addEventListener('resize',viewport);win.visualViewport?.addEventListener('scroll',viewport);
   $('supportForm').onsubmit=e=>{e.preventDefault();const q=input.value.trim();if(q&&!busy){input.value='';ask(q);}};
   async function ask(q){
    if(busy||!q||q.length>1000)return;
    bubble(q,true);topics.open=false;const prior=history.slice();const known=answerQuestion(q);if(known){bubble(known.text,false,known.links);remember('user',q);remember('assistant',known.text);return;}
    busy=true;send.disabled=true;const wait=bubble('Consultando…');
    try{const r=await win.fetch('/api/support/chat',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify({message:q,history:prior}),...(typeof AbortSignal!=='undefined'&&typeof AbortSignal.timeout==='function'?{signal:AbortSignal.timeout(24000)}:{})});const d=await r.json();if(!r.ok||typeof d.resposta!=='string')throw Error('indisponível');wait.remove();bubble(d.resposta,false,Array.isArray(d.links)?d.links:[]);if(d.source!=='privacy'){remember('user',q);remember('assistant',d.resposta);}}
    catch(_){wait.remove();const d=fallback();bubble(d.text,false,d.links);}finally{busy=false;send.disabled=false;}
   }
  }
  if(doc.readyState==='loading')doc.addEventListener('DOMContentLoaded',init);else init();
 }
 return {answerQuestion,fallback,mount};
});
