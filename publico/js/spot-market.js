/* CriptoPro Market Spot. Public quotes are independent of private orders. */
(() => {
  'use strict';
  const root=document.getElementById('spotMarketSection');if(!root)return;
  if(!localStorage.getItem('token')){location.replace('/login.html');return;}
  const $=id=>document.getElementById(id),el=(tag,cls,txt)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(txt!==undefined)n.textContent=String(txt);return n;};
  const show=(id,value)=>{$(id).textContent=value??'—';};
  const notice=(id,message='',error=false,ok=false)=>{const n=$(id);n.textContent=message;n.dataset.error=String(error);n.dataset.ok=String(ok);};
  const endpoints='/api/panel/spot-market';
  const qs=o=>new URLSearchParams(o).toString();
  const state={exchange:'binance',account:'',accounts:[],exchanges:[],pairs:[],pair:null,interval:'15m',type:'MARKET',page:0,visible:false,started:false,catalogEpoch:0,selectionEpoch:0,balanceEpoch:0,historyEpoch:0,formEpoch:0,snapshotBusy:false,catalogBusy:false,accountsEpoch:0,balances:null,quote:null,preview:null,submitting:false,previewBusy:false,chart:null,candles:null,volume:null,chartKey:'',lastCandle:null,chartData:[],lastSnapshot:0};
  const labels={binance:'Binance',bybit:'Bybit',okx:'OKX',kucoin:'KuCoin',bitget:'Bitget'};
  const PAGE=50,NEAR_LOW_PAGE=6,NEAR_LOW_TOP=30,RADAR_PAGE=6;
  const LOW_WINDOWS=[{h:24,label:'24h',color:'#b76630'},{h:48,label:'48h',color:'#377db4'},{h:72,label:'72h',color:'#9b70d6'},{h:168,label:'7 dias',color:'#d05272'}];
  const LOW_VALID_MS=300000,LOW_REFRESH_MS=120000;
  // Stablecoins, fiat tokens and common wrapped/staked duplicates are not
  // independent risk assets in this ranking.
  const LOW_EXCLUDED=new Set('U USDT USDC USDS USDE SUSDE SUSDS USDD USD1 DAI SDAI TUSD FDUSD BFUSD BUSD USDP PYUSD GUSD FRAX FXSUSD FUSD SUSD USDX USDG USDF USDB USDU USDY USDR USDM USDTB USDL USDT0 USDQ USDZ USDJ XUSD XUSDT EUR EURI EURC EURT AEUR EURS EURX BRL BRZ GBP JPY TRY RUB AUD MXN CAD CHF CNY CNH HKD SGD IDR UAH PLN UST USTC XDAI MIM LUSD BOLD CUSD CEUR CRVUSD GHO DOLA RUSD USR AUSD OUSD USN DEUSD SDEUSD USDD USDDOLD TRUSD USDD2 USDP BUIDL PAXG XAUT WBTC BTCB CBBTC TBTC LBTC FBTC SOLVBTC WEETH EETH STETH WSTETH RETH CBETH BETH WBETH WETH WBNB WSOL JITOSOL MSOL BNSOL BBSOL STSOL'.split(' '));
  state.assets=new Map();state.assetStatus='loading';state.assetUpdatedAt=0;state.assetsBusy=null;state.rates={};state.rateAt=0;state.analysisLines=[];state.analysisEpoch=0;state.news=null;state.maSeries=[];state.radar=null;state.radarBusy=null;state.chartOrderKey='';state.pendingChartBuy=null;state.freshChart=false;state.lowPage=0;state.lowCatalogAt=0;state.lowCatalogError=false;state.fillKey="";state.fillRequest=null;state.fillVersion=0;state.fillRenderKey="";state.fillData=null;state.fillError=false;state.openBuyKey="";state.openBuyRequest=null;state.openBuyData=null;state.openBuyError=false;state.openBuyRefreshPending=false;state.openBuyLines=new Map();state.low24hLine=null;state.lowLines=new Map();state.lowWindows=new Map();state.lowWindowRequest=null;state.lowPeriod='all';state.lowSignals=new Map();state.lowSignalsRequest=null;state.positionKey='';state.positionData=null;state.positionRequest=null;state.positionCheckedAt=0;state.positionError=false;state.positionLine=null;state.positionRefreshPending=false;state.workspacePanel='trade';state.radarPage=0;
  const normalizeSearch=x=>String(x||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[\s/\-]/g,'');
  const meta=p=>state.assets.get(p.base)||{};
  const brl=(value,quote)=>{
    if(value===null||value===undefined||value===''||!Number.isFinite(Number(value)))return '—';
    const rate=quote==='BRL'?1:Date.now()-state.rateAt<60000?state.rates[quote]?.rate:null;
    if(!(rate>0))return 'R$ indisponível';
    const n=Number(value)*rate;if(!Number.isFinite(n))return 'R$ indisponível';
    return (quote==='BRL'?'':'≈ ')+new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL',minimumFractionDigits:2,maximumFractionDigits:Math.abs(n)>0&&Math.abs(n)<0.01?Math.min(16,Math.max(2,Math.ceil(-Math.log10(Math.abs(n)))+2)):2}).format(n);
  };
  const showBrl=(id,v,q)=>show(id,brl(v,q));
  const brlNode=(v,q)=>{const n=el('small','sm-brl',brl(v,q));if(v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))){n.dataset.brlValue=String(v);n.dataset.brlQuote=q||'';}return n;};
  const refreshBrlNodes=()=>root.querySelectorAll('[data-brl-value]').forEach(n=>n.textContent=brl(n.dataset.brlValue,n.dataset.brlQuote));
  function priceCell(v,q,cls=''){const n=el('span',cls,fmt(v));n.append(el('small','sm-brl',brl(v,q)));return n;}
  const clearRates=()=>{state.rates={};state.rateAt=0;};
  function sortPairs(pairs,sort){
    const field=p=>sort==='cap'?meta(p).marketCap:sort==='volume'?(p.ticker?.volume==null?null:Number(p.ticker.volume)):p.ticker?.change;
    return [...pairs].sort((a,b)=>{
      if(sort!=='name'){const av=field(a),bv=field(b),aok=av!=null&&Number.isFinite(av),bok=bv!=null&&Number.isFinite(bv);if(aok!==bok)return aok?-1:1;if(aok&&av!==bv)return (av-bv)*(sort==='down'?1:-1);if(sort==='cap'&&!aok&&!bok&&a.quote===b.quote){const aVol=Number(a.ticker?.volume||0),bVol=Number(b.ticker?.volume||0);if(aVol!==bVol)return bVol-aVol;}}
      return (meta(a).name||a.base).localeCompare(meta(b).name||b.base)||a.id.localeCompare(b.id);
    });
  }
  const WORKSPACE_PANELS={trade:['smWorkspaceTrade',null],radar:['smWorkspaceRadar','smRadarPanel'],lows:['smWorkspaceLows','smNearLowPanel'],overview:['smWorkspaceOverview','smOverviewPanel']};
  function setWorkspacePanel(name){
    if(!Object.hasOwn(WORKSPACE_PANELS,name))name='trade';
    state.workspacePanel=name;
    for(const [key,[button,panel]] of Object.entries(WORKSPACE_PANELS)){
      const active=key===name;$(button).setAttribute('aria-pressed',String(active));
      if(panel){$(button).setAttribute('aria-expanded',String(active));$(panel).hidden=!active;}
    }
  }
  function revealOpportunitySettings(){
    setWorkspacePanel('trade');$('smOpportunitySettings').open=true;
  }
  function closeDiscoveryForTrade(){setWorkspacePanel('trade');}
  function renderMovers(){
    const usdt=state.pairs.filter(p=>p.quote==='USDT'&&Number.isFinite(p.ticker?.change));
    for(const [id,sort] of [['smTopUp','up'],['smTopDown','down']]){
      const dst=$(id);dst.replaceChildren();const rows=sortPairs(usdt.filter(p=>sort==='up'?p.ticker.change>0:p.ticker.change<0),sort).slice(0,3);
      for(const p of rows){const b=el('button','sm-mover');b.type='button';const left=el('div');left.append(el('b','',p.base+'/USDT'),el('small','',fmt(p.ticker.last)+' USDT'),el('small','sm-brl',brl(p.ticker.last,p.quote)));b.append(left,el('b',color(p.ticker.change),pct(p.ticker.change)));b.addEventListener('click',()=>{ $('smQuote').value='USDT';$('smOnlyFav').checked=false;$('smOnlyRadar').checked=false;$('smSearch').value='';closeDiscoveryForTrade();selectPair(p);renderPairs();renderTape();$('smChart').scrollIntoView({block:'start',behavior:'smooth'});});dst.append(b);}
      if(!rows.length)dst.append(el('p','sm-muted','Sem pares USDT nesta faixa.'));
    }
  }
  async function loadAssets(){
    const epoch=state.catalogEpoch;if(state.assetsBusy===epoch)return;state.assetsBusy=epoch;
    try{
      const d=await api('/assets?'+qs({exchange:state.exchange}));if(epoch!==state.catalogEpoch)return;
      state.assets=new Map((d.assets||[]).map(a=>[a.symbol,a]));state.assetStatus=d.status||'unavailable';state.assetUpdatedAt=d.updatedAt||0;
      show('smCapStatus',d.status==='unavailable'?'Capitalização indisponível · sem ranking: volume 24h':(d.status==='stale'?'Capitalização anterior':'Capitalização global · CoinGecko')+' · '+time(d.updatedAt));renderPairs();renderNearLows();void loadLowWindows();void loadNearLowSignals();
    }catch(_){if(epoch===state.catalogEpoch){state.assetStatus='unavailable';state.assetUpdatedAt=0;show('smCapStatus','Capitalização indisponível.');renderNearLows();}}
    finally{if(state.assetsBusy===epoch)state.assetsBusy=null;}
  }
  async function loadRates(){const epoch=state.catalogEpoch;if(state.ratesBusy===epoch)return;state.ratesBusy=epoch;try{const d=await api('/rates?'+qs({exchange:state.exchange}));if(epoch!==state.catalogEpoch)return;state.rates=d.rates||{};state.rateAt=d.updatedAt;refreshBrlNodes();show('smFxStatus','BRL estimado · '+(state.rates.USDT?'1 USDT = '+brl(1,'USDT')+' · ':'')+'Cotações públicas'+(state.rates.USDT?.source?' ('+state.rates.USDT.source+')':'')+' · '+time(d.updatedAt));renderPairs();renderMovers();renderTape();renderRadar();if(state.pair){renderTicker(state.quote);renderBalance();if(state.lastBook)renderBook(state.lastBook);if(state.lastTrades)renderTrades(state.lastTrades);ohlc(state.lastCandle);if(state.analysis)renderAnalysis(state.analysis);}}catch(_){if(epoch===state.catalogEpoch){clearRates();refreshBrlNodes();show('smFxStatus','Conversão em reais indisponível.');renderPairs();renderMovers();renderRadar();if(state.pair){renderTicker(state.quote);renderBalance();renderBook(state.lastBook);renderTrades(state.lastTrades);ohlc(state.lastCandle);if(state.analysis)renderAnalysis(state.analysis);}}}finally{if(state.ratesBusy===epoch)state.ratesBusy=null;}}
  function renderNews(){
    const d=state.news,s=d?.sentiment,a=d?.assetSentiment?.assets?.find(x=>x.symbol===state.pair?.base),labels={positive:'Favorável',negative:'Desfavorável',neutral:'Neutro / misto'};
    const valid=Number.isFinite(s?.score)&&s.score>=0&&s.score<=100;
    show('smNewsScore',valid?s.score+'/100':'—');$('smNewsNeedle').hidden=!valid;if(valid)$('smNewsNeedle').style.transform='rotate('+(90+s.score*1.8)+'deg)';
    show('smNewsLabel',valid?labels[s.status]||'Neutro':'Dados insuficientes');show('smNewsCounts',s?s.positive+' favoráveis · '+s.neutral+' neutras · '+s.negative+' desfavoráveis':'Notícias indisponíveis');
    show('smNewsAsset',state.pair?state.pair.base+' · '+(a?(labels[a.label]||'Neutro')+' ('+a.total+' notícias)':'Sem notícias identificadas'):'Selecione uma moeda');$('smNewsAsset').className='sm-news-asset '+(a?.label==='positive'?'sm-green':a?.label==='negative'?'sm-red':'');
    show('smNewsTime',(d?.updatedAt?'Atualizado '+time(d.updatedAt)+' · ':'')+'Sentimento das notícias, não previsão de preço.');
  }
  async function loadNews(){try{const r=await fetch('/api/news/crypto?days=7',{cache:'no-store',signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error();const d=await r.json();state.news=d.success?d:null;}catch(_){state.news=null;}renderNews();}
  function updateApiHelp(message=''){
    const p=$('smApiHelp'),noAccount=!selectedAccount(),hasPermissionIssue=/permiss|api key|chave|credencia|código -2015/i.test(message);
    p.hidden=!(noAccount||hasPermissionIssue);const a=$('smApiLink');
    if(noAccount){a.href='/index.html?manageApis='+(state.exchange==='binance'?'binance':'external')+'#dashboardAccount';a.textContent='Cadastrar API no CriptoPro ↗';show('smApiHelpText','Cadastre uma API ativa da corretora selecionada para negociar.');}
    else if(state.exchange==='binance'){a.href='https://www.binance.com/pt-BR/my/settings/api-management';a.textContent='Ativar negociação na Binance ↗';show('smApiHelpText','Na Binance, edite a chave e habilite negociação Spot/Margem. Use o IP autorizado do servidor; não habilite saques. Volte e clique em Verificar.');}
    else{a.href='/index.html?manageApis=external#dashboardAccount';a.textContent='Gerenciar API no CriptoPro ↗';show('smApiHelpText','Revise a permissão Spot e o IP autorizado na corretora. Não habilite saques. Volte e clique em Verificar.');}
  }
  function clearAnalysis(){state.analysisEpoch++;state.analysis=null;for(const line of state.analysisLines)globalThis.cpChartFills.removeLine(state.candles,line);state.analysisLines=[];$('smAnalysis').hidden=true;$('smAnalyze').disabled=!state.chartData.length;state.analysisBusy=false;}
  function renderAnalysis(d){
    const a=d.analysis,p=state.pair;if(!a||!p)return;const dest=$('smAnalysisMetrics');dest.replaceChildren();
    const val=(label,v,cls='',monetary=false)=>{const n=el('div');n.append(el('span','sm-muted',label),el('b',cls,monetary?fmt(v)+' '+p.quote:v));if(monetary)n.append(el('small','sm-brl',brl(v,p.quote)));dest.append(n);};
    show('smAnalysisTitle',d.explanation.mode==='ai'?'Análise com IA':'Análise técnica · IA indisponível');show('smAnalysisStatus','Candle fechado '+time(a.closedAt)+' · '+a.interval+' · '+(Date.now()>=a.expiresAt?'Análise anterior, atualize':'Cenário informativo'));
    val('Tendência',a.trend);val('RSI 14',a.rsi.toFixed(1));val('ATR 14',a.atr,'',true);val('Suporte',a.support,'',true);val('Resistência',a.resistance,'',true);
    if(a.scenario){val('Entrada condicional',a.scenario.entry,'',true);val('Alvo hipotético',a.scenario.target,'sm-green',true);val('Invalidação',a.scenario.stop,'sm-red',true);val('Potencial bruto',pct(a.scenario.upPct),'sm-green');val('Risco bruto',pct(a.scenario.downPct),'sm-red');val('Retorno / risco',a.scenario.rewardRisk.toFixed(2)+'×');}
    show('smAnalysisText',d.explanation.text);$('smAnalysis').hidden=false;
  }
  async function runAnalysis(){
    if(!state.pair||state.analysisBusy||!state.chartData.length)return;clearAnalysis();const epoch=state.analysisEpoch,selection=state.selectionEpoch;state.analysisBusy=true;$('smAnalyze').disabled=true;$('smAnalysis').hidden=false;show('smAnalysisTitle','Analisando gráfico');show('smAnalysisStatus','Calculando indicadores com candles fechados...');$('smAnalysisMetrics').replaceChildren();show('smAnalysisText','');
    try{const d=await api('/analysis','POST',{exchange:state.exchange,symbol:state.pair.id,interval:state.interval});if(epoch!==state.analysisEpoch||selection!==state.selectionEpoch)return;state.analysis=d;renderAnalysis(d);const a=d.analysis;if(a.scenario&&state.candles){for(const [price,color,title] of [[a.scenario.entry,'#c19730','ENTRADA COND.'],[a.scenario.target,'#10a884','ALVO HIPOTÉTICO'],[a.scenario.stop,'#d34e66','INVALIDAÇÃO']])state.analysisLines.push(globalThis.cpChartFills.createLine(state.candles,globalThis.cpChartFills.priceLine({price,color,title,lineWidth:1,lineStyle:2,axisLabelVisible:true})));}}
    catch(e){if(epoch===state.analysisEpoch)show('smAnalysisStatus',e.message);}
    finally{if(epoch===state.analysisEpoch){state.analysisBusy=false;$('smAnalyze').disabled=!state.chartData.length;}}
  }
  let favs=new Set();try{const f=JSON.parse(localStorage.getItem('cp_spot_favorites')||'[]');if(Array.isArray(f))favs=new Set(f.filter(x=>typeof x==='string').slice(0,2000));}catch(_){}
  const favKey=m=>state.exchange+':'+m.id;
  const fmt=v=>{if(v===null||v===undefined||v===''||!Number.isFinite(Number(v)))return '—';const s=String(v);if(/e/i.test(s)){const n=Number(v);return n.toLocaleString('en-US',{useGrouping:false,maximumFractionDigits:18});}return s.includes('.')?s.replace(/0+$/,'').replace(/\.$/,''):s;};
  const compact=v=>v===null||v===undefined||v===''||!Number.isFinite(Number(v))?'—':new Intl.NumberFormat('pt-BR',{notation:'compact',maximumFractionDigits:2}).format(Number(v));
  const pct=v=>v===null||v===undefined||!Number.isFinite(Number(v))?'—':(Number(v)>0?'+':'')+Number(v).toFixed(2)+'%';
  const color=v=>v===null||v===undefined||!Number.isFinite(Number(v))?'':Number(v)>0?'sm-green':Number(v)<0?'sm-red':'';
  const time=v=>v?new Date(v).toLocaleTimeString('pt-BR'):'—';
  const exchangeEnabled=()=>state.exchanges.find(x=>x.id===state.exchange)?.tradeEnabled===true;
  const selectedAccount=()=>state.accounts.find(a=>a.exchange===state.exchange&&String(a.id)===state.account);
  const ctx=()=>({exchange:state.exchange,accountId:state.account,symbol:state.pair?.id||''});
  const same=c=>c.exchange===state.exchange&&c.accountId===state.account&&c.symbol===state.pair?.id;
  function enabled(){return !!(state.pair&&state.account&&selectedAccount()&&exchangeEnabled()&&state.balances&&state.quote&&state.pair[state.type==='MARKET'?'market':'limit']&&!state.submitting&&!state.previewBusy);}
  function updateButton(){$('smPreview').disabled=!enabled();renderAllocation();updateChartActions();}
  async function api(path,method='GET',body){
    return requestPanel(endpoints+path,{method,...(body!==undefined?{body:JSON.stringify(body)}:{})});
  }
  async function requestPanel(path,options={}){
    const method=options.method||'GET';
    const token=localStorage.getItem('token');if(!token)throw new Error('Entre novamente para acessar o mercado.');
    const opts={method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},cache:'no-store',signal:AbortSignal.timeout((path.startsWith(endpoints+'/radar?')||path.startsWith(endpoints+'/low-windows?')||path.startsWith(endpoints+'/low-signals?'))?65000:method==='GET'?20000:90000)};
    if(options.body!==undefined)opts.body=options.body;
    if(options.signal)opts.signal=options.signal;
    let r,d;try{r=await fetch(path,opts);d=await r.json();}catch(_){throw new Error(method==='GET'||path===endpoints+'/analysis'?'Conexão indisponível.':'Comunicação não confirmada. Consulte Minhas compras antes de tentar novamente.');}
    if(r.status===401){localStorage.removeItem('token');location.replace('/login.html');throw new Error('Sessão expirada.');}
    if(r.status===403&&d.code==='PLAN_REQUIRED'){location.replace('/planos.html');throw new Error('Plano ativo necessário.');}
    if(!r.ok||!d.success){const e=new Error(d.message||'Consulta indisponível.');e.code=d.code;throw e;}return d;
  }
  function invalidatePreview(){state.formEpoch++;if(!state.submitting){state.preview=null;$('smConsent').checked=false;$('smConfirm').disabled=true;if($('smConfirmDialog').open)$('smConfirmDialog').close();}}
  function cleanForm(){state.allocationPercent=null;invalidatePreview();['smBudget','smPrice','smQuantity'].forEach(id=>$(id).value='');notice('smBuyStatus');updateEstimate();}
  function updateAccountOptions(){
    const list=state.accounts.filter(a=>a.exchange===state.exchange);const previous=state.account;
    const select=$('smAccount');select.replaceChildren();
    const placeholder=el('option','',list.length?'Selecione uma conta':'Nenhuma API ativa');placeholder.value='';select.append(placeholder);
    for(const a of list){const o=el('option','',a.name);o.value=String(a.id);select.append(o);}
    let preferred='';if(state.exchange==='binance')preferred=localStorage.getItem('selected_binance_account')||'';
    state.account=list.some(a=>String(a.id)===previous)?previous:list.some(a=>String(a.id)===preferred)?preferred:list.length===1?String(list[0].id):'';
    select.value=state.account;syncOpportunityAccount();renderNearLows();void loadOpportunities();
    $('smConnectBinance').hidden=state.exchange!=='binance';$('smConnectExternal').hidden=state.exchange==='binance';
    const a=selectedAccount();show('smTradeAccount',a?labels[state.exchange]+' · '+a.name:'Selecione uma conta cadastrada.');
    notice('smAccountNotice',!list.length?'Você pode consultar o mercado sem uma API. Cadastre uma conta desta corretora para comprar.':!exchangeEnabled()?'Compras reais nesta corretora aguardam liberação do administrador. A consulta de mercado continua disponível.':'');
    if(previous!==state.account){state.pendingChartBuy=null;cleanForm();bindChartOrders();void loadChartFills();void loadChartOpenBuys();renderPosition();}updateApiHelp();
    updateButton();
  }
  async function loadAccounts(){
    const epoch=++state.accountsEpoch;
    try{const d=await api('/accounts');if(epoch!==state.accountsEpoch)return;state.accounts=d.accounts||[];state.exchanges=d.exchanges||[];updateAccountOptions();if(d.externalAvailable===false&&state.exchange!=='binance')notice('smAccountNotice','Não foi possível consultar as APIs adicionais. Atualize as contas.',true);await Promise.all([loadBalances(),loadHistory(),loadChartFills(true),loadChartOpenBuys(true)]);}
    catch(e){if(epoch!==state.accountsEpoch)return;state.accounts=[];state.exchanges=[];state.balances=null;updateAccountOptions();notice('smAccountNotice',e.message,true);updateButton();}
  }
  function saveFav(){try{localStorage.setItem('cp_spot_favorites',JSON.stringify([...favs].slice(0,2000)));}catch(_){}}
  function toggleFav(m){const k=favKey(m);if(favs.has(k))favs.delete(k);else favs.add(k);saveFav();renderPairs();renderFavorite();}
  function renderFavorite(){const b=$('smFavorite');b.disabled=!state.pair;const on=!!state.pair&&favs.has(favKey(state.pair));b.textContent=on?'★':'☆';b.setAttribute('aria-pressed',String(on));b.setAttribute('aria-label',on?'Retirar dos favoritos':'Adicionar aos favoritos');}
  function renderTape(){
    const ex=state.exchange,quote=$('smQuote').value||'USDT',m=state.pairs.filter(p=>p.quote===quote&&p.ticker);
    const key=ex+':'+quote;
    if(state.tapeKey!==key||!state.tapeIds?.length||state.tapeIds.some(id=>!m.some(p=>p.id===id))){
      state.tapeKey=key;state.tapeIds=m.sort((a,b)=>Number(b.ticker.volume||0)-Number(a.ticker.volume||0)).slice(0,25).map(p=>p.id);
    }
    const map=new Map(m.map(p=>[p.id,p]));const ids=state.tapeIds||[];show('smTapeSource',labels[ex]+' Spot');show('smTapeTime',ids.length?'Consulta '+time(Date.now()):'Sem cotação');$('smTapeDot').classList.toggle('sm-tape-connected',ids.length>0);
    for(const dest of [$('smTapeGroup'),$('smTapeRepeat')]){
      if(dest.dataset.key!==key+ids.join('|')){
        dest.dataset.key=key+ids.join('|');dest.replaceChildren();
        for(const id of ids){const p=map.get(id);if(!p)continue;const item=el('div','sm-tape-item');item.dataset.symbol=id;item.append(el('b','',p.base+'/'+p.quote),el('span','sm-tape-price'),el('span','sm-tape-change'));dest.append(item);}
      }
      for(const item of dest.children){const p=map.get(item.dataset.symbol);if(!p)continue;const price=item.querySelector('.sm-tape-price'),change=item.querySelector('.sm-tape-change');price.textContent=fmt(p.ticker.last)+' '+p.quote;price.append(el('small','sm-brl',brl(p.ticker.last,p.quote)));change.textContent=pct(p.ticker.change);change.className='sm-tape-change '+color(p.ticker.change);}
    }
    $('smTapeTrack').classList.toggle('sm-tape-moving',ids.length>3);
  }
  function clearTape(){state.tapeKey='';state.tapeIds=[];for(const id of ['smTapeGroup','smTapeRepeat']){$(id).replaceChildren();$(id).dataset.key='';}show('smTapeSource',labels[state.exchange]+' Spot');show('smTapeTime','Consultando cotações');$('smTapeDot').classList.remove('sm-tape-connected');}
  function updateQuotes(){const s=$('smQuote'),previous=s.value;s.replaceChildren();const first=el('option','','Todas as cotações');first.value='';s.append(first);for(const q of [...new Set(state.pairs.map(p=>p.quote))].sort()){const o=el('option','',q);o.value=q;s.append(o);}s.value=[...s.options].some(o=>o.value===previous)?previous:([...s.options].some(o=>o.value==='USDT')?'USDT':'');}
  function tradeReady(side,type='LIMIT'){
    if(!state.freshChart||!state.chartData.length||!state.quote||Date.now()-state.lastSnapshot>20000||!state.pair||!selectedAccount()||!exchangeEnabled()||state.submitting||state.previewBusy||$('smConfirmDialog').open)return false;
    if(side==='BUY')return type==='LIMIT'&&state.pair.limit===true;
    return state.exchange==='binance'&&(type==='STOP_MARKET'?state.pair.stopMarket===true:state.pair.limit===true);
  }
  function simulationReady(){
    return !!(state.freshChart&&state.chartData.length&&state.pair&&Number(state.quote?.last)>0&&Date.now()-state.lastSnapshot<=20000&&!state.submitting&&!state.previewBusy&&!$('smConfirmDialog').open);
  }
  function updateChartActions(){
    $('smQuickBuy').disabled=!tradeReady('BUY');$('smQuickSell').disabled=!tradeReady('SELL');
    $('smSimBuy').disabled=$('smSimSell').disabled=!simulationReady();
    const message=!selectedAccount()?'Selecione uma API de negociação acima para criar ordens.':!exchangeEnabled()?'Negociação real ainda não liberada para esta corretora.':state.exchange!=='binance'?'Compras disponíveis nesta corretora. Venda pelo gráfico está habilitada na Binance.':'Compra e venda limite: escolha um preço no gráfico ou use os botões.';
    if(!state.pendingChartBuy)show('smChartTradeNotice',message);
  }
  function detachChartOrders(){state.chartOrderKey='';window.cpChartOrders?.detach();}
  function bindChartOrders(){
    if(!window.cpChartOrders||!state.chart||!state.candles||!state.pair||!state.chartData.length){detachChartOrders();return;}
    const c=ctx(),epoch=state.selectionEpoch,key=[c.exchange,c.accountId,c.symbol,epoch].join(':');
    if(key===state.chartOrderKey)return;
    const p=state.pair,tick=Number(p.tick),precision=Math.max(0,Math.min(18,fmt(tick).split('.')[1]?.length||0));
    if(!(tick>0))return;
    state.chartOrderKey=key;
    window.cpChartOrders.attach({chart:state.chart,series:state.candles,accountId:c.accountId,symbol:c.symbol,base:p.base,quote:p.quote,exchange:c.exchange,exchangeName:labels[c.exchange],priceFormat:{precision,minMove:tick},quantityStep:p.step,
      isCurrent:()=>same(c)&&epoch===state.selectionEpoch&&state.chartKey!==''&&state.chartData.length>0,
      canTrade:(side,type)=>same(c)&&tradeReady(side,type),
      allowAlert:c.exchange==='binance'&&p.quote==='USDT',
      addOpportunityTarget:c.exchange==='binance'&&p.quote==='USDT'&&c.accountId?price=>{if(same(c))addOpportunityTarget(p,price);}:undefined,
      currentPrice:()=>Date.now()-state.lastSnapshot<=20000?state.quote?.last:null,
      fx:()=>p.quote==='BRL'?1:Date.now()-state.rateAt<60000?state.rates[p.quote]?.rate:null,
      request:requestPanel,refresh:async()=>{await Promise.all([loadHistory(),loadBalances(),loadSnapshot(),loadChartFills(true),loadChartOpenBuys(true)]);}
    });
  }
  function quickOrder(side){
    bindChartOrders();
    if(!tradeReady(side)||!window.cpChartOrders?.openAt(side,state.quote?.last)){
      show('smChartTradeNotice','Não foi possível abrir a ordem. Confira a API, a cotação e se há outra ordem em revisão.');return false;
    }
    return true;
  }
  function quickSimulation(side){
    bindChartOrders();
    if(!simulationReady()||!window.cpChartOrders?.openSimulation?.(side,state.quote?.last)){
      show('smChartTradeNotice','Aguarde a atualização da cotação ou feche a ordem em revisão.');return false;
    }
    return true;
  }
  function radarSignals(){return (state.radar?.rows||[]).filter(r=>r.favorable===true&&r.expiresAt>Date.now());}
  function radarPair(r,buy){
    const p=state.pairs.find(p=>p.id===r.symbol);
    if(!p||r.expiresAt<=Date.now()){show('smRadarStatus','Sinal expirado ou par indisponível. Atualize o radar.');return;}
    $('smQuote').value='USDT';$('smOnlyFav').checked=false;$('smOnlyRadar').checked=false;$('smSearch').value='';state.page=0;
    if(state.interval!=='15m')setIntervalValue('15m');
    closeDiscoveryForTrade();state.pendingChartBuy=null;selectPair(p);renderPairs();renderTape();
    if(buy){
      if(!selectedAccount()||!exchangeEnabled()){$('smAccount').scrollIntoView({block:'center',behavior:'smooth'});$('smAccount').focus();notice('smAccountNotice','Selecione uma API ativa e liberada para negociar. Nenhuma ordem foi enviada.',true);return;}
      if(tradeReady('BUY')){quickOrder('BUY');return;}
      state.pendingChartBuy={...ctx(),epoch:state.selectionEpoch,expiresAt:r.expiresAt};show('smChartTradeNotice','Consultando a cotação para abrir a compra limite…');void loadSnapshot();
    }
    $('smChart').scrollIntoView({block:'center',behavior:'smooth'});
  }
  function renderRadar(){
    const dst=$('smRadarRows');dst.replaceChildren();
    const d=state.radar,rows=radarSignals(),pages=Math.max(1,Math.ceil(rows.length/RADAR_PAGE));
    state.radarPage=Math.min(Math.max(0,state.radarPage),pages-1);show('smRadarCount',d?rows.length:'—');$('smRadarPages').hidden=pages<=1;$('smRadarPrev').disabled=state.radarPage===0;$('smRadarNext').disabled=state.radarPage===pages-1;show('smRadarPage',(state.radarPage+1)+' / '+pages);
    if(!d){if(!state.radarBusy)show('smRadarStatus','Radar indisponível. Atualize para consultar.');return;}
    show('smRadarStatus',d.analyzed+' de '+d.checked+' pares analisados · '+time(d.updatedAt)+(d.analyzed<d.checked?' · dados parciais':'')+' · '+rows.length+' sinais favoráveis');
    for(const r of rows.slice(state.radarPage*RADAR_PAGE,(state.radarPage+1)*RADAR_PAGE)){
      const p=state.pairs.find(p=>p.id===r.symbol),item=el('div','sm-radar-item'),head=el('div','sm-radar-item-head');
      head.append(el('b','',r.base+'/'+r.quote),el('span','sm-radar-tag','Tendência altista'));
      const stats=el('div','');stats.append(el('b','','RSI '+r.rsi.toFixed(1)),el('small','sm-brl','MA7 > MA25 > MA99'),el('small','sm-brl','Último candle fechado: '+fmt(r.last)+' USDT'),brlNode(r.last,'USDT'));
      const actions=el('div','sm-radar-actions'),view=el('button','sm-btn','Gráfico'),buy=el('button','sm-quick-buy','Comprar');
      view.type=buy.type='button';view.disabled=buy.disabled=!p;view.addEventListener('click',()=>radarPair(r,false));buy.addEventListener('click',()=>radarPair(r,true));actions.append(view,buy);item.append(head,stats,actions);dst.append(item);
    }
    if(!rows.length)dst.append(el('p','sm-empty',d.analyzed?'Nenhum par passou nos filtros técnicos atuais.':'Dados de candles insuficientes para identificar sinais.'));
  }
  // Long minima use their own public windows, never the visible chart bars.
  function lowLevel(p,ticker,h){
    if(!p||!ticker)return null;
    const record=h===24?{low:ticker.low,source:'ticker'}:state.lowWindows.get(p.id)?.levels?.[h];
    if(!record||h!==24&&(!(record.updatedAt>0)||Date.now()-record.updatedAt>LOW_VALID_MS||record.updatedAt>Date.now()+60000))return null;
    const last=Number(ticker.last),raw=record.low,low=Number(raw);
    if(!Number.isFinite(last)||!Number.isFinite(low)||low<=0||last<low)return null;
    return {price:low,raw:String(raw),distance:(last-low)/low*100,relative:(low/last-1)*100,source:record.source,updatedAt:record.updatedAt};
  }
  // History verifies ticker lows and compares previous independent periods;
  // it does not substitute a chart candle or change any actual trading target.
  const historyDate=ms=>new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(ms);
  function historicalData(){
    const h=state.lowHistory;
    return h?.data&&h.epoch===state.selectionEpoch&&h.exchange===state.exchange&&h.symbol===state.pair?.id&&Date.now()-h.checkedAt<LOW_VALID_MS?h.data:null;
  }
  function lowEvidence(level,hours,history){
    if(!level||!history)return null;
    const end=level.updatedAt||Date.now(),start=end-hours*3600000;
    return (history.observations||[]).filter(b=>b.at>=start&&b.at+3600000<=end&&Number(b.low)===level.price).sort((a,b)=>b.at-a.at)[0]||null;
  }
  async function loadLowHistory(){
    const p=state.pair,exchange=state.exchange,epoch=state.selectionEpoch;
    if(!p)return;
    const previous=state.lowHistory;
    if(previous?.epoch===epoch&&(previous.pending||Date.now()-previous.checkedAt<LOW_REFRESH_MS))return;
    const request={epoch,exchange,symbol:p.id,pending:true,checkedAt:Date.now(),data:historicalData()};
    state.lowHistory=request;
    try{
      const d=await api('/low-history?'+qs({exchange,symbol:p.id}));
      if(state.lowHistory!==request||epoch!==state.selectionEpoch||exchange!==state.exchange||p.id!==state.pair?.id)return;
      if(d.exchange===exchange&&d.symbol===p.id&&d.interval==='1h')request.data=d;
    }catch(_){request.data=null;}
    finally{if(state.lowHistory===request){request.pending=false;request.checkedAt=Date.now();renderLow24h();}}
  }
  function renderHistoricalRanges(history){
    const n=$('smLowHistoryRanges'),status=$('smLowHistoryStatus');
    n.textContent='';
    if(!history){status.textContent=state.lowHistory?.pending?'Consultando histórico de velas de 1h…':'Histórico indisponível / aguardando consulta.';return;}
    status.textContent='Velas de 1h fechadas até '+historyDate(history.asOf)+' (Brasília). Cada faixa usa apenas suas próprias velas.';
    for(const r of history.periods||[]){
      const label=r.fromHours===0?'Últimas 24h fechadas':r.fromHours+'h – '+(r.toHours===168?'7 dias':r.toHours+'h')+' atrás';
      const row=el('div','sm-low-level'),body=el('div');
      body.append(el('b','',label),el('div','sm-muted',r.complete?fmt(r.low)+' '+state.pair.quote+' · '+brl(r.low,state.pair.quote):'Histórico incompleto ('+r.count+'/'+(r.toHours-r.fromHours)+' velas)'));
      if(r.complete)body.append(el('small','sm-muted','Fundo na vela de '+historyDate(r.lowAt)+' · Brasília'));
      row.append(body);n.append(row);
    }
  }
  function lowDistance(p){return p.quote==='USDT'?lowLevel(p,p.ticker,24)?.distance??null:null;}
  async function loadLowWindows(force=false){
    const epoch=state.catalogEpoch,ex=state.exchange;
    if(state.lowWindowRequest)return;
    const ids=[...new Set([...topNearLowPairs(state.pairs).map(p=>p.id),...(state.pair?[state.pair.id]:[])])];
    const missing=ids.filter(id=>force||Date.now()-(state.lowWindows.get(id)?.checkedAt||0)>=LOW_REFRESH_MS);
    if(!missing.length)return;
    const request={epoch,ex};state.lowWindowRequest=request;
    try{
      const d=await api('/low-windows?'+qs({exchange:ex,symbols:missing.join(',')}));
      if(state.lowWindowRequest!==request||epoch!==state.catalogEpoch||ex!==state.exchange)return;
      const byId=new Map((d.rows||[]).map(row=>[row.symbol,row.levels]));
      for(const id of missing){const levels=byId.get(id)||{};state.lowWindows.set(id,{levels,checkedAt:Date.now()-(Object.keys(levels).length<3?LOW_REFRESH_MS-30000:0)});}
    }catch(_){
      if(state.lowWindowRequest!==request||epoch!==state.catalogEpoch)return;
      for(const id of missing)state.lowWindows.set(id,{levels:{},checkedAt:Date.now()-LOW_REFRESH_MS+30000});
    }finally{
      if(state.lowWindowRequest===request){state.lowWindowRequest=null;renderNearLows();renderLow24h();renderOpportunityPicker();void loadNearLowSignals();}
    }
  }
  function topNearLowPairs(pairs){
    if(!['ok','partial','stale'].includes(state.assetStatus))return [];
    const candidates=pairs.filter(p=>{
      const symbol=String(p.base||'').toUpperCase(),asset=meta(p),cap=asset.marketCap,rank=asset.rank;
      // Strict global positions 1–30. An unavailable/excluded asset leaves a gap;
      // never backfill with a lower-ranked coin or infer rank from exchange volume.
      if(p.quote!=='USDT'||!symbol||!Number.isSafeInteger(rank)||rank<1||rank>NEAR_LOW_TOP||!Number.isFinite(cap)||cap<=0||LOW_EXCLUDED.has(symbol))return false;
      // Additional defense against newly listed fiat-pegged tokens and wrappers.
      if(/^(?:[A-Z0-9]{0,6}(?:USD|EUR)[A-Z0-9]{0,6})$/.test(symbol)||/\b(?:stablecoin|wrapped|bridged|tokenized (?:gold|dollar|euro))\b/i.test(asset.name||''))return false;
      return true;
    }).sort((a,b)=>meta(a).rank-meta(b).rank||meta(b).marketCap-meta(a).marketCap||a.id.localeCompare(b.id));
    const seen=new Set(),ranks=new Set(),top=[];
    for(const p of candidates){const symbol=String(p.base).toUpperCase(),rank=meta(p).rank;if(seen.has(symbol)||ranks.has(rank))continue;seen.add(symbol);ranks.add(rank);top.push(p);}
    return top;
  }
  function nearLowRows(pairs){
    const windows=LOW_WINDOWS.filter(w=>state.lowPeriod==='all'||String(w.h)===state.lowPeriod);
    return topNearLowPairs(pairs).map(p=>{
      const levels=windows.map(w=>({...w,level:lowLevel(p,p.ticker,w.h)})).filter(w=>w.level&&w.level.distance<=1+1e-12).sort((a,b)=>a.level.distance-b.level.distance||a.h-b.h);
      return {p,distance:levels[0]?.level.distance??null,levels};
    }).filter(r=>r.distance!==null)
      .sort((a,b)=>a.distance-b.distance||(Number(b.p.ticker.volume)||0)-(Number(a.p.ticker.volume)||0)||a.p.id.localeCompare(b.p.id));
  }
  async function loadNearLowSignals(){
    if(state.lowSignalsRequest||!state.lowCatalogAt||state.lowCatalogError)return;
    const ex=state.exchange,epoch=state.catalogEpoch;
    const ids=nearLowRows(state.pairs).map(r=>r.p.id).filter(id=>{
      const old=state.lowSignals.get(id);return !old||Date.now()-old.checkedAt>=LOW_REFRESH_MS||old.metric&&old.metric.expiresAt<=Date.now();
    });
    if(!ids.length)return;
    const req={ex,epoch};state.lowSignalsRequest=req;
    try{
      const d=await api('/low-signals?'+qs({exchange:ex,symbols:ids.join(',')}));
      if(state.lowSignalsRequest!==req||ex!==state.exchange||epoch!==state.catalogEpoch)return;
      const metrics=new Map((d.rows||[]).map(m=>[m.symbol,m]));
      for(const id of ids)state.lowSignals.set(id,{metric:metrics.get(id)||null,checkedAt:Date.now()});
    }catch(_){if(state.lowSignalsRequest===req)for(const id of ids)state.lowSignals.set(id,{metric:null,checkedAt:Date.now()-LOW_REFRESH_MS+30000});}
    finally{if(state.lowSignalsRequest===req){state.lowSignalsRequest=null;renderNearLows();}}
  }
  function openNearLow(symbol,epoch,buy){
    if(epoch!==state.catalogEpoch||state.lowCatalogError||!state.lowCatalogAt)return;
    const row=nearLowRows(state.pairs).find(r=>r.p.id===symbol);
    if(!row){renderNearLows();show('smNearLowStatus','O par não está mais entre os elegíveis do Top 30 mundial ou saiu da faixa de 1%.');return;}
    $('smQuote').value='USDT';$('smOnlyFav').checked=false;$('smOnlyRadar').checked=false;$('smSearch').value='';state.page=0;
    closeDiscoveryForTrade();state.pendingChartBuy=null;selectPair(row.p);renderPairs();renderTape();
    $(buy?'smTradePanel':'smChart').scrollIntoView({block:'start',behavior:'smooth'});
  }
  function renderNearLows(){
    const dst=$('smNearLowRows');dst.replaceChildren();
    const top=topNearLowPairs(state.pairs),windows=LOW_WINDOWS.filter(w=>state.lowPeriod==='all'||String(w.h)===state.lowPeriod),available=top.filter(p=>windows.some(w=>lowLevel(p,p.ticker,w.h))).length;
    const rankingReady=['ok','partial','stale'].includes(state.assetStatus);
    const catalogReady=rankingReady&&state.lowCatalogAt>0&&!state.lowCatalogError;
    const ready=catalogReady&&top.length>0&&available>0;
    const rows=ready?nearLowRows(state.pairs):[],pages=Math.max(1,Math.ceil(rows.length/NEAR_LOW_PAGE));
    state.lowPage=Math.min(Math.max(0,state.lowPage),pages-1);
    $('smNearLowPages').hidden=pages<=1;$('smNearLowPrev').disabled=state.lowPage===0;$('smNearLowNext').disabled=state.lowPage===pages-1;
    show('smNearLowPage',(state.lowPage+1)+' / '+pages);show('smNearLowCount',ready||catalogReady&&!top.length?rows.length:'—');
    const rankingStamp=' · CoinGecko: '+(state.assetUpdatedAt?new Date(state.assetUpdatedAt).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'horário indisponível')+(state.assetStatus==='stale'?' (ranking anterior)':state.assetStatus==='partial'?' (dados parciais)':'');
    if(!ready){
      const message=state.assetStatus==='loading'?'Consultando o Top 30 mundial...':!rankingReady?'Ranking de capitalização global indisponível.':!catalogReady?'Cotações USDT indisponíveis ou aguardando consulta.':!top.length?'0/30 elegíveis no ranking global'+rankingStamp:top.length+'/30 elegíveis no ranking global · Mínimas indisponíveis ou aguardando consulta'+rankingStamp;
      show('smNearLowStatus',message);
      if(catalogReady&&!top.length)dst.append(el('p','sm-empty','Nenhum ativo das posições 1–30 tem par USDT e capitalização verificada após os filtros. Não usamos moedas abaixo da 30ª posição.'));
      return;
    }
    show('smNearLowStatus',rows.length+' próximas das mínimas · '+top.length+'/30 elegíveis no ranking global · '+available+' com mínima válida · Cobertura '+windows.map(w=>w.label+': '+top.filter(p=>lowLevel(p,p.ticker,w.h)).length+'/'+top.length).join(' · ')+' · Cotações '+time(state.lowCatalogAt)+rankingStamp);
    const epoch=state.catalogEpoch;
    for(const {p,distance,levels} of rows.slice(state.lowPage*NEAR_LOW_PAGE,(state.lowPage+1)*NEAR_LOW_PAGE)){
      const item=el('div','sm-radar-item'),head=el('div','sm-radar-item-head');
      const label=distance===0?'Na mínima':distance<0.01?'< 0,01% acima':'+'+Math.min(distance,1).toFixed(2).replace('.',',')+'% acima';
      const rank=meta(p).rank;const title=el('b','','#'+rank+' · '+p.base+'/USDT');title.title='Posição '+rank+' no ranking global de capitalização (CoinGecko)';
      head.append(title,el('span','sm-near-low-tag',label));
      const stats=el('div','sm-near-low-stats');
      const capital=el('div','sm-low-cap');capital.append(el('small','sm-muted','Cap. US$ '+compact(meta(p).marketCap)),el('small','sm-muted','Vol. 24h: '+compact(p.ticker.volume)+' USDT'));stats.append(capital);
      const current=el('div','sm-low-price-row sm-low-current');current.append(el('small','sm-muted','Atual'),el('b','',fmt(p.ticker.last)+' USDT'),brlNode(p.ticker.last,'USDT'));stats.append(current);
      // Each window retains its own price and label, even for equal minima.
      for(const w of [...levels].sort((a,b)=>a.h-b.h)){
        const cell=el('div','sm-low-price-row'),level=w.level;
        cell.append(el('small','sm-muted','Mínima '+w.label+(level.source==='hourly'?' (aprox.)':'')+' · '+(level.distance===0?'na mínima':pct(level.distance)+' acima')),el('b','',fmt(level.raw)+' USDT'),brlNode(level.raw,'USDT'));
        if(state.exchange==='binance'&&state.account){
          const target=el('button','sm-btn sm-opp-radar-target','+ Alvo '+w.label);
          target.type='button';target.setAttribute('aria-label','Selecionar '+p.base+'/USDT na mínima '+w.label+' de '+fmt(level.raw)+' USDT');
          target.onclick=()=>selectRadarOpportunity(p.id,w.h,level.raw,epoch);cell.append(target);
        }
        stats.append(cell);
      }
      const dedicated=state.lowSignals.get(p.id)?.metric;const signal=dedicated?.expiresAt>Date.now()?dedicated:(state.radar?.metrics||state.radar?.rows||[]).find(r=>r.symbol===p.id&&r.expiresAt>Date.now());
      stats.append(el('small',signal?.reaction||signal?.favorable?'sm-green sm-low-indicator':'sm-muted sm-low-indicator',signal?'RSI 15m: '+Number(signal.rsi).toFixed(1)+' · '+signal.trend+(signal.reaction?' · Reação de alta':signal.favorable?' · Sinal altista':' · Sem reação de alta confirmada'):'RSI 15m: não analisado'));
      const actions=el('div','sm-radar-actions'),view=el('button','sm-btn','Gráfico'),buy=el('button','sm-quick-buy','Abrir compra');
      view.type=buy.type='button';view.addEventListener('click',()=>openNearLow(p.id,epoch,false));buy.addEventListener('click',()=>openNearLow(p.id,epoch,true));
      actions.append(view,buy);item.append(head,stats,actions);dst.append(item);
    }
    if(!rows.length)dst.append(el('p','sm-empty','Nenhum par elegível do Top 30 mundial está até 1% acima das mínimas selecionadas.'));
  }
  async function loadRadar(){
    const epoch=state.catalogEpoch,ex=state.exchange;
    if(state.radarBusy===epoch)return;
    state.radarBusy=epoch;$('smRadarRefresh').disabled=true;show('smRadarStatus','Analisando candles fechados dos pares mais líquidos…');
    try{const d=await api('/radar?'+qs({exchange:ex}));if(epoch!==state.catalogEpoch||ex!==state.exchange)return;state.radar=d;renderRadar();renderPairs();renderNearLows();}
    catch(e){if(epoch===state.catalogEpoch){state.radar=null;renderRadar();renderPairs();show('smRadarStatus',e.message);}}
    finally{if(state.radarBusy===epoch){state.radarBusy=null;$('smRadarRefresh').disabled=false;}}
  }
  function setView(value){
    if(!['full','wide','focus'].includes(value))value='full';
    root.dataset.view=value;$('smView').value=value;
    try{localStorage.setItem('cp_spot_view',value);}catch(_){}
  }
  function renderPairs(){
    const search=normalizeSearch($('smSearch').value),quote=$('smQuote').value,sort=$('smSort').value,only=$('smOnlyFav').checked,onlyRadar=$('smOnlyRadar').checked,signals=new Set(radarSignals().map(r=>r.symbol));
    let pairs=state.pairs.filter(p=>(!quote||p.quote===quote)&&(!only||favs.has(favKey(p)))&&(!onlyRadar||signals.has(p.id))&&(!search||(p.base+p.quote).toUpperCase().includes(search)||normalizeSearch(p.id).includes(search)||normalizeSearch(meta(p).name).includes(search)));
    pairs=sortPairs(pairs,sort);
    const pages=Math.max(1,Math.ceil(pairs.length/PAGE));state.page=Math.min(state.page,pages-1);
    const dest=$('smPairs'),scroll=dest.scrollTop,frag=document.createDocumentFragment();
    for(const p of pairs.slice(state.page*PAGE,(state.page+1)*PAGE)){
      const row=el('div','sm-pair-row'+(state.pair?.id===p.id?' selected':''));
      const b=el('button','sm-pair-select');b.type='button';b.setAttribute('aria-pressed',String(state.pair?.id===p.id));
      const pair=el('div');pair.append(el('strong','',p.base+'/'+p.quote),el('span','sm-muted',meta(p).name||p.quote),el('span','sm-muted',meta(p).marketCap?'Cap. US$ '+compact(meta(p).marketCap):''));
      if(meta(p).marketCap)pair.append(brlNode(meta(p).marketCap,'USD'));
      if(signals.has(p.id))pair.append(el('small','sm-signal-pill','Sinal altista · 15m'));
      const prices=el('div','sm-pair-price');prices.append(el('b','',fmt(p.ticker?.last)),el('small','sm-brl',brl(p.ticker?.last,p.quote)),el('small',color(p.ticker?.change),pct(p.ticker?.change)));b.append(pair,prices);b.addEventListener('click',()=>selectPair(p));
      const star=el('button','sm-star',favs.has(favKey(p))?'★':'☆');star.type='button';star.setAttribute('aria-pressed',String(favs.has(favKey(p))));star.setAttribute('aria-label','Favorito '+p.base+'/'+p.quote);star.addEventListener('click',()=>toggleFav(p));row.append(b,star);frag.append(row);
    }
    if(!pairs.length)frag.append(el('p','sm-empty',state.pairs.length?'Nenhum par encontrado.':'Catálogo ainda indisponível.'));
    dest.replaceChildren(frag);dest.scrollTop=scroll;
    show('smCount',pairs.length+' / '+state.pairs.length);show('smPage',(state.page+1)+' / '+pages);$('smPrev').disabled=state.page<=0;$('smNext').disabled=state.page>=pages-1;
  }
  async function loadCatalog(initial=false){
    if(state.catalogBusy)return;state.catalogBusy=true;$('smNearLowRefresh').disabled=true;
    const epoch=state.catalogEpoch,ex=state.exchange;
    if(initial){$('smPairs').replaceChildren(el('p','sm-empty','Consultando pares de '+labels[ex]+'...'));}
    try{const d=await api('/pairs?'+qs({exchange:ex}));if(epoch!==state.catalogEpoch||ex!==state.exchange)return;state.pairs=d.pairs||[];state.lowCatalogAt=Date.now();state.lowCatalogError=false;renderNearLows();void loadLowWindows();void loadNearLowSignals();updateQuotes();renderTape();renderMovers();renderRadar();if(initial){void loadAssets();void loadRates();}
      const current=state.pair&&state.pairs.find(p=>p.id===state.pair.id);
      if(current){state.pair=current;renderPairs();renderRules();renderOpportunityPicker();}
      else if(state.pairs.length){const requested=initial&&ex==='binance'?new URLSearchParams(location.search).get('symbol'):null;const first=state.pairs.find(p=>p.id===requested&&p.quote==='USDT')||state.pairs.find(p=>p.base==='BTC'&&p.quote==='USDT')||state.pairs[0];selectPair(first);}
      else{renderPairs();clearPair('Nenhum par Spot disponível.');}
    }catch(e){if(epoch!==state.catalogEpoch)return;state.lowCatalogError=true;renderNearLows();if(!state.pairs.length)$('smPairs').replaceChildren(el('p','sm-empty',e.message));show('smTapeTime','Última consulta indisponível');$('smTapeDot').classList.remove('sm-tape-connected');notice('smAccountNotice',e.message,true);}
    finally{if(epoch===state.catalogEpoch){state.catalogBusy=false;$('smNearLowRefresh').disabled=false;refreshOpportunityQuotes();}}
  }
  function clearMarketVisual(message){
    state.quote=null;state.lastSnapshot=0;state.lastBook=null;state.lastTrades=null;state.lowHistory=null;$('smLowCoincidence').hidden=true;renderHistoricalRanges(null);
    ['smLast','smChange','smHigh','smLow','smVolume','smSpreadPrice','smSpread'].forEach(id=>show(id,'—'));
    $('smChange').className='sm-change';$('smConnection').dataset.live='false';show('smConnection','Aguardando cotação');
    $('smAsks').replaceChildren(el('p','sm-empty','Aguardando ofertas'));$('smBids').replaceChildren(el('p','sm-empty','Aguardando ofertas'));$('smTrades').replaceChildren(el('p','sm-empty','Aguardando negociações'));show('smBookStatus','—');show('smTradesStatus','—');
    clearChart(message);updateButton();
  }
  function clearChart(message){state.freshChart=false;state.pendingChartBuy=null;detachChartOrders();clearAnalysis();clearOpenBuyLines();clearOpportunityLines();clearLow24hLine();clearPositionLine();for(const w of LOW_WINDOWS){show('smLow'+w.h+'hStatus',w.label+' · Aguardando cotação.');$('smLow'+w.h+'Target').disabled=true;}state.maSeries.forEach(s=>s.setData([]));['smMa7','smMa25','smMa99'].forEach((id,i)=>show(id,'MA'+[7,25,99][i]+' —'));show('smOhlcBrl','—');state.chartKey='';state.chartData=[];state.lastCandle=null;$('smAnalyze').disabled=true;if(state.candles){state.candles.setMarkers?.([]);state.candles.setData([]);state.volume.setData([]);}state.fillRenderKey="";state.fillHoverTime=null;void loadChartFills();renderChartFills();void loadChartOpenBuys();renderOpenBuys();show('smOhlc','Abertura — · Máxima — · Mínima — · Fechamento —');$('smChartEmpty').hidden=false;show('smChartEmpty',message||'Consultando candles reais...');show('smChartStatus','Aguardando candles');renderPosition();}
  function clearPair(message){state.pair=null;state.selectionEpoch++;state.snapshotBusy=false;state.balances=null;show('smPairTitle','Selecione um par');show('smCurrentQuote','');show('smBuyAsset','Spot');root.querySelectorAll('[data-quote],[data-base]').forEach(n=>n.textContent='');cleanForm();clearMarketVisual(message);renderFavorite();renderBalance();renderRules();renderOpportunityPicker();}
  function selectPair(p){if(state.pair?.id===p.id)return;state.pair=p;state.selectionEpoch++;state.snapshotBusy=false;state.balances=null;
    clearMarketVisual('Consultando candles de '+p.base+'/'+p.quote+'...');opportunityControls();cleanForm();show('smPairTitle',p.base+' / '+p.quote);show('smCurrentQuote',p.quote);show('smBuyAsset',p.base);root.querySelectorAll('[data-quote]').forEach(n=>n.textContent=p.quote);root.querySelectorAll('[data-base]').forEach(n=>n.textContent=p.base);
    // Keep the chart empty until the selected pair returns its own snapshot.
    renderPairs();renderFavorite();renderRules();renderBalance();renderNews();void loadSnapshot();void loadBalances();void loadLowWindows();void loadLowHistory();
  }
  function renderRules(){const p=state.pair;const buttons=root.querySelectorAll('[data-type]');for(const b of buttons)b.disabled=!p||!p[b.dataset.type==='MARKET'?'market':'limit'];
    if(p&&!p[state.type==='MARKET'?'market':'limit'])setType(p.market?'MARKET':'LIMIT');
    show('smMarketRules',p?['Qtd. em múltiplos de '+fmt(p.step),'Preço em múltiplos de '+fmt(p.tick),(state.type==='MARKET'?p.minMarketCost:p.minCost)?'Mínimo: '+fmt(state.type==='MARKET'?p.minMarketCost:p.minCost)+' '+p.quote:null].filter(Boolean).join(' · ')+' · Limites finais da corretora.':'Os incrementos são definidos pela corretora.');updateButton();}
  function renderBalance(){const p=state.pair,b=state.balances;show('smQuoteBalance',b&&p?fmt(b.quote)+' '+p.quote:'—');show('smBaseBalance',b&&p?fmt(b.base)+' '+p.base:'—');showBrl('smQuoteBalanceBrl',b?.quote,p?.quote);showBrl('smBaseBalanceBrl',b&&state.quote?Number(b.base)*Number(state.quote.last):null,p?.quote);updateButton();updateEstimate();}
  async function loadBalances(){
    void loadPosition(true);
    const c=ctx(),epoch=++state.balanceEpoch;state.balances=null;state.allocationPercent=null;renderBalance();
    if(!c.accountId||!c.symbol)return;
    try{const d=await api('/balances?'+qs(c));if(epoch!==state.balanceEpoch||!same(c))return;state.balances=d.balances;updateApiHelp();notice('smBuyStatus');if(!exchangeEnabled())notice('smBuyStatus','Compras reais ainda não liberadas para esta corretora.');renderBalance();
      if(c.exchange==='binance'&&state.pair?.quote==='USDT'&&!activeGroup()&&opp.funding&&fundingUnits(opp.funding.free)!==fundingUnits(state.balances?.quote))void loadEligibleOrders();}
    catch(e){if(epoch!==state.balanceEpoch||!same(c))return;notice('smBuyStatus',e.message,true);updateApiHelp(e.message);renderBalance();}
  }
  function setType(type){const p=state.pair;if(!['MARKET','LIMIT'].includes(type)||type===state.type)return;if(p&&!p[type==='MARKET'?'market':'limit'])return;
    state.type=type;state.allocationPercent=null;invalidatePreview();$('smMarketFields').hidden=type!=='MARKET';$('smLimitFields').hidden=type!=='LIMIT';root.querySelectorAll('[data-type]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.type===type)));
    if(type==='LIMIT'&&!$('smPrice').value&&state.quote)$('smPrice').value=fmt(state.quote.last);renderRules();updateEstimate();
  }
  const decimalInput=id=>$(id).value.trim().replace(',','.');
  const toNumber=id=>{const v=decimalInput(id);return /^\d+(?:\.\d+)?$/.test(v)?Number(v):NaN;};
  function updateEstimate(){const p=state.pair;let value=null;const market=state.type==='MARKET';show('smEstimateLabel',market?'Quantidade estimada':'Total estimado');
    if(market&&state.quote&&toNumber('smBudget')>0)value=toNumber('smBudget')/Number(state.quote.last);if(!market&&toNumber('smPrice')>0&&toNumber('smQuantity')>0)value=toNumber('smPrice')*toNumber('smQuantity');
    show('smEstimate',p&&value!==null&&Number.isFinite(value)?Number(value).toLocaleString('pt-BR',{maximumFractionDigits:12})+' '+(market?p.base:p.quote):'—');showBrl('smEstimateBrl',market?(toNumber('smBudget')||null):value,p?.quote);showBrl('smBudgetBrl',toNumber('smBudget'),p?.quote);showBrl('smPriceBrl',toNumber('smPrice'),p?.quote);showBrl('smQuantityBrl',toNumber('smPrice')>0?toNumber('smQuantity')*toNumber('smPrice'):null,p?.quote);updateButton();}
  const allocationInput=()=>({type:state.type,pair:state.pair,balance:state.balances?.quote,price:decimalInput('smPrice'),last:state.quote?.last});
  const allocationField=()=>state.type==='MARKET'?'smBudget':'smQuantity';
  function renderAllocation(){
    const helper=globalThis.cpSpotAllocation,range=$('smAllocationRange'),p=state.pair;
    const result=helper?.describe(allocationInput(),decimalInput(allocationField()))||{error:'Barra indisponível. Informe o valor manualmente.'};
    const blocked=!!result.error||state.submitting||state.previewBusy;
    const chosen=state.allocationPercent;
    const percent=result.error?0:chosen??result.percent;
    range.disabled=blocked;range.value=String(Math.min(100,Math.max(0,Math.round(percent))));
    range.style.setProperty('--sm-allocation-fill',range.value+'%');
    range.setAttribute('aria-valuetext',percent.toLocaleString('pt-BR',{maximumFractionDigits:1})+'% do saldo livre');
    show('smAllocationPercent',percent.toLocaleString('pt-BR',{maximumFractionDigits:1})+'%');
    $('smPercentages').querySelectorAll('button').forEach(b=>{b.disabled=blocked;b.setAttribute('aria-pressed',String(!result.error&&Number(b.dataset.pct)===percent));});
    show('smAllocationAmount',result.error?'—':fmt(result.used)+' '+p.quote);
    showBrl('smAllocationBrl',result.error?null:result.used,p?.quote);
    const rounded=chosen!=null&&!result.error&&Math.abs(chosen-result.percent)>0.05;
    const message=result.error||result.warning||(rounded?'Uso efetivo: '+result.percent.toLocaleString('pt-BR',{maximumFractionDigits:1})+'% (ajustado aos limites do par).':'Valor da ordem pelo saldo selecionado.');
    show('smAllocationStatus',message);
    $('smAllocationStatus').classList.toggle('sm-red',!!result.warning);
  }
  function percentBudget(pct){
    if(state.submitting||state.previewBusy)return;
    const result=globalThis.cpSpotAllocation?.select(allocationInput(),Number(pct));
    if(!result||result.error){renderAllocation();return;}
    state.allocationPercent=Number(pct);
    $(allocationField()).value=result.value;
    invalidatePreview();updateEstimate();
  }
  function allocationEdited(id){
    invalidatePreview();
    if(id==='smPrice'&&state.type==='LIMIT'&&state.allocationPercent!=null){
      const result=globalThis.cpSpotAllocation?.select(allocationInput(),state.allocationPercent);
      if(result&&!result.error)$('smQuantity').value=result.value;
      else $('smQuantity').value='';
    }else if(id!=='smPrice'){state.allocationPercent=null;}
    updateEstimate();
  }
  function chartOptions(){const style=getComputedStyle(root);const c=k=>style.getPropertyValue(k).trim();return {layout:{background:{type:'solid',color:c('--sm-surface')},textColor:c('--sm-muted'),fontSize:11},grid:{vertLines:{color:c('--sm-border')+'65'},horzLines:{color:c('--sm-border')+'65'}},rightPriceScale:{borderColor:c('--sm-border')},timeScale:{borderColor:c('--sm-border'),timeVisible:true,secondsVisible:false},localization:{locale:'pt-BR',timeFormatter:t=>new Date(t*1000).toLocaleString('pt-BR')}};}
  function fillContextKey(){const c=ctx();return c.exchange==='binance'&&c.symbol&&selectedAccount()?[c.exchange,c.accountId,c.symbol].join(':'):'';}
  function fillMarkers(fills,candles,interval){return globalThis.cpChartFills.build(fills,candles,interval);}
  function renderFillReadout(time=state.fillHoverTime){
    const node=$('smFillReadout'),text=globalThis.cpChartFills.readout(state.fillResult,time,state.pair?.quote||'',fmt);
    node.textContent=text;node.hidden=!text;
  }
  function renderChartFills(){
    const key=fillContextKey(),enabled=$('smShowFills').checked,valid=key&&state.fillKey===key&&!state.fillError;
    const d=valid?state.fillData:null,candles=state.chartData||[];
    $('smFillRefresh').disabled=!key||!!state.fillRequest;
    const renderKey=[key,state.fillVersion,state.chartKey,enabled,candles.length,candles[0]?.time,candles.at(-1)?.time].join(':');
    if(state.fillRenderKey===renderKey)return;
    state.fillRenderKey=renderKey;
    const result=fillMarkers(enabled&&d?d.fills:[],candles,state.interval);
    state.fillResult=result;state.candles?.setMarkers?.(result.markers);renderFillReadout();
    const dst=$('smFillRows');dst.replaceChildren();$('smFillDetails').hidden=!result.visible.length;
    if(!key){show('smFillStatus',state.exchange==='binance'?'Selecione uma conta Binance e um par.':'Execuções disponíveis para Binance Spot.');return;}
    if(!enabled){show('smFillStatus','Marcações ocultas.');return;}
    if(state.fillError){show('smFillStatus','Histórico indisponível. Atualize ou confira a permissão de leitura da API.');return;}
    if(!d){show('smFillStatus','Consultando execuções Binance...');return;}
    if(!candles.length){show('smFillStatus','Aguardando candles para posicionar as execuções.');return;}
    const buys=result.visible.filter(f=>f.side==='BUY').length,sells=result.visible.length-buys;
    show('smFillStatus',(result.visible.length?buys+' compras · '+sells+' vendas no período':d.fills.length?'Sem execuções nos candles carregados. Amplie o período.':'Nenhuma execução retornada neste par.')+(d.limited?' · últimas 1.000 execuções':d.partial?' · histórico parcial':'')+' · '+time(d.updatedAt));
    show('smFillSummary','Execuções no período ('+result.visible.length+')');
    const frag=document.createDocumentFragment();
    for(const f of result.visible){const r=el('tr');r.append(el('td','',new Date(f.time).toLocaleString('pt-BR')),el('td',f.side==='BUY'?'sm-green':'sm-red',f.side==='BUY'?'Compra':'Venda'),el('td','',fmt(f.price)+' '+state.pair.quote),el('td','',fmt(f.quantity)+' '+state.pair.base));frag.append(r);}
    dst.append(frag);
  }
  async function loadChartFills(force=false){
    const key=fillContextKey();
    if(key!==state.fillKey){state.fillKey=key;state.fillRequest=null;state.fillData=null;state.fillError=false;state.fillVersion++;renderChartFills();}
    if(!key){renderChartFills();return;}
    if(state.fillRequest)return;
    if(!force&&state.fillData&&Date.now()-state.fillData.updatedAt<25000)return;
    if(!force&&!$('smShowFills').checked)return;
    const c=ctx(),request={};state.fillRequest=request;state.fillError=false;state.fillVersion++;renderChartFills();
    try{
      const d=await api('/fills?'+qs(c));
      if(state.fillRequest!==request||fillContextKey()!==key||!same(c))return;
      if(d.exchange!==c.exchange||d.symbol!==c.symbol||d.accountId!==c.accountId||!Array.isArray(d.fills)||!Number.isFinite(d.updatedAt))throw Error('Histórico inválido');
      state.fillData={fills:d.fills,limited:d.limited===true,partial:d.partial===true,updatedAt:d.updatedAt};state.fillVersion++;
    }catch(_){if(state.fillRequest===request&&fillContextKey()===key){state.fillData=null;state.fillError=true;state.fillVersion++;}}
    finally{if(state.fillRequest===request){state.fillRequest=null;renderChartFills();}}
  }
  function openBuyGroups(orders,side="BUY"){
    const groups=new Map(),seen=new Set();
    for(const o of orders||[]){
      const price=Number(o?.price),remaining=Number(o?.remaining),id=o?.id;
      if(typeof id!=='string'||seen.has(id)||!['OPEN','PARTIAL'].includes(o.state)||!Number.isFinite(price)||price<=0||!Number.isFinite(remaining)||remaining<=0)continue;
      seen.add(id);const key=String(price);
      if(!groups.has(key))groups.set(key,{price,side,orders:[]});
      groups.get(key).orders.push(o);
    }
    return [...groups.values()].sort((a,b)=>a.price-b.price);
  }
  function currentOpenBuyGroups(){
    const key=fillContextKey();
    return key&&state.openBuyKey===key&&!state.openBuyError&&state.openBuyData&&$('smShowOpenBuys').checked?[...openBuyGroups(state.openBuyData.orders),...openBuyGroups(state.openBuyData.sellOrders,'SELL')]:[];
  }
  function clearOpenBuyLines(){
    for(const entry of state.openBuyLines.values())try{globalThis.cpChartFills.removeLine(entry.series,entry.line);}catch(_){}
    state.openBuyLines.clear();
  }
  function openBuyTitle(group){
    const side=group.side==='SELL'?'VENDA':'COMPRA';
    if(group.orders.length>1)return side+'S ABERTAS ('+group.orders.length+')';
    const o=group.orders[0];return side+(o.state==='PARTIAL'?' PARCIAL':' ABERTA');
  }
  function renderOpenBuys(){
    const key=fillContextKey(),enabled=$('smShowOpenBuys').checked,d=key&&state.openBuyKey===key&&!state.openBuyError?state.openBuyData:null;
    const groups=currentOpenBuyGroups(),desired=new Map(state.chartData.length&&state.candles?groups.map(g=>[g.side+":"+String(g.price),g]):[]);
    for(const [id,entry] of state.openBuyLines){
      if(!desired.has(id)||entry.series!==state.candles){try{globalThis.cpChartFills.removeLine(entry.series,entry.line);}catch(_){}state.openBuyLines.delete(id);}
    }
    for(const [id,g] of desired){
      const title=openBuyTitle(g),options=globalThis.cpChartFills.priceLine({price:g.price,color:g.side==='SELL'?'#c74d60':'#3188c7',lineWidth:1,lineStyle:2,axisLabelVisible:true,title});
      const old=state.openBuyLines.get(id);
      try{if(!old){const line=globalThis.cpChartFills.createLine(state.candles,options);state.openBuyLines.set(id,{series:state.candles,line,title});}
        else if(old.title!==title){old.line.applyOptions(options);old.title=title;}
      }catch(_){}
    }
    const buys=groups.filter(g=>g.side==='BUY').reduce((n,g)=>n+g.orders.length,0),sells=groups.filter(g=>g.side==='SELL').reduce((n,g)=>n+g.orders.length,0);
    show('smOpenBuyStatus',!key?(state.exchange==='binance'?'Selecione uma conta Binance e um par.':'Linhas de ordens abertas disponíveis para Binance Spot.'):!enabled?'Marcações de ordens abertas ocultas.':state.openBuyError?'Ordens abertas indisponíveis; linhas removidas até nova confirmação.':!d?'Consultando ordens abertas na Binance...':buys+' compra(s) · '+(d.sellOrders?sells+' venda(s)':'vendas não consultadas')+' limite abertas'+(d.partial?' · dados parciais':'')+' · '+time(d.updatedAt));
  }
  function low24hLevel(){return lowLevel(state.pair,state.quote,24);}
  function currentLowLevels(){
    if(!state.candles||!state.chartData.length||state.chartKey!==state.exchange+':'+state.pair?.id+':'+state.interval)return [];
    return LOW_WINDOWS.filter(w=>$('smShowLow'+w.h+'h').checked).map(w=>({...w,level:lowLevel(state.pair,state.quote,w.h)})).filter(w=>w.level);
  }
  function clearLow24hLine(){
    for(const old of state.lowLines.values())try{globalThis.cpChartFills.removeLine(old.series,old.line);}catch(_){}
    state.lowLines.clear();state.low24hLine=null;
  }
  function renderLow24h(){
    // Each period has an independent label anchored to the true price.
    // Draw only one native line/axis value at an identical price; the other
    // labels use the left rail and connectors, never a shifted price.
    const desired=new Map(),nativePrices=new Set();
    for(const w of currentLowLevels()){
      const price=w.level.price,primary=!nativePrices.has(price);
      nativePrices.add(price);desired.set(w.h,{w,primary});
    }
    for(const [key,old] of state.lowLines)if(!desired.has(key)||old.series!==state.candles){try{globalThis.cpChartFills.removeLine(old.series,old.line);}catch(_){}state.lowLines.delete(key);}
    for(const [key,{w,primary}] of desired){
      const level=w.level,title='MÍNIMA '+w.label.toUpperCase()+' · '+fmt(level.raw)+' · '+pct(level.relative);
      const options=globalThis.cpChartFills.priceLine({price:level.price,color:w.color,lineWidth:1,lineStyle:2,lineVisible:primary,axisLabelVisible:primary,railLabelVisible:true,title});
      try{
        const old=state.lowLines.get(key);
        if(!old)state.lowLines.set(key,{series:state.candles,line:globalThis.cpChartFills.createLine(state.candles,options),price:level.price,title,primary});
        else if(old.price!==level.price||old.title!==title||old.primary!==primary){old.line.applyOptions(options);old.price=level.price;old.title=title;old.primary=primary;}
      }catch(_){const old=state.lowLines.get(key);if(old)try{globalThis.cpChartFills.removeLine(old.series,old.line);}catch(__){}state.lowLines.delete(key);}
    }
    const history=historicalData(),groups=new Map();
    for(const w of LOW_WINDOWS){
      const level=lowLevel(state.pair,state.quote,w.h);
      if(!level)continue;
      const group=groups.get(level.price)||[];group.push({w,level});groups.set(level.price,group);
    }
    const coincident=[...groups.values()].filter(g=>g.length>1);
    const note=$('smLowCoincidence');note.hidden=!coincident.length;
    note.textContent=coincident.map(g=>{
      const evidence=lowEvidence(g[0].level,Math.min(...g.map(x=>x.w.h)),history);
      return g.map(x=>x.w.label).join(' / ')+' com a mesma mínima'+(evidence?' · fundo na vela de '+historyDate(evidence.at):'')+'.';
    }).join(' ')+' Janelas acumuladas; consulte as faixas anteriores em Mínimas móveis.';
    renderHistoricalRanges(history);
    for(const w of LOW_WINDOWS){
      const enabled=$('smShowLow'+w.h+'h').checked,level=lowLevel(state.pair,state.quote,w.h),target=$('smLow'+w.h+'Target');
      target.disabled=!level||state.exchange!=='binance'||!state.account||state.pair?.quote!=='USDT';
      const source=level?.source==='hourly'?' · aprox. 1h':level?.source==='rolling'?' · '+time(level.updatedAt):'';
      const message=w.label+' · '+(!level?'Mínima indisponível / aguardando dados.':fmt(level.raw)+' '+state.pair.quote+' · '+brl(level.raw,state.pair.quote)+' · '+(level.distance===0?'Preço atual na mínima':pct(level.distance)+' acima da mínima')+source+(!enabled?' · linha oculta':''));
      const evidence=lowEvidence(level,w.h,history);
      show('smLow'+w.h+'hStatus',message+(evidence?' · Fundo na vela de '+historyDate(evidence.at)+' (Brasília)':''));
    }
  }
  function markLowTarget(h){
    const level=lowLevel(state.pair,state.quote,h);
    if(!level||state.exchange!=='binance'||!state.account||state.pair?.quote!=='USDT')return;
    addOpportunityTarget(state.pair,fmt(level.raw),{presetHour:h});
  }
  const POSITION_TTL=90000,POSITION_REFRESH=30000;
  function clearPositionLine(){const old=state.positionLine;if(old)try{globalThis.cpChartFills.removeLine(old.series,old.line);}catch(_){}state.positionLine=null;}
  function syncPositionContext(){
    const key=fillContextKey();
    if(key!==state.positionKey){clearPositionLine();state.positionKey=key;state.positionData=null;state.positionRequest=null;state.positionCheckedAt=0;state.positionError=false;state.positionRefreshPending=false;}
    return key;
  }
  function numeric(v){return v!==null&&v!==undefined&&v!==''&&typeof v!=='boolean'&&Number.isFinite(Number(v))?Number(v):null;}
  function positionFinancials(position,last){
    const qty=numeric(position?.quantity),basis=numeric(position?.averageEntry),executed=numeric(position?.executionAverage),cost=numeric(position?.invested),mark=numeric(last);
    const known=position?.costStatus==='ESTIMATED'&&qty>0&&basis>0&&cost>0;
    const value=qty>0&&mark>0?qty*mark:null;
    const pnl=known&&value!==null?value-cost:null;
    const roi=pnl!==null?100*pnl/cost:null;
    const clean=n=>Number.isFinite(n)?n:null;
    // Plot the real acquisition price; profit still uses actual cost and net
    // holdings (including acquisition commissions in the base/quote asset).
    return {qty:qty>0?qty:null,entry:known?(executed>0?executed:basis):null,hasExecution:known&&executed>0,unitCost:known?cost/qty:null,cost:known?cost:null,value:clean(value),pnl:clean(pnl),roi:clean(roi)};
  }
  function currentPosition(){
    const d=state.positionData;
    return state.positionKey&&state.positionKey===fillContextKey()&&d&&numeric(d.updatedAt)>0&&Date.now()-Number(d.updatedAt)<POSITION_TTL&&Number(d.updatedAt)<=Date.now()+60000?d:null;
  }
  function currentPositionFinancials(){
    const d=currentPosition(),last=state.quote&&Date.now()-state.lastSnapshot<20000?state.quote.last:null;
    return positionFinancials(d,last);
  }
  function currentPositionEntry(){
    if(!$('smShowPositionEntry').checked||!state.candles||!state.chartData.length||state.chartKey!==state.exchange+':'+state.pair?.id+':'+state.interval)return null;
    return currentPositionFinancials().entry;
  }
  function renderPositionLine(){
    const entry=currentPositionEntry(),old=state.positionLine;
    if(!entry||old&&old.series!==state.candles)clearPositionLine();
    if(!entry)return;
    const f=currentPositionFinancials(),d=currentPosition(),title=(f.hasExecution?(d?.costMethod==='LATEST_BUY_MATCH'?'COMPRA EXECUTADA':'COMPRA MÉDIA EXEC.'):d?.costMethod?'CUSTO MÉDIO EST.':'CUSTO MÉDIO')+(f.roi!==null?' · P/L '+pct(f.roi):'');
    const options=globalThis.cpChartFills.priceLine({price:entry,color:'#15966c',lineWidth:1,lineStyle:2,axisLabelVisible:true,title});
    try{if(!state.positionLine)state.positionLine={line:globalThis.cpChartFills.createLine(state.candles,options),series:state.candles,price:entry,title};
      else if(state.positionLine.price!==entry||state.positionLine.title!==title){state.positionLine.line.applyOptions(options);state.positionLine.price=entry;state.positionLine.title=title;}
    }catch(_){clearPositionLine();}
  }
  function positionQuote(v,q){
    if(v===null||v===undefined||!Number.isFinite(v))return '—';
    const digits=q==='USDT'||q==='BRL'?2:8;
    return new Intl.NumberFormat('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:digits}).format(v)+' '+q;
  }
  function positionMoney(id,detail,value,q,suffix='',tone=''){
    const main=brl(value,q);
    show(id,value===null?'—':main==='R$ indisponível'?positionQuote(value,q):main);
    show(detail,positionQuote(value,q)+suffix);
    $(id).className=tone;$(detail).className=tone;
  }
  function renderPosition(){
    const key=syncPositionContext(),p=state.pair,d=currentPosition(),f=currentPositionFinancials();
    const has=!!d&&f.qty!==null,known=has&&f.entry!==null,quote=p?.quote||'USDT';
    show('smPositionTitle',p?'Minha posição · '+p.base:'Minha posição');
    $('smPositionRefresh').disabled=!key||!!state.positionRequest;
    $('smPositionMetrics').hidden=!has;$('smPositionQuantity').hidden=!has;$('smPositionLineControl').hidden=!known;
    const approximate=known&&!!d.costMethod;
    show('smPositionEntryLabel',f.hasExecution?(d.costMethod==='LATEST_BUY_MATCH'?'Preço de compra executado':'Preço médio executado'):(approximate?'Custo médio estimado':'Custo médio unitário'));
    const unitCostDiff=f.hasExecution&&f.unitCost>0&&Math.abs(f.unitCost-f.entry)>Math.max(1e-18,Math.abs(f.entry)*1e-12);
    $('smPositionUnitCost').hidden=!unitCostDiff;
    const costDigits=unitCostDiff?Math.min(18,Math.max(6,Math.ceil(-Math.log10(f.unitCost))+5)):6;
    show('smPositionUnitCost',unitCostDiff?'Custo unitário c/ taxas: ≈ '+f.unitCost.toLocaleString('en-US',{useGrouping:false,maximumFractionDigits:costDigits})+' '+quote:'');
    show('smPositionCostLabel',approximate?'Capital investido estimado':'Capital investido');
    show('smPositionPnlLabel',approximate?'Resultado estimado':'Resultado em aberto');
    if(has){
      show('smPositionQuantity',fmt(d.quantity)+' '+p.base+' · Livre: '+fmt(d.free)+' · Bloqueado: '+fmt(d.locked));
      show('smPositionEntry',known?fmt(f.hasExecution?d.executionAverage:d.averageEntry)+' '+quote:'—');showBrl('smPositionEntryBrl',f.entry,quote);
      positionMoney('smPositionCostBrl','smPositionCost',f.cost,quote);
      positionMoney('smPositionValueBrl','smPositionValue',f.value,quote);
      const tone=color(f.pnl);
      positionMoney('smPositionPnlBrl','smPositionPnl',f.pnl,quote,f.roi!==null?' · '+pct(f.roi):'',tone);
      $('smPositionPnlCard').dataset.tone=f.pnl===null?'neutral':f.pnl>0?'positive':f.pnl<0?'negative':'neutral';
    }else{
      show('smPositionQuantity','—');
      for(const id of ['smPositionEntry','smPositionEntryBrl','smPositionCostBrl','smPositionCost','smPositionValueBrl','smPositionValue','smPositionPnlBrl','smPositionPnl'])show(id,'—');
      $('smPositionPnlCard').dataset.tone='neutral';
    }
    let message=!p?'Selecione uma moeda.':state.exchange!=='binance'?'Resumo de posição disponível para Binance Spot.':!key?'Selecione uma conta Binance para acompanhar sua posição.':state.positionError?'Não foi possível consultar a posição. Atualize para tentar novamente.':!d?'Consultando saldo e histórico de execuções…':!has?'Nenhum saldo de '+p.base+' nesta conta Spot.':!known?'Preço médio indisponível: o histórico consultado não concilia o saldo ou está indisponível. Valor atual exibido sem estimativa de lucro.':'Custo médio estimado pelas execuções conciliadas · resultado bruto, sem taxa de venda'+(d.thirdAssetFees?' ou taxas de compra em terceiro ativo':'')+'.';
    if(known&&d.costMethod==='RECENT_CYCLE')message='Custo médio estimado pelo ciclo recente de execuções reais, conciliado com o saldo atual. Histórico anterior incompleto; resultado bruto, sem taxa de venda'+(d.thirdAssetFees?' ou taxas em terceiro ativo':'')+'.';
    if(known&&d.costMethod==='LATEST_BUY_MATCH')message='Estimativa pela última compra executada: a quantidade líquida coincide exatamente com o saldo atual, mas o histórico completo não concilia. Custo atribuído a essa compra; resultado bruto, sem taxa de venda'+(d.thirdAssetFees?' ou taxas em terceiro ativo':'')+'.';
    if(known&&d.costMethod==='NEAR_MATCH'){
      const diff=numeric(d.differencePct);
      message='Custo estimado pelo preço médio das execuções Binance, aplicado ao saldo atual. Histórico e saldo divergem '+(diff!==null?diff.toLocaleString('pt-BR',{maximumFractionDigits:4})+'%':'dentro da tolerância')+' (limite 1%); resultado bruto, sem taxa de venda'+(d.thirdAssetFees?' ou taxas em terceiro ativo':'')+'.';
      if(d.priorCycleIncomplete)message+=' Histórico anterior incompleto.';
    }
    if(has&&!known&&d.lastPurchase){
      const buy=d.lastPurchase;
      if(numeric(buy.quantity)>0&&numeric(buy.averageEntry)>0&&numeric(buy.invested)>0){
        message+=' Última compra executada: '+fmt(numeric(buy.executionAverage)>0?buy.executionAverage:buy.averageEntry)+' '+quote+' por '+p.base+' · '+fmt(buy.quantity)+' '+p.base+' · '+positionQuote(Number(buy.invested),quote)+' ('+brl(buy.invested,quote)+'). Referência da compra, não custo de toda a posição.';
      }
    }
    if(has&&d.historyError)message+=' Não foi possível validar o histórico retornado.';
    if(unitCostDiff)message+=' Preço executado sem taxas; P/L calculado pelo capital investido e quantidade líquida, após taxas de compra em '+p.base+'/'+quote+'.';
    if(has&&f.value===null)message+=' Cotação atual indisponível.';
    if(has&&d.historyLimited)message+=' Histórico limitado às últimas 1.000 execuções.';
    if(d)message+=' Saldo consultado '+time(d.updatedAt)+'.';
    if(has)message+=' Valores em reais pela conversão atual.';
    if(state.positionRequest&&d)message+=' Atualizando saldo…';
    show('smPositionStatus',message);renderPositionLine();
  }
  async function loadPosition(force=false){
    const key=syncPositionContext();
    if(!key){renderPosition();return;}
    if(state.positionRequest){if(force)state.positionRefreshPending=true;return;}
    if(!force&&Date.now()-state.positionCheckedAt<POSITION_REFRESH){renderPosition();return;}
    const c=ctx(),req={key};state.positionRequest=req;state.positionError=false;renderPosition();
    try{
      const d=await api('/position?'+qs(c));
      if(state.positionRequest!==req||state.positionKey!==key||!same(c))return;
      const pos=d.position;
      if(d.exchange!==c.exchange||d.symbol!==c.symbol||String(d.accountId)!==c.accountId||d.base!==state.pair.base||d.quote!==state.pair.quote||!pos||numeric(pos.quantity)===null||numeric(pos.quantity)<0||numeric(pos.free)===null||numeric(pos.free)<0||numeric(pos.locked)===null||numeric(pos.locked)<0||numeric(pos.updatedAt)===null||Date.now()-Number(pos.updatedAt)>=POSITION_TTL||Number(pos.updatedAt)>Date.now()+60000||!['EMPTY','ESTIMATED','UNAVAILABLE'].includes(pos.costStatus))throw Error('Posição inválida.');
      if(Math.abs(Number(pos.free)+Number(pos.locked)-Number(pos.quantity))>Math.max(1e-12,Number(pos.quantity)*1e-12)||pos.costStatus==='EMPTY'&&Number(pos.quantity)!==0)throw Error('Saldo inconsistente.');
      if(pos.costMethod&&(!['RECENT_CYCLE','NEAR_MATCH','LATEST_BUY_MATCH'].includes(pos.costMethod)||pos.costStatus!=='ESTIMATED'||numeric(pos.differencePct)===null||numeric(pos.differencePct)<0||numeric(pos.differencePct)>1||pos.costMethod!=='NEAR_MATCH'&&numeric(pos.differencePct)!==0||!(numeric(pos.reconstructedQuantity)>0)))throw Error('Conciliação inválida.');
      state.positionData=pos;state.positionCheckedAt=Date.now();
    }catch(_){if(state.positionRequest===req&&state.positionKey===key&&same(c)){state.positionData=null;state.positionError=true;state.positionCheckedAt=Date.now();}}
    finally{
      if(state.positionRequest===req){state.positionRequest=null;const again=state.positionRefreshPending;state.positionRefreshPending=false;renderPosition();if(again&&key===fillContextKey())void loadPosition(true);}
    }
  }
  // All enabled public reference levels participate in vertical autoscale.
  function openBuyAutoscale(original){
    const info=original(),range=info?.priceRange,prices=[...currentOpenBuyGroups().map(g=>g.price),...currentLowLevels().map(w=>w.level.price)],entry=currentPositionEntry();if(entry)prices.push(entry);
    if(!range||!prices.length)return info;
    return {...info,priceRange:{minValue:Math.min(range.minValue,...prices),maxValue:Math.max(range.maxValue,...prices)}};
  }
  async function loadChartOpenBuys(force=false){
    const key=fillContextKey();
    if(key!==state.openBuyKey){state.openBuyKey=key;state.openBuyRequest=null;state.openBuyData=null;state.openBuyError=false;state.openBuyRefreshPending=false;renderOpenBuys();}
    if(!key){renderOpenBuys();return;}
    if(!force&&!$('smShowOpenBuys').checked)return;
    if(state.openBuyRequest){if(force)state.openBuyRefreshPending=true;return;}
    if(!force&&state.openBuyData&&Date.now()-state.openBuyData.updatedAt<25000)return;
    const c=ctx(),request={};state.openBuyRequest=request;state.openBuyError=false;renderOpenBuys();
    try{
      const d=await api('/open-buys?'+qs(c));
      if(state.openBuyRequest!==request||fillContextKey()!==key||!same(c))return;
      if(d.exchange!==c.exchange||d.symbol!==c.symbol||d.accountId!==c.accountId||!Array.isArray(d.orders)||!Number.isFinite(d.updatedAt))throw Error('Ordens inválidas');
      state.openBuyData={orders:d.orders,sellOrders:Array.isArray(d.sellOrders)?d.sellOrders:null,partial:d.partial===true,updatedAt:d.updatedAt};
    }catch(_){if(state.openBuyRequest===request&&fillContextKey()===key){state.openBuyData=null;state.openBuyError=true;}}
    finally{if(state.openBuyRequest===request){state.openBuyRequest=null;renderOpenBuys();if(state.openBuyRefreshPending){state.openBuyRefreshPending=false;void loadChartOpenBuys(true);}}}
  }
  function chartInit(){if(state.chart)return true;if(!window.LightweightCharts){show('smChartEmpty','Biblioteca de gráficos indisponível. Atualize a página.');return false;}
    const host=$('smChart');state.chart=window.LightweightCharts.createChart(host,{...chartOptions(),width:host.clientWidth,height:host.clientHeight,handleScale:true,handleScroll:true,crosshair:{mode:0}});
    state.candles=state.chart.addCandlestickSeries({autoscaleInfoProvider:openBuyAutoscale,upColor:'#0b9c79',downColor:'#d34e66',borderUpColor:'#0b9c79',borderDownColor:'#d34e66',wickUpColor:'#0b9c79',wickDownColor:'#d34e66'});
    globalThis.cpChartFills.attachRail(state.candles,state.chart,$('operationChartOrderHost'));
    state.maSeries=['#c59a28','#d76c9c','#947de3'].map(color=>state.chart.addLineSeries({color,lineWidth:1,priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false,visible:$('smMaToggle').checked}));
    state.volume=state.chart.addHistogramSeries({priceFormat:{type:'volume'},priceScaleId:'',priceLineVisible:false,lastValueVisible:false});
    state.volume.priceScale().applyOptions({scaleMargins:{top:.84,bottom:0}});state.chart.priceScale('right').applyOptions({scaleMargins:{top:.08,bottom:.19}});
    state.chart.subscribeCrosshairMove(p=>{const c=p.seriesData?.get(state.candles);if(c&&c.open!==undefined)ohlc(c);else ohlc(state.lastCandle);state.fillHoverTime=typeof p.time==='number'?p.time:null;renderFillReadout();});
    state.chart.subscribeClick?.(p=>{state.fillHoverTime=typeof p.time==='number'?p.time:null;renderFillReadout();});
    if(window.ResizeObserver)new ResizeObserver(()=>{if(host.clientWidth&&host.clientHeight)state.chart.resize(host.clientWidth,host.clientHeight);}).observe(host);
    new MutationObserver(()=>{if(state.chart)state.chart.applyOptions(chartOptions());}).observe(document.documentElement,{attributes:true,attributeFilter:['data-cp-theme']});
    return true;
  }
  function ohlc(c){if(!c){show('smOhlc','Abertura — · Máxima — · Mínima — · Fechamento —');show('smOhlcBrl','—');return;}show('smOhlc','A '+fmt(c.open)+' · Máx '+fmt(c.high)+' · Mín '+fmt(c.low)+' · F '+fmt(c.close));show('smOhlcBrl','A '+brl(c.open,state.pair?.quote)+' · Máx '+brl(c.high,state.pair?.quote)+' · Mín '+brl(c.low,state.pair?.quote)+' · F '+brl(c.close,state.pair?.quote));}
  function renderChart(rows,updated){
    if(!rows?.length){state.pendingChartBuy=null;updateChartActions();if(!state.chartData.length)show('smChartEmpty','Candles indisponíveis no momento.');show('smChartStatus',state.chartData.length?'Candles temporariamente indisponíveis · último gráfico mantido':'Candles indisponíveis');return;}
    if(!chartInit())return;
    const key=state.exchange+':'+state.pair.id+':'+state.interval,first=key!==state.chartKey;
    const candle=rows.map(x=>({time:x.time,open:Number(x.open),high:Number(x.high),low:Number(x.low),close:Number(x.close)}));
    const volume=rows.map(x=>({time:x.time,value:Number(x.volume),color:Number(x.close)>=Number(x.open)?'#0b9c7955':'#d34e6655'}));
    const tick=Number(state.pair.tick);let precision=Math.max(0,Math.min(18,fmt(tick).split('.')[1]?.length||0));
    if(tick>0)state.candles.applyOptions({priceFormat:{type:'price',precision,minMove:tick}});
    // Reset only for a new instrument/interval. Keep zoom and scroll on refresh.
    const range=!first?state.chart.timeScale().getVisibleRange():null;
    const atRight=!first&&state.chart.timeScale().scrollPosition()<=1;
    state.candles.setData(candle);state.volume.setData(volume);
    [7,25,99].forEach((n,i)=>{const values=candle.flatMap((x,j)=>j+1>=n?[{time:x.time,value:candle.slice(j+1-n,j+1).reduce((sum,k)=>sum+k.close,0)/n}]:[]);const series=state.maSeries[i];if(tick>0)series.applyOptions({priceFormat:{type:'price',precision,minMove:tick}});series.setData(values);show('smMa'+n,'MA'+n+' '+(values.length?values.at(-1).value.toFixed(precision):'—'));if(values.length)$('smMa'+n).append(brlNode(values.at(-1).value,state.pair.quote));});
    $('smAnalyze').disabled=state.analysisBusy||!candle.length;state.chartData=candle;state.lastCandle=candle.at(-1);state.chartKey=key;renderChartFills();renderOpenBuys();renderOpportunityLines();renderLow24h();renderPosition();
    if(first){state.chart.timeScale().fitContent();if(candle.length>100)state.chart.timeScale().setVisibleLogicalRange({from:candle.length-100,to:candle.length+3});}
    else if(range&&!atRight){try{state.chart.timeScale().setVisibleRange(range);}catch(_){}}
    else if(atRight)state.chart.timeScale().scrollToRealTime();
    ohlc(state.lastCandle);$('smChartEmpty').hidden=true;show('smChartStatus',labels[state.exchange]+' Spot · consulta '+time(updated));
    bindChartOrders();updateChartActions();
    const pending=state.pendingChartBuy;if(pending){state.pendingChartBuy=null;if(same(pending)&&pending.epoch===state.selectionEpoch&&pending.expiresAt>Date.now())quickOrder('BUY');}

  }
  function renderTicker(t){state.quote=t||null;renderLow24h();renderOpportunityPicker();refreshOpportunityQuotes();renderPosition();window.cpChartOrders?.refreshPrice?.();if(!t){show('smLast','—');show('smChange','—');$('smChange').className='sm-change';['smHigh','smLow','smVolume','smSpreadPrice','smLastBrl','smHighBrl','smLowBrl','smVolumeBrl','smSpreadPriceBrl'].forEach(id=>show(id,'—'));renderBalance();updateEstimate();return;}
    show('smLast',fmt(t.last));show('smChange',pct(t.change));$('smChange').className='sm-change '+color(t.change);show('smHigh',fmt(t.high));show('smLow',fmt(t.low));show('smVolume',compact(t.volume)+' '+state.pair.quote);show('smSpreadPrice',fmt(t.last));for(const [id,v] of [['smLastBrl',t.last],['smHighBrl',t.high],['smLowBrl',t.low],['smVolumeBrl',t.volume],['smSpreadPriceBrl',t.last]])showBrl(id,v,state.pair.quote);renderBalance();updateEstimate();
  }
  function renderBook(book){state.lastBook=book;for(const [id,side,red] of [['smAsks','asks',true],['smBids','bids',false]]){
    const dst=$(id),list=book?.[side]||[],data=red?[...list].reverse():list,largest=Math.max(1e-18,...data.map(x=>Number(x[1])));const frag=document.createDocumentFragment();
    for(const [price,qty] of data){const r=el('div','sm-book-row');r.style.setProperty('--depth',Math.min(100,Number(qty)/largest*100)+'%');r.style.setProperty('--depth-bg',red?'var(--sm-depth-sell)':'var(--sm-depth-buy)');r.append(priceCell(price,state.pair?.quote,red?'sm-red':'sm-green'),el('span','',fmt(qty)));frag.append(r);}
    if(!data.length)frag.append(el('p','sm-empty',book?'Sem ofertas':'Ofertas indisponíveis'));dst.replaceChildren(frag);
  }
  const ask=Number(book?.asks?.[0]?.[0]),bid=Number(book?.bids?.[0]?.[0]);show('smSpread',ask>0&&bid>0?'Spread '+((ask-bid)/ask*100).toFixed(3)+'%':'Spread —');show('smBookStatus',book?'Atualizado':'Indisponível');}
  function renderTrades(trades){state.lastTrades=trades;const dest=$('smTrades'),frag=document.createDocumentFragment();for(const t of trades||[]){const r=el('div','sm-trade-row');r.append(priceCell(t.price,state.pair?.quote,t.side==='BUY'?'sm-green':'sm-red'),el('span','',fmt(t.size)),el('span','sm-muted',time(t.time)));frag.append(r);}if(!trades?.length)frag.append(el('p','sm-empty',trades?'Sem negociações recentes':'Negociações indisponíveis'));dest.replaceChildren(frag);show('smTradesStatus',trades?'Atualizado':'Indisponível');}
  async function loadSnapshot(){
    if(!state.pair||state.snapshotBusy)return;const epoch=state.selectionEpoch,ex=state.exchange,symbol=state.pair.id,interval=state.interval;state.snapshotBusy=true;
    try{const d=await api('/snapshot?'+qs({exchange:ex,symbol,interval}));if(epoch!==state.selectionEpoch||ex!==state.exchange||symbol!==state.pair?.id||interval!==state.interval)return;
      state.lastSnapshot=d.updatedAt;const ok=!!(d.ticker&&d.candles?.length);state.freshChart=ok;$('smConnection').dataset.live=String(ok);show('smConnection',ok?'● Dados reais · '+time(d.updatedAt):'Dados parcialmente disponíveis');renderTicker(d.ticker);renderChart(d.candles,d.updatedAt);renderBook(d.book);renderTrades(d.trades);void loadLowWindows();void loadLowHistory();
    }catch(e){if(epoch!==state.selectionEpoch)return;state.freshChart=false;state.pendingChartBuy=null;if(!state.chartData.length)show('smChartEmpty','Candles indisponíveis no momento.');state.quote=null;updateButton();$('smConnection').dataset.live='false';show('smConnection','Cotação indisponível');show('smChartStatus',state.chartData.length?'Último gráfico mantido · '+e.message:e.message);renderTicker(null);renderBook(null);renderTrades(null);}
    finally{if(epoch===state.selectionEpoch)state.snapshotBusy=false;}
  }
  function setIntervalValue(value){if(value===state.interval)return;state.interval=value;state.selectionEpoch++;state.snapshotBusy=false;root.querySelectorAll('[data-period]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.period===value)));clearChart('Consultando candles...');void loadSnapshot();}
  const statusLabels={UNKNOWN:'Sem confirmação',ACCEPTED:'Aceita · conferir',OPEN:'Aberta',PARTIAL:'Parcial',FILLED:'Executada',CANCELLED:'Cancelada',REJECTED:'Recusada'};
  function viewHistoryChart(o,c){
    if(c.exchange!==state.exchange||c.accountId!==state.account)return;
    const p=state.pairs.find(p=>p.id===o.symbol);
    if(!p){notice('smHistoryStatus','Par indisponível no catálogo atual. Atualize as cotações.',true);return;}
    $('smQuote').value=p.quote;$('smOnlyFav').checked=false;$('smOnlyRadar').checked=false;$('smSearch').value='';state.page=0;
    state.pendingChartBuy=null;selectPair(p);renderPairs();renderTape();void loadChartOpenBuys(true);
    $('smChart').scrollIntoView({block:'center',behavior:'smooth'});
  }
  async function loadHistory(){
    const c=ctx(),epoch=++state.historyEpoch,dst=$('smHistory');const historyKey=c.exchange+':'+c.accountId;if(state.historyKey!==historyKey){state.historyKey=historyKey;dst.replaceChildren();const r=el('tr'),td=el('td','','Consultando compras...');td.colSpan=10;r.append(td);dst.append(r);notice('smHistoryStatus');}
    if(!c.accountId){dst.replaceChildren();const r=el('tr'),td=el('td','','Selecione uma conta.');td.colSpan=10;r.append(td);dst.append(r);return;}
    try{const d=await api('/orders?'+qs({exchange:c.exchange,accountId:c.accountId}));if(epoch!==state.historyEpoch||state.exchange!==c.exchange||state.account!==c.accountId)return;
      dst.replaceChildren();for(const o of d.orders){const r=el('tr'),p=o.preview;const market=p.type==='MARKET',price=market?p.last:p.price;
        const hasExecution=numeric(o.filled)>0&&numeric(o.spent)>0&&numeric(o.executionAverage)>0;
        const shownPrice=hasExecution?o.executionAverage:price,shownTotal=hasExecution?o.spent:p.budget;
        const vals=[new Date(o.createdAt).toLocaleString('pt-BR'),p.base+'/'+p.quote,market?'Mercado':'Limite',shownPrice==null?'—':(!hasExecution&&market?'Ref. ':'')+fmt(shownPrice)+' '+p.quote,fmt(shownTotal)+' '+p.quote,p.quantity==null?'—':fmt(p.quantity)+' '+p.base+(market?' (est.)':''),o.filled==null?'—':fmt(o.filled)+' '+p.base];
        for(const [i,v] of vals.entries()){
          const td=el('td',i===3||i===5?'sm-order-requested':'',v);
          if(i===3&&shownPrice!=null){
            td.append(brlNode(shownPrice,p.quote));
            td.append(el('small','sm-brl',hasExecution?'Executado'+(price!=null?' · '+(market?'Ref. ':'Limite ')+fmt(price)+' '+p.quote:''):(market?'Referência solicitada':'Limite solicitado')));
          }
          if(i===4){td.append(brlNode(shownTotal,p.quote));if(hasExecution)td.append(el('small','sm-brl','Executado · Solicitado '+fmt(p.budget)+' '+p.quote));else td.append(el('small','sm-brl','Valor solicitado'));}
          r.append(td);
        }const status=el('td');const badge=el('span','sm-order-state',statusLabels[o.state]||o.state);badge.dataset.state=o.state;status.append(badge);r.append(status,el('td','sm-order-id',o.orderId||o.id));
        const actions=el('td');const view=el('button','sm-btn','Ver gráfico');view.type='button';view.addEventListener('click',()=>viewHistoryChart(o,c));actions.append(view);
        if(!hasExecution&&(o.state==='FILLED'||numeric(o.filled)>0)&&['FILLED','CANCELLED'].includes(o.state)){const b=el('button','sm-btn','Consultar execução');b.type='button';b.addEventListener('click',()=>historyAction(o,'refresh',b));actions.append(b);}
        if(!['FILLED','CANCELLED','REJECTED'].includes(o.state)){const b=el('button','sm-btn','Consultar');b.type='button';b.addEventListener('click',()=>historyAction(o,'refresh',b));actions.append(b);
          if(p.type==='LIMIT'&&['OPEN','PARTIAL','ACCEPTED'].includes(o.state)){const cancel=el('button','sm-btn sm-red','Cancelar');cancel.type='button';cancel.addEventListener('click',()=>historyAction(o,'cancel',cancel));actions.append(cancel);}}
        r.append(actions);dst.append(r);
      }
      if(!d.orders.length){const r=el('tr'),td=el('td','','Nenhuma compra criada por esta aba.');td.colSpan=10;r.append(td);dst.append(r);}
      notice('smHistoryStatus',d.orders.some(o=>o.state==='UNKNOWN')?'Existe uma compra sem confirmação. Use Consultar e verifique o identificador na corretora. Não repita a compra.':'');
    }catch(e){if(epoch===state.historyEpoch){dst.replaceChildren();const r=el('tr'),td=el('td','',e.message);td.colSpan=10;r.append(td);dst.append(r);notice('smHistoryStatus',e.message,true);}}
  }
  async function historyAction(o,action,button){if(action==='cancel'&&!window.confirm('Cancelar somente esta compra limite real? Quantidades já executadas não serão revertidas.'))return;button.disabled=true;
    try{await api('/orders/'+encodeURIComponent(o.id)+'/'+action,'POST',action==='cancel'?{confirmation:'CANCELAR COMPRA REAL'}:{});await Promise.all([loadHistory(),loadBalances(),loadChartOpenBuys(true),loadChartFills(true)]);}
    catch(e){notice('smHistoryStatus',e.message,true);}finally{button.disabled=false;}
  }
  function showPreview(p,c){state.preview={p,c,expires:Date.now()+p.expiresIn*1000};const dest=$('smConfirmationDetails');dest.replaceChildren();for(const [label,v] of [
    ['Corretora',labels[c.exchange]],['Conta',p.accountName],['Par',p.base+' / '+p.quote],['Tipo',p.type==='MARKET'?'Compra a mercado':'Compra limite'],['Valor da ordem',fmt(p.budget)+' '+p.quote],['Quantidade'+(p.type==='MARKET'?' estimada':''),fmt(p.quantity)+' '+p.base],['Preço'+(p.type==='MARKET'?' de referência':' limite'),fmt(p.price||p.last)+' '+p.quote],['Saldo disponível',fmt(p.free)+' '+p.quote],['Prévia válida por',p.expiresIn+' segundos']]){const r=el('div');const value=el('b','',v);const money=label==='Valor da ordem'?p.budget:label.startsWith('Preço')?p.price||p.last:label==='Saldo disponível'?p.free:label.startsWith('Quantidade')?Number(p.quantity)*Number(p.price||p.last):null;if(money!==null)value.append(brlNode(money,p.quote));r.append(el('span','',label),value);dest.append(r);}
    $('smConsent').checked=false;$('smConfirm').disabled=true;notice('smConfirmationStatus');$('smConfirmDialog').showModal();}
  async function preview(event){event.preventDefault();if(!enabled())return;const c=ctx(),epoch=state.formEpoch;state.previewBusy=true;updateButton();notice('smBuyStatus','Validando saldo e condições da compra...');
    try{const d=await api('/preview','POST',{...c,type:state.type,budget:decimalInput('smBudget'),quantity:decimalInput('smQuantity'),price:decimalInput('smPrice')});if(!same(c)||epoch!==state.formEpoch)return;notice('smBuyStatus');showPreview(d.preview,c);}
    catch(e){if(same(c)&&epoch===state.formEpoch){notice('smBuyStatus',e.message,true);updateApiHelp(e.message);}}finally{state.previewBusy=false;updateButton();}
  }
  async function confirmBuy(){const x=state.preview;if(state.submitting||!x||!$('smConsent').checked||!same(x.c)||Date.now()>=x.expires){notice('smConfirmationStatus','Prévia expirada ou alterada. Revise novamente.',true);return;}
    state.submitting=true;state.preview=null;$('smConfirm').disabled=true;$('smConfirmClose').disabled=true;$('smConsent').disabled=true;updateButton();notice('smConfirmationStatus','Enviando uma única ordem à corretora. Aguarde...');
    try{const d=await api('/confirm','POST',{...x.c,previewId:x.p.id,confirmation:'CONFIRMAR COMPRA REAL'});$('smConfirmDialog').close();cleanForm();notice('smBuyStatus',d.order.state==='FILLED'?'Compra executada conforme confirmação da corretora.':'Ordem registrada na corretora: '+(statusLabels[d.order.state]||d.order.state)+'. Consulte Minhas compras.',false,true);}
    catch(e){$('smConfirmDialog').close();notice('smBuyStatus',e.message+' Consulte Minhas compras; não reenvie sem verificar o status.',true);}
    finally{state.submitting=false;$('smConsent').disabled=false;$('smConfirmClose').disabled=false;updateButton();void loadHistory();void loadBalances();void loadChartFills(true);void loadChartOpenBuys(true);}
  }
  const opp={key:'',draft:[],draftGroup:null,groups:[],request:null,busy:false,lines:[],loaded:false,linked:null,eligible:[],eligibleReq:null,eligibleLoaded:false,funding:null,fundingAttempted:false,fundingFetchedAt:0,linkChoiceMade:false,budgetEdited:false,fundingGroup:null,fundingBasis:null};
  const oppKey=()=>state.exchange==='binance'&&state.account&&selectedAccount()?String(state.account):'';
  const activeOpportunity=g=>['ARMED','SWITCHING','UNKNOWN','SENDING'].includes(g.state);
  const activeGroup=()=>opp.groups.find(activeOpportunity)||null;
  const editableGroup=()=>{const g=activeGroup();return g?.state==='ARMED'&&new Date(g.expiresAt).getTime()>Date.now()?g:null;};
  const fundingBasis=g=>g?JSON.stringify([g.id,g.budget,g.autoLink===true,g.linkedOrder?.symbol||'',g.linkedOrder?.orderId||'',g.linkedOrder?.quantity||'',g.linkedOrder?.price||'']):'';
  const activeFundingEditor=()=>!!opp.fundingGroup&&editableGroup()?.id===opp.fundingGroup;
  function closeCapitalEditor(){
    opp.fundingGroup=null;opp.fundingBasis=null;opp.linked=null;opp.eligibleReq=null;
    $('smOpportunityFundingConsent').checked=false;$('smOpportunityCancelConsent').checked=false;$('smOpportunityAutoLink').checked=false;
  }
  function openCapitalEditor(){
    const g=editableGroup();if(!g||opp.busy)return;
    revealOpportunitySettings();
    opp.fundingGroup=g.id;opp.fundingBasis=fundingBasis(g);opp.linked=g.linkedOrder||null;opp.eligible=opp.linked?[opp.linked]:[];opp.eligibleLoaded=false;opp.eligibleReq=null;opp.funding=null;opp.linkChoiceMade=!!opp.linked;opp.budgetEdited=true;
    $('smOpportunityBudget').value=fmt(g.budget);$('smOpportunityAutoLink').checked=g.autoLink===true;
    $('smOpportunityFundingConsent').checked=false;$('smOpportunityCancelConsent').checked=false;$('smOpportunityConsent').checked=false;
    renderEligibleOrders();opportunityControls();void loadEligibleOrders();
  }
  function reconcileOpportunityDraft(){
    const active=activeGroup(),editing=editableGroup(),id=editing?.id||null;
    let changed=opp.draftGroup!==id;
    if(opp.draft.length&&(opp.draftGroup!==id||active&&!id)){
      opp.draft=[];opp.draftGroup=null;$('smOpportunityConsent').checked=false;changed=true;
      notice('smOpportunityStatus','O estado do grupo mudou. Marque novamente os preços que deseja adicionar.',true);
    }else if(editing&&opp.draft.length){
      const existing=new Set([...editing.targets.map(t=>t.symbol),...(editing.linkedOrder?[editing.linkedOrder.symbol]:[])]);
      const remaining=opp.draft.filter(t=>!existing.has(t.symbol));
      if(remaining.length!==opp.draft.length){opp.draft=remaining;$('smOpportunityConsent').checked=false;changed=true;notice('smOpportunityStatus','Alvos já registrados foram retirados da seleção. Revise os restantes.');}
    }
    if(opp.fundingGroup&&(!editing||opp.fundingBasis!==fundingBasis(editing))){closeCapitalEditor();notice('smOpportunityStatus','O capital ou a ordem vinculada mudou. Abra novamente a configuração.',true);}
    if(active&&!activeFundingEditor()){opp.linked=null;opp.eligibleReq=null;$('smOpportunityCancelConsent').checked=false;}
    if(!opp.draft.length)opp.draftGroup=id;
    return changed;
  }
  const opportunityLabels={ARMED:'Aguardando alvo',SWITCHING:'Confirmando cancelamento da ordem vinculada',UNKNOWN:'Aguardando confirmação — não reenviar',FILLED:'Compra executada',PARTIAL:'Compra parcial',NO_FILL:'Sem execução',FAILED:'Recusada',CANCELLED:'Cancelado',EXPIRED:'Expirado'};
  function clearOpportunityLines(){for(const entry of opp.lines)try{globalThis.cpChartFills.removeLine(entry.series,entry.line);}catch(_){}opp.lines=[];}
  function renderOpportunityLines(){
    clearOpportunityLines();if(!state.candles||!state.chartData.length||opp.key!==oppKey()||!opp.loaded)return;
    for(const g of opp.groups.filter(g=>g.state==='ARMED'))for(const t of g.targets.filter(t=>t.symbol===state.pair?.id)){
      const price=Number(t.price);if(!Number.isFinite(price)||price<=0)continue;
      try{opp.lines.push({series:state.candles,line:globalThis.cpChartFills.createLine(state.candles,globalThis.cpChartFills.priceLine({price,title:'ALVO DO GRUPO',color:'#c98a26',lineWidth:1,lineStyle:2,axisLabelVisible:true}))});}catch(_){}
    }
  }
  function syncOpportunityAccount(){
    const key=oppKey();if(opp.key===key)return;
    $('smOpportunityCustomPrice').value='';opp.key=key;opp.draft=[];opp.draftGroup=null;opp.groups=[];opp.loaded=false;opp.request=null;opp.busy=false;opp.linked=null;opp.eligible=[];opp.eligibleReq=null;opp.eligibleLoaded=false;opp.funding=null;opp.fundingAttempted=false;opp.fundingFetchedAt=0;opp.linkChoiceMade=false;opp.budgetEdited=false;opp.fundingGroup=null;opp.fundingBasis=null;$('smOpportunityAutoLink').checked=false;$('smOpportunityFundingConsent').checked=false;
    $('smOpportunityBudget').value='';$('smOpportunityConsent').checked=false;notice('smOpportunityStatus');$('smOpportunityCancelConsent').checked=false;renderEligibleOrders();renderOpportunityDraft();renderOpportunityGroups();renderOpportunityLines();
  }
  // Exact decimal arithmetic for amounts displayed and filled in the form.
  function fundingUnits(value){
    const s=String(value??'').trim().replace(',','.');
    if(!/^\d{1,30}(?:\.\d{1,18})?$/.test(s))return null;
    const [whole,fraction='']=s.split('.');return BigInt(whole)*10n**18n+BigInt(fraction.padEnd(18,'0'));
  }
  function fundingText(n){const scale=10n**18n,f=(n%scale).toString().padStart(18,'0').replace(/0+$/,'');return String(n/scale)+(f?'.'+f:'');}
  function usableFunding(){
    const f=opp.funding;if(!f)return null;
    const free=fundingUnits(f.free),locked=fundingUnits(f.locked),reserve=opp.linked?fundingUnits(opp.linked.reserved):0n;
    if(free===null||locked===null||reserve===null)return null;
    return fundingText(free+(reserve<locked?reserve:locked));
  }
  function fillOpportunityMax(){
    if(activeGroup()&&!activeFundingEditor())return;
    const usable=usableFunding()??opp.linked?.reserved;
    if(usable==null||fundingUnits(usable)===null)return;
    const val=fmt(usable);
    if($('smOpportunityBudget').value!==val){$('smOpportunityBudget').value=val;$('smOpportunityConsent').checked=false;$('smOpportunityFundingConsent').checked=false;}
    opp.budgetEdited=false;
  }
  function renderOpportunityFunding(){
    const f=opp.funding,usable=usableFunding();
    for(const [id,v] of [['smFundingTotal',f?.total],['smFundingFree',f?.free],['smFundingLocked',f?.locked],['smFundingUsable',usable]]){
      show(id,v==null?'—':fmt(v)+' USDT');showBrl(id+'Brl',v,'USDT');
    }
    $('smFundingMax').disabled=opp.busy||!!activeGroup()&&!activeFundingEditor()||usable==null||fundingUnits(usable)===0n;
    const budget=fundingUnits($('smOpportunityBudget').value),max=fundingUnits(usable);
    const message=opp.eligibleReq?'Consultando saldo e compras abertas...':!f?'Saldo Spot ainda não confirmado. Atualize para consultar.':budget!==null&&max!==null&&budget>max?'Capital informado acima do valor utilizável. Selecione uma ordem elegível ou ajuste o valor.':opp.linked?'Inclui saldo livre e a reserva da compra selecionada. O capital reservado só será liberado após cancelamento confirmado.':fundingUnits(f.locked)>0n?'Saldo reservado não é saldo livre. Selecione uma compra elegível para reaproveitá-lo sem cancelá-la agora.':'Capital utilizável corresponde ao saldo livre.';
    show('smFundingStatus',message);
  }
  function resetOpportunityFunding(){
    opp.funding=null;opp.fundingAttempted=false;opp.fundingFetchedAt=0;opp.fundingGroup=null;opp.fundingBasis=null;$('smOpportunityAutoLink').checked=false;$('smOpportunityFundingConsent').checked=false;opp.eligibleLoaded=false;opp.eligible=[];opp.eligibleReq=null;opp.linked=null;opp.linkChoiceMade=false;opp.budgetEdited=false;
    $('smOpportunityBudget').value='';$('smOpportunityConsent').checked=false;$('smOpportunityCancelConsent').checked=false;renderEligibleOrders();
  }
  function linkedOrderKey(o){return o.symbol+':'+o.orderId;}
  function renderEligibleOrders(){
    const select=$('smOpportunityLinked'),empty=el('option','','Nenhuma · usar apenas saldo livre');empty.value='';select.replaceChildren(empty);
    for(const o of [...opp.eligible,...(opp.linked&&!opp.eligible.some(x=>linkedOrderKey(x)===linkedOrderKey(opp.linked))?[opp.linked]:[])]){const option=el('option','',o.symbol.replace(/USDT$/,'/USDT')+' · '+fmt(o.price)+' USDT · '+fmt(o.reserved)+' USDT reservado · #'+o.orderId);option.value=linkedOrderKey(o);select.append(option);}
    select.value=opp.linked?linkedOrderKey(opp.linked):'';
    if(opp.linked||$('smOpportunityAutoLink').checked)$('smOpportunityLinkSettings').open=true;
    $('smOpportunityCancelLabel').hidden=!opp.linked;
    show('smOpportunityLinkedStatus',opp.linked?fmt(opp.linked.reserved)+' USDT reservados · '+brl(opp.linked.reserved,'USDT')+' · compra limite #'+opp.linked.orderId+' · confirme a autorização abaixo para vincular':opp.eligibleLoaded?(opp.eligible.length?'Selecione uma compra aberta para usar o saldo quando outro alvo vencer.':'Nenhuma compra limite elegível sem execução.'):'Sem ordem vinculada. Busque as ordens abertas se desejar aproveitar capital reservado.');
    opportunityControls();
  }
  async function loadEligibleOrders(){
    syncOpportunityAccount();const key=opp.key;if(!key||opp.eligibleReq||opp.busy||activeGroup()&&!activeFundingEditor())return;
    const req={};opp.eligibleReq=req;opp.fundingAttempted=true;opportunityControls();
    show('smOpportunityLinkedStatus','Consultando compras limite abertas...');
    try{
      const d=await api('/opportunities/eligible-orders?'+qs({accountId:key}));if(opp.key!==key||opp.eligibleReq!==req)return;
      const previousLink=opp.linked?linkedOrderKey(opp.linked):'';
      opp.eligible=Array.isArray(d.orders)?d.orders:[];opp.eligibleLoaded=d.ordersAvailable!==false;opp.fundingFetchedAt=Date.now();
      opp.funding=d.funding&&['free','locked','total'].every(k=>fundingUnits(d.funding[k])!==null)?d.funding:null;
      if(opp.linked){
        const fresh=opp.eligible.find(o=>linkedOrderKey(o)===linkedOrderKey(opp.linked));
        if(!fresh||fresh.price!==opp.linked.price||fresh.quantity!==opp.linked.quantity||fresh.clientId!==opp.linked.clientId){if(!activeFundingEditor()||!editableGroup()?.linkedOrder)opp.linked=null;opp.linkChoiceMade=true;$('smOpportunityCancelConsent').checked=false;$('smOpportunityConsent').checked=false;$('smOpportunityFundingConsent').checked=false;}else opp.linked=fresh;
      }
      // A unique eligible order is only preselected in the form. It is never
      // authorized until the user explicitly checks both real-trade consents.
      if(!opp.linked&&!opp.linkChoiceMade&&opp.eligibleLoaded&&opp.eligible.length===1&&!opp.draft.some(t=>t.symbol===opp.eligible[0].symbol)&&!editableGroup()?.targets.some(t=>t.symbol===opp.eligible[0].symbol)){
        opp.linked=opp.eligible[0];$('smOpportunityCancelConsent').checked=false;$('smOpportunityConsent').checked=false;
      }
      if(!opp.budgetEdited)fillOpportunityMax();
      renderEligibleOrders();if(!opp.eligibleLoaded)show('smOpportunityLinkedStatus','Compras abertas indisponíveis. Atualize antes de vincular uma ordem.');
      if(previousLink!==(opp.linked?linkedOrderKey(opp.linked):''))renderOpportunityDraft();
    }catch(e){if(opp.key===key&&opp.eligibleReq===req){opp.eligible=[];opp.eligibleLoaded=false;opp.funding=null;if(!activeFundingEditor()||!editableGroup()?.linkedOrder)opp.linked=null;$('smOpportunityCancelConsent').checked=false;$('smOpportunityConsent').checked=false;renderEligibleOrders();show('smOpportunityLinkedStatus',e.message||'Ordens indisponíveis.');}}
    finally{if(opp.eligibleReq===req){opp.eligibleReq=null;opportunityControls();}}
  }
  function chooseLinkedOrder(){
    if(activeGroup()&&(!activeFundingEditor()||editableGroup()?.linkedOrder))return;
    const o=opp.eligible.find(o=>linkedOrderKey(o)===$('smOpportunityLinked').value)||null;
    opp.linkChoiceMade=true;opp.linked=o;$('smOpportunityConsent').checked=false;$('smOpportunityFundingConsent').checked=false;$('smOpportunityCancelConsent').checked=false;
    if(o)opp.draft=opp.draft.filter(t=>t.symbol!==o.symbol);
    if(!opp.budgetEdited)fillOpportunityMax();
    renderEligibleOrders();renderOpportunityDraft();
  }
  function opportunityControls(){
    const key=oppKey(),active=activeGroup(),editing=editableGroup(),fundingEditor=activeFundingEditor();
    show('smOpportunityAccount',key?'Binance Spot · '+selectedAccount().name:'Selecione uma API Binance Spot.');
    $('smOpportunityCreateFields').hidden=!!active&&!fundingEditor;
    $('smOpportunityFundingToolbar').hidden=!editing;
    $('smOpportunityEditCapital').hidden=fundingEditor;
    $('smOpportunityEditCapital').disabled=opp.busy;
    $('smOpportunityCloseCapital').hidden=!fundingEditor;
    $('smOpportunityCloseCapital').disabled=opp.busy;
    $('smOpportunityFundingEditActions').hidden=!fundingEditor;
    $('smOpportunityHoursLabel').hidden=!!active;
    $('smOpportunityActiveSummary').hidden=!active;
    renderOpportunitySummary(active,editing);
    show('smOpportunityConfigSummary',fundingEditor?'Editar capital e vínculo':active?'+ Adicionar alvos':'+ Configurar compra');
    show('smOpportunityTargetHeading',(editing?'Novos alvos':'Alvos selecionados')+' ('+opp.draft.length+')');
    $('smOpportunityTargetPicker').hidden=fundingEditor;
    show('smOpportunityConsentText',editing?'Autorizo estes novos alvos no grupo real, com capital, validade e vínculo atuais.':'Autorizo uma tentativa de compra real até o capital informado nesta conta.');
    show('smOpportunityArm',editing?'Confirmar novos alvos':'Ativar compra real');
    $('smOpportunityBrl').textContent=brl(String($('smOpportunityBudget').value).replace(',','.'),'USDT');
    renderOpportunityFunding();
    show('smOpportunityLinkSummary',opp.linked?'Compra vinculada: '+opp.linked.symbol.replace(/USDT$/,'/USDT')+' · '+fmt(opp.linked.price)+' USDT':$('smOpportunityAutoLink').checked?'Vínculo automático autorizado':'Vincular compra aberta (opcional)');
    const budget=fundingUnits($('smOpportunityBudget').value),max=fundingUnits(usableFunding()),invalidBudget=(!active||fundingEditor)&&(budget===null||budget<=0n||max!==null&&budget>max);
    $('smOpportunitySaveCapital').disabled=!fundingEditor||opp.busy||!opp.loaded||invalidBudget||!$('smOpportunityFundingConsent').checked||!!opp.linked&&!$('smOpportunityCancelConsent').checked;
    show('smOpportunityDraftCount',opp.draft.length+' alvo(s)');$('smOpportunityDraftCount').hidden=!opp.draft.length;show('smActiveGroupCount',active?(active.targets?.length||0)+' alvo(s)':'—');$('smActiveGroupCount').hidden=!active;
    renderOpportunityPicker();
    $('smOpportunityArm').hidden=fundingEditor;
    $('smOpportunityConsent').closest('label').hidden=fundingEditor;
    $('smOpportunityImmediateWarning').hidden=fundingEditor;
    $('smOpportunityArm').disabled=!key||!opp.loaded||opp.busy||fundingEditor||!!active&&!editing||!!invalidBudget||!validOpportunityDraft()||opp.draftGroup!==(editing?.id||null)||!$('smOpportunityConsent').checked||!active&&!!opp.linked&&!$('smOpportunityCancelConsent').checked;
    $('smOpportunityBudget').disabled=!!active&&!fundingEditor||opp.busy;
    $('smOpportunityHours').disabled=!!active||opp.busy;
    $('smOpportunityFindOrders').disabled=!key||opp.busy||!!active&&!fundingEditor||!!opp.eligibleReq;
    $('smOpportunityLinked').disabled=!key||opp.busy||!!active&&!fundingEditor||!!editing?.linkedOrder||!!opp.eligibleReq||!opp.eligible.length;
    $('smOpportunityAutoLink').disabled=opp.busy||!!active&&!fundingEditor;
    $('smOpportunityRefresh').disabled=!key||opp.busy;
    for(const control of $('smOpportunityRows').querySelectorAll('input,button'))control.disabled=opp.busy;
  }
  function validTargetPrice(value){
    const units=fundingUnits(value);
    return units!==null&&units>0n;
  }
  function validOpportunityDraft(){return opp.draft.length>0&&opp.draft.every(t=>validTargetPrice(t.price));}
  function targetBlockReason(p){
    const active=activeGroup(),editing=editableGroup();
    if(!oppKey()||opp.key!==oppKey())return 'Selecione uma API Binance Spot.';
    if(!opp.loaded)return 'Aguarde a consulta dos grupos.';
    if(opp.busy||active&&!editing)return 'Aguarde a confirmação do grupo.';
    if(activeFundingEditor())return 'Conclua a edição do capital antes de selecionar alvos.';
    if(p?.quote!=='USDT'||!state.pairs.some(x=>x.id===p.id&&x.quote==='USDT'))return 'Selecione um par USDT disponível.';
    if(p.id===(editing?.linkedOrder||opp.linked)?.symbol)return 'Esta moeda já é a compra vinculada.';
    if(editing?.targets.some(t=>t.symbol===p.id))return 'Esta moeda já possui um alvo ativo. Cancele-o na lista para selecionar outro.';
    return '';
  }
  function opportunityTargetTicker(p){
    if(!p)return null;
    if(p.id===state.pair?.id&&state.quote&&Date.now()-state.lastSnapshot<60000)return state.quote;
    return !state.lowCatalogError&&state.lowCatalogAt&&Date.now()-state.lowCatalogAt<60000?state.pairs.find(x=>x.id===p.id)?.ticker:null;
  }
  function renderOpportunitySummary(active,editing){
    const summary=$('smOpportunityActiveSummary');summary.replaceChildren();
    if(!active)return;
    if(!editing){summary.append(el('strong','','Grupo em confirmação. Aguarde.'));return;}
    const metric=(label,value,hint)=>{const node=el('div','sm-opp-metric');node.append(el('span','',label),el('strong','',value));if(hint)node.append(el('small','',hint));return node;};
    summary.append(metric('Capital do grupo',brl(editing.budget,'USDT'),fmt(editing.budget)+' USDT'),metric('Alvos ativos',String(editing.targets.length),'Até '+new Date(editing.expiresAt).toLocaleString('pt-BR')),metric('Compra vinculada',editing.linkedOrder?editing.linkedOrder.symbol.replace(/USDT$/,'/USDT'):'Nenhuma',editing.linkedOrder?fmt(editing.linkedOrder.price)+' USDT':editing.autoLink?'Vínculo automático autorizado':'Saldo livre'));
  }
  function renderOpportunityPicker(){
    const select=$('smOpportunityPair'),p=state.exchange==='binance'&&state.pair?.quote==='USDT'?state.pair:null;
    const pairs=state.exchange==='binance'?state.pairs.filter(x=>x.quote==='USDT'):[];
    const key=pairs.map(x=>x.id).sort().join('|');
    if(select.dataset.catalog!==key){
      select.dataset.catalog=key;
      const placeholder=el('option','','Selecione o par');placeholder.value='';
      const options=[...pairs].sort((a,b)=>a.base.localeCompare(b.base)).map(x=>{const o=el('option','',x.base+'/USDT');o.value=x.id;return o;});
      select.replaceChildren(placeholder,...options);
    }
    const symbol=state.exchange==='binance'?p?.id||'':'';
    if(select.dataset.symbol!==symbol){select.dataset.symbol=symbol;$('smOpportunityCustomPrice').value='';}
    if(select.value!==symbol)select.value=symbol;
    select.disabled=!oppKey()||opp.busy||!pairs.length;
    $('smOpportunityChart').disabled=!p;
    const ticker=opportunityTargetTicker(p),reason=targetBlockReason(p),draft=opp.draft.find(t=>t.symbol===p?.id);
    const last=Number(ticker?.last)>0?ticker.last:null;
    show('smOpportunityCurrent',last===null?'—':fmt(last)+' USDT');showBrl('smOpportunityCurrentBrl',last,'USDT');
    for(const button of $('smOpportunityTargetPicker').querySelectorAll('[data-low-hours]')){
      const h=Number(button.dataset.lowHours),level=lowLevel(p,ticker,h),price=level?fmt(level.raw):'';
      button.dataset.price=price;
      button.querySelector('strong').textContent=level?price+' USDT':'—';
      button.querySelector('small').textContent=level?brl(level.raw,'USDT')+' · '+pct(level.distance)+' acima'+(level.source==='hourly'?' (aprox.)':''):'Sem dados';
      button.disabled=!!reason||!level;
      button.setAttribute('aria-pressed',String(!!level&&!!draft&&draft.presetHour===h&&fundingUnits(draft.price)===fundingUnits(price)));
    }
    const manual=$('smOpportunityCustomPrice');
    manual.disabled=!!reason;
    $('smOpportunityAdd').disabled=!!reason||!validTargetPrice(manual.value);
    show('smOpportunityPickerStatus',reason|| (draft?'Selecionado: '+String(draft.price)+' USDT · escolha outro preço para alterar.':'Toque em uma mínima ou digite o preço. Nenhuma ordem é enviada agora.'));
  }
  function selectRadarOpportunity(symbol,h,displayed,epoch){
    if(epoch!==state.catalogEpoch||state.lowCatalogError||!state.lowCatalogAt||Date.now()-state.lowCatalogAt>=60000){notice('smNearLowStatus','Cotações desatualizadas. Atualize antes de selecionar.',true);return;}
    const row=nearLowRows(state.pairs).find(r=>r.p.id===symbol),level=row?.levels.find(w=>w.h===h)?.level;
    if(!level||fundingUnits(level.raw)!==fundingUnits(displayed)){renderNearLows();notice('smNearLowStatus','A mínima mudou. Revise o preço atualizado.',true);return;}
    if(targetBlockReason(row.p)){revealOpportunitySettings();notice('smOpportunityStatus',targetBlockReason(row.p),true);$('smOpportunityPanel').scrollIntoView({behavior:'smooth',block:'start'});return;}
    selectPair(row.p);addOpportunityTarget(row.p,fmt(displayed),{presetHour:h});
  }
  function renderOpportunityDraft(){
    const box=$('smOpportunityRows');box.replaceChildren();
    if(!opp.draft.length)box.append(el('p','sm-muted','Nenhum novo alvo. Escolha um preço acima.'));
    for(const t of opp.draft){
      const row=el('div','sm-opportunity-row'),name=el('strong','',t.symbol.replace(/USDT$/,'/USDT')),price=el('div','sm-opp-draft-price'),input=el('input'),remove=el('button','sm-btn','Remover'),converted=el('small','sm-brl',brl(String(t.price).replace(',','.'),'USDT'));
      input.type='text';input.inputMode='decimal';input.maxLength=40;input.value=t.price;input.setAttribute('aria-label','Preço-alvo '+t.symbol+' USDT');
      input.addEventListener('keydown',e=>{if(e.key==='Enter')e.preventDefault();});
      input.addEventListener('input',()=>{t.price=input.value;t.presetHour=null;converted.textContent=brl(String(t.price).replace(',','.'),'USDT');$('smOpportunityConsent').checked=false;opportunityControls();});
      remove.type='button';remove.onclick=()=>{if(opp.busy)return;opp.draft=opp.draft.filter(x=>x!==t);$('smOpportunityConsent').checked=false;renderOpportunityDraft();};
      price.append(input,converted);row.append(name,price,remove);box.append(row);
    }
    opportunityControls();
  }
  function addOpportunityTarget(p,price,{scroll=true,presetHour=null}={}){
    syncOpportunityAccount();
    revealOpportunitySettings();
    const reason=targetBlockReason(p);
    if(reason||!validTargetPrice(price)){notice('smOpportunityStatus',reason||'Informe um preço positivo válido.',true);if(scroll)$('smOpportunityPanel').scrollIntoView({behavior:'smooth',block:'start'});return false;}
    const active=activeGroup(),editing=editableGroup();
    reconcileOpportunityDraft();opp.draftGroup=editing?.id||null;
    const old=opp.draft.find(t=>t.symbol===p.id),exact=String(price).trim().replace(',','.');
    if(old){old.price=exact;old.presetHour=presetHour;}else opp.draft.push({symbol:p.id,price:exact,presetHour});
    $('smOpportunityConsent').checked=false;notice('smOpportunityStatus','');renderOpportunityDraft();
    if(scroll)$('smOpportunityPanel').scrollIntoView({behavior:'smooth',block:'start'});
    if(!active&&!opp.eligibleReq&&(!opp.eligibleLoaded||Date.now()-opp.fundingFetchedAt>15000))void loadEligibleOrders();
    return true;
  }
  // Distance from the last observed market quote, not from the target base.
  // Reaching a quote never implies that the real order has executed.
  function opportunityQuoteDistance(target,current){
    if(target==null||target===''||current==null||current==='')return null;
    const t=Number(target),c=Number(current);
    if(!Number.isFinite(t)||!Number.isFinite(c)||t<=0||c<=0)return null;
    if(c<=t)return {reached:true,percent:0};
    return {reached:false,percent:(c-t)/c*100};
  }
  function activeTargetQuote(symbol,now=Date.now()){
    if(state.exchange!=='binance')return null;
    const valid=(q,at)=>q?.last!=null&&Number.isFinite(Number(q.last))&&Number(q.last)>0&&Number.isFinite(at)&&at>0&&at<=now+5000&&now-at<60000;
    const catalog=state.pairs.find(p=>p.id===symbol&&p.quote==='USDT')?.ticker;
    const freshCatalog=!state.lowCatalogError&&valid(catalog,state.lowCatalogAt);
    const freshSnapshot=state.pair?.id===symbol&&state.pair?.quote==='USDT'&&valid(state.quote,state.lastSnapshot);
    if(freshSnapshot&&(!freshCatalog||state.lastSnapshot>=state.lowCatalogAt))return state.quote;
    return freshCatalog?catalog:null;
  }
  function updateOpportunityQuoteRow(line){
    const raw=activeTargetQuote(line.dataset.opportunityQuoteSymbol)?.last;
    const distance=opportunityQuoteDistance(line.dataset.opportunityQuoteTarget,raw);
    const current=line.querySelector('.sm-opp-live-price'),conversion=line.querySelector('.sm-opp-live-brl'),gap=line.querySelector('.sm-opp-live-gap');
    current.textContent=distance?fmt(raw)+' USDT':'—';
    conversion.textContent=distance?brl(raw,'USDT'):'Cotação indisponível';
    gap.className='sm-opp-live-gap'+(distance?.reached?' sm-opp-live-reached':distance&&distance.percent<=1?' sm-opp-live-near':'');
    gap.textContent=!distance?'—':distance.reached?'0,00% · No alvo':distance.percent<0.01?'< 0,01%':distance.percent.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})+'%';
    gap.title=distance?.reached?'Cotação no alvo ou abaixo. A execução ainda precisa ser confirmada.':'Queda percentual necessária a partir da cotação atual.';
  }
  function refreshOpportunityQuotes(){
    $('smOpportunityGroups').querySelectorAll('[data-opportunity-quote-symbol]').forEach(updateOpportunityQuoteRow);
  }
  function activeOpportunityQuoteRow(line,t){
    line.classList.add('sm-opp-live-row');line.dataset.opportunityQuoteSymbol=t.symbol;line.dataset.opportunityQuoteTarget=String(t.price);
    const metric=(label,node,small)=>{const box=el('div','sm-opp-live-metric');box.append(el('small','sm-opp-live-label',label),node);if(small)box.append(small);return box;};
    const identity=el('div','sm-opp-live-identity');identity.append(el('b','',t.symbol.replace(/USDT$/,'/USDT')),el('small','sm-opp-live-label','Aguardando'));
    line.append(identity,
      metric('Preço-alvo',el('strong','sm-opp-target-price',fmt(t.price)+' USDT'),brlNode(t.price,'USDT')),
      metric('Preço agora',el('b','sm-opp-live-price','—'),el('small','sm-opp-live-brl','—')),
      metric('Falta cair',el('b','sm-opp-live-gap','—')));
    updateOpportunityQuoteRow(line);
  }
  function renderOpportunityGroups(){
    const box=$('smOpportunityGroups'),history=$('smOpportunityHistory');box.replaceChildren();history.replaceChildren();
    for(const g of opp.groups){
      const card=el('section','sm-opportunity-group'),head=el('div','sm-card-head'),details=el('div');
      details.append(el('strong','',opportunityLabels[g.state]||g.state));if(!activeOpportunity(g))details.append(el('p','sm-muted',g.targets.length+' alvo(s)'+(g.linkedOrder?' + 1 compra vinculada':'')+' · '+fmt(g.budget)+' USDT · '+brl(g.budget,'USDT')+' · até '+new Date(g.expiresAt).toLocaleString('pt-BR')));
      head.append(details);if(g.state==='ARMED'){const b=el('button','sm-btn','Cancelar todos os alvos');b.type='button';b.disabled=opp.busy;b.onclick=()=>void cancelOpportunity(g.id);head.append(b);}
      card.append(head);if(g.linkedOrder){const o=g.linkedOrder;card.append(el('p','sm-muted','Ordem vinculada #'+o.orderId+' · '+o.symbol.replace(/USDT$/,'/USDT')+' a '+fmt(o.price)+' USDT · '+(g.winner?.source?'Executou primeiro':g.state==='ARMED'?'Mantida até outro alvo vencer':g.state==='SWITCHING'?'Verificando cancelamento':'Consulte situação na corretora')));}
      const targetList=el('div','sm-opportunity-group-targets');
      for(const t of g.targets){const line=el('div','sm-opportunity-result'),status=g.winner?(g.winner.symbol===t.symbol?' · Alvo vencedor':' · Desativado'):g.state==='ARMED'?' · Aguardando':' · Encerrado';
        if(g.state==='ARMED'&&!g.winner)activeOpportunityQuoteRow(line,t);
        else line.append(el('span','',t.symbol.replace(/USDT$/,'/USDT')),el('strong','',fmt(t.price)+' USDT'+status));
        const actions=el('div','sm-opportunity-target-actions'),p=state.pairs.find(p=>p.id===t.symbol);
        if(p){const b=el('button','sm-btn','Gráfico');b.type='button';b.onclick=()=>{selectPair(p);$('smChartStatus').scrollIntoView({behavior:'smooth',block:'center'});};actions.append(b);}
        if(g.state==='ARMED'){const b=el('button','sm-btn sm-opportunity-cancel-target','Cancelar alvo');b.type='button';b.disabled=opp.busy;b.setAttribute('aria-label','Cancelar apenas alvo '+t.symbol);b.onclick=()=>void cancelOpportunityTarget(g.id,t.symbol);actions.append(b);}
        line.append(actions);targetList.append(line);
      }
      for(const t of g.cancelledTargets||[]){const line=el('div','sm-opportunity-result sm-opportunity-target-cancelled');line.append(el('span','',t.symbol.replace(/USDT$/,'/USDT')),el('span','sm-muted',fmt(t.price)+' USDT · Cancelado individualmente'),el('span','sm-muted',new Date(t.cancelledAt).toLocaleString('pt-BR')));targetList.append(line);}
      card.append(targetList);
      if(g.reason)card.append(el('p','sm-muted',g.reason));
      if(g.clientId)card.append(el('p','sm-muted','Identificador: '+g.clientId+(g.spent?' · Executado: '+fmt(g.spent)+' USDT':'')));
      (activeOpportunity(g)?box:history).append(card);
    }
    $('smOpportunityHistoryDetails').hidden=!history.childElementCount;
    if(opp.loaded&&!box.childElementCount)box.append(el('p','sm-muted','Nenhum grupo ativo. Configure uma compra abaixo.'));
    opportunityControls();
  }
  async function loadOpportunities(){
    syncOpportunityAccount();const key=opp.key;if(!key||opp.request||opp.busy)return;
    const req={};opp.request=req;
    try{const d=await api('/opportunities?'+qs({accountId:key}));if(opp.key!==key||opp.request!==req)return;const prior=opp.groups.find(activeOpportunity);opp.groups=d.groups||[];opp.loaded=true;if(reconcileOpportunityDraft())renderOpportunityDraft();renderOpportunityGroups();renderOpportunityLines();if(prior&&!opp.groups.some(g=>g.id===prior.id&&activeOpportunity(g))){if(!activeGroup())resetOpportunityFunding();void loadHistory();void loadBalances();void loadChartFills(true);}if(!activeGroup()&&!opp.fundingAttempted)void loadEligibleOrders();}
    catch(e){if(opp.key===key&&opp.request===req){opp.loaded=false;renderOpportunityLines();opportunityControls();notice('smOpportunityStatus',e.message,true);}}
    finally{if(opp.request===req)opp.request=null;}
  }
  function opportunityFundingBody(){
    const autoLink=$('smOpportunityAutoLink').checked===true;
    return {budget:$('smOpportunityBudget').value,autoLink,...(autoLink?{autoCancelConfirmation:'AUTORIZAR VINCULO AUTOMATICO DE UMA COMPRA'}:{}),...(opp.linked?{linkedOrder:{symbol:opp.linked.symbol,orderId:opp.linked.orderId,price:opp.linked.price,quantity:opp.linked.quantity,clientId:opp.linked.clientId},cancelConfirmation:'AUTORIZAR CANCELAMENTO DA ORDEM VINCULADA'}:{})};
  }
  async function saveOpportunityCapital(){
    const key=opp.key,g=editableGroup(),budget=fundingUnits($('smOpportunityBudget').value),max=fundingUnits(usableFunding());
    if(!key||!g||!activeFundingEditor()||opp.fundingBasis!==fundingBasis(g)||!opp.loaded||opp.busy||budget===null||budget<=0n||max!==null&&budget>max||!$('smOpportunityFundingConsent').checked||opp.linked&&!$('smOpportunityCancelConsent').checked)return;
    opp.busy=true;opp.request=null;opportunityControls();notice('smOpportunityStatus','Validando capital e ordem de compra...');
    try{
      const d=await api('/opportunities/'+encodeURIComponent(g.id)+'/funding','POST',{accountId:key,...opportunityFundingBody(),expectedFunding:{budget:g.budget,autoLink:g.autoLink===true,linkedOrderId:g.linkedOrder?.orderId||null,linkedSymbol:g.linkedOrder?.symbol||null},confirmation:'ALTERAR CAPITAL DO GRUPO ATIVO'});
      if(opp.key!==key)return;
      opp.groups=opp.groups.map(o=>o.id===g.id?d.group:o);closeCapitalEditor();reconcileOpportunityDraft();renderOpportunityDraft();renderOpportunityGroups();renderOpportunityLines();notice('smOpportunityStatus','Capital e vínculo atualizados. Os preços-alvo anteriores continuam ativos.',false,true);
    }catch(e){if(opp.key===key){$('smOpportunityFundingConsent').checked=false;notice('smOpportunityStatus',e.message,true);}}
    finally{if(opp.key===key){opp.busy=false;opportunityControls();void loadOpportunities();}}
  }
  async function armOpportunity(e){
    e.preventDefault();syncOpportunityAccount();const key=opp.key,active=activeGroup(),editing=editableGroup();
    const budget=fundingUnits($('smOpportunityBudget').value),max=fundingUnits(usableFunding());
    if(!key||!opp.loaded||opp.busy||activeFundingEditor()||active&&!editing||!active&&(budget===null||budget<=0n||max!==null&&budget>max)||!validOpportunityDraft()||opp.draftGroup!==(editing?.id||null)||!$('smOpportunityConsent').checked||!active&&opp.linked&&!$('smOpportunityCancelConsent').checked)return;
    opp.busy=true;opp.request=null;opportunityControls();notice('smOpportunityStatus','Validando novos alvos e saldo...');
    const targets=opp.draft.map(t=>({symbol:t.symbol,price:t.price})),body=editing?{accountId:key,targets,confirmation:'ADICIONAR ALVOS AO GRUPO ATIVO'}:{accountId:key,...opportunityFundingBody(),hours:Number($('smOpportunityHours').value),targets,confirmation:'ATIVAR COMPRA AUTOMATICA'};
    try{
      const d=await api(editing?'/opportunities/'+encodeURIComponent(editing.id)+'/targets':'/opportunities','POST',body);
      if(opp.key!==key)return;
      opp.groups=editing?opp.groups.map(g=>g.id===editing.id?d.group:g):[d.group,...opp.groups];
      opp.draft=[];opp.draftGroup=d.group.id;opp.linked=null;$('smOpportunityCancelConsent').checked=false;$('smOpportunityConsent').checked=false;
      renderEligibleOrders();renderOpportunityDraft();renderOpportunityGroups();renderOpportunityLines();
      $('smOpportunitySettings').open=false;
      notice('smOpportunityStatus',editing?'Novos alvos adicionados ao mesmo grupo. Capital e validade mantidos.':'Grupo ativado. Aguardando o primeiro preço-alvo.',false,true);
    }catch(e){if(opp.key===key){opp.loaded=false;$('smOpportunityConsent').checked=false;notice('smOpportunityStatus',e.message+' Consulte os grupos antes de tentar novamente.',true);}}
    finally{if(opp.key===key){opp.busy=false;opportunityControls();void loadOpportunities();}}
  }
  async function cancelOpportunity(id){
    const key=opp.key;if(!key||opp.busy)return;opp.busy=true;opp.request=null;opportunityControls();
    try{const d=await api('/opportunities/'+encodeURIComponent(id)+'/cancel','POST',{accountId:key});if(opp.key!==key)return;opp.groups=opp.groups.map(g=>g.id===id?d.group:g);if(!activeGroup())resetOpportunityFunding();reconcileOpportunityDraft();renderOpportunityDraft();renderOpportunityGroups();renderOpportunityLines();notice('smOpportunityStatus','Grupo cancelado.',false,true);}
    catch(e){if(opp.key===key)notice('smOpportunityStatus',e.message,true);}
    finally{if(opp.key===key){opp.busy=false;opportunityControls();void loadOpportunities();}}
  }
  async function cancelOpportunityTarget(id,symbol){
    const key=opp.key,g=editableGroup();if(!key||opp.busy||g?.id!==id||!g.targets.some(t=>t.symbol===symbol))return;
    opp.busy=true;opp.request=null;renderOpportunityGroups();
    try{
      const d=await api('/opportunities/'+encodeURIComponent(id)+'/targets/'+encodeURIComponent(symbol)+'/cancel','POST',{accountId:key});
      if(opp.key!==key)return;
      opp.groups=opp.groups.map(g=>g.id===id?d.group:g);if(!activeGroup())resetOpportunityFunding();
      reconcileOpportunityDraft();renderOpportunityDraft();renderOpportunityGroups();renderOpportunityLines();
      notice('smOpportunityStatus',d.group.state==='ARMED'?symbol.replace(/USDT$/,'/USDT')+' cancelado. Os demais alvos permanecem ativos.':'Último alvo cancelado. A compra vinculada, se houver, permanece aberta.',false,true);
    }catch(e){if(opp.key===key)notice('smOpportunityStatus',e.message,true);}
    finally{if(opp.key===key){opp.busy=false;renderOpportunityGroups();void loadOpportunities();}}
  }
  $('smOpportunityPair').onchange=()=>{const p=state.pairs.find(x=>x.id===$('smOpportunityPair').value&&x.quote==='USDT');if(p&&state.exchange==='binance')selectPair(p);else renderOpportunityPicker();};
  $('smOpportunityChart').onclick=()=>{$('smChart').scrollIntoView({behavior:'smooth',block:'start'});};
  $('smOpportunityCustomPrice').addEventListener('input',renderOpportunityPicker);
  $('smOpportunityCustomPrice').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();if(!$('smOpportunityAdd').disabled)$('smOpportunityAdd').click();}});
  $('smOpportunityAdd').onclick=()=>{if(addOpportunityTarget(state.pair,$('smOpportunityCustomPrice').value,{scroll:false}))$('smOpportunityCustomPrice').value='';renderOpportunityPicker();};
  for(const button of $('smOpportunityTargetPicker').querySelectorAll('[data-low-hours]')){
    button.onclick=()=>{const level=lowLevel(state.pair,opportunityTargetTicker(state.pair),Number(button.dataset.lowHours));
      if(!level||fundingUnits(level.raw)!==fundingUnits(button.dataset.price)){renderOpportunityPicker();notice('smOpportunityStatus','A mínima mudou. Revise o preço atualizado.',true);return;}
      addOpportunityTarget(state.pair,button.dataset.price,{scroll:false,presetHour:Number(button.dataset.lowHours)});};
  }
  $('smOpportunityRefresh').onclick=()=>{void loadOpportunities();if(!activeGroup()||activeFundingEditor())void loadEligibleOrders();};
  $('smOpportunityEditCapital').onclick=openCapitalEditor;
  $('smOpportunityCloseCapital').onclick=()=>{closeCapitalEditor();opportunityControls();};
  $('smOpportunitySaveCapital').onclick=()=>void saveOpportunityCapital();
  $('smOpportunityFundingConsent').addEventListener('change',opportunityControls);
  $('smOpportunityAutoLink').addEventListener('change',()=>{$('smOpportunityConsent').checked=false;$('smOpportunityFundingConsent').checked=false;opportunityControls();});
  $('smFundingMax').onclick=()=>{fillOpportunityMax();opportunityControls();};
  $('smOpportunityFindOrders').onclick=()=>void loadEligibleOrders();
  $('smOpportunityLinked').addEventListener('change',chooseLinkedOrder);
  $('smOpportunityCancelConsent').addEventListener('change',()=>{$('smOpportunityFundingConsent').checked=false;opportunityControls();});
  $('smOpportunityForm').addEventListener('submit',armOpportunity);
  for(const id of ['smOpportunityBudget','smOpportunityHours'])$(id).addEventListener('input',()=>{if(id==='smOpportunityBudget')opp.budgetEdited=true;$('smOpportunityConsent').checked=false;$('smOpportunityFundingConsent').checked=false;opportunityControls();});
  $('smOpportunityConsent').addEventListener('change',opportunityControls);
  for(const [name,[button]] of Object.entries(WORKSPACE_PANELS))$(button).addEventListener('click',()=>setWorkspacePanel(state.workspacePanel===name?'trade':name));
  $('smFirstTargetJump').addEventListener('click',()=>{setWorkspacePanel('trade');if(!activeGroup())$('smOpportunitySettings').open=true;});
  for(const id of ['smMainAlertLink','smMainHistoryLink'])$(id).addEventListener('click',closeDiscoveryForTrade);
  if(window.matchMedia?.('(max-width:720px)').matches)$('smPairDisclosure').open=false;
  setWorkspacePanel(location.hash==='#smNearLowPanel'?'lows':'trade');
  $('smExchange').addEventListener('change',()=>{state.exchange=$('smExchange').value;state.account='';state.catalogEpoch++;state.radar=null;state.radarBusy=null;state.radarPage=0;renderRadar();void loadRadar();state.catalogBusy=false;state.pairs=[];state.lowCatalogAt=0;state.lowCatalogError=false;state.lowPage=0;state.lowWindows.clear();state.lowWindowRequest=null;state.lowSignals.clear();state.lowSignalsRequest=null;state.assets=new Map();state.assetStatus='loading';state.assetUpdatedAt=0;renderNearLows();clearRates();show('smCapStatus','Consultando capitalização...');show('smFxStatus','Consultando conversão em reais...');state.page=0;clearTape();renderMovers();$('smSearch').value='';clearPair('Consultando '+labels[state.exchange]+'...');updateQuotes();$('smQuote').replaceChildren(new Option('USDT','USDT',true,true),new Option('Todas as cotações',''));updateAccountOptions();syncOpportunityAccount();void loadOpportunities();void loadCatalog(true);void loadBalances();void loadHistory();});
  $('smAccount').addEventListener('change',()=>{state.account=$('smAccount').value;renderPosition();state.pendingChartBuy=null;cleanForm();bindChartOrders();show('smTradeAccount',selectedAccount()?labels[state.exchange]+' · '+selectedAccount().name:'Selecione uma conta cadastrada.');void loadBalances();void loadHistory();void loadChartFills();void loadChartOpenBuys();syncOpportunityAccount();void loadOpportunities();renderLow24h();});
  $('smAccountsRefresh').addEventListener('click',()=>void loadAccounts());
  $('smBalanceRefresh').addEventListener('click',()=>void loadBalances());
  $('smHistoryRefresh').addEventListener('click',()=>{void loadHistory();void loadChartOpenBuys(true);});
  $('smSearch').addEventListener('input',()=>{$('smPairDisclosure').open=true;state.page=0;renderPairs();});
  for(const id of ['smQuote','smSort','smOnlyFav','smOnlyRadar'])$(id).addEventListener('change',()=>{state.page=0;renderPairs();if(id==='smQuote'){const q=$('smQuote').value;const next=q&&state.pair?.quote!==q?(state.pairs.find(p=>p.base===state.pair?.base&&p.quote===q)||sortPairs(state.pairs.filter(p=>p.quote===q),'cap')[0]):null;if(next)selectPair(next);renderTape();}});
  $('smPrev').addEventListener('click',()=>{state.page--;renderPairs();$('smPairs').scrollTop=0;});$('smNext').addEventListener('click',()=>{state.page++;renderPairs();$('smPairs').scrollTop=0;});
  $('smTapePause').addEventListener('click',()=>{const b=$('smTapePause'),paused=b.getAttribute('aria-pressed')!=='true';b.setAttribute('aria-pressed',String(paused));b.setAttribute('aria-label',paused?'Retomar cotações':'Pausar cotações');b.textContent=paused?'▶':'Ⅱ';$('smTapeTrack').classList.toggle('sm-tape-paused',paused);});
  $('smFavorite').addEventListener('click',()=>{if(state.pair)toggleFav(state.pair);});
  $('smPeriods').addEventListener('click',e=>{const b=e.target.closest('[data-period]');if(b)setIntervalValue(b.dataset.period);});
  $('smMaToggle').addEventListener('change',()=>state.maSeries.forEach(s=>s.applyOptions({visible:$('smMaToggle').checked})));
  $('smShowFills').addEventListener('change',()=>{state.fillRenderKey="";renderChartFills();if($('smShowFills').checked)void loadChartFills();});
  $('smFillRefresh').addEventListener('click',()=>{void loadChartFills(true);void loadChartOpenBuys(true);});
  $('smShowPositionEntry').addEventListener('change',renderPosition);
  $('smPositionRefresh').addEventListener('click',()=>void loadPosition(true));
  $('smShowOpenBuys').addEventListener('change',()=>{renderOpenBuys();if($('smShowOpenBuys').checked)void loadChartOpenBuys(true);});
  for(const w of LOW_WINDOWS){$('smShowLow'+w.h+'h').addEventListener('change',renderLow24h);$('smLow'+w.h+'Target').addEventListener('click',()=>markLowTarget(w.h));}

  $('smAnalyze').addEventListener('click',runAnalysis);$('smClearAnalysis').addEventListener('click',clearAnalysis);
  for(const [id,sort] of [['smAllUp','up'],['smAllDown','down']])$(id).addEventListener('click',()=>{$('smQuote').value='USDT';$('smSort').value=sort;$('smSearch').value='';$('smOnlyFav').checked=false;$('smOnlyRadar').checked=false;state.page=0;closeDiscoveryForTrade();$('smPairDisclosure').open=true;renderPairs();renderTape();$('smPairs').scrollTop=0;});
  $('smApiRecheck').addEventListener('click',()=>void loadBalances());
  $('smRadarRefresh').addEventListener('click',()=>void loadRadar());
  $('smRadarPrev').addEventListener('click',()=>{state.radarPage--;renderRadar();});
  $('smRadarNext').addEventListener('click',()=>{state.radarPage++;renderRadar();});
  $('smNearLowRefresh').addEventListener('click',()=>{void loadCatalog();void loadAssets();void loadLowWindows(true);});
  $('smNearLowPeriod').addEventListener('change',()=>{state.lowPeriod=$('smNearLowPeriod').value;state.lowPage=0;renderNearLows();void loadLowWindows();void loadNearLowSignals();});
  $('smNearLowPrev').addEventListener('click',()=>{state.lowPage--;renderNearLows();});
  $('smNearLowNext').addEventListener('click',()=>{state.lowPage++;renderNearLows();});
  $('smQuickBuy').addEventListener('click',()=>quickOrder('BUY'));
  $('smQuickSell').addEventListener('click',()=>quickOrder('SELL'));
  $('smSimBuy').addEventListener('click',()=>quickSimulation('BUY'));
  $('smSimSell').addEventListener('click',()=>quickSimulation('SELL'));
  $('smView').addEventListener('change',()=>setView($('smView').value));
  setView(localStorage.getItem('cp_spot_view')||'full');
  $('smFit').addEventListener('click',()=>{state.chart?.timeScale().fitContent();state.chart?.priceScale('right').applyOptions({autoScale:true});});
  root.querySelectorAll('[data-type]').forEach(b=>b.addEventListener('click',()=>setType(b.dataset.type)));
  $('smPercentages').querySelectorAll('[data-pct]').forEach(b=>b.addEventListener('click',()=>percentBudget(b.dataset.pct)));
  $('smAllocationRange').addEventListener('input',e=>percentBudget(e.target.value));
  ['smBudget','smPrice','smQuantity'].forEach(id=>$(id).addEventListener('input',()=>allocationEdited(id)));
  $('smBuyForm').addEventListener('submit',preview);
  $('smConfirmClose').addEventListener('click',()=>{if(!state.submitting)invalidatePreview();});
  $('smConfirmDialog').addEventListener('cancel',e=>{if(state.submitting)e.preventDefault();else invalidatePreview();});
  $('smConsent').addEventListener('change',()=>{$('smConfirm').disabled=!state.preview||!$('smConsent').checked||Date.now()>=state.preview.expires||state.submitting;});
  $('smConfirm').addEventListener('click',confirmBuy);
  function start(){if(state.started)return;state.started=true;$('smOnlyFav').checked=false;void loadAccounts();void loadCatalog(true);void loadNews();void loadRadar();}
  if(window.IntersectionObserver){new IntersectionObserver(entries=>{state.visible=entries.some(e=>e.isIntersecting);root.dataset.marketVisible=String(state.visible);if(state.visible){start();if(Date.now()-state.lastSnapshot>7000)void loadSnapshot();}},{rootMargin:'100px'}).observe(root);}
  else{state.visible=true;root.dataset.marketVisible='true';start();}
  start();
  setInterval(()=>{if(state.started&&state.visible&&!document.hidden){refreshOpportunityQuotes();void loadSnapshot();}if(state.preview&&Date.now()>=state.preview.expires){$('smConfirm').disabled=true;notice('smConfirmationStatus','A prévia expirou. Feche e revise a ordem novamente.',true);}},6000);
  setInterval(()=>{if(state.started&&state.visible&&!document.hidden){void loadCatalog();void loadRates();if(state.analysis)renderAnalysis(state.analysis);}},15000);
  setInterval(()=>{if(state.started&&state.visible&&!document.hidden){void loadChartFills();void loadChartOpenBuys();void loadOpportunities();void loadPosition();}},30000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&state.started){refreshOpportunityQuotes();void loadCatalog();}});
  setInterval(()=>{if(!document.hidden){void loadNews();void loadAssets();}},180000);
  setInterval(()=>{if(state.started&&state.visible&&!document.hidden)void loadRadar();},120000);
})();
