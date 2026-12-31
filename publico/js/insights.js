(function(){
  const $=id=>document.getElementById(id);
  const money=v=>v==null||!Number.isFinite(Number(v))?'—':Number(v).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})+' USDT';
  const brl=v=>v==null?'—':Number(v).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  const qty=v=>v==null?'—':Number(v).toLocaleString('pt-BR',{maximumFractionDigits:10});
  const pct=v=>v==null?'—':Number(v).toLocaleString('pt-BR',{maximumFractionDigits:2})+'%';
  const time=v=>v?new Date(v).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}):'—';
  let portfolio=null,performance=null,report=null,offset=0,portfolioBusy=false,performanceBusy=false,reportBusy=false,active='portfolio';
  const token=()=>localStorage.getItem('token');
  async function api(path){
    const r=await fetch(path,{headers:{Authorization:'Bearer '+token()},cache:'no-store'});
    if(!r.ok){const d=await r.json().catch(()=>({}));throw Error(d.message||'Não foi possível consultar os dados.');}return r;
  }
  const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=String(text);if(cls)e.className=cls;return e;};
  function metrics(id,items){const root=$(id);root.replaceChildren(...items.map(([label,value,sub])=>{const card=node('div',null,'cp-insight-metric');card.append(node('span',label),node('strong',value),node('small',sub));return card;}));}
  function table(id,headers,rows){
    const root=$(id);root.replaceChildren();if(!rows.length){root.append(node('p','Nenhum registro no período.','cp-insight-muted'));return;}
    const t=node('table',null,'data-table cp-insight-table'),h=node('thead'),tr=node('tr');
    headers.forEach(x=>tr.append(node('th',x)));h.append(tr);t.append(h);
    const body=node('tbody');for(const row of rows){const tr=node('tr');for(const value of row){const td=node('td');if(value instanceof HTMLElement)td.append(value);else td.textContent=value??'—';tr.append(td);}body.append(tr);}t.append(body);root.append(t);
  }
  function status(id,message){$(id).textContent=message;}
  function rate(){
    if(portfolio?.brlRate>0&&Date.now()-Date.parse(portfolio.generatedAt)<180000)return Number(portfolio.brlRate);
    // The dashboard has a fallback number; never present that as a live conversion.
    return typeof usdBrlSource!=='undefined'&&usdBrlSource==='binance'&&typeof usdBrl==='number'&&usdBrl>0?usdBrl:null;
  }
  function converted(v){const r=rate();return v==null||!r?'R$ —':brl(v*r)+' aprox.';}
  const plus=(v,partial)=>money(v)+(partial?' · Parcial':'');
  const labelDay=d=>d.slice(8)+'/'+d.slice(5,7);
  function drawHistory(){
    const canvas=$('cpHistoryChart'),raw=portfolio?.history,currency=$('cpHistoryCurrency').value;
    if(!Array.isArray(raw)){canvas.hidden=true;$('cpHistorySummary').replaceChildren();$('cpHistoryRows').replaceChildren();status('cpHistoryStatus','Histórico indisponível.');return;}
    const points=raw.filter(p=>p[currency]!=null&&Number.isFinite(Number(p[currency]))).map(p=>({...p,value:Number(p[currency])}));
    const format=currency==='totalBrl'?brl:money,last=points.at(-1),first=points[0];
    table('cpHistoryRows',['Data da amostra','USDT','R$ na amostra'],raw.slice(-10).reverse().map(p=>[time(p.observed_at),money(p.totalUsdt),brl(p.totalBrl)]));
    if(!last){canvas.hidden=true;$('cpHistorySummary').replaceChildren();status('cpHistoryStatus','Nenhuma amostra completa nesta moeda para o conjunto atual de APIs.');return;}
    const change=last.value-first.value;
    metrics('cpHistorySummary',[
      ['Última amostra',format(last.value),time(last.observed_at)],
      ['Variação do saldo',points.length>1?format(change):'—',points.length>1&&first.value>0?pct(change/first.value*100)+' desde '+labelDay(first.day):'Aguardando novas amostras'],
      ['Amostras registradas',String(points.length),'Conjunto atual de APIs · até 90 dias']
    ]);
    status('cpHistoryStatus',points.length===1?'Primeira amostra registrada. O gráfico evolui a cada dia de consulta.':'Amostras reais: dias sem consulta aparecem como lacunas.');
    canvas.hidden=false;
    const width=Math.max(280,canvas.clientWidth),height=185,dpr=Math.min(2,window.devicePixelRatio||1);
    canvas.width=width*dpr;canvas.height=height*dpr;
    const ctx=canvas.getContext('2d');if(!ctx)return;ctx.scale(dpr,dpr);
    const style=getComputedStyle(canvas),muted=style.getPropertyValue('--muted').trim()||'#788391',line=style.getPropertyValue('--line').trim()||'#d9dde5';
    const left=width<400?78:100,right=20,top=14,bottom=26;
    const values=points.map(p=>p.value),lo=Math.min(...values),hi=Math.max(...values),pad=Math.max((hi-lo)*.1,Math.abs(hi)*.015,0.01);
    const min=lo-pad,max=hi+pad,start=Date.parse(first.day),end=Date.parse(last.day);
    const x=p=>end===start?(left+width-right)/2:left+(Date.parse(p.day)-start)/(end-start)*(width-left-right);
    const y=v=>top+(max-v)/(max-min)*(height-top-bottom);
    ctx.font='11px system-ui';ctx.fillStyle=muted;ctx.strokeStyle=line;ctx.lineWidth=1;
    for(let i=0;i<=3;i++){const v=max-(max-min)*i/3,yy=y(v);ctx.beginPath();ctx.moveTo(left,yy);ctx.lineTo(width-right,yy);ctx.stroke();ctx.textAlign='right';ctx.fillText(v.toLocaleString('pt-BR',{maximumFractionDigits:2}),left-6,yy+4);}
    ctx.strokeStyle='#169468';ctx.fillStyle='#169468';ctx.lineWidth=2;
    let prev=null;for(const p of points){if(prev&&Date.parse(p.day)-Date.parse(prev.day)===86400000){ctx.beginPath();ctx.moveTo(x(prev),y(prev.value));ctx.lineTo(x(p),y(p.value));ctx.stroke();}ctx.beginPath();ctx.arc(x(p),y(p.value),3,0,Math.PI*2);ctx.fill();prev=p;}
    ctx.fillStyle=muted;ctx.textAlign='left';ctx.fillText(labelDay(first.day),left,height-7);if(end!==start){ctx.textAlign='right';ctx.fillText(labelDay(last.day),width-right,height-7);}
  }
  function feeValue(id){const el=$(id),n=Number(el.value);if(el.value.trim()===''||!Number.isFinite(n)||n<0||n>2)throw Error('Informe uma taxa entre 0 e 2% por lado.');return n;}
  function profitCell(value,partial=false){
    const e=node('div',null,'cp-fee-details');const color=value!=null&&value!==0?(value>0?'pnl-positive':'pnl-negative'):'';
    e.append(node('strong',plus(value,partial),color),node('small',converted(value)));return e;
  }
  function verifiedFeeCell(row){
    if(!row.canCheckFees)return node('span','Ordens exatas indisponíveis','cp-insight-muted');
    const box=node('div',null,'cp-fee-details'),button=node('button','Conferir na Binance','cp-insight-btn');button.type='button';box.append(button);
    button.addEventListener('click',async()=>{
      button.disabled=true;button.textContent='Consultando…';
      try{const d=await(await api('/api/panel/insights/report/'+encodeURIComponent(row.id)+'/fees')).json();
        box.replaceChildren(node('strong','Ordens conciliadas'),node('small',Object.entries(d.fees).map(([a,n])=>qty(n)+' '+a).join(' · ')||'Sem comissão registrada'));
        if(d.netUsdt!=null)box.append(profitCell(d.netUsdt),node('small','Líquido do par de ordens · '+pct(d.netPercent)));
        else box.append(node('p','Líquido total indisponível: comissão em '+d.otherFeeAssets.join(', ')+' sem cotação histórica comprovada.'));
      }catch(e){button.disabled=false;button.textContent='Tentar novamente';const msg=node('p',e.message,'cp-insight-muted');box.replaceChildren(button,msg);}
    });return box;
  }
  async function loadPortfolio(){
    if(portfolioBusy||!token())return;portfolioBusy=true;$('cpWalletRefresh').disabled=true;status('cpWalletStatus','Consultando contas e cotações...');
    try{
      portfolio=await (await api('/api/panel/insights/portfolio')).json();
      const p=portfolio,partial=p.complete?'':p.totalUsdt!=null?' · Parcial':'';
      metrics('cpWalletMetrics',[
        ['Patrimônio consultado',money(p.totalUsdt)+partial,brl(p.totalBrl)],
        ['USDT livre',money(p.freeUsdt),'Disponibilidade consolidada, quando informada'],
        ['Ativos livres Spot / saldos de moeda',money(p.freeEquivalent)+partial,'Não representa patrimônio consolidado nem saldo totalmente negociável'],
        ['APIs consultadas',p.readCount+'/'+p.activeCount,p.accountCount+' cadastradas']
      ]);
      status('cpWalletStatus',p.activeCount===0?'Nenhuma API ativa.':('Consulta: '+time(p.generatedAt)+(p.complete?' · Todas as contas ativas avaliadas.':' · Parcial: contas/ativos indisponíveis não entram no total.')+(!p.brlRate?' BRL indisponível.':'')));
      table('cpAccountTable',['Corretora / conta','Conexão','Saldo estimado','USDT livre','Robô CriptoPro','Diagnóstico'],p.accounts.map(a=>{
        const button=node('button','Verificar','cp-insight-btn');button.type='button';button.disabled=!a.active;
        button.addEventListener('click',()=>diagnose(a,button));
        const broker=({binance:'Binance',bybit:'Bybit',okx:'OKX',kucoin:'KuCoin',bitget:'Bitget'})[a.exchange]||a.exchange||'Binance';
        return [broker+' · '+a.name+' ('+a.scope+')',a.read?'Conectada'+(a.issue?' · '+a.issue:''):a.issue,money(a.totalUsdt),money(a.freeUsdt),a.tradeEnabled?(a.canTrade===false?'Conta bloqueada':'Binance; verificar chave'):'Carteira + robôs Spot (Gerenciar APIs)',button];
      }));
      renderAssets();drawHistory();document.dispatchEvent(new CustomEvent('cp-portfolio-observed',{detail:p}));
    }catch(e){portfolio=null;drawHistory();status('cpWalletStatus',e.message);$('cpWalletMetrics').replaceChildren();$('cpAccountTable').replaceChildren();$('cpAssetTable').replaceChildren();}
    finally{portfolioBusy=false;$('cpWalletRefresh').disabled=false;}
  }
  function renderAssets(){
    if(!portfolio)return;
    const search=$('cpAssetFilter').value.trim().toUpperCase(),selected=$('cpAssetAccount').value;
    const source=selected?portfolio.accounts.find(a=>a.id===selected)?.assets||[]:portfolio.assets;
    table('cpAssetTable',['Ativo','Total','Livre','Bloqueado','Valor estimado'],source.filter(a=>a.asset.includes(search)).map(a=>[a.asset,qty(a.total),qty(a.free),qty(a.locked),money(a.valueUsdt)+(a.complete===false?' (parcial)':'')]));
    const select=$('cpAssetAccount');if(select.options.length!==portfolio.accounts.filter(a=>a.read).length+1||[...select.options].slice(1).map(o=>o.value).join(',')!==portfolio.accounts.filter(a=>a.read).map(a=>a.id).join(',')){
      select.replaceChildren(new Option('Todas as APIs',''),...portfolio.accounts.filter(a=>a.read).map(a=>new Option(a.name,a.id)));select.value=selected;if(!select.value&&selected)renderAssets();
    }
  }
  function permission(v){return v===true?'Sim':v===false?'Não':'Indisponível';}
  async function diagnose(account,button){
    button.disabled=true;const old=button.textContent;button.textContent='Consultando…';
    try{const external=!!account.externalId;const d=await (await api(external?'/api/panel/exchanges/accounts/'+encodeURIComponent(account.externalId)+'/test':'/api/binance/accounts/'+encodeURIComponent(account.id)+'/test')).json();
      const p=d.permissions||{},raw=d.binancePermissions;
      const box=$('cpApiDiagnostics');const item=node('div',null,'cp-diag-row');item.dataset.account=account.id;
      if(external){item.append(node('strong',account.name),node('span',d.message+' · '+d.assets+' ativo(s)'),node('small',d.scope));}else item.append(node('strong',account.name),node('span','Leitura: '+permission(p.canRead)+' · Negociar: '+permission(p.canTrade)+' · Saques: '+permission(p.canWithdraw)),node('small',!raw?'Restrições da chave não retornadas. Não foi possível comprovar que saques estejam desabilitados.':p.canWithdraw?'Atenção: a chave permite saques. Desative essa permissão na Binance.':'Permissões consultadas na Binance. Nenhuma ordem de teste enviada.'));
      [...box.children].filter(e=>e.dataset.account===account.id).forEach(e=>e.remove());box.prepend(item);
      button.textContent='Verificado';
    }catch(e){const box=$('cpApiDiagnostics');const item=node('div',null,'cp-diag-row');item.dataset.account=account.id;item.append(node('strong',account.name),node('span',e.message));[...box.children].filter(e=>e.dataset.account===account.id).forEach(e=>e.remove());box.prepend(item);button.textContent='Repetir';}
    finally{button.disabled=false;}
  }
  async function loadPerformance(){
    if(performanceBusy)return;let fee;try{fee=feeValue('cpPerformanceFee');}catch(e){status('cpPerformanceStatus',e.message);return;}
    performanceBusy=true;['cpPerformanceRefresh','cpPerformanceFee','cpPerformanceDays'].forEach(id=>$(id).disabled=true);
    status('cpPerformanceStatus','Consultando resultado registrado...');
    try{const days=$('cpPerformanceDays').value;performance=await (await api('/api/panel/insights/performance?days='+days+'&fee='+fee)).json();
      const root=$('cpPerformanceMetrics');root.replaceChildren(...performance.periods.map(p=>{
        const card=node('div',null,'cp-insight-metric');
        card.append(node('span',p.days===1?'Últimas 24h':p.days+' dias'),node('small','Resultado bruto'),profitCell(p.grossPnl,p.unknown>0),node('small','Taxas estimadas: '+plus(p.estimatedFee,p.feeUnknown>0)),node('small','Resultado líquido estimado'),profitCell(p.estimatedNet,p.feeUnknown>0),node('small','Retorno líquido estimado: '+pct(p.estimatedReturn)),node('small',p.closed+' fechadas · '+p.feeSample+' com dados de compra/venda · '+pct(p.winRate)+' vencedoras (bruto)'));return card;
      }));
      table('cpRobotMetrics',['API / robô','Configuração','Abertas','Fechadas','Bruto','Taxas estimadas','Líquido estimado','Retorno líquido est.','Acerto bruto'],performance.robots.map(r=>[r.accountName+' · #'+r.robotId,r.accountActive?(r.running?'Ligado':'Parado'):'API inativa/removida',r.open,r.closed,profitCell(r.grossPnl,r.unknown>0),plus(r.estimatedFee,r.feeUnknown>0),profitCell(r.estimatedNet,r.feeUnknown>0),pct(r.estimatedReturn)+(r.feeUnknown?' (parcial)':''),pct(r.winRate)]));
      const max=Math.max(1,...performance.daily.map(r=>Math.abs(r.grossPnl||0)));
      const bars=$('cpPerformanceBars');bars.replaceChildren(...performance.daily.map(r=>{const line=node('div',null,'cp-performance-row');const label=node('span',labelDay(r.day));const track=node('div',null,'cp-insight-track');const bar=node('div',null,r.grossPnl<0?'negative':'positive');bar.style.width=(Math.abs(r.grossPnl||0)/max*100)+'%';track.append(bar);line.append(label,track,profitCell(r.grossPnl,r.unknown>0));return line;}));if(!performance.daily.length)bars.append(node('p','Nenhuma operação encerrada no período.','cp-insight-muted'));
      status('cpPerformanceStatus','Atualizado: '+time(performance.generatedAt)+' · Taxa hipotética: '+pct(performance.feePercent)+' por lado. R$ pela cotação atual disponível, não pelo câmbio histórico.');
    }catch(e){performance=null;status('cpPerformanceStatus',e.message);['cpPerformanceMetrics','cpRobotMetrics','cpPerformanceBars'].forEach(id=>$(id).replaceChildren());}
    finally{performanceBusy=false;['cpPerformanceRefresh','cpPerformanceFee','cpPerformanceDays'].forEach(id=>$(id).disabled=false);}
  }
  async function loadReport(){
    if(reportBusy)return;let fee;try{fee=feeValue('cpReportFee');}catch(e){status('cpReportStatus',e.message);return;}reportBusy=true;status('cpReportStatus','Consultando histórico...');['cpReportLoad','cpReportFee','cpReportDays','cpReportPrev','cpReportNext'].forEach(id=>$(id).disabled=true);
    try{const days=$('cpReportDays').value;report=await(await api('/api/panel/insights/report?days='+days+'&offset='+offset+'&fee='+fee)).json();
      table('cpReportRows',['API / robô','Moeda','Status','Abertura','Fechamento','Quantidade','Compra','Venda','Resultado bruto','Taxas est.','Líquido est.','Retorno est.','Taxas confirmadas'],report.rows.map(r=>[r.account_name+' · #'+r.robot_id,r.symbol,r.status,time(r.opened_at),time(r.closed_at),qty(r.quantity),qty(r.buy_price),qty(r.close_price),profitCell(r.result_usdt),money(r.estimatedFee),profitCell(r.estimatedNet),pct(r.estimatedReturn),verifiedFeeCell(r)]));
      status('cpReportStatus',report.total?('Registros '+(offset+1)+'–'+Math.min(offset+report.rows.length,report.total)+' de '+report.total+' · últimos '+days+' dias + posições abertas'):'Nenhuma operação registrada.');
      $('cpReportPrev').disabled=offset===0;$('cpReportNext').disabled=offset+report.rows.length>=report.total;
      $('cpReportPrint').disabled=!report.rows.length;
    }catch(e){report=null;status('cpReportStatus',e.message);$('cpReportRows').replaceChildren();$('cpReportPrint').disabled=true;}
    finally{reportBusy=false;['cpReportLoad','cpReportFee','cpReportDays'].forEach(id=>$(id).disabled=false);}
  }
  async function exportReport(){
    const button=$('cpReportCsv');button.disabled=true;
    try{const days=$('cpReportDays').value,fee=feeValue('cpReportFee');const response=await api('/api/panel/insights/report.csv?days='+days+'&fee='+fee);
      const url=URL.createObjectURL(await response.blob());const link=document.createElement('a');link.href=url;link.download='CriptoPro-operacoes-'+days+'d.csv';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch(e){status('cpReportStatus',e.message);}finally{button.disabled=false;}
  }
  function tab(name){
    active=name;document.querySelectorAll('[data-insight-tab]').forEach(b=>{const selected=b.dataset.insightTab===name;b.setAttribute('aria-selected',String(selected));});
    ['portfolio','performance','report'].forEach(n=>$('cp-insight-'+n).hidden=n!==name);
    if(name==='portfolio'){if(!portfolio)loadPortfolio();else drawHistory();}if(name==='performance'&&!performance)loadPerformance();if(name==='report'&&!report)loadReport();
  }
  function init(){
    if(!$('cpInsights')||!['carteira','relatorios'].includes(window.cpDashboardPage))return;
    document.querySelectorAll('[data-insight-tab]').forEach(b=>b.addEventListener('click',()=>tab(b.dataset.insightTab)));
    $('cpWalletRefresh').addEventListener('click',loadPortfolio);
    $('cpHistoryCurrency').addEventListener('change',drawHistory);if('ResizeObserver' in window)new ResizeObserver(()=>{if(portfolio&&active==='portfolio')drawHistory();}).observe($('cpHistoryChart'));
    document.addEventListener('cp-exchanges-changed',()=>{portfolio=null;if(active==='portfolio')loadPortfolio();});
    $('cpAssetFilter').addEventListener('input',renderAssets);$('cpAssetAccount').addEventListener('change',renderAssets);
    $('cpPerformanceRefresh').addEventListener('click',loadPerformance);$('cpPerformanceDays').addEventListener('change',loadPerformance);
    $('cpReportLoad').addEventListener('click',()=>{offset=0;loadReport();});$('cpReportDays').addEventListener('change',()=>{offset=0;loadReport();});
    $('cpReportPrev').addEventListener('click',()=>{offset=Math.max(0,offset-100);loadReport();});$('cpReportNext').addEventListener('click',()=>{offset+=100;loadReport();});
    $('cpReportCsv').addEventListener('click',exportReport);$('cpReportPrint').addEventListener('click',()=>{document.body.classList.add('cp-print-report');window.print();document.body.classList.remove('cp-print-report');});
    if(window.cpDashboardPage==='relatorios'){tab('report');return;}
    // Consultas só quando a seção estiver visível e o painel estiver aberto.
    if('IntersectionObserver' in window){let visible=false;new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;if(visible&&!portfolio&&active==='portfolio')loadPortfolio();}).observe($('cpInsights'));setInterval(()=>{if(visible&&!document.hidden&&active==='portfolio')loadPortfolio();},120000);}else loadPortfolio();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
