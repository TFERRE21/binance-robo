'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..','publico',p),'utf8');
const html=read('admin-pepe.html'),css=read('css/admin-pepe.css');
test('laboratory has one mode selector, compact summary, accessible shortcuts and responsive workspace',()=>{
 assert.equal((html.match(/aria-label="Modo de operação"/g)||[]).length,1);
 assert.doesNotMatch(html,/id="(?:paperTab|realTab)"/);
 for(const id of ['sessionPanel','chartPanel','marketPanel','configPanel','ordersPanel']){
  assert.match(html,new RegExp('href="#'+id+'"'));
  assert.match(html,new RegExp('id="'+id+'"'));
 }
 assert.ok(html.indexOf('id="sessionPanel"')<html.indexOf('id="chartPanel"'));
 assert.match(css,/grid-template-areas:"summary config" "graph config" "radar config" "stack config"/);
 assert.match(css,/grid-template-areas:"summary" "graph" "radar" "config" "stack"/);
 assert.match(html,/id="rotationSettings"[^>]*hidden/);
});
test('mode, session preview, historical picker, summary and rotation controls work without sending a trade',async()=>{
 // Minimal DOM harness; no external browser, credentials or APIs.
 class Node{
  constructor(tag='div',v=''){this.tagName=tag;this.value=v;this.children=[];this.dataset={};this.style={};this.hidden=false;this.checked=false;this.disabled=false;this.textContent='';this.attrs={};this.classList={toggle(){},add(){}};}
  append(...n){this.children.push(...n);}replaceChildren(...n){this.children=n; if(this.tagName==='select')this.value=n[0]?.value||'';}
  get options(){return this.children;}setAttribute(k,v){this.attrs[k]=v;}getAttribute(k){return this.attrs[k];}
  querySelector(k){return this.children.find(n=>n.tagName===k)||null;}querySelectorAll(k){return this.children.filter(n=>n.tagName===k);}
  addEventListener(){}getBoundingClientRect(){return {width:0,height:0};}scrollIntoView(){this.scrolled=true;}focus(){this.focused=true;}
 }
 const map=new Map();for(const m of html.matchAll(/<([a-z][a-z0-9]*)\b([^>]*\bid="([^"]+)"[^>]*)>/g)){const n=new Node(m[1],m[2].match(/\bvalue="([^"]*)"/)?.[1]||'');n.hidden=/\bhidden\b/.test(m[2]);n.checked=/\bchecked\b/.test(m[2]);map.set(m[3],n);}
 for(const id of ['paperOverview','realOverview'])map.get(id).append(new Node('strong'),new Node('small'));
 for(const [id,v] of Object.entries({labSymbol:'UNIUSDT',labPairSort:'cap',currency:'BRL',trend:'not-bearish',rotationMinCap:'1000000000'}))map.get(id).value=v;
 const tabs=['market','session','equity'].map(k=>{const n=new Node('button');n.dataset.chart=k;return n;});
 const document={getElementById:id=>{if(!map.has(id))throw Error('Missing mock ID '+id);return map.get(id);},createElement:t=>new Node(t),querySelectorAll:()=>tabs,documentElement:{dataset:{}},addEventListener(){},hidden:false};
 const now=Date.now(),config={mode:'paper',symbol:'UNIUSDT',capital:700,lab:{fx:5.68,reserve:175,settings:{adaptive:true,dynamicRange:true,rangeInterval:'5m'}}};
 const session={id:'paper-1',status:'RUNNING',config,startedAt:now,lastTime:now,price:4.629,pnl:4,roi:.57,equity:704,realized:2,realizedBreakdown:{gain:2,loss:0},fees:.1,drawdown:.3,buys:1,sells:0,completedGridCycles:0,lab:{dayReturn:.1,dayStart:700,released:false,trigger:4,actions:[]},slots:[],events:[],points:[]};
 const previous={...session,id:'old-1',status:'STOPPED',config:{...config,symbol:'ETHUSDT'}};
 let posts=0;
 const fetch=async(p,o)=>{if(o.method!=='GET')posts++;const u=new URL(p,'http://localhost'),symbol=u.searchParams.get('symbol')||'UNIUSDT';let data;
 if(u.pathname.endsWith('/analysis'))data={symbol,fx:5.68,price:4.629,change:3.84,asOf:now,analysis:{market:{level:'normal',breadth:0},trend:'neutral',rsi:50,atr:.5,support:4,resistance:5,at:now}};
 else if(u.pathname.endsWith('/chart'))data={symbol,bars:[],range:null};else if(u.pathname.endsWith('/pairs'))data={pairs:[]};
 else if(u.pathname.endsWith('/assets'))data={status:'unavailable'};else data={paper:[session,previous],real:[],realAllowed:true,accounts:[{id:1,name:'Teste'}]};
 return {ok:true,json:async()=>({success:true,...data})};};
 const sandbox={document,window:{addEventListener(){},matchMedia:()=>({matches:true})},localStorage:{getItem:k=>k==='token'?'test-only':null,setItem(){}},Option:class extends Node{constructor(t,v){super('option',v);this.textContent=t;}},getComputedStyle:()=>({getPropertyValue:()=>''}),ResizeObserver:class{observe(){}},fetch,AbortSignal,setInterval(){},URL,console};
 vm.createContext(sandbox);
 for(const name of ['grid-report','pepe-chart','grid-portfolio','grid-pairs','admin-pepe'])vm.runInContext(read('js/'+name+'.js'),sandbox);
 await new Promise(r=>setImmediate(r));await new Promise(r=>setImmediate(r));
 const get=id=>map.get(id);
 assert.equal(get('labApp').hidden,false);
 assert.equal(get('sessionMetrics').children.length,4,get('actionStatus').textContent);
 assert.equal(get('sessionSecondaryMetrics').children.length,6);
 assert.match(get('sessionTitle').textContent,/UNI\/USDT/);
 get('rotation').checked=true;get('settings').oninput({target:{id:'rotation'}});assert.equal(get('rotationSettings').hidden,false);
 get('realOverview').onclick();assert.equal(get('realControls').hidden,false);assert.equal(get('rotationConfig').hidden,true);assert.equal(get('start').textContent,'Ativar operação real');
 get('paperOverview').onclick();assert.equal(get('rotationSettings').hidden,false);
 get('newLab').onclick();assert.match(get('sessionStatus').textContent,/Prévia/);assert.equal(get('configPanel').scrolled,true);
 get('sessionPicker').value='old-1';get('sessionPicker').onchange();assert.match(get('sessionTitle').textContent,/ETH\/USDT/);
 assert.equal(posts,0);
});
