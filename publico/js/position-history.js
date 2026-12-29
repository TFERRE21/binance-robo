(function(){
 'use strict';
 const $=id=>document.getElementById(id),PAGE=12,TTL=120000;
 let current={account:'',seq:0,extra:'',data:null,requestedAt:0,busy:false,pendingPage:0,executedPage:0};
 const number=v=>typeof v==='number'&&Number.isFinite(v),fmt=(v,d=2)=>number(v)?v.toLocaleString('pt-BR',{maximumFractionDigits:d,minimumFractionDigits:d===2?2:0}):'—';
 const money=(v,q='USDT',signed=false)=>number(v)?(signed&&v>0?'+':'')+fmt(v,2)+' '+(q||''):'—';
 const rate=()=>typeof operationChartFx==='function'?operationChartFx():null;
 const brl=(v,signed=false)=>number(v)&&rate()>0?(v>0&&signed?'+':'')+'R$ '+fmt(v*rate()):'—';
 const pct=v=>number(v)?(v>0?'+':'')+fmt(v,2)+'%':'—';
 const date=t=>number(t)?new Date(t).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'}):'—';
 const tone=v=>v>0?'ph-good':v<0?'ph-bad':'';
 const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;};
 function text(id,v,cls=''){const e=$(id);e.textContent=v;e.classList.remove('ph-good','ph-bad');if(cls)e.classList.add(cls);}
 const statuses={NEW:'Aberta na Binance',PARTIALLY_FILLED:'Parcial na Binance',PENDING_CANCEL:'Cancelamento pendente',PENDING_NEW:'Aguardando Binance',PLANNED:'Prevista · não enviada',RESERVED:'Reserva bloqueada',UNCONFIRMED:'Aguardando conciliação'};
 function cell(tr,val,secondary,cls){const td=el('td');td.append(el('strong',val,cls));if(secondary)td.append(el('small',secondary));tr.append(td);return td;}
 function empty(body,cols,message){const tr=el('tr'),td=el('td',message);td.colSpan=cols;tr.append(td);body.replaceChildren(tr);}
 function quote(v,q){return number(v)?fmt(v,12)+' '+(q||''):'—';}
 function table(kind,rows,render,cols,message){
  const prop=kind.toLowerCase()+'Page',body=$('ph'+kind);const pages=Math.max(1,Math.ceil(rows.length/PAGE));current[prop]=Math.min(current[prop],pages-1);
  const page=current[prop];body.replaceChildren();
  for(const r of rows.slice(page*PAGE,(page+1)*PAGE))body.append(render(r));
  if(!rows.length)empty(body,cols,message);
  $('ph'+kind+'Page').textContent=rows.length?(page+1)+' / '+pages+' · '+rows.length+' registros':'0 registros';
  $('ph'+kind+'Prev').disabled=page===0;$('ph'+kind+'Next').disabled=page+1>=pages;
 }
 function executed(r){
  const tr=el('tr');cell(tr,date(r.time));cell(tr,r.symbol);cell(tr,r.side==='BUY'?'Compra':'Venda','',r.side==='BUY'?'ph-good':'ph-bad');
  cell(tr,quote(r.price,r.quote));cell(tr,fmt(r.qty,10));const fees=Object.entries(r.fees||{}).map(([a,v])=>fmt(v,10)+' '+a).join(' · ');
  const value=cell(tr,money(r.value,r.quote),r.quote==='USDT'?brl(r.value):'');if(fees)value.append(el('small','Taxas: '+fees));
  cell(tr,r.side==='BUY'?'—':number(r.pnl)?(rate()>0?brl(r.pnl,true):money(r.pnl,'USDT',true)):'Sem custo identificado',number(r.pnl)?money(r.pnl,'USDT',true)+' · '+pct(r.roi)+(r.otherFee?' · taxas externas não deduzidas':''):r.side==='SELL'?'Não contabilizado':'',tone(r.pnl));
  const td=el('td');td.append(el('span',r.partial?'Parcial executada':'Execução confirmada','ph-pill ph-good'));td.append(el('small',r.fills+' execução(ões) · #'+r.orderId));tr.append(td);return tr;
 }
 function pending(r){
  const tr=el('tr');cell(tr,r.symbol,r.source+(r.grid?' · Grid #'+r.grid:''));cell(tr,r.side==='BUY'?'Compra':'Venda','',r.side==='BUY'?'ph-good':'ph-bad');
  cell(tr,quote(r.price,r.quote),number(r.stopPrice)?'Gatilho: '+quote(r.stopPrice,r.quote):'');cell(tr,fmt(r.qty,10),number(r.executed)&&r.executed>0?'Executado: '+fmt(r.executed,10):'');
  cell(tr,money(r.value,r.quote),r.quote==='USDT'?brl(r.value):'');const td=el('td');td.append(el('span',statuses[r.status]||'Aguardando','ph-pill '+(['NEW','PARTIALLY_FILLED'].includes(r.status)?'ph-good':'')));if(r.orderId)td.append(el('small','#'+r.orderId));tr.append(td);return tr;
 }
 function render(){
  const d=current.data;if(!d)return;
  const s=d.summary,c=d.coverage;
  for(const [k,v] of [['Gain',s.gain],['Loss',s.loss],['Net',s.net]])text('ph'+k,rate()>0?brl(v,true):money(v,'USDT',true),tone(v));
  text('phGainUsdt',money(s.gain,'USDT',true));text('phLossUsdt',money(s.loss,'USDT',true));text('phNetDetail',money(s.net,'USDT',true)+' · '+pct(s.roi),tone(s.net));
  text('phCounts',c.queried||(!c.discovered&&c.ordersAvailable&&c.balancesAvailable&&c.journalAvailable)?s.buys+' / '+s.sells:'—');text('phMatched',s.matched+' vendas com custo · '+s.unmatched+' sem conciliação');
  text('phAccount',d.account.name+' · '+date(d.start)+' até '+date(d.end)+' · todos os pares identificados');
  const notes=['Consulta de '+c.queried+'/'+c.discovered+' pares identificados.'];
  if(c.failed.length)notes.push('Sem consulta: '+c.failed.join(', ')+'.');if(c.skipped.length)notes.push(c.skipped.length+' pares ainda não consultados; use o campo de par adicional.');
  if(c.truncated.length)notes.push('Histórico limitado a 1.000 execuções: '+c.truncated.join(', ')+'.');if(c.invalid.length)notes.push('Dados incompletos: '+c.invalid.join(', ')+'.');
  if(!c.ordersAvailable)notes.push('Ordens abertas indisponíveis; alvos exibidos não confirmados.');if(!c.balancesAvailable||!c.journalAvailable||!c.catalogAvailable)notes.push('Descoberta parcial dos pares.');
  if(s.unmatched)notes.push(s.unmatched+' vendas sem custo conciliado ou fora de USDT não incluídas.');if(s.otherFeeOrders)notes.push('Taxas em outros ativos não deduzidas em '+s.otherFeeOrders+' vendas.');
  notes.push('Resultado estimado · não inclui posições em aberto. R$ ao câmbio atual.');text('phStatus',notes.join(' '));
  text('phPendingCount','('+d.pending.length+')');
  table('Pending',d.pending,pending,6,c.ordersAvailable?'Nenhuma ordem aberta ou nível previsto identificado.':'Ordens abertas indisponíveis.');
  const side=$('phSide').value,rows=d.rows.filter(r=>side==='ALL'||r.side===side);table('Executed',rows,executed,8,c.queried?'Nenhuma execução neste filtro no período.':'Histórico indisponível.');
 }
 function reset(account){
  account=String(account||'');current={account,seq:current.seq+1,extra:'',data:null,requestedAt:0,busy:false,pendingPage:0,executedPage:0};
  if(!$('positionHistory'))return;
  for(const id of ['phGain','phLoss','phNet','phGainUsdt','phLossUsdt','phNetDetail','phCounts','phMatched','phPendingCount'])text(id,'—');
  text('phAccount','Todas as moedas identificadas da conta selecionada');text('phStatus',account?'Aguardando histórico da conta…':'Selecione uma API Binance.');
  empty($('phExecuted'),8,'Aguardando consulta.');empty($('phPending'),6,'Aguardando consulta.');$('phExtra').value='';$('phSide').value='ALL';$('phRefresh').disabled=!account;$('phAdd').disabled=!account;
  for(const kind of ['Pending','Executed']){$('ph'+kind+'Prev').disabled=true;$('ph'+kind+'Next').disabled=true;text('ph'+kind+'Page','—');}
 }
 async function load(account,force=false,extra){
  if(window.cpDashboardPage!=='posicoes'||!$('positionHistory'))return;
  account=String(account||'');if(account!==current.account)reset(account);
  if(!account||current.busy)return;
  if(!force&&Date.now()-current.requestedAt<TTL){if(current.data)render();return;}
  if(extra!==undefined)current.extra=extra;
  const state=current;state.seq++;state.busy=true;state.requestedAt=Date.now();$('phRefresh').disabled=true;$('phAdd').disabled=true;
  text('phStatus','Consultando ordens e execuções da Binance…');
  try{
   const d=await apiFetch('/api/panel/position-history/'+encodeURIComponent(account)+(state.extra?'?symbol='+encodeURIComponent(state.extra):''));
   if(current!==state||String(selectedAccountId)!==account)return;
   if(!d.success||String(d.account?.id)!==account)throw Error('Histórico não confirmado.');
   state.data=d;state.pendingPage=0;state.executedPage=0;render();
  }catch(e){if(current===state)text('phStatus','Não foi possível atualizar o histórico. '+(state.data?'Última consulta mantida: '+date(state.data.end)+'. ':'')+String(e.message||''));}
  finally{if(current===state){state.busy=false;$('phRefresh').disabled=false;$('phAdd').disabled=false;}}
 }
 if(!$('positionHistory')||window.cpDashboardPage!=='posicoes')return;
 $('phRefresh').onclick=()=>load(current.account,true);
 $('phAdd').onclick=()=>{const s=$('phExtra').value.trim().toUpperCase();if(!/^[\p{L}\p{N}]{2,30}$/u.test(s)){text('phStatus','Informe o par completo, por exemplo SOLUSDT.');return;}load(current.account,true,s);};
 $('phSide').onchange=()=>{current.executedPage=0;render();};
 for(const kind of ['Pending','Executed'])for(const [button,delta] of [['Prev',-1],['Next',1]])$('ph'+kind+button).onclick=()=>{current[kind.toLowerCase()+'Page']+=delta;render();};
 window.cpPositionHistory={load,reset};
 window.addEventListener('cp-wallet-account',e=>{if(String(e.detail||'')!==current.account)reset(e.detail);if(e.detail)void load(e.detail);});
 document.addEventListener('DOMContentLoaded',()=>{if(typeof selectedAccountId!=='undefined'&&selectedAccountId&&typeof accounts!=='undefined'&&accounts.some(a=>String(a.id)===String(selectedAccountId)))void load(selectedAccountId);});
 reset('');
})();
