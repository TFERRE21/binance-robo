'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const dashboard=read('publico/index.html'),page=read('publico/mercado.html'),market=read('publico/js/spot-market.js'),chrome=read('publico/js/market-page.js'),server=read('backend/server.js');
test('all dashboard market shortcuts navigate directly, and no embedded market bundle remains',()=>{
 assert.equal((dashboard.match(/href="\/mercado\.html"/g)||[]).length,4);
 assert.doesNotMatch(dashboard,/id="spotMarketSection"/);
 assert.doesNotMatch(dashboard,/src="\/js\/spot-market\.js/);
 assert.doesNotMatch(dashboard,/href="\/css\/spot-market\.css/);
 assert.match(dashboard,/location\.hash==="#spotMarketSection"\)location\.replace\("\/mercado\.html"\)/);
 assert.match(dashboard,/<section class="chart-card" id="marketChartCard" data-cp-pages="noticias">/);
 assert.match(dashboard,/id="operationSection"/);
});
test('standalone page has the market controls, independent scripts and no duplicate IDs',()=>{
 assert.match(page,/<title>Mercado Spot \| CriptoPro<\/title>/);
 assert.match(page,/src="[^"]*lightweight-charts@4\.2\.3/);
 assert.match(page,/src="\/js\/spot-market\.js\?v=/);
 assert.doesNotMatch(page,/\/js\/dashboard\.js|\/js\/exchange-manager\.js|id="operationSection"/);
 const ids=[...page.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
 assert.equal(ids.length,new Set(ids).size);
 for(const m of market.matchAll(/\$\('(sm[A-Za-z0-9]+)'\)/g))assert.ok(ids.includes(m[1]),'missing '+m[1]);
 for(const id of ['smExchange','smAccount','smChart','smPairs','smBookStatus','smTrades','smConfirmDialog','smHistory','smTape','smThemeToggle'])assert.ok(ids.includes(id),id);
});
test('the direct API-management links reuse dashboard managers, and new page is no-cache',()=>{
 assert.match(page,/href="\/index\.html\?manageApis=binance#dashboardAccount"/);
 assert.match(page,/href="\/index\.html\?manageApis=external#dashboardAccount"/);
 assert.match(dashboard,/if\(needsAccount\|\|managed\)\{await loadExchangeRate\(\);await loadAccounts\(\);\}/);assert.match(dashboard,/openRequestedApiManager\(\);/);
 assert.match(dashboard,/if\(kind==="binance"\)openApiModal\(\);/);
 assert.match(dashboard,/querySelector\('\[data-open-exchanges\]'\)\?\.click\(\)/);
 assert.match(server,/const noCache = \[[\s\S]*?"\/mercado\.html"/);
 assert.match(server,/express\.static\(path\.join\(__dirname, "\.\.\/publico"\)/);
});
function setup(entries){
 const storage=new Map(Object.entries(entries)),listeners={},actions={},attrs={},classes=new Set();
 const toggle={textContent:'',setAttribute:(k,v)=>attrs[k]=v,addEventListener:(k,v)=>actions[k]=v};
 const meta={content:''};
 const html={setAttribute:(k,v)=>attrs[k]=v,getAttribute:k=>attrs[k]};
 const document={documentElement:html,body:{classList:{toggle:(k,on)=>on?classes.add(k):classes.delete(k)}},getElementById:k=>k==='smThemeToggle'?toggle:k==='smThemeColor'?meta:null};
 let destination=null,reloaded=false;
 const sandbox={document,window:{addEventListener:(k,v)=>listeners[k]=v},location:{replace:v=>destination=v,reload:()=>reloaded=true},localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)}};
 vm.runInNewContext(chrome,sandbox);
 return {storage,toggle,meta,attrs,classes,listeners,actions,redirect:()=>destination,reloaded:()=>reloaded};
}
test('market theme follows dashboard preference, defaults light, persists on toggle',()=>{
 const t=setup({token:'test'});assert.equal(t.attrs['data-cp-theme'],'light');assert.ok(t.classes.has('cp-light'));
 t.actions.click();assert.equal(t.attrs['data-cp-theme'],'dark');assert.equal(t.storage.get('criptopro_theme_v3'),'dark');assert.ok(t.classes.has('cp-dark'));assert.equal(t.meta.content,'#101925');
 t.listeners.storage({key:'criptopro_theme_v3',newValue:'light'});assert.ok(t.classes.has('cp-light'));
 const d=setup({token:'test',criptopro_theme_v3:'dark'});assert.equal(d.attrs['data-cp-theme'],'dark');
});
test('no session redirects, logout in another tab redirects, BFCache requires refresh',()=>{
 const loggedOut=setup({});assert.equal(loggedOut.redirect(),'/login.html');
 const active=setup({token:'test'});active.listeners.pageshow({persisted:true});assert.equal(active.reloaded(),true);
 active.storage.delete('token');active.listeners.storage({key:'token',newValue:null});assert.equal(active.redirect(),'/login.html');
 assert.match(market,/if\(!localStorage\.getItem\('token'\)\)\{location\.replace\('\/login\.html'\);return;\}/);
});
