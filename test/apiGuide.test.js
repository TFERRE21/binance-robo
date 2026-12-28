'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {CATALOG}=require('../backend/services/exchangeAdapters');
const html=fs.readFileSync(require.resolve('../publico/index.html'),'utf8');
const guideScript=fs.readFileSync(require.resolve('../publico/js/dashboard-pages.js'),'utf8');
const managerScript=fs.readFileSync(require.resolve('../publico/js/exchange-manager.js'),'utf8');

test('all supported exchanges have a tutorial, credential requirements, validated destinations and safe permissions',()=>{
  const all=['binance',...Object.keys(CATALOG)];
  const official={binance:'www.binance.com',bybit:'www.bybit.com',okx:'www.okx.com',kucoin:'www.kucoin.com',bitget:'www.bitget.com'};
  const links=[...html.matchAll(/data-exchange-guide="([^"]+)"/g)].map(m=>m[1]);assert.deepEqual(links,all);
  for(const id of all){
    assert.ok(html.includes('href="/index.html?pagina=guias#guia-'+id+'"'));
    const guide=html.match(new RegExp('<details class="cp-guide-detail" id="guia-'+id+'"[\\s\\S]*?</details>'))[0];
    const dest=guide.match(/<a class="cp-guide-primary" href="([^"]+)"/)[1].replaceAll('&amp;','&');
    const url=new URL(dest,'https://criptopro.example');
    assert.equal(url.searchParams.get('pagina'),'apis');
    assert.equal(url.searchParams.get('manageApis'),id==='binance'?'binance':'external');
    assert.equal(url.searchParams.get('corretora'),id==='binance'?null:id);
    const external=guide.match(/href="(https:[^"]+)"/)[1];
    assert.equal(new URL(external).hostname,official[id]);
    assert.match(guide,/target="_blank" rel="noopener noreferrer"/);
    const fields=guide.match(/<summary>[\s\S]*?<\/summary>/)[0];
    assert.equal(fields.includes('Passphrase'),!!CATALOG[id]?.passphrase);
  }
  assert.match(html,/Nunca permita saques, transferências, margem ou futuros/);
  assert.doesNotMatch(html,/id="learnModal"|youtube.com\/embed\//);
});

test('a deep link opens and scrolls to the correct guide, including hash changes',()=>{
  const location=new URL('https://criptopro.example/index.html?pagina=guias#guia-bitget');
  const state={},events={},details=['binance','bybit','okx','kucoin','bitget'].map(id=>({id:'guia-'+id,open:id==='binance',scrollIntoView(){state.scroll=this.id;}}));
  const doc={documentElement:{dataset:{}},title:'',addEventListener(n,fn){events[n]=fn;},getElementById(id){return details.find(d=>d.id===id);},querySelectorAll(selector){return selector==='[data-exchange-guide]'?details:[];}};
  const win={addEventListener(n,fn){events[n]=fn;}};
  vm.runInNewContext(guideScript,{location,window:win,document:doc,history:{state:null,replaceState(){}},URL,Object,encodeURIComponent,requestAnimationFrame:fn=>fn()});
  events.DOMContentLoaded();
  assert.deepEqual(details.filter(d=>d.open).map(d=>d.id),['guia-bitget']);assert.equal(state.scroll,'guia-bitget');
  location.hash='#guia-okx';events.hashchange();
  assert.deepEqual(details.filter(d=>d.open).map(d=>d.id),['guia-okx']);assert.equal(state.scroll,'guia-okx');
});

async function testManager(preferred){
  const catalog=Object.entries(CATALOG).map(([id,x])=>({id,...x}));const map=new Map(),events={},calls=[];
  class El{
    constructor(){this.value='';this.hidden=false;this.open=false;this.children=[];this.textContent='';this.classList={remove(){}};}
    addEventListener(name,fn){this[name]=fn;}
    showModal(){this.open=true;}
    reset(){map.get('cpExchangeType').value=catalog[0].id;}
    replaceChildren(...children){this.children=children;if(this===map.get('cpExchangeType'))this.value=children[0]?.value||'';}
    append(...children){this.children.push(...children);}
  }
  const get=id=>{if(!map.has(id))map.set(id,new El());return map.get(id);};
  const button=new El(),doc={readyState:'loading',getElementById:get,querySelectorAll:()=>[button],createElement:()=>new El(),addEventListener(n,fn){events[n]=fn;}};
  const fetch=async url=>{calls.push(url);return {ok:true,json:async()=>url.endsWith('/catalog')?{success:true,exchanges:catalog,limit:4}:{success:true,accounts:[]}};};
  vm.runInNewContext(managerScript,{window:{},document:doc,fetch,Option:class{constructor(label,value){this.label=label;this.value=value;}},location:{search:'?manageApis=external&corretora='+encodeURIComponent(preferred)},URLSearchParams,localStorage:{getItem(){return 'test';}}});
  events.DOMContentLoaded();button.click();await new Promise(resolve=>setImmediate(resolve));
  return {get,calls};
}
test('registration link preselects only verified supported exchanges, sets passphrase and performs read-only catalog/list calls',async()=>{
  for(const id of Object.keys(CATALOG)){
    const {get,calls}=await testManager(id);
    assert.equal(get('cpExchangeType').value,id);
    assert.equal(get('cpExchangePassWrap').hidden,!CATALOG[id].passphrase);
    assert.equal(get('cpExchangePass').required,!!CATALOG[id].passphrase);
    assert.deepEqual(calls,['/api/panel/exchanges/catalog','/api/panel/exchanges/accounts']);
  }
  const bad=await testManager('unsupported');assert.equal(bad.get('cpExchangeType').value,Object.keys(CATALOG)[0]);
});
