(function(){
  const pages={
    overview:{anchor:'dashboardOverview',title:'Visão geral'},
    robos:{anchor:'robotControlCard',title:'Meus robôs'},
    saude:{anchor:'cpRobotHealth',title:'Saúde operacional'},
    carteira:{anchor:'cpInsights',title:'Carteira e desempenho'},
    posicoes:{anchor:'operationSection',title:'Posições abertas'},
    rapidas:{anchor:'quickRobotPanel',title:'Operações rápidas'},
    relatorios:{anchor:'dashboardResources',title:'Recursos e relatórios'},
    saldos:{anchor:'smallBalancesCard',title:'Pequenos saldos'},
    conta:{anchor:'accountPhoneCard',title:'Minha conta'},
    apis:{anchor:'dashboardAccount',title:'Minhas APIs'},
    guias:{anchor:'cpApiGuide',title:'Como configurar API'},
    inicio:{anchor:'cpOnboarding',title:'Primeiros passos'},
    planejamento:{anchor:'cpPlanning',title:'Calendário e metas'},
    'resultado-robos':{anchor:'cpRobotPlanning',title:'Resultados dos robôs'},
    radar:{anchor:'cpGridRadar',title:'Radar Grid Spot'},
    testes:{anchor:'cpBacktest',title:'Testar estratégias'},
    risco:{anchor:'cpRiskLimits',title:'Controle de risco'},
    indicacoes:{anchor:'cpReferrals',title:'Indicações'},
    noticias:{anchor:'dashboardNews',title:'Jornal CriptoPro'}
  };
  const anchors=Object.fromEntries(Object.entries(pages).map(([name,p])=>[p.anchor,name]));
  Object.assign(anchors,{accountProfile:'conta',accountSecurity:'conta',notificationsCard:'conta',notificationInbox:'conta',cpPriceAlerts:'conta',
    'cp-insight-performance':'carteira','cp-insight-portfolio':'carteira','cp-insight-report':'relatorios',
    cpWalletPerformance:'planejamento',robotLiveCard:'robos',robotRealtimeLogCard:'robos',operationChartPanel:'posicoes',marketChartCard:'noticias'});
  for(const id of ['binance','bybit','okx','kucoin','bitget'])anchors['guia-'+id]='guias';
  const hash=location.hash.slice(1),url=new URL(location.href);
  const explicit=url.searchParams.get('pagina');
  const page=anchors[hash]||(Object.hasOwn(pages,explicit)?explicit:'overview');
  document.documentElement.dataset.cpPage=page;
  window.cpDashboardPage=page;
  window.cpDashboardPages=pages;
  window.cpDashboardUrl=function(name,fragment=''){
    if(!Object.hasOwn(pages,name))name='overview';
    return '/index.html'+(name==='overview'?'':'?pagina='+encodeURIComponent(name))+(fragment?'#'+encodeURIComponent(fragment):'');
  };
  window.cpOpenDashboardPage=(name,fragment='')=>{location.href=window.cpDashboardUrl(name,fragment);};
  if(page==='overview')url.searchParams.delete('pagina');else url.searchParams.set('pagina',page);
  if(url.href!==location.href)history.replaceState(history.state,'',url.pathname+url.search+url.hash);
  // Legacy anchors from push, e-mail, and existing bookmarks still select their own page.
  window.addEventListener('hashchange',()=>{
    const target=location.hash.slice(1),next=anchors[target];
    if(next&&next!==page)location.replace(window.cpDashboardUrl(next,target));
  });
  document.addEventListener('DOMContentLoaded',()=>{
    const primary=pages[page].anchor;
    document.title=pages[page].title+' · CriptoPro';
    const title=document.getElementById('cpPageTitle');if(title)title.textContent=pages[page].title;
    document.querySelectorAll('[data-nav]').forEach(link=>{
      const active=link.dataset.nav===primary;link.classList.toggle('active-nav',active);
      if(active)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
      const next=anchors[link.dataset.nav];if(next)link.href=window.cpDashboardUrl(next);
    });
    // Convert other in-page links that lead to a different page, without intercepting browser actions.
    document.querySelectorAll('a[href^="#"]').forEach(link=>{
      const id=link.getAttribute('href').slice(1),next=anchors[id];
      if(next&&next!==page)link.href=window.cpDashboardUrl(next,id===pages[next].anchor?'':id);
    });
    if(page==='relatorios'){
      document.getElementById('cpInsightsHeading').textContent='Relatório de operações';
      document.getElementById('cpInsightsDescription').textContent='Consulte o histórico registrado e exporte os resultados.';
    }
    if(page==='noticias'){
      const intro=document.querySelector('#dashboardOverview .welcome-news');
      if(intro)document.getElementById('dashboardNews').prepend(intro);
    }
    if(page==='guias'){
      const selectGuide=()=>{const id=location.hash.slice(1);if(!Object.hasOwn(anchors,id)||anchors[id]!=='guias'||!id.startsWith('guia-'))return;const chosen=document.getElementById(id);if(!chosen)return;document.querySelectorAll('[data-exchange-guide]').forEach(detail=>detail.open=detail===chosen);requestAnimationFrame(()=>chosen.scrollIntoView({block:'start'}));};
      selectGuide();window.addEventListener('hashchange',selectGuide);
    }else if(hash&&hash!==primary&&anchors[hash]===page)requestAnimationFrame(()=>document.getElementById(hash)?.scrollIntoView({block:'start'}));
  });
})();
