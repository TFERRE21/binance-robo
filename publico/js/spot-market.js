/* CriptoPro Market Spot. Public quotes are independent of private orders. */
(() => {
  'use strict';
  const root=document.getElementById('spotMarketSection');if(!root)return;
  const $=id=>document.getElementById(id),el=(tag,cls,txt)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(txt!==undefined)n.textContent=String(txt);return n;};
  const show=(id,value)=>{$(id).textContent=value??'—';};
  const notice=(id,message='',error=false,ok=false)=>{const n=$(id);n.textContent=message;n.dataset.error=String(error);n.dataset.ok=String(ok);};
  const endpoints='/api/panel/spot-market';
  const qs=o=>new URLSearchParams(o).toString();
  const state={exchange:'binance',account:'',accounts:[],exchanges:[],pairs:[],pair:null,interval:'15m',type:'MARKET',page:0,visible:false,started:false,catalogEpoch:0,selectionEpoch:0,balanceEpoch:0,historyEpoch:0,formEpoch:0,snapshotBusy:false,catalogBusy:false,accountsEpoch:0,balances:null,quote:null,preview:null,submitting:false,previewBusy:false,chart:null,candles:null,volume:null,chartKey:'',lastCandle:null,chartData:[],lastSnapshot:0};
  const labels={binance:'Binance',bybit:'Bybit',okx:'OKX',kucoin:'KuCoin',bitget:'Bitget'};
  const PAGE=50;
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
  function updateButton(){$('smPreview').disabled=!enabled();$('smPercentages').querySelectorAll('button').forEach(b=>b.disabled=!state.balances);}
  async function api(path,method='GET',body){
    const token=localStorage.getItem('token');if(!token)throw new Error('Entre novamente para acessar o mercado.');
    const opts={method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},cache:'no-store',signal:AbortSignal.timeout(method==='GET'?20000:90000)};
    if(body!==undefined)opts.body=JSON.stringify(body);
    let r,d;try{r=await fetch(endpoints+path,opts);d=await r.json();}catch(_){throw new Error(method==='GET'?'Conexão indisponível.':'Comunicação não confirmada. Consulte Minhas compras antes de tentar novamente.');}
    if(r.status===401){location.replace('/login.html');throw new Error('Sessão expirada.');}
    if(r.status===403&&d.code==='PLAN_REQUIRED'){location.replace('/planos.html');throw new Error('Plano ativo necessário.');}
    if(!r.ok||!d.success){const e=new Error(d.message||'Consulta indisponível.');e.code=d.code;throw e;}return d;
  }
  function invalidatePreview(){state.formEpoch++;if(!state.submitting){state.preview=null;$('smConsent').checked=false;$('smConfirm').disabled=true;if($('smConfirmDialog').open)$('smConfirmDialog').close();}}
  function cleanForm(){invalidatePreview();['smBudget','smPrice','smQuantity'].forEach(id=>$(id).value='');notice('smBuyStatus');updateEstimate();}
  function updateAccountOptions(){
    const list=state.accounts.filter(a=>a.exchange===state.exchange);const previous=state.account;
    const select=$('smAccount');select.replaceChildren();
    const placeholder=el('option','',list.length?'Selecione uma conta':'Nenhuma API ativa');placeholder.value='';select.append(placeholder);
    for(const a of list){const o=el('option','',a.name);o.value=String(a.id);select.append(o);}
    let preferred='';if(state.exchange==='binance')preferred=localStorage.getItem('selected_binance_account')||'';
    state.account=list.some(a=>String(a.id)===previous)?previous:list.some(a=>String(a.id)===preferred)?preferred:list.length===1?String(list[0].id):'';
    select.value=state.account;
    $('smConnectBinance').hidden=state.exchange!=='binance';$('smConnectExternal').hidden=state.exchange==='binance';
    const a=selectedAccount();show('smTradeAccount',a?labels[state.exchange]+' · '+a.name:'Selecione uma conta cadastrada.');
    notice('smAccountNotice',!list.length?'Você pode consultar o mercado sem uma API. Cadastre uma conta desta corretora para comprar.':!exchangeEnabled()?'Compras reais nesta corretora aguardam liberação do administrador. A consulta de mercado continua disponível.':'');
    if(previous!==state.account)cleanForm();
    updateButton();
  }
  async function loadAccounts(){
    const epoch=++state.accountsEpoch;
    try{const d=await api('/accounts');if(epoch!==state.accountsEpoch)return;state.accounts=d.accounts||[];state.exchanges=d.exchanges||[];updateAccountOptions();if(d.externalAvailable===false&&state.exchange!=='binance')notice('smAccountNotice','Não foi possível consultar as APIs adicionais. Atualize as contas.',true);await Promise.all([loadBalances(),loadHistory()]);}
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
      for(const item of dest.children){const p=map.get(item.dataset.symbol);if(!p)continue;const price=item.querySelector('.sm-tape-price'),change=item.querySelector('.sm-tape-change');price.textContent=fmt(p.ticker.last);change.textContent=pct(p.ticker.change);change.className='sm-tape-change '+color(p.ticker.change);}
    }
    $('smTapeTrack').classList.toggle('sm-tape-moving',ids.length>3);
  }
  function clearTape(){state.tapeKey='';state.tapeIds=[];for(const id of ['smTapeGroup','smTapeRepeat']){$(id).replaceChildren();$(id).dataset.key='';}show('smTapeSource',labels[state.exchange]+' Spot');show('smTapeTime','Consultando cotações');$('smTapeDot').classList.remove('sm-tape-connected');}
  function updateQuotes(){const s=$('smQuote'),previous=s.value;s.replaceChildren();const first=el('option','','Todas as cotações');first.value='';s.append(first);for(const q of [...new Set(state.pairs.map(p=>p.quote))].sort()){const o=el('option','',q);o.value=q;s.append(o);}s.value=[...s.options].some(o=>o.value===previous)?previous:'';}
  function renderPairs(){
    const search=$('smSearch').value.toUpperCase().replace(/[\s/\-]/g,''),quote=$('smQuote').value,sort=$('smSort').value,only=$('smOnlyFav').checked;
    let pairs=state.pairs.filter(p=>(!quote||p.quote===quote)&&(!only||favs.has(favKey(p)))&&(!search||(p.base+p.quote).toUpperCase().includes(search)||p.id.toUpperCase().replace(/-/g,'').includes(search)));
    pairs.sort((a,b)=>{
      if(sort!=='name'){
        const av=a.ticker?.change,bv=b.ticker?.change;if(av==null&&bv!=null)return 1;if(bv==null&&av!=null)return -1;if(av!=null&&bv!=null&&av!==bv)return (av-bv)*(sort==='up'?-1:1);
      }
      return (a.base+'/'+a.quote).localeCompare(b.base+'/'+b.quote);
    });
    const pages=Math.max(1,Math.ceil(pairs.length/PAGE));state.page=Math.min(state.page,pages-1);
    const dest=$('smPairs'),scroll=dest.scrollTop,frag=document.createDocumentFragment();
    for(const p of pairs.slice(state.page*PAGE,(state.page+1)*PAGE)){
      const row=el('div','sm-pair-row'+(state.pair?.id===p.id?' selected':''));
      const b=el('button','sm-pair-select');b.type='button';b.setAttribute('aria-pressed',String(state.pair?.id===p.id));
      const pair=el('div');pair.append(el('strong','',p.base+'/'+p.quote),el('span','sm-muted',p.quote));
      const prices=el('div','sm-pair-price');prices.append(el('b','',fmt(p.ticker?.last)),el('small',color(p.ticker?.change),pct(p.ticker?.change)));b.append(pair,prices);b.addEventListener('click',()=>selectPair(p));
      const star=el('button','sm-star',favs.has(favKey(p))?'★':'☆');star.type='button';star.setAttribute('aria-pressed',String(favs.has(favKey(p))));star.setAttribute('aria-label','Favorito '+p.base+'/'+p.quote);star.addEventListener('click',()=>toggleFav(p));row.append(b,star);frag.append(row);
    }
    if(!pairs.length)frag.append(el('p','sm-empty',state.pairs.length?'Nenhum par encontrado.':'Catálogo ainda indisponível.'));
    dest.replaceChildren(frag);dest.scrollTop=scroll;
    show('smCount',pairs.length+' / '+state.pairs.length);show('smPage',(state.page+1)+' / '+pages);$('smPrev').disabled=state.page<=0;$('smNext').disabled=state.page>=pages-1;
  }
  async function loadCatalog(initial=false){
    if(state.catalogBusy)return;state.catalogBusy=true;
    const epoch=state.catalogEpoch,ex=state.exchange;
    if(initial){$('smPairs').replaceChildren(el('p','sm-empty','Consultando pares de '+labels[ex]+'...'));}
    try{const d=await api('/pairs?'+qs({exchange:ex}));if(epoch!==state.catalogEpoch||ex!==state.exchange)return;state.pairs=d.pairs||[];updateQuotes();renderTape();
      const current=state.pair&&state.pairs.find(p=>p.id===state.pair.id);
      if(current){state.pair=current;renderPairs();renderRules();}
      else if(state.pairs.length){const first=state.pairs.find(p=>p.base==='BTC'&&p.quote==='USDT')||state.pairs[0];selectPair(first);}
      else{renderPairs();clearPair('Nenhum par Spot disponível.');}
    }catch(e){if(epoch!==state.catalogEpoch)return;if(!state.pairs.length)$('smPairs').replaceChildren(el('p','sm-empty',e.message));show('smTapeTime','Última consulta indisponível');$('smTapeDot').classList.remove('sm-tape-connected');notice('smAccountNotice',e.message,true);}
    finally{if(epoch===state.catalogEpoch)state.catalogBusy=false;}
  }
  function clearMarketVisual(message){
    state.quote=null;state.lastSnapshot=0;
    ['smLast','smChange','smHigh','smLow','smVolume','smSpreadPrice','smSpread'].forEach(id=>show(id,'—'));
    $('smChange').className='sm-change';$('smConnection').dataset.live='false';show('smConnection','Aguardando cotação');
    $('smAsks').replaceChildren(el('p','sm-empty','Aguardando ofertas'));$('smBids').replaceChildren(el('p','sm-empty','Aguardando ofertas'));$('smTrades').replaceChildren(el('p','sm-empty','Aguardando negociações'));show('smBookStatus','—');show('smTradesStatus','—');
    clearChart(message);updateButton();
  }
  function clearChart(message){state.chartKey='';state.chartData=[];state.lastCandle=null;if(state.candles){state.candles.setData([]);state.volume.setData([]);}show('smOhlc','Abertura — · Máxima — · Mínima — · Fechamento —');$('smChartEmpty').hidden=false;show('smChartEmpty',message||'Consultando candles reais...');show('smChartStatus','Aguardando candles');}
  function clearPair(message){state.pair=null;state.selectionEpoch++;state.snapshotBusy=false;state.balances=null;show('smPairTitle','Selecione um par');show('smCurrentQuote','');show('smBuyAsset','Spot');root.querySelectorAll('[data-quote],[data-base]').forEach(n=>n.textContent='');cleanForm();clearMarketVisual(message);renderFavorite();renderBalance();renderRules();}
  function selectPair(p){if(state.pair?.id===p.id)return;state.pair=p;state.selectionEpoch++;state.snapshotBusy=false;state.balances=null;
    clearMarketVisual('Consultando candles de '+p.base+'/'+p.quote+'...');cleanForm();show('smPairTitle',p.base+' / '+p.quote);show('smCurrentQuote',p.quote);show('smBuyAsset',p.base);root.querySelectorAll('[data-quote]').forEach(n=>n.textContent=p.quote);root.querySelectorAll('[data-base]').forEach(n=>n.textContent=p.base);
    // Keep the chart empty until the selected pair returns its own snapshot.
    renderPairs();renderFavorite();renderRules();renderBalance();void loadSnapshot();void loadBalances();
  }
  function renderRules(){const p=state.pair;const buttons=root.querySelectorAll('[data-type]');for(const b of buttons)b.disabled=!p||!p[b.dataset.type==='MARKET'?'market':'limit'];
    if(p&&!p[state.type==='MARKET'?'market':'limit'])setType(p.market?'MARKET':'LIMIT');
    show('smMarketRules',p?['Qtd. em múltiplos de '+fmt(p.step),'Preço em múltiplos de '+fmt(p.tick),(state.type==='MARKET'?p.minMarketCost:p.minCost)?'Mínimo: '+fmt(state.type==='MARKET'?p.minMarketCost:p.minCost)+' '+p.quote:null].filter(Boolean).join(' · ')+' · Limites finais da corretora.':'Os incrementos são definidos pela corretora.');updateButton();}
  function renderBalance(){const p=state.pair,b=state.balances;show('smQuoteBalance',b&&p?fmt(b.quote)+' '+p.quote:'—');show('smBaseBalance',b&&p?fmt(b.base)+' '+p.base:'—');updateButton();updateEstimate();}
  async function loadBalances(){
    const c=ctx(),epoch=++state.balanceEpoch;state.balances=null;renderBalance();
    if(!c.accountId||!c.symbol)return;
    try{const d=await api('/balances?'+qs(c));if(epoch!==state.balanceEpoch||!same(c))return;state.balances=d.balances;if(!exchangeEnabled())notice('smBuyStatus','Compras reais ainda não liberadas para esta corretora.');renderBalance();}
    catch(e){if(epoch!==state.balanceEpoch||!same(c))return;notice('smBuyStatus',e.message,true);renderBalance();}
  }
  function setType(type){const p=state.pair;if(!['MARKET','LIMIT'].includes(type)||type===state.type)return;if(p&&!p[type==='MARKET'?'market':'limit'])return;
    state.type=type;invalidatePreview();$('smMarketFields').hidden=type!=='MARKET';$('smLimitFields').hidden=type!=='LIMIT';root.querySelectorAll('[data-type]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.type===type)));
    if(type==='LIMIT'&&!$('smPrice').value&&state.quote)$('smPrice').value=fmt(state.quote.last);renderRules();updateEstimate();
  }
  const decimalInput=id=>$(id).value.trim().replace(',','.');
  const toNumber=id=>{const v=decimalInput(id);return /^\d+(?:\.\d+)?$/.test(v)?Number(v):NaN;};
  function updateEstimate(){const p=state.pair;let value=null;const market=state.type==='MARKET';show('smEstimateLabel',market?'Quantidade estimada':'Total estimado');
    if(market&&state.quote&&toNumber('smBudget')>0)value=toNumber('smBudget')/Number(state.quote.last);if(!market&&toNumber('smPrice')>0&&toNumber('smQuantity')>0)value=toNumber('smPrice')*toNumber('smQuantity');
    show('smEstimate',p&&value!==null&&Number.isFinite(value)?Number(value).toLocaleString('pt-BR',{maximumFractionDigits:12})+' '+(market?p.base:p.quote):'—');updateButton();}
  function percentBudget(pct){if(!state.balances||!state.pair)return;try{
    const scale=10n**18n,dec=v=>{const x=fmt(v);if(!/^\d+(?:\.\d{1,18})?$/.test(x))throw Error();const [a,b='']=x.split('.');return BigInt(a)*scale+BigInt(b.padEnd(18,'0'));};
    const n=dec(state.balances.quote)*BigInt(pct)/100n,step=state.pair.quoteStep?dec(state.pair.quoteStep):1n,v=step>0n?n-n%step:n;
    $('smBudget').value=String(v/scale)+'.'+String(v%scale).padStart(18,'0').replace(/0+$/,'');$('smBudget').value=$('smBudget').value.replace(/\.$/,'');invalidatePreview();updateEstimate();
  }catch(_){notice('smBuyStatus','Informe o valor manualmente.',true);}}
  function chartOptions(){const style=getComputedStyle(root);const c=k=>style.getPropertyValue(k).trim();return {layout:{background:{type:'solid',color:c('--sm-surface')},textColor:c('--sm-muted'),fontSize:11},grid:{vertLines:{color:c('--sm-border')+'65'},horzLines:{color:c('--sm-border')+'65'}},rightPriceScale:{borderColor:c('--sm-border')},timeScale:{borderColor:c('--sm-border'),timeVisible:true,secondsVisible:false},localization:{locale:'pt-BR',timeFormatter:t=>new Date(t*1000).toLocaleString('pt-BR')}};}
  function chartInit(){if(state.chart)return true;if(!window.LightweightCharts){show('smChartEmpty','Biblioteca de gráficos indisponível. Atualize a página.');return false;}
    const host=$('smChart');state.chart=window.LightweightCharts.createChart(host,{...chartOptions(),width:host.clientWidth,height:host.clientHeight,handleScale:true,handleScroll:true,crosshair:{mode:0}});
    state.candles=state.chart.addCandlestickSeries({upColor:'#0b9c79',downColor:'#d34e66',borderUpColor:'#0b9c79',borderDownColor:'#d34e66',wickUpColor:'#0b9c79',wickDownColor:'#d34e66'});
    state.volume=state.chart.addHistogramSeries({priceFormat:{type:'volume'},priceScaleId:'',priceLineVisible:false,lastValueVisible:false});
    state.volume.priceScale().applyOptions({scaleMargins:{top:.84,bottom:0}});state.chart.priceScale('right').applyOptions({scaleMargins:{top:.08,bottom:.19}});
    state.chart.subscribeCrosshairMove(p=>{const c=p.seriesData?.get(state.candles);if(c&&c.open!==undefined)ohlc(c);else ohlc(state.lastCandle);});
    if(window.ResizeObserver)new ResizeObserver(()=>{if(host.clientWidth&&host.clientHeight)state.chart.resize(host.clientWidth,host.clientHeight);}).observe(host);
    new MutationObserver(()=>{if(state.chart)state.chart.applyOptions(chartOptions());}).observe(document.body,{attributes:true,attributeFilter:['class','data-theme']});
    return true;
  }
  function ohlc(c){if(!c){show('smOhlc','Abertura — · Máxima — · Mínima — · Fechamento —');return;}show('smOhlc','A '+fmt(c.open)+' · Máx '+fmt(c.high)+' · Mín '+fmt(c.low)+' · F '+fmt(c.close));}
  function renderChart(rows,updated){
    if(!rows?.length){if(!state.chartData.length)show('smChartEmpty','Candles indisponíveis no momento.');show('smChartStatus',state.chartData.length?'Candles temporariamente indisponíveis · último gráfico mantido':'Candles indisponíveis');return;}
    if(!chartInit())return;
    const key=state.exchange+':'+state.pair.id+':'+state.interval,first=key!==state.chartKey;
    const candle=rows.map(x=>({time:x.time,open:Number(x.open),high:Number(x.high),low:Number(x.low),close:Number(x.close)}));
    const volume=rows.map(x=>({time:x.time,value:Number(x.volume),color:Number(x.close)>=Number(x.open)?'#0b9c7955':'#d34e6655'}));
    const tick=Number(state.pair.tick);let precision=Math.max(0,Math.min(18,fmt(tick).split('.')[1]?.length||0));
    if(tick>0)state.candles.applyOptions({priceFormat:{type:'price',precision,minMove:tick}});
    // Reset only for a new instrument/interval. Keep zoom and scroll on refresh.
    const range=!first?state.chart.timeScale().getVisibleRange():null;
    const atRight=!first&&state.chart.timeScale().scrollPosition()<=1;
    state.candles.setData(candle);state.volume.setData(volume);state.chartData=candle;state.lastCandle=candle.at(-1);state.chartKey=key;
    if(first){state.chart.timeScale().fitContent();if(candle.length>100)state.chart.timeScale().setVisibleLogicalRange({from:candle.length-100,to:candle.length+3});}
    else if(range&&!atRight){try{state.chart.timeScale().setVisibleRange(range);}catch(_){}}
    else if(atRight)state.chart.timeScale().scrollToRealTime();
    ohlc(state.lastCandle);$('smChartEmpty').hidden=true;show('smChartStatus',labels[state.exchange]+' Spot · consulta '+time(updated));
  }
  function renderTicker(t){state.quote=t||null;if(!t){show('smLast','—');show('smChange','—');$('smChange').className='sm-change';['smHigh','smLow','smVolume','smSpreadPrice'].forEach(id=>show(id,'—'));updateEstimate();return;}
    show('smLast',fmt(t.last));show('smChange',pct(t.change));$('smChange').className='sm-change '+color(t.change);show('smHigh',fmt(t.high));show('smLow',fmt(t.low));show('smVolume',compact(t.volume)+' '+state.pair.quote);show('smSpreadPrice',fmt(t.last));updateEstimate();
  }
  function renderBook(book){for(const [id,side,red] of [['smAsks','asks',true],['smBids','bids',false]]){
    const dst=$(id),list=book?.[side]||[],data=red?[...list].reverse():list,largest=Math.max(1e-18,...data.map(x=>Number(x[1])));const frag=document.createDocumentFragment();
    for(const [price,qty] of data){const r=el('div','sm-book-row');r.style.setProperty('--depth',Math.min(100,Number(qty)/largest*100)+'%');r.style.setProperty('--depth-bg',red?'var(--sm-depth-sell)':'var(--sm-depth-buy)');r.append(el('span',red?'sm-red':'sm-green',fmt(price)),el('span','',fmt(qty)));frag.append(r);}
    if(!data.length)frag.append(el('p','sm-empty',book?'Sem ofertas':'Ofertas indisponíveis'));dst.replaceChildren(frag);
  }
  const ask=Number(book?.asks?.[0]?.[0]),bid=Number(book?.bids?.[0]?.[0]);show('smSpread',ask>0&&bid>0?'Spread '+((ask-bid)/ask*100).toFixed(3)+'%':'Spread —');show('smBookStatus',book?'Atualizado':'Indisponível');}
  function renderTrades(trades){const dest=$('smTrades'),frag=document.createDocumentFragment();for(const t of trades||[]){const r=el('div','sm-trade-row');r.append(el('span',t.side==='BUY'?'sm-green':'sm-red',fmt(t.price)),el('span','',fmt(t.size)),el('span','sm-muted',time(t.time)));frag.append(r);}if(!trades?.length)frag.append(el('p','sm-empty',trades?'Sem negociações recentes':'Negociações indisponíveis'));dest.replaceChildren(frag);show('smTradesStatus',trades?'Atualizado':'Indisponível');}
  async function loadSnapshot(){
    if(!state.pair||state.snapshotBusy)return;const epoch=state.selectionEpoch,ex=state.exchange,symbol=state.pair.id,interval=state.interval;state.snapshotBusy=true;
    try{const d=await api('/snapshot?'+qs({exchange:ex,symbol,interval}));if(epoch!==state.selectionEpoch||ex!==state.exchange||symbol!==state.pair?.id||interval!==state.interval)return;
      state.lastSnapshot=d.updatedAt;const ok=!!(d.ticker&&d.candles);$('smConnection').dataset.live=String(ok);show('smConnection',ok?'● Dados reais · '+time(d.updatedAt):'Dados parcialmente disponíveis');renderTicker(d.ticker);renderChart(d.candles,d.updatedAt);renderBook(d.book);renderTrades(d.trades);
    }catch(e){if(epoch!==state.selectionEpoch)return;if(!state.chartData.length)show('smChartEmpty','Candles indisponíveis no momento.');state.quote=null;updateButton();$('smConnection').dataset.live='false';show('smConnection','Cotação indisponível');show('smChartStatus',state.chartData.length?'Último gráfico mantido · '+e.message:e.message);renderTicker(null);renderBook(null);renderTrades(null);}
    finally{if(epoch===state.selectionEpoch)state.snapshotBusy=false;}
  }
  function setIntervalValue(value){if(value===state.interval)return;state.interval=value;state.selectionEpoch++;state.snapshotBusy=false;root.querySelectorAll('[data-period]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.period===value)));clearChart('Consultando candles...');void loadSnapshot();}
  const statusLabels={UNKNOWN:'Sem confirmação',ACCEPTED:'Aceita · conferir',OPEN:'Aberta',PARTIAL:'Parcial',FILLED:'Executada',CANCELLED:'Cancelada',REJECTED:'Recusada'};
  async function loadHistory(){
    const c=ctx(),epoch=++state.historyEpoch,dst=$('smHistory');const historyKey=c.exchange+':'+c.accountId;if(state.historyKey!==historyKey){state.historyKey=historyKey;dst.replaceChildren();const r=el('tr'),td=el('td','','Consultando compras...');td.colSpan=8;r.append(td);dst.append(r);notice('smHistoryStatus');}
    if(!c.accountId){dst.replaceChildren();const r=el('tr'),td=el('td','','Selecione uma conta.');td.colSpan=8;r.append(td);dst.append(r);return;}
    try{const d=await api('/orders?'+qs({exchange:c.exchange,accountId:c.accountId}));if(epoch!==state.historyEpoch||state.exchange!==c.exchange||state.account!==c.accountId)return;
      dst.replaceChildren();for(const o of d.orders){const r=el('tr'),p=o.preview;const vals=[new Date(o.createdAt).toLocaleString('pt-BR'),p.base+'/'+p.quote,p.type==='MARKET'?'Mercado':'Limite',fmt(p.budget)+' '+p.quote,o.filled==null?'—':fmt(o.filled)+' '+p.base];
        for(const v of vals)r.append(el('td','',v));const status=el('td');const badge=el('span','sm-order-state',statusLabels[o.state]||o.state);badge.dataset.state=o.state;status.append(badge);r.append(status,el('td','sm-order-id',o.orderId||o.id));
        const actions=el('td');if(!['FILLED','CANCELLED','REJECTED'].includes(o.state)){const b=el('button','sm-btn','Consultar');b.type='button';b.addEventListener('click',()=>historyAction(o,'refresh',b));actions.append(b);
          if(p.type==='LIMIT'&&['OPEN','PARTIAL','ACCEPTED'].includes(o.state)){const cancel=el('button','sm-btn sm-red','Cancelar');cancel.type='button';cancel.addEventListener('click',()=>historyAction(o,'cancel',cancel));actions.append(cancel);}}
        r.append(actions);dst.append(r);
      }
      if(!d.orders.length){const r=el('tr'),td=el('td','','Nenhuma compra criada por esta aba.');td.colSpan=8;r.append(td);dst.append(r);}
      notice('smHistoryStatus',d.orders.some(o=>o.state==='UNKNOWN')?'Existe uma compra sem confirmação. Use Consultar e verifique o identificador na corretora. Não repita a compra.':'');
    }catch(e){if(epoch===state.historyEpoch){dst.replaceChildren();const r=el('tr'),td=el('td','',e.message);td.colSpan=8;r.append(td);dst.append(r);notice('smHistoryStatus',e.message,true);}}
  }
  async function historyAction(o,action,button){if(action==='cancel'&&!window.confirm('Cancelar somente esta compra limite real? Quantidades já executadas não serão revertidas.'))return;button.disabled=true;
    try{await api('/orders/'+encodeURIComponent(o.id)+'/'+action,'POST',action==='cancel'?{confirmation:'CANCELAR COMPRA REAL'}:{});await Promise.all([loadHistory(),loadBalances()]);}
    catch(e){notice('smHistoryStatus',e.message,true);}finally{button.disabled=false;}
  }
  function showPreview(p,c){state.preview={p,c,expires:Date.now()+p.expiresIn*1000};const dest=$('smConfirmationDetails');dest.replaceChildren();for(const [label,v] of [
    ['Corretora',labels[c.exchange]],['Conta',p.accountName],['Par',p.base+' / '+p.quote],['Tipo',p.type==='MARKET'?'Compra a mercado':'Compra limite'],['Valor da ordem',fmt(p.budget)+' '+p.quote],['Quantidade'+(p.type==='MARKET'?' estimada':''),fmt(p.quantity)+' '+p.base],['Preço'+(p.type==='MARKET'?' de referência':' limite'),fmt(p.price||p.last)+' '+p.quote],['Saldo disponível',fmt(p.free)+' '+p.quote],['Prévia válida por',p.expiresIn+' segundos']]){const r=el('div');r.append(el('span','',label),el('b','',v));dest.append(r);}
    $('smConsent').checked=false;$('smConfirm').disabled=true;notice('smConfirmationStatus');$('smConfirmDialog').showModal();}
  async function preview(event){event.preventDefault();if(!enabled())return;const c=ctx(),epoch=state.formEpoch;state.previewBusy=true;updateButton();notice('smBuyStatus','Validando saldo e condições da compra...');
    try{const d=await api('/preview','POST',{...c,type:state.type,budget:decimalInput('smBudget'),quantity:decimalInput('smQuantity'),price:decimalInput('smPrice')});if(!same(c)||epoch!==state.formEpoch)return;notice('smBuyStatus');showPreview(d.preview,c);}
    catch(e){if(same(c)&&epoch===state.formEpoch)notice('smBuyStatus',e.message,true);}finally{state.previewBusy=false;updateButton();}
  }
  async function confirmBuy(){const x=state.preview;if(state.submitting||!x||!$('smConsent').checked||!same(x.c)||Date.now()>=x.expires){notice('smConfirmationStatus','Prévia expirada ou alterada. Revise novamente.',true);return;}
    state.submitting=true;state.preview=null;$('smConfirm').disabled=true;$('smConfirmClose').disabled=true;$('smConsent').disabled=true;updateButton();notice('smConfirmationStatus','Enviando uma única ordem à corretora. Aguarde...');
    try{const d=await api('/confirm','POST',{...x.c,previewId:x.p.id,confirmation:'CONFIRMAR COMPRA REAL'});$('smConfirmDialog').close();cleanForm();notice('smBuyStatus',d.order.state==='FILLED'?'Compra executada conforme confirmação da corretora.':'Ordem registrada na corretora: '+(statusLabels[d.order.state]||d.order.state)+'. Consulte Minhas compras.',false,true);}
    catch(e){$('smConfirmDialog').close();notice('smBuyStatus',e.message+' Consulte Minhas compras; não reenvie sem verificar o status.',true);}
    finally{state.submitting=false;$('smConsent').disabled=false;$('smConfirmClose').disabled=false;updateButton();void loadHistory();void loadBalances();}
  }
  $('smExchange').addEventListener('change',()=>{state.exchange=$('smExchange').value;state.account='';state.catalogEpoch++;state.catalogBusy=false;state.pairs=[];state.page=0;clearTape();$('smSearch').value='';clearPair('Consultando '+labels[state.exchange]+'...');updateQuotes();updateAccountOptions();void loadCatalog(true);void loadBalances();void loadHistory();});
  $('smAccount').addEventListener('change',()=>{state.account=$('smAccount').value;cleanForm();show('smTradeAccount',selectedAccount()?labels[state.exchange]+' · '+selectedAccount().name:'Selecione uma conta cadastrada.');void loadBalances();void loadHistory();});
  $('smAccountsRefresh').addEventListener('click',()=>void loadAccounts());
  $('smBalanceRefresh').addEventListener('click',()=>void loadBalances());
  $('smHistoryRefresh').addEventListener('click',()=>void loadHistory());
  $('smSearch').addEventListener('input',()=>{state.page=0;renderPairs();});
  for(const id of ['smQuote','smSort','smOnlyFav'])$(id).addEventListener('change',()=>{state.page=0;renderPairs();if(id==='smQuote')renderTape();});
  $('smPrev').addEventListener('click',()=>{state.page--;renderPairs();$('smPairs').scrollTop=0;});$('smNext').addEventListener('click',()=>{state.page++;renderPairs();$('smPairs').scrollTop=0;});
  $('smTapePause').addEventListener('click',()=>{const b=$('smTapePause'),paused=b.getAttribute('aria-pressed')!=='true';b.setAttribute('aria-pressed',String(paused));b.setAttribute('aria-label',paused?'Retomar cotações':'Pausar cotações');b.textContent=paused?'▶':'Ⅱ';$('smTapeTrack').classList.toggle('sm-tape-paused',paused);});
  $('smFavorite').addEventListener('click',()=>{if(state.pair)toggleFav(state.pair);});
  $('smPeriods').addEventListener('click',e=>{const b=e.target.closest('[data-period]');if(b)setIntervalValue(b.dataset.period);});
  $('smFit').addEventListener('click',()=>state.chart?.timeScale().fitContent());
  root.querySelectorAll('[data-type]').forEach(b=>b.addEventListener('click',()=>setType(b.dataset.type)));
  root.querySelectorAll('[data-pct]').forEach(b=>b.addEventListener('click',()=>percentBudget(b.dataset.pct)));
  ['smBudget','smPrice','smQuantity'].forEach(id=>$(id).addEventListener('input',()=>{invalidatePreview();updateEstimate();}));
  $('smBuyForm').addEventListener('submit',preview);
  $('smConfirmClose').addEventListener('click',()=>{if(!state.submitting)invalidatePreview();});
  $('smConfirmDialog').addEventListener('cancel',e=>{if(state.submitting)e.preventDefault();else invalidatePreview();});
  $('smConsent').addEventListener('change',()=>{$('smConfirm').disabled=!state.preview||!$('smConsent').checked||Date.now()>=state.preview.expires||state.submitting;});
  $('smConfirm').addEventListener('click',confirmBuy);
  function start(){if(state.started)return;state.started=true;void loadAccounts();void loadCatalog(true);}
  if(window.IntersectionObserver){new IntersectionObserver(entries=>{state.visible=entries.some(e=>e.isIntersecting);root.dataset.marketVisible=String(state.visible);if(state.visible){start();if(Date.now()-state.lastSnapshot>7000)void loadSnapshot();}},{rootMargin:'100px'}).observe(root);}
  else{state.visible=true;root.dataset.marketVisible='true';start();}
  window.addEventListener('hashchange',()=>{if(location.hash==='#spotMarketSection')start();});if(location.hash==='#spotMarketSection')start();
  setInterval(()=>{if(state.started&&state.visible&&!document.hidden)void loadSnapshot();if(state.preview&&Date.now()>=state.preview.expires){$('smConfirm').disabled=true;notice('smConfirmationStatus','A prévia expirou. Feche e revise a ordem novamente.',true);}},6000);
  setInterval(()=>{if(state.started&&state.visible&&!document.hidden)void loadCatalog();},15000);
})();
