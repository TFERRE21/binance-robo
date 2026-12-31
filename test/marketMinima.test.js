'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const fills=require('../publico/js/chart-trade-markers');
const source=fs.readFileSync(path.join(__dirname,'../publico/js/spot-market.js'),'utf8');
const constants=source.slice(source.indexOf('  const PAGE='),source.indexOf('  state.assets=new Map()'));
const lowLevel=source.slice(source.indexOf('  function lowLevel('),source.indexOf('  function lowDistance('));
const chartLogic=source.slice(source.indexOf('  function currentLowLevels('),source.indexOf('  const POSITION_TTL='));
const hours=[24,48,72,168],now=Date.now();
function setup(){
 const oldRAF=global.requestAnimationFrame,oldCAF=global.cancelAnimationFrame;
 let n=0;const callbacks=new Map();
 global.requestAnimationFrame=fn=>{callbacks.set(++n,fn);return n;};global.cancelAnimationFrame=id=>callbacks.delete(id);
 function tick(t){const work=[...callbacks.values()];callbacks.clear();work.forEach(fn=>fn(t));}
 function el(){return {children:[],style:{setProperty(k,v){this[k]=v;}},classList:{add(){}},attrs:{},setAttribute(k,v){this.attrs[k]=v;},append(...nodes){nodes.forEach(x=>{x.parent=this;this.children.push(x);});},replaceChildren(...nodes){this.children=nodes;},remove(){if(this.parent)this.parent.children=this.parent.children.filter(e=>e!==this);},offsetHeight:22,offsetWidth:128,clientWidth:150,hidden:false};}
 const host=Object.assign(el(),{isConnected:true,clientWidth:720,clientHeight:350,ownerDocument:{createElement:el,createElementNS:el},dataset:{}});
 const native=new Set(),series={priceToCoordinate:p=>Math.round((1-p)*1000),createPriceLine(opts){const l={opts,applyOptions(v){this.opts={...this.opts,...v};}};native.add(l);return l;},removePriceLine:l=>native.delete(l)};
 const chart={timeScale:()=>({height:()=>25}),subscribeCrosshairMove(){},unsubscribeCrosshairMove(){}};
 fills.attachRail(series,chart,host);
 const state={candles:series,chartData:[{time:1}],chartKey:'binance:XRPUSDT:15m',exchange:'binance',account:'1',pair:{id:'XRPUSDT',quote:'USDT'},interval:'15m',quote:{last:'0.7377',low:'0.7323'},lowWindows:new Map(),lowLines:new Map()};
 const levels={48:{low:'0.7323',source:'rolling',updatedAt:now},72:{low:'0.7323',source:'rolling',updatedAt:now},168:{low:'0.7323',source:'rolling',updatedAt:now}};
 state.lowWindows.set('XRPUSDT',{levels});
 const nodes=new Map(),targets=[];
 function $(id){if(!nodes.has(id))nodes.set(id,{checked:true});return nodes.get(id);}
 const box={state,$,cpChartFills:fills,fmt:String,pct:v=>v.toFixed(2)+'%',brl:()=> 'R$',time:()=> '12:34',show:(id,v)=>$(id).textContent=v,addOpportunityTarget:(p,price)=>targets.push([p.id,price])};
 vm.runInNewContext(constants+lowLevel+chartLogic+'\nthis.draw=renderLow24h;this.clear=clearLow24hLine;this.target=markLowTarget;',box);
 const rail=host.children[0],svg=rail.children[0];
 function labels(){return rail.children.slice(2).filter(n=>!n.hidden);}
 function nativeVisible(){return [...native].filter(n=>n.opts.lineVisible!==false);}
 function destroy(){fills.disposeRail(series);global.requestAnimationFrame=oldRAF;global.cancelAnimationFrame=oldCAF;}
 return {state,levels,native,svg,labels,nativeVisible,targets,tick,$,destroy,draw:box.draw,clear:box.clear,target:box.target};
}
test('coincident minima have four separate colored labels, one exact line, and four non-overlapping connectors',()=>{
 const x=setup();
 try{
  x.draw();x.tick(60);
  assert.equal(x.state.lowLines.size,4);assert.equal(x.labels().length,4);
  assert.deepEqual(x.labels().map(n=>n.textContent),hours.map((h,i)=>'MÍNIMA '+['24H','48H','72H','7 DIAS'][i]+' · 0.7323 · -0.73%'));
  assert.equal(new Set(x.labels().map(n=>n.style['--cp-level-color'])).size,4);
  assert.equal(x.nativeVisible().length,1);
  assert.equal([...x.native].filter(l=>l.opts.axisLabelVisible).length,1);
  assert.ok([...x.native].every(l=>l.opts.price===0.7323&&!Object.hasOwn(l.opts,'railLabelVisible')));
  const positions=x.labels().map(n=>parseFloat(n.style.top)).sort((a,b)=>a-b);
  assert.ok(positions.every((p,i)=>!i||p>=positions[i-1]+25));
  assert.equal(x.svg.children.length,4);assert.ok(x.svg.children.every(p=>/L \d+ 268 H \d+$/.test(p.attrs.d)));
  for(const h of hours)x.target(h);
  assert.deepEqual(x.targets,hours.map(()=>['XRPUSDT','0.7323']));
 }finally{x.destroy();}
});
test('individual toggles promote the next coincident line; changing or expiring a minimum never shifts another price',()=>{
 const x=setup();
 try{
  x.draw();x.tick(60);
  x.$('smShowLow24h').checked=false;x.draw();x.tick(120);
  assert.equal(x.labels().length,3);assert.ok(x.labels().every(n=>!n.textContent.includes('24H')));
  assert.equal(x.nativeVisible().length,1);assert.equal(x.state.lowLines.get(48).primary,true);
  x.levels[72]={...x.levels[72],low:'0.7200'};x.draw();x.tick(180);
  assert.deepEqual(x.nativeVisible().map(l=>l.opts.price).sort(),[0.72,0.7323]);
  assert.equal(x.labels().length,3);
  assert.ok(x.labels().some(n=>n.textContent.includes('72H · 0.7200')));
  x.levels[168]={...x.levels[168],updatedAt:Date.now()-400000};x.draw();x.tick(240);
  assert.equal(x.labels().length,2);assert.ok(!x.state.lowLines.has(168));
  assert.equal(x.$('smLow168Target').disabled,true);
  x.clear();x.tick(300);assert.equal(x.native.size,0);assert.equal(x.labels().length,0);
 }finally{x.destroy();}
});
test('each different minimum has its own exact native line and axis number',()=>{
 const x=setup();
 try{
  x.levels[48].low='0.729';x.levels[72].low='0.715';x.levels[168].low='0.700';
  x.draw();x.tick(60);
  assert.deepEqual(x.nativeVisible().map(l=>l.opts.price).sort(),[.7,.715,.729,.7323]);
  assert.equal(x.labels().length,4);
  assert.ok([...x.native].every(l=>l.opts.axisLabelVisible));
 }finally{x.destroy();}
});
