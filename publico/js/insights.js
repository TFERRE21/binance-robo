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
  async function loadPortfolio(){
    if(portfolioBusy||!token())return;portfolioBusy=true;$('cpWalletRefresh').disabled=true;status('cpWalletStatus','Consultando contas e cotações...');
    try{
      portfolio=await (await api('/api/panel/insights/portfolio')).json();
      const p=portfolio,partial=p.complete?'':p.totalUsdt!=null?' · Parcial':'';
      metrics('cpWalletMetrics',[
        ['Saldos em moedas',money(p.totalUsdt)+partial,brl(p.totalBrl)],
        ['USDT livre',money(p.freeUsdt),'Disponibilidade consolidada, quando informada'],
        ['Ativos livres (equiv.)',money(p.freeEquivalent)+partial,'Valor estimado, não necessariamente líquido'],
        ['APIs consultadas',p.readCount+'/'+p.activeCount,p.accountCount+' cadastradas']
      ]);
      status('cpWalletStatus',p.activeCount===0?'Nenhuma API ativa.':('Consulta: '+time(p.generatedAt)+(p.complete?' · Todas as contas ativas avaliadas.':' · Parcial: contas/ativos indisponíveis não entram no total.')+(!p.brlRate?' BRL indisponível.':'')));
      table('cpAccountTable',['Corretora / conta','Conexão','Saldo estimado','USDT livre','Robô CriptoPro','Diagnóstico'],p.accounts.map(a=>{
        const button=node('button','Verificar','cp-insight-btn');button.type='button';button.disabled=!a.active;
        button.addEventListener('click',()=>diagnose(a,button));
        const broker=({binance:'Binance',bybit:'Bybit',okx:'OKX',kucoin:'KuCoin',bitget:'Bitget'})[a.exchange]||a.exchange||'Binance';
        return [broker+' · '+a.name+' ('+a.scope+')',a.read?'Conectada'+(a.issue?' · '+a.issue:''):a.issue,money(a.totalUsdt),money(a.freeUsdt),a.tradeEnabled?(a.canTrade===false?'Conta bloqueada':'Binance; verificar chave'):'Carteira + robôs Spot (Gerenciar APIs)',button];
      }));
      renderAssets();
    }catch(e){portfolio=null;status('cpWalletStatus',e.message);$('cpWalletMetrics').replaceChildren();$('cpAccountTable').replaceChildren();$('cpAssetTable').replaceChildren();}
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
    if(performanceBusy)return;performanceBusy=true;$('cpPerformanceRefresh').disabled=true;
    status('cpPerformanceStatus','Consultando resultado registrado...');
    try{const days=$('cpPerformanceDays').value;performance=await (await api('/api/panel/insights/performance?days='+days)).json();
      metrics('cpPerformanceMetrics',performance.periods.map(p=>['Resultado bruto · '+(p.days===1?'24h':p.days+' dias'),money(p.grossPnl)+(p.unknown?' · Parcial':''),p.closed+' fechadas · '+pct(p.winRate)+' vencedoras']));
      table('cpRobotMetrics',['API / robô','Configuração','Abertas','Fechadas','Resultado bruto','Retorno bruto sobre custo','Acerto'],performance.robots.map(r=>[r.accountName+' · #'+r.robotId,r.accountActive?(r.running?'Ligado':'Parado'):'API inativa/removida',r.open,r.closed,money(r.grossPnl)+(r.unknown?' (parcial)':''),pct(r.grossReturn)+(r.returnSample<r.known?' (parcial)':''),pct(r.winRate)]));
      const max=Math.max(1,...performance.daily.map(r=>Math.abs(r.grossPnl||0)));
      const bars=$('cpPerformanceBars');bars.replaceChildren(...performance.daily.map(r=>{const line=node('div',null,'cp-performance-row');const label=node('span',r.day.slice(8)+'/'+r.day.slice(5,7));const track=node('div',null,'cp-insight-track');const bar=node('div',null,r.grossPnl<0?'negative':'positive');bar.style.width=(Math.abs(r.grossPnl||0)/max*100)+'%';track.append(bar);line.append(label,track,node('strong',money(r.grossPnl)+(r.unknown?' (parcial)':'')));return line;}));if(!performance.daily.length)bars.append(node('p','Nenhuma operação encerrada no período.','cp-insight-muted'));
      status('cpPerformanceStatus','Atualizado: '+time(performance.generatedAt)+' · Janelas móveis. Resultado bruto registrado antes de taxas, não rentabilidade da carteira.');
    }catch(e){performance=null;status('cpPerformanceStatus',e.message);['cpPerformanceMetrics','cpRobotMetrics','cpPerformanceBars'].forEach(id=>$(id).replaceChildren());}
    finally{performanceBusy=false;$('cpPerformanceRefresh').disabled=false;}
  }
  async function loadReport(){
    if(reportBusy)return;reportBusy=true;status('cpReportStatus','Consultando histórico...');$('cpReportLoad').disabled=true;
    try{const days=$('cpReportDays').value;report=await(await api('/api/panel/insights/report?days='+days+'&offset='+offset)).json();
      table('cpReportRows',['API / robô','Moeda','Status','Abertura','Fechamento','Quantidade','Compra','Venda','Resultado bruto'],report.rows.map(r=>[r.account_name+' · #'+r.robot_id,r.symbol,r.status,time(r.opened_at),time(r.closed_at),qty(r.quantity),qty(r.buy_price),qty(r.close_price),money(r.result_usdt)]));
      status('cpReportStatus',report.total?('Registros '+(offset+1)+'–'+Math.min(offset+report.rows.length,report.total)+' de '+report.total+' · últimos '+days+' dias + posições abertas'):'Nenhuma operação registrada.');
      $('cpReportPrev').disabled=offset===0;$('cpReportNext').disabled=offset+report.rows.length>=report.total;
      $('cpReportPrint').disabled=!report.rows.length;
    }catch(e){report=null;status('cpReportStatus',e.message);$('cpReportRows').replaceChildren();$('cpReportPrint').disabled=true;}
    finally{reportBusy=false;$('cpReportLoad').disabled=false;}
  }
  async function exportReport(){
    const button=$('cpReportCsv');button.disabled=true;
    try{const days=$('cpReportDays').value;const response=await api('/api/panel/insights/report.csv?days='+days);
      const url=URL.createObjectURL(await response.blob());const link=document.createElement('a');link.href=url;link.download='CriptoPro-operacoes-'+days+'d.csv';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch(e){status('cpReportStatus',e.message);}finally{button.disabled=false;}
  }
  function tab(name){
    active=name;document.querySelectorAll('[data-insight-tab]').forEach(b=>{const selected=b.dataset.insightTab===name;b.setAttribute('aria-selected',String(selected));});
    ['portfolio','performance','report'].forEach(n=>$('cp-insight-'+n).hidden=n!==name);
    if(name==='portfolio'&&!portfolio)loadPortfolio();if(name==='performance'&&!performance)loadPerformance();if(name==='report'&&!report)loadReport();
  }
  function init(){
    if(!$('cpInsights'))return;
    document.querySelectorAll('[data-insight-tab]').forEach(b=>b.addEventListener('click',()=>tab(b.dataset.insightTab)));
    $('cpWalletRefresh').addEventListener('click',loadPortfolio);
    document.addEventListener('cp-exchanges-changed',()=>{portfolio=null;if(active==='portfolio')loadPortfolio();});
    $('cpAssetFilter').addEventListener('input',renderAssets);$('cpAssetAccount').addEventListener('change',renderAssets);
    $('cpPerformanceRefresh').addEventListener('click',loadPerformance);$('cpPerformanceDays').addEventListener('change',loadPerformance);
    $('cpReportLoad').addEventListener('click',()=>{offset=0;loadReport();});$('cpReportDays').addEventListener('change',()=>{offset=0;loadReport();});
    $('cpReportPrev').addEventListener('click',()=>{offset=Math.max(0,offset-100);loadReport();});$('cpReportNext').addEventListener('click',()=>{offset+=100;loadReport();});
    $('cpReportCsv').addEventListener('click',exportReport);$('cpReportPrint').addEventListener('click',()=>{document.body.classList.add('cp-print-report');window.print();document.body.classList.remove('cp-print-report');});
    // Consultas só quando a seção estiver visível e o painel estiver aberto.
    if('IntersectionObserver' in window){let visible=false;new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;if(visible&&!portfolio&&active==='portfolio')loadPortfolio();}).observe($('cpInsights'));setInterval(()=>{if(visible&&!document.hidden&&active==='portfolio')loadPortfolio();},120000);}else loadPortfolio();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
