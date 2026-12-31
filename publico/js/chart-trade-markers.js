/* Shared, read-only chart presentation. An arrow is a verified fill, never a forecast. */
(function(root){
  'use strict';
  const PERIODS={'1m':60,'3m':180,'5m':300,'15m':900,'30m':1800,'1h':3600,'4h':14400,'1d':86400};
  function build(fills,candles,interval){
    const step=PERIODS[interval],groups=new Map(),visible=[],seen=new Set(),byTime=new Map();
    if(!step||!Array.isArray(candles)||!candles.length)return {markers:[],visible,byTime};
    for(const f of Array.isArray(fills)?fills:[]){
      const price=Number(f?.price),qty=Number(f?.quantity);
      if(typeof f?.id!=='string'||!f.id||seen.has(f.id)||!['BUY','SELL'].includes(f.side)||!Number.isSafeInteger(f.time)||f.time<=0||!Number.isFinite(price)||price<=0||!Number.isFinite(qty)||qty<=0||!Number.isFinite(price*qty))continue;
      const t=f.time/1000;let lo=0,hi=candles.length-1;
      while(lo<=hi){const m=(lo+hi)>>1;if(candles[m].time<=t)lo=m+1;else hi=m-1;}
      // No nearest-candle fallback across gaps or outside the loaded interval.
      if(hi<0||t>=candles[hi].time+step)continue;
      seen.add(f.id);const time=candles[hi].time,key=time+':'+f.side;
      if(!groups.has(key))groups.set(key,{time,side:f.side,items:[],qty:0,notional:0});
      const g=groups.get(key);g.items.push(f);g.qty+=qty;g.notional+=qty*price;visible.push(f);
    }
    const markers=[...groups.values()].sort((a,b)=>a.time-b.time||a.side.localeCompare(b.side)).map(g=>{
      const buy=g.side==='BUY',count=g.items.length;
      if(!byTime.has(g.time))byTime.set(g.time,[]);
      byTime.get(g.time).push({side:g.side,count,price:count===1?g.items[0].price:Number((g.notional/g.qty).toPrecision(12)),qty:g.qty});
      // Small arrows outside the candles; full prices stay in the readout below.
      return {time:g.time,position:buy?'belowBar':'aboveBar',shape:buy?'arrowUp':'arrowDown',color:buy?'rgba(12,138,96,0.85)':'rgba(196,55,77,0.85)',size:0.8,text:count>1?String(count):''};
    });
    return {markers,visible:visible.sort((a,b)=>b.time-a.time||b.id.localeCompare(a.id)),byTime};
  }
  function readout(result,time,quote,format){
    const groups=result?.byTime?.get(time)||[];
    return groups.map(g=>{
      const label=g.side==='BUY'?'▲ Compra':'▼ Venda';
      return label+(g.count>1?' ('+g.count+' exec. · média pond.)':' executada')+' · '+format(g.price)+' '+quote;
    }).join('   |   ');
  }
  function alpha(hex,opacity){
    if(typeof hex!=='string'||!/^#[0-9a-f]{6}$/i.test(hex))return hex;
    return 'rgba('+[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)).join(',')+','+opacity+')';
  }
  function priceLine(options){
    return {...options,color:alpha(options.color,.56),axisLabelColor:alpha(options.color,.76),lineWidth:1};
  }
  // Compact floating labels on the left; no width is reserved for them. Native
  // price lines and the right axis remain at their exact prices.
  const rails=new WeakMap(),wrapped=new WeakMap();
  function layoutRail(items,height,gap=3){
    const candidates=items.filter(x=>Number.isFinite(x.y)&&x.y>=0&&x.y<=height&&x.height>0);
    const total=xs=>xs.reduce((s,x)=>s+x.height,0)+Math.max(0,xs.length-1)*gap;
    let kept=[...candidates],hidden=[];
    if(total(kept)>height){
      const priority=[...kept].sort((a,b)=>(b.priority||0)-(a.priority||0)||a.y-b.y);
      kept=[];const available=Math.max(0,height-19);
      for(const x of priority){if(total([...kept,x])<=available)kept.push(x);else hidden.push(x);}
      height=available;
    }
    kept.sort((a,b)=>a.y-b.y);
    const placed=[];let end=0;
    for(const item of kept){
      const top=Math.max(end,Math.min(height-item.height,item.y-item.height/2),0);
      placed.push({...item,top});end=top+item.height+gap;
    }
    for(let i=placed.length-1;i>=0;i--){
      const limit=i===placed.length-1?height:placed[i+1].top-gap;
      placed[i].top=Math.min(placed[i].top,limit-placed[i].height);
    }
    return {placed,hidden};
  }
  function paneHeight(chart,host){
    const size=Number(chart.timeScale?.().height?.());
    return Math.max(0,host.clientHeight-(Number.isFinite(size)&&size>0?size:24));
  }
  function attachRail(series,chart,host){
    if(!host?.ownerDocument||!series?.priceToCoordinate||!chart||typeof requestAnimationFrame!=='function')return;
    disposeRail(series);
    const doc=host.ownerDocument,layer=doc.createElement('div'),svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');
    layer.className='cp-chart-level-rail';layer.setAttribute('aria-label','Níveis de preço do gráfico');
    svg.classList.add('cp-chart-level-links');svg.setAttribute('aria-hidden','true');layer.append(svg);
    const overflow=doc.createElement('span');overflow.className='cp-chart-level-more';overflow.hidden=true;layer.append(overflow);
    host.append(layer);
    const inspect=param=>{
      const x=param?.point?.x;
      if(host.dataset)host.dataset.cpChartInspecting=String(Number.isFinite(x)&&x>=0&&x<layer.clientWidth+4);
    };
    const rail={series,chart,host,layer,svg,overflow,entries:new Map(),cursor:null,frame:0,last:0,signature:'',inspect};
    rails.set(series,rail);
    chart.subscribeCrosshairMove?.(inspect);
    const tick=now=>{
      if(rails.get(series)!==rail)return;
      if(!host.isConnected){disposeRail(series);return;}
      rail.frame=requestAnimationFrame(tick);
      // Pan, scale, resize and live candles can all change the coordinate.
      // Only poll the visible plot, and skip unchanged DOM/connector updates.
      if(now-rail.last<50||!host.clientWidth||!host.clientHeight)return;
      rail.last=now;
      try{renderRail(rail);}catch(_){/* The underlying native chart/lines stay intact. */}
    };
    rail.frame=requestAnimationFrame(tick);
  }
  function setRailCursor(series,getCursor){
    const rail=rails.get(series);if(rail){rail.cursor=typeof getCursor==='function'?getCursor:null;rail.signature='';}
  }
  function disposeRail(series){
    const rail=rails.get(series);if(!rail)return;
    rails.delete(series);cancelAnimationFrame(rail.frame);rail.chart.unsubscribeCrosshairMove?.(rail.inspect);
    if(rail.host.dataset)delete rail.host.dataset.cpChartInspecting;rail.layer.remove();
  }
  function renderRail(rail){
    const {series,chart,host,layer,svg,entries,overflow}=rail,height=paneHeight(chart,host),width=layer.clientWidth;
    if(height<24||width<30)return;
    const items=[];
    for(const e of entries.values()){
      const y=series.priceToCoordinate(Number(e.options.price)),labelVisible=e.options.railLabelVisible??(e.options.lineVisible!==false&&e.options.axisLabelVisible!==false),visible=labelVisible&&!!e.options.title&&Number.isFinite(y)&&y>=0&&y<=height-2;
      if(!visible){e.node.hidden=true;continue;}
      e.node.hidden=false;
      items.push({node:e.node,y,height:e.node.offsetHeight||22,color:e.options.color,title:e.options.title,priority:/^(?:ATUAL|COMPRA|ENTRADA|VENDA|MÍNIMA)/.test(e.options.title)?2:1});
    }
    const cursor=rail.cursor?.(height);
    if(cursor&&Number.isFinite(cursor.y))items.push({...cursor,priority:100,cursor:true});
    const {placed,hidden}=layoutRail(items,height-2);
    const visible=new Set(placed.map(x=>x.node));
    for(const x of items)if(!visible.has(x.node))x.node.hidden=true;
    overflow.hidden=!hidden.length;overflow.textContent=hidden.length?'+'+hidden.length+' níveis':'';
    overflow.title=hidden.map(x=>x.title||'Preço selecionado').join('\n');overflow.style.top=Math.max(0,height-18)+'px';
    // Match each connector to the actual compact element width, not a
    // full-width label block. The last point remains at the actual price.
    const start=x=>Math.min(width-8,Math.max(0,Number.isFinite(x.node.offsetWidth)?x.node.offsetWidth+4:width-21));
    const signature=JSON.stringify([width,height,placed.map(x=>[x.y,x.top,x.height,x.color,x.title,x.cursor,start(x)])]);
    // The element itself can be recreated even at the same price, so always
    // position it; only rebuild SVG paths when the layout really changes.
    for(const x of placed){x.node.hidden=false;x.node.style.top=(x.cursor?x.top+x.height/2:x.top)+'px';x.onPlace?.();}
    if(signature===rail.signature)return;
    rail.signature=signature;svg.setAttribute('viewBox','0 0 '+width+' '+height);svg.style.height=height+'px';
    const paths=placed.map(x=>{
      const path=host.ownerDocument.createElementNS('http://www.w3.org/2000/svg','path'),middle=x.top+x.height/2;
      const left=start(x),end=Math.min(width,left+12);
      path.setAttribute('d','M '+left+' '+middle+' L '+(end-3)+' '+x.y+' H '+end);
      path.setAttribute('stroke',x.color||'#b28b2d');path.setAttribute('stroke-width','1');path.setAttribute('fill','none');return path;
    });
    svg.replaceChildren(...paths);
  }
  function updateLevel(entry,options){
    entry.options={...entry.options,...options};const o=entry.options;
    entry.node.textContent=o.title||'';entry.node.title=(o.title||'')+' · '+String(o.price);
    entry.node.style.setProperty('--cp-level-color',o.color||'#64748b');
    entry.native.applyOptions({...nativeLineOptions(options),title:''});
  }
  // railLabelVisible is presentation-only, not a Lightweight Charts option.
  function nativeLineOptions({railLabelVisible,...options}){return options;}
  function createLine(series,options){
    const rail=rails.get(series);
    if(!rail)return series.createPriceLine({...nativeLineOptions(options),...(options.railLabelVisible===true?{lineVisible:true,axisLabelVisible:true}:{})});
    // Blank the native title, not the numeric price on the right axis.
    const native=series.createPriceLine({...nativeLineOptions(options),title:''}),node=rail.host.ownerDocument.createElement('div');
    node.className='cp-chart-level-tag';node.hidden=true;rail.layer.append(node);
    const entry={native,node,options:{},rail};
    const line={applyOptions:o=>updateLevel(entry,o),options:()=>({...entry.options})};
    wrapped.set(line,entry);rail.entries.set(line,entry);updateLevel(entry,options);return line;
  }
  function removeLine(series,line){
    const entry=wrapped.get(line);
    if(!entry)return series.removePriceLine(line);
    entry.rail.entries.delete(line);entry.node.remove();wrapped.delete(line);
    return series.removePriceLine(entry.native);
  }
  const api={build,readout,priceLine,layoutRail,paneHeight,attachRail,disposeRail,setRailCursor,createLine,removeLine};
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.cpChartFills=api;
})(typeof globalThis!=='undefined'?globalThis:this);
