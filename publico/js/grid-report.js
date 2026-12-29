/* Report is a local, explicit snapshot. Never include credentials, account names or order identifiers. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.GridReport=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const val=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))?Number(v):null;
 const num=(v,d=2)=>val(v)===null?'—':Number(v).toLocaleString('pt-BR',{minimumFractionDigits:Math.min(d,2),maximumFractionDigits:d});
 const money=(v,fx)=>val(v)===null||!(fx>0)?'—':(Number(v)*fx).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 const usd=v=>val(v)===null?'—':num(v)+' USDT',pct=v=>val(v)===null?'—':num(v)+'%',price=v=>num(v,12);
 const stamp=v=>val(v)>0?new Date(Number(v)).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}):'—';
 const modeLabels={real:'OPERAÇÃO REAL',paper:'SIMULAÇÃO VIRTUAL',backtest:'BACKTEST HISTÓRICO'};
 const statuses={RUNNING:'Em execução',STOPPING:'Encerrando',REVIEW:'Requer conferência',STOPPED:'Encerrado',STOP_LOSS:'Limite de perda',DAILY_TARGET:'Meta diária',TAKE_PROFIT:'Meta atingida',TRAILING_STOP:'Proteção de recuo',BACKTEST_END:'Histórico concluído',ACCESS_EXPIRED:'Acesso encerrado'};
 function levelResult(s,x){
  if(!s||s.exit||!x)return null;
  const budget=val(x.budget),cash=val(x.cash),qty=val(x.qty),mark=val(s.price);
  if(!(budget>0)||cash===null||qty===null||qty<0||qty>0&&!(mark>0))return null;
  if(qty===0&&Math.abs(cash-budget)<1e-8&&!x.lastOrder?.filled)return null;
  const fee=Math.max(0,val(s.config?.fee)??0,s.config?.mode==='real'?.001:0);
  const result=cash+qty*(mark||0)*(1-fee)-budget;
  return Number.isFinite(result)?{value:result,roi:result/budget*100}:null;
 }
 function build(s,{fx,backtest=false,lab=false,orderRows=[],generatedAt=Date.now()}={}){
  if(!s||!s.config)return null;
  const real=s.config.mode==='real'&&!backtest,mode=backtest?'backtest':real?'real':'paper',symbol=/^[A-Z0-9]{2,30}USDT$/.test(s.config.symbol)?s.config.symbol.replace(/USDT$/,'/USDT'):'Par Spot';
  const rate=val(fx)>0?Number(fx):null,cell=v=>({value:money(v,rate),sub:usd(v),tone:val(v)>0?'gain':val(v)<0?'loss':''});
  const metric=(label,v,tone=false)=>({label,...cell(v),tone:tone?cell(v).tone:''});
  const metrics=[metric('Capital inicial da sessão',s.config.capital),metric('Lucro / prejuízo total',s.pnl,true),{label:'ROI total',value:pct(s.roi),tone:val(s.roi)>0?'gain':val(s.roi)<0?'loss':''},metric('Patrimônio estimado',s.equity),metric('Resultado realizado',s.realized,true),metric('Lucro dos ciclos',s.gridProfit,true),{label:'Queda máxima',value:pct(s.drawdown)},{label:'Compras / vendas',value:num(s.buys,0)+' / '+num(s.sells,0)},metric('Taxas contabilizadas',s.fees)];
  let rows;
  if(real&&orderRows.length)rows=orderRows.map(r=>[String(r.index+1),val(r.result?.value)===null?'—':money(r.result.value,rate)+' / '+pct(r.result.roi),price(r.buyPrice),price(r.sellPrice), (r.side==='SELL'?'Venda':'Compra')+' · '+String(r.status||'Não enviada'),val(r.quantity)===null?'—':(r.estimated?'≈ ':'')+num(r.quantity,8),val(r.filled)===null?'—':num(r.filled,8)]);
  else rows=(s.slots||[]).map((r,i)=>{
   const pending=r.order,active=['RUNNING','STOPPING','REVIEW'].includes(s.status),seed=r.tranche==='reserve'&&!s.lab?.released;
   const statusMap={NEW:'Aberta',PARTIALLY_FILLED:'Parcial',SENDING:'Envio não confirmado',SIMULATED_OPEN:'Virtual aberta',FILLED:'Executada',CANCELED:'Cancelada',PENDING_CANCEL:'Cancelamento pendente'};
   const result=lab?levelResult(s,r):null;
   return [String((r.index??i)+1),result?money(result.value,rate)+' / '+pct(result.roi):'—',price(r.buyPrice??r.low),price(r.sellPrice??r.high),pending?(pending.side==='SELL'?'Venda':'Compra')+' · '+(statusMap[pending.status]||'Estado não confirmado'):!active?'Sessão inativa':seed?'Reserva bloqueada':r.qty>0?'Venda prevista':'Compra prevista',pending?num(pending.quantity,8):'—',pending?num(pending.filled,8):'—'];
  });
  const events=(s.events||[]).slice(-60).reverse().map(e=>[stamp(e.time),e.side==='BUY'?'Compra':e.side==='SELL'?'Venda':'Operação',price(e.price),num(e.qty,8),usd(val(e.price)!==null&&val(e.qty)!==null?Number(e.price)*Number(e.qty):null),money(e.profit,rate)]);
  const modeLabel=modeLabels[mode],note=(real?'Patrimônio e resultado estimados; podem não incluir todas as taxas e execuções parciais ainda não conciliadas. Valores por grid não incluem saída global, poeira ou taxas em outros ativos.':'Resultado hipotético, sem ordens reais. Não reproduz fila, liquidez e execução real.')+(s.rotation?' · Rotação virtual: '+s.rotation.total+' troca(s). Métricas acumuladas; ordens e execuções exibidas somente do par atual.':'');
  return {title:(lab?'Laboratório Grid Spot':'Grid Spot')+' · '+symbol,modeLabel,status:statuses[s.status]||'Estado registrado',period:'Início '+stamp(s.startedAt)+' · Última amostra '+stamp(s.lastTime),generated:stamp(generatedAt),metrics,range:price(s.lower)+' – '+price(s.upper)+' USDT',fx:rate?num(rate,4)+' BRL/USDT'+(lab&&s.config.lab?.fx?' (inicial)':' (disponível no momento)'):'Indisponível',rows,events,totalEvents:val(s.tradeCount),note,points:[...(s.rotation?.equityPoints||[]),...(s.points||[])].filter(p=>val(p?.equity)!==null&&val(p?.time)>0).slice(-720).map(p=>({time:Number(p.time),equity:Number(p.equity)})),capital:val(s.config.capital)};
 }
 function summary(r){return ['CriptoPro | '+r.title,r.modeLabel+' · '+r.status,r.period,...r.metrics.slice(0,9).map(m=>m.label+': '+m.value+(m.sub?' ('+m.sub+')':'')),'Faixa: '+r.range,'Câmbio: '+r.fx,r.note,'Retornos passados não garantem resultados futuros.'].join('\n');}
 function open(report){
  if(!report)return;
  const old=document.getElementById('cpReportDialog');if(old)old.remove();
  const el=(tag,txt,cls)=>{const n=document.createElement(tag);if(txt!=null)n.textContent=txt;if(cls)n.className=cls;return n;};
  const dialog=el('dialog',null,'cp-report-dialog');dialog.id='cpReportDialog';dialog.setAttribute('aria-labelledby','cpReportTitle');
  const toolbar=el('div',null,'cp-report-toolbar'),title=el('strong','Relatório da estratégia'),close=el('button','Fechar','cp-report-btn'),print=el('button','Gerar PDF','cp-report-btn cp-report-primary'),share=el('button','Compartilhar resumo','cp-report-btn');
  for(const b of [close,print,share])b.type='button';
  toolbar.append(title,share,print,close);
  const status=el('p','Prévia privada. Sem nome da conta, chaves de API ou IDs de ordens. Em Gerar PDF, selecione Salvar como PDF.','cp-report-status');
  status.setAttribute('role','status');
  const article=el('article',null,'cp-report-document'),brand=el('div','CriptoPro','cp-report-brand'),h=el('h1',report.title);h.id='cpReportTitle';
  article.append(brand,h,el('div',report.modeLabel+' · '+report.status,'cp-report-mode'),el('p',report.period),el('p','Gerado em '+report.generated+' · Horário de Brasília'));
  const metrics=el('div',null,'cp-report-metrics');
  for(const m of report.metrics){const card=el('div',null,'cp-report-metric');card.append(el('span',m.label),el('strong',m.value,m.tone||''));if(m.sub)card.append(el('small',m.sub));metrics.append(card);}article.append(metrics);
  if(report.points.length>=2){
   const canvas=el('canvas',null,'cp-report-chart');canvas.width=1100;canvas.height=240;canvas.setAttribute('aria-label','Evolução patrimonial em USDT');const c=canvas.getContext('2d');
   if(c){const p=report.points,values=p.map(x=>x.equity),min=Math.min(...values,report.capital??values[0]),max=Math.max(...values,report.capital??values[0]),span=max-min||Math.max(1,max*.01),lo=min-span*.1,hi=max+span*.1,y=v=>15+(hi-v)/(hi-lo)*185,x=i=>18+i/(p.length-1)*985;c.fillStyle='#fff';c.fillRect(0,0,1100,240);c.font='14px Arial';c.strokeStyle='#d6dce4';c.fillStyle='#586575';
   for(let i=0;i<4;i++){const v=lo+(hi-lo)*i/3,yy=y(v);c.beginPath();c.moveTo(18,yy);c.lineTo(1003,yy);c.stroke();c.fillText(num(v),1009,yy+4);}c.strokeStyle=values.at(-1)>=values[0]?'#087f62':'#bc3650';c.lineWidth=3;c.beginPath();p.forEach((v,i)=>i?c.lineTo(x(i),y(v.equity)):c.moveTo(x(i),y(v.equity)));c.stroke();c.fillText(stamp(p[0].time),18,229);const last=stamp(p.at(-1).time);c.fillText(last,1003-c.measureText(last).width,229);article.append(el('h2','Evolução patrimonial · USDT'),canvas);}
  }
  article.append(el('p','Faixa: '+report.range+' · Câmbio: '+report.fx));
  function table(label,headers,rows){article.append(el('h2',label));if(!rows.length){article.append(el('p','Nenhum registro.'));return;}const wrap=el('div',null,'cp-report-table-wrap'),t=el('table'),head=el('thead'),tr=el('tr');for(const v of headers)tr.append(el('th',v));head.append(tr);t.append(head);const body=el('tbody');for(const row of rows){const line=el('tr');for(const v of row)line.append(el('td',v));body.append(line);}t.append(body);wrap.append(t);article.append(wrap);}
  table('Ordens e níveis',['Grid','Resultado R$ / %','Compra USDT','Venda USDT','Situação','Qtd. ordem','Qtd. exec.'],report.rows);
  table('Histórico de execuções (até 60 recentes)',['Horário','Lado','Preço USDT','Quantidade','Valor','Resultado R$'],report.events);
  article.append(el('p',report.note+' Retornos passados não garantem resultados futuros.','cp-report-note'));
  dialog.append(toolbar,status,article);document.body.append(dialog);
  close.onclick=()=>dialog.close();dialog.addEventListener('close',()=>{document.body.classList.remove('cp-report-printing');dialog.remove();},{once:true});
  print.onclick=()=>{document.body.classList.add('cp-report-printing');window.addEventListener('afterprint',()=>document.body.classList.remove('cp-report-printing'),{once:true});try{window.print();}catch(_){document.body.classList.remove('cp-report-printing');status.textContent='Impressão indisponível neste navegador. Compartilhe o resumo.';}};
  share.onclick=async()=>{const text=summary(report);try{if(navigator.share){await navigator.share({title:'CriptoPro · '+report.title,text});status.textContent='Compartilhamento concluído.';}else if(navigator.clipboard){await navigator.clipboard.writeText(text);status.textContent='Resumo copiado. Cole no aplicativo de sua preferência.';}else{const input=el('textarea',null,'cp-report-copy');input.value=text;input.readOnly=true;status.replaceChildren(el('span','Copie o resumo abaixo:'),input);input.focus();input.select();}}catch(e){if(e.name!=='AbortError')status.textContent='Não foi possível compartilhar. Gere o PDF ou tente novamente.';}};
  dialog.showModal();
 }
 return {build,summary,open,levelResult};
});
