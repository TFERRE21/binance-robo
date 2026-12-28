(function(){
  const $=id=>document.getElementById(id),root=$('cpRobotHealth');if(!root)return;
  let busy=false,visible=false;
  const names={api_inactive:'API inativa',stopped_with_positions:'Parado · posições abertas',stopped:'Parado',awaiting:'Aguardando atividade',stale:'Sem atividade recente',attention:'Atenção · erro recente',blocked:'Novas entradas bloqueadas',scanning:'Analisando mercado',observed:'Atividade registrada',review:'Revisão necessária',stopping:'Encerrando'};
  const bad=new Set(['api_inactive','stopped_with_positions','stale','attention','blocked','review','awaiting']);
  const time=v=>v?new Date(v).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}):'—';
  const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;};
  function detail(title,state,items,warning=false){
    const card=node('article',null,'cp-health-item'),head=node('div',null,'cp-health-head');
    head.append(node('strong',title),node('span',names[state]||state,'cp-health-pill '+(bad.has(state)||warning?'is-warn':state==='observed'?'is-ok':'')));card.append(head);
    const dl=node('dl');for(const [a,b] of items){const div=node('div');div.append(node('dt',a),node('dd',String(b??'—')));dl.append(div);}card.append(dl);return card;
  }
  function render(d){
    const native=d.native||[],grids=d.grids||[],external=d.external||[];
    const active=native.filter(r=>r.running).length+grids.length+external.filter(r=>r.running).length;
    const review=native.filter(r=>bad.has(r.state)||Number(r.missing_tp)>0).length+grids.filter(r=>bad.has(r.state)).length+external.filter(r=>Number(r.review)>0||r.active!==true||(!r.running&&Number(r.pending)>0)).length;
    const incomplete=d.grids===null||d.external===null;
    const metrics=[['Estratégias configuradas para executar',active,'Inclui simulações de outras corretoras'],['Posições Binance registradas',native.reduce((n,r)=>n+Number(r.open_count),0),'Não inclui ordens do Grid'],['Pontos de atenção',review,'Não significa perda financeira']];
    $('cpHealthMetrics').replaceChildren(...metrics.map(([a,b,c])=>{const e=node('div',null,'cp-insight-metric');e.append(node('span',a),node('strong',String(b)+(incomplete&&a!=='Posições Binance registradas'?' +':'')),node('small',c));return e;}));
    const items=[];
    for(const r of native)items.push(detail('Binance · '+r.account_name+' · Robô '+r.robot_id,r.state,[
      ['Posições registradas',r.open_count],['Sem ID de alvo',r.missing_tp],['Última atividade do motor',time(r.observed_at)],['Última busca concluída',time(r.scan_at)],['Último erro registrado (24h)',time(r.error_at)],['Intervalo de busca',r.interval||'—']
    ],Number(r.missing_tp)>0));
    for(const r of grids)items.push(detail('Grid real · '+r.account_name+' · '+(r.symbol||'Par'),r.state,[['Status gravado',r.status],['Última gravação',time(r.updated_at)]]));
    for(const r of external)items.push(detail((r.exchange||'Outra corretora')+' · '+(r.account_name||'API removida')+' · Robô '+r.robot_id,Number(r.review)>0?'review':r.active!==true?'api_inactive':r.running?'Execução configurada':'stopped_with_positions',[
      ['Modo',r.mode==='live'?'Real':'Simulação'],['Posições pendentes',r.pending],['Em revisão',r.review],['Último registro',time(r.updated_at)],['Próxima busca',time(r.next_scan_at)]
    ]));
    if(!items.length)items.push(node('p',incomplete?'Não foi possível consultar todos os motores.':'Nenhuma estratégia ou posição registrada.','cp-insight-muted'));
    $('cpHealthRows').replaceChildren(...items);
    $('cpHealthStatus').textContent='Consulta: '+time(d.generatedAt)+(incomplete?' · Parcial: algum motor indisponível.':' · Todos os registros locais consultados.');
  }
  async function load(){
    if(busy||document.hidden)return;busy=true;$('cpHealthRefresh').disabled=true;$('cpHealthStatus').textContent='Consultando registros…';
    try{const r=await fetch('/api/panel/insights/health',{headers:{Authorization:'Bearer '+localStorage.getItem('token')},cache:'no-store'});const d=await r.json();if(!r.ok||!d.success)throw Error(d.message);render(d);}
    catch(e){$('cpHealthStatus').textContent='Consulta indisponível. Dados anteriores, se exibidos, podem estar desatualizados.';}
    finally{busy=false;$('cpHealthRefresh').disabled=false;}
  }
  $('cpHealthRefresh').addEventListener('click',load);
  document.addEventListener('cp-portfolio-observed',e=>{const p=e.detail;$('cpHealthConnections').textContent='Última leitura da carteira: '+time(p.generatedAt)+' · '+p.readCount+'/'+p.activeCount+' APIs ativas responderam'+(p.complete?'.':' · resultado parcial.');});
  if('IntersectionObserver' in window)new IntersectionObserver(e=>{visible=e[0].isIntersecting;if(visible)load();}).observe(root);else{visible=true;load();}
  setInterval(()=>{if(visible&&!document.hidden)load();},30000);
})();
