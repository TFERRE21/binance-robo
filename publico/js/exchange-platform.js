(()=>{
'use strict';
const $=id=>document.getElementById(id),put=(id,v)=>{$(id).textContent=v;},API='/api/exchange-platform';
const labels={BUY:'Comprar criptomoedas',SELL:'Vender criptomoedas',SWAP:'Converter moedas',FUND:'Depositar',WITHDRAW:'Sacar',SEND:'Enviar criptomoedas',RECEIVE:'Receber criptomoedas'};
const names={BTC:'Bitcoin',ETH:'Ethereum',SOL:'Solana',USDT:'Tether',XRP:'XRP',BNB:'BNB'};
const brl=n=>Number.isFinite(Number(n))&&n!==null?Number(n).toLocaleString('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:Math.abs(n)<.01&&Number(n)!==0?8:2}):'—';
const qty=(n,a)=>n==null?'—':a==='BRL'?brl(n):Number(n).toLocaleString('pt-BR',{maximumFractionDigits:8})+' '+a;
const percent=n=>n!=null&&Number.isFinite(n)?(n>0?'+':'')+n.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})+'%':'—';
let mode='REAL',action='BUY',status=null,market=[],wallet=null,preview=null,busy=false,page=0,generation=0,marketLoading=false,walletGeneration=0;
const pageSize=15;
let providerChecking=false;
function el(tag,text,cls){const x=document.createElement(tag);if(text!==undefined)x.textContent=text;if(cls)x.className=cls;return x;}
function message(v,error=false){put('exMessage',v);$('exMessage').dataset.error=String(error);}
async function request(path,body){
 const token=localStorage.getItem('token');if(!token){location.replace('/login.html');throw Error('Sessão encerrada.');}
 const r=await fetch(API+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},cache:'no-store',signal:AbortSignal.timeout(25000),...(body===undefined?{}:{body:JSON.stringify(body)})});
 if(r.status===401){location.replace('/login.html');throw Error('Sessão expirada.');}
 const j=await r.json().catch(()=>null);if(!r.ok||!j?.success)throw Error(j?.message||'Não foi possível consultar a Exchange.');return j;
}
function fillSelect(id,list,preferred){
 const s=$(id),old=preferred||s.value;s.replaceChildren(...list.map(a=>{const o=el('option',a==='BRL'?'BRL · Real brasileiro':a);o.value=a;return o;}));if(list.includes(old))s.value=old;else if(list.includes('BTC'))s.value='BTC';
}
function selectedAssets(){
 const a=[...new Set([...market.map(x=>x.asset),...(wallet?.balances||[]).map(b=>b.asset)])].filter(x=>x!=='BRL');
 const from=['BUY','FUND','WITHDRAW'].includes(action)?['BRL']:a,to=['SELL','FUND','WITHDRAW'].includes(action)?['BRL']:a;
 return {from,to};
}
function clearQuote(){preview=null;$('exQuote').hidden=true;$('exConfirm').disabled=true;}
function renderForm(preferred){
 const lists=selectedAssets(),oldFrom=$('exFrom').value,oldTo=$('exTo').value;
 fillSelect('exFrom',lists.from,action==='SELL'||['SEND','RECEIVE'].includes(action)?preferred||oldFrom:oldFrom);
 fillSelect('exTo',lists.to,action==='BUY'?preferred||oldTo:oldTo);
 if(action==='SWAP'&&$('exTo').value===$('exFrom').value&&lists.to.length>1)$('exTo').value=lists.to.find(x=>x!==$('exFrom').value);
 $('exFromField').hidden=['FUND','WITHDRAW','BUY'].includes(action);
 $('exToField').hidden=['FUND','WITHDRAW','SELL','SEND','RECEIVE'].includes(action);
 put('exTradeTitle',labels[action]+(mode==='DEMO'&&['FUND','WITHDRAW','SEND','RECEIVE'].includes(action)?' · teste':''));
 put('exTradeMode',mode==='REAL'?'REAL · BLOQUEADO':'TESTE · VIRTUAL');
 put('exAmountLabel','Quantidade ('+(['BUY','FUND','WITHDRAW'].includes(action)?'BRL':$('exFrom').value||'moeda')+')');
 const hint=mode==='REAL'?'As operações reais dependem de um parceiro financeiro e cadastro verificado. Nenhum dado bancário ou endereço blockchain é solicitado.':({BUY:'Use reais virtuais para comprar com cotação pública de referência.',SELL:'Venda um ativo da carteira virtual.',SWAP:'Troque dois ativos virtuais.',FUND:'Adicione reais fictícios, sem Pix e sem pagamento.',WITHDRAW:'Retire reais fictícios; nenhum Pix será realizado.',SEND:'Debite uma moeda virtual para simular um envio. Nenhuma rede é utilizada.',RECEIVE:'Adicione moeda virtual para testar o recebimento. Nenhum endereço real é gerado.'})[action];
 put('exTradeHint',hint);
 put('exFeeInfo',mode==='REAL'?'O parceiro apresentará a taxa real antes da confirmação.':(['BUY','SELL','SWAP'].includes(action)?'Taxa de teste: '+((status?.demo?.feeBps??0)/100).toLocaleString('pt-BR')+'% · sem cobrança real.':'Sem cobrança de taxa neste teste.'));
 document.querySelectorAll('[data-action]').forEach(b=>{b.setAttribute('aria-pressed',String(b.dataset.action===action));b.disabled=busy;});
 const ready=mode==='DEMO'&&status?.demo?.enabled===true&&!!wallet&&!busy&&!!$('exFrom').value&&!!$('exTo').value;
 $('exPreview').disabled=!ready;
 $('exPreview').textContent=mode==='REAL'?'Operação real indisponível':busy?'Aguarde...':'Revisar operação virtual';
 $('exFrom').disabled=busy||mode==='REAL';$('exTo').disabled=busy||mode==='REAL';$('exAmount').disabled=busy||mode==='REAL';
 document.querySelectorAll('[data-mode]').forEach(b=>b.disabled=busy||!status);
}
function row(values,cls){const tr=el('tr');for(const [i,v] of values.entries()){const td=el('td',undefined,cls?.[i]);if(v instanceof Node)td.append(v);else td.textContent=v;tr.append(td);}return tr;}
function empty(id,col,txt){const t=el('td',txt);t.colSpan=col;const tr=el('tr');tr.append(t);$(id).replaceChildren(tr);}
function renderWallet(){
 const demo=mode==='DEMO';put('exWalletMode',demo?'Carteira de teste':'Conta real indisponível');put('exWorthLabel',demo?'Patrimônio virtual estimado':'Patrimônio real');
 if(!demo){put('exWorth','—');put('exBalanceNote','Nenhum saldo real vinculado. As carteiras das corretoras continuam no painel atual.');empty('exBalances',3,'Carteira real ainda não vinculada.');empty('exHistory',6,'Nenhuma movimentação real registrada.');put('exHistoryNote','Aguardando infraestrutura para ordens e movimentações reais.');return;}
 if(!wallet){put('exWorth','—');put('exBalanceNote','Consultando carteira virtual...');empty('exBalances',3,'Aguardando consulta.');empty('exHistory',6,'Aguardando consulta.');return;}
 let sum=0,missing=0;const prices=Object.fromEntries(market.map(x=>[x.asset,x.priceBrl]));
 const rows=wallet.balances.map(b=>{const price=b.asset==='BRL'?1:prices[b.asset],v=price!=null?Number(b.amount)*price:null;if(v!==null)sum+=v;else missing++;return row([b.asset,qty(b.amount,b.asset),v===null?'Sem cotação':brl(v)],['ex-asset']);});
 put('exWorth',missing?'≥ '+brl(sum):brl(sum));put('exBalanceNote',missing?'Estimativa parcial: '+missing+' ativo(s) sem cotação. Sem dinheiro real.':'Valores fictícios, somente para testar a plataforma.');
 if(rows.length)$('exBalances').replaceChildren(...rows);else empty('exBalances',3,'Carteira vazia. Use Depositar no ambiente de teste para adicionar saldo virtual.');
 put('exHistoryNote','Últimas 100 operações virtuais confirmadas. Não representam transações bancárias ou blockchain.');
 const trades=wallet.history.map(t=>row([new Date(t.confirmedAt).toLocaleString('pt-BR'),labels[t.action]||t.action,t.debit?qty(t.debit.amount,t.debit.asset):'—',t.credit?qty(t.credit.amount,t.credit.asset):'—',brl(t.feeBrl),'✓ Virtual'],[null,null,null,null,null,'ex-positive']));
 if(trades.length)$('exHistory').replaceChildren(...trades);else empty('exHistory',6,'Nenhuma movimentação virtual registrada.');
}
function renderMarket(){
 const search=$('exSearch').value.trim().toLocaleUpperCase('pt-BR'),sort=$('exSort').value;
 const list=market.filter(a=>!search||a.asset.toUpperCase().includes(search)||(names[a.asset]||'').toUpperCase().includes(search));
 if(sort==='gain')list.sort((a,b)=>(b.change??-Infinity)-(a.change??-Infinity));else if(sort==='loss')list.sort((a,b)=>(a.change??Infinity)-(b.change??Infinity));else if(sort==='name')list.sort((a,b)=>a.asset.localeCompare(b.asset));else list.sort((a,b)=>(b.volume||0)-(a.volume||0));
 page=Math.max(0,Math.min(page,Math.ceil(list.length/pageSize)-1));
 const rows=list.slice(page*pageSize,(page+1)*pageSize).map(a=>{
  const title=el('div');title.append(el('strong',a.asset),el('small',names[a.asset]||a.asset));const price=el('div');price.append(el('strong',brl(a.priceBrl)),el('small',qty(a.priceUsdt,'USDT')));const b=el('button','Selecionar');b.type='button';b.addEventListener('click',()=>choose('BUY',a.asset,true));return row([title,price,percent(a.change),b],[null,null,a.change>0?'ex-positive':a.change<0?'ex-negative':'']);
 });
 if(rows.length)$('exMarket').replaceChildren(...rows);else empty('exMarket',4,marketLoading?'Carregando...':'Nenhuma moeda encontrada.');
 put('exMarketCount',list.length?((page*pageSize+1)+'–'+Math.min((page+1)*pageSize,list.length)+' de '+list.length+' moedas'):'0 moedas');
 $('exPrev').disabled=page<=0;$('exNext').disabled=(page+1)*pageSize>=list.length;
 const highs=market.filter(x=>x.change>0).sort((a,b)=>b.change-a.change).slice(0,3).map(a=>{const b=el('button');b.type='button';b.append(el('span','Alta 24h · '+a.asset),el('strong',percent(a.change),'ex-positive'),el('small',brl(a.priceBrl)));b.addEventListener('click',()=>choose('BUY',a.asset,true));return b;});
 $('exHighlights').replaceChildren(...highs);
}
async function loadMarket(){
 if(marketLoading)return;marketLoading=true;$('exReloadMarket').disabled=true;put('exMarketStatus','Consultando cotações públicas...');
 try{const j=await request('/market');market=j.assets;put('exMarketStatus',j.source+' · consulta '+new Date(j.asOf).toLocaleTimeString('pt-BR')+' · altas não são lucro realizado.');}
 catch(e){market=[];put('exMarketStatus',e.message);}
 finally{marketLoading=false;$('exReloadMarket').disabled=false;renderMarket();renderWallet();renderForm();}
}
async function loadWallet(){
 if(mode!=='DEMO')return;
 const g=++walletGeneration;
 try{const j=await request('/demo/wallet');if(g===walletGeneration&&mode==='DEMO')wallet=j;}
 catch(e){if(g===walletGeneration&&mode==='DEMO'){wallet=null;message(e.message,true);}}
 finally{if(g===walletGeneration){renderWallet();renderForm();}}
}
async function loadAdmin(){
 if(!status?.admin)return;
 try{const j=await request('/admin/summary');$('exAdmin').hidden=false;put('exAdminVolume',brl(j.demo.volumeBrl));put('exAdminFees',brl(j.demo.feesBrl));put('exAdminCount',j.demo.operations);put('exAdminUsers',j.demo.users);put('exAdminFee','Taxa virtual configurada: '+(j.demo.feeBps/100).toLocaleString('pt-BR')+'%. Não é receita recebida.');}
 catch(e){put('exAdminFee',e.message);}
}
function renderProvider(p,diagnostic){
 const check=diagnostic||p.lastCheck;
 $('exProvider').hidden=false;
 put('exProviderConfig',p.configured?'Credenciais de teste configuradas no servidor.':'Configurar credenciais de teste no servidor.');
 put('exProviderState',check?check.message:p.configured?'Credenciais configuradas; teste de conexão pendente.':'Aguardando cadastro e credenciais de teste.');
 $('exProviderState').dataset.ok=String(check?.ok===true);
 put('exProviderDetails',check?'Última verificação: '+new Date(check.checkedAt).toLocaleString('pt-BR'):'Nenhum teste executado.');
 $('exProviderCheck').disabled=!p.configured||providerChecking;
}
async function loadProvider(check=false){
 if(!status?.admin||providerChecking)return;
 if(check){providerChecking=true;$('exProviderCheck').disabled=true;put('exProviderState','Testando conexão com o ambiente de teste...');}
 try{const j=await request(check?'/admin/provider/check':'/admin/provider',check?{confirmation:'TESTAR SANDBOX'}:undefined);providerChecking=false;renderProvider(j.provider,j.diagnostic);}
 catch(e){providerChecking=false;$('exProvider').hidden=false;put('exProviderState',e.message);$('exProviderState').dataset.ok='false';$('exProviderCheck').disabled=!check;}
}
function choose(a,preferred,scroll=false){
 if(busy)return;if(a==='FUND'&&mode==='REAL'){location.href='/depositos.html';return;}action=a;clearQuote();$('exAmount').value='';message('');renderForm(preferred);if(scroll)document.querySelector('.ex-trade').scrollIntoView({behavior:'smooth',block:'start'});
}
async function setMode(v){
 if(busy||!status)return;
 mode=v;generation++;walletGeneration++;wallet=null;clearQuote();message('');document.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===v)));
 put('exModeTitle',v==='REAL'?'Conta real · em preparação':'Ambiente de teste · dinheiro fictício');
 put('exModeMessage',v==='REAL'?status.real.reason:'Teste todas as movimentações com saldo virtual. Não faça Pix ou envie criptomoedas; nenhuma operação afeta seu dinheiro.');
 choose('BUY');renderWallet();if(v==='DEMO')await loadWallet();
}
function showQuote(p){
 preview=p;
 $('exQuoteDetails').replaceChildren();
 for(const [k,v] of [['Operação',labels[p.action]],['Débito',p.debit?qty(p.debit.amount,p.debit.asset):'Nenhum'],['Crédito',p.credit?qty(p.credit.amount,p.credit.asset):'Nenhum'],['Taxa virtual',brl(p.feeBrl)],['Cotação',p.source?'Referência pública':'Não aplicável']])$('exQuoteDetails').append(el('dt',k),el('dd',v));
 $('exQuote').hidden=false;put('exExpiry','Prévia válida até '+new Date(p.expiresAt).toLocaleTimeString('pt-BR')+'. Nenhuma cobrança real.');$('exConfirm').disabled=false;
}
$('exForm').addEventListener('submit',async e=>{
 e.preventDefault();if(busy||mode!=='DEMO'||!wallet)return;clearQuote();busy=true;message('');renderForm();const g=generation;
 try{
  let from=$('exFrom').value,to=$('exTo').value;
  if(['SEND','RECEIVE'].includes(action))to=from;
  const amount=$('exAmount').value.trim().replace(',','.');
  const j=await request('/demo/preview',{mode:'DEMO',action,from,to,amount});if(g===generation)showQuote(j.preview);
 }catch(e){message(e.message,true);}finally{busy=false;renderForm();}
});
$('exConfirm').addEventListener('click',async()=>{
 if(busy||mode!=='DEMO'||!preview)return;const id=preview.id;busy=true;$('exConfirm').disabled=true;$('exCancel').disabled=true;renderForm();
 try{await request('/demo/confirm',{mode:'DEMO',id,confirmation:'CONFIRMAR OPERACAO VIRTUAL'});clearQuote();$('exAmount').value='';message('Operação virtual confirmada. Nenhum dinheiro real foi movimentado.');await loadWallet();await loadAdmin();}
 catch(e){message(e.message+' Consulte o histórico; repetir a confirmação da mesma prévia não duplica o teste.',true);await loadWallet();if(preview)$('exConfirm').disabled=false;}
 finally{busy=false;$('exCancel').disabled=false;renderForm();}
});
$('exCancel').addEventListener('click',()=>{if(!busy)clearQuote();});
for(const id of ['exFrom','exTo','exAmount'])$(id).addEventListener(id==='exAmount'?'input':'change',()=>{clearQuote();if(id==='exFrom')put('exAmountLabel','Quantidade ('+$('exFrom').value+')');});
document.querySelectorAll('[data-action]').forEach(b=>b.addEventListener('click',()=>choose(b.dataset.action)));
document.querySelectorAll('[data-mode]').forEach(b=>b.addEventListener('click',()=>setMode(b.dataset.mode)));
$('exSearch').addEventListener('input',()=>{page=0;renderMarket();});$('exSort').addEventListener('change',()=>{page=0;renderMarket();});
$('exPrev').addEventListener('click',()=>{page--;renderMarket();});$('exNext').addEventListener('click',()=>{page++;renderMarket();});
$('exReloadMarket').addEventListener('click',loadMarket);$('exRefreshWallet').addEventListener('click',()=>{if(mode==='DEMO')loadWallet();else message(status?.real.reason||'Conta real indisponível.',true);});
$('exRefreshAdmin').addEventListener('click',()=>{loadAdmin();loadProvider();});
$('exProviderCheck').addEventListener('click',()=>loadProvider(true));
(async()=>{renderForm();renderMarket();try{status=await request('/status');put('exAccount','Conta: '+status.account+' · sem chave API do cliente');put('exModeMessage',status.real.reason);renderForm();if(status.admin){$('exAdmin').hidden=false;loadAdmin();loadProvider();}await loadMarket();}catch(e){put('exAccount','Não foi possível consultar a conta.');put('exModeMessage',e.message);message(e.message,true);}})();
})();
