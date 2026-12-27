'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const D=require('../backend/services/exchangeDeposits');
const root=path.join(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
test('real deposit status is fail-closed for both payment methods even with environment flags',()=>{
 const keys=['EXCHANGE_REAL_ENABLED','TRANSFERO_REAL_ENABLED','STRIPE_DEPOSIT_ENABLED'];
 const prev=Object.fromEntries(keys.map(k=>[k,process.env[k]]));for(const k of keys)process.env[k]='true';
 try{const s=D.realDepositStatus();assert.equal(s.mode,'REAL');assert.equal(s.currency,'BRL');assert.equal(s.available,false);assert.equal(s.accountVerified,false);assert.equal(s.historyAvailable,false);assert.deepEqual(s.history,[]);assert.deepEqual(s.methods.map(m=>m.id),['PIX','CARD']);for(const m of s.methods){assert.equal(m.enabled,false);assert.equal(m.fee,null);assert.equal(m.min,null);assert.equal(m.max,null);}}
 finally{for(const k of keys)if(prev[k]===undefined)delete process.env[k];else process.env[k]=prev[k];}
});
test('blocked prepare request cannot masquerade as created payment',()=>{
 const r=D.rejectDeposit();assert.equal(r.success,false);assert.equal(r.code,'REAL_DEPOSITS_NOT_ENABLED');
 for(const k of ['qrCode','paymentUrl','checkoutUrl','pixKey','clientSecret','orderId','balance','paymentId'])assert.equal(Object.hasOwn(r,k),false);
});
test('status route is authenticated and before the real operations wildcard; no card details or real payment endpoint',()=>{
 const r=read('backend/routes/exchangePlatform.js'),server=read('backend/server.js');
 assert.ok(r.indexOf('router.use(auth)')<r.indexOf("router.get('/real/deposits/status'"));
 assert.ok(r.indexOf("router.get('/real/deposits/status'")<r.indexOf("router.all('/real/*'"));
 assert.match(r,/router\.post\('\/real\/deposits\/prepare',\(_req,res\)=>res\.status\(503\)\.json\(deposits\.rejectDeposit\(\)\)\)/);
 assert.match(r,/SELECT name FROM users WHERE id=\$1/);assert.match(server,/"\/depositos.html"/);
 assert.doesNotMatch(read('backend/services/exchangeDeposits.js'),/stripe\.checkout|mercadopago|fetch\(/i);
});
test('user navigation and separate real deposit screen preserve virtual deposit flow',()=>{
 const html=read('publico/depositos.html'),exchange=read('publico/js/exchange-platform.js'),dashboard=read('publico/index.html');
 assert.match(exchange,/if\(a==='FUND'&&mode==='REAL'\)\{location\.href='\/depositos\.html';return;\}/);
 assert.doesNotMatch(dashboard,/href="\/depositos.html"/);assert.match(read('publico/exchange.html'),/href="\/depositos.html"/);
 assert.match(html,/id="dpContinue"[^>]*disabled/);assert.doesNotMatch(html,/autocomplete="cc-|name="card_number"|name="cvv"|type="password"/i);
 assert.match(html,/Histórico de depósitos reais/);assert.match(html,/Cartão de crédito/);
 const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);assert.equal(ids.length,new Set(ids).size);
 for(const m of read('publico/js/depositos.js').matchAll(/\$\('([^']+)'\)/g))assert.ok(ids.includes(m[1]),m[1]);
});
function fakeDom(){
 const html=read('publico/depositos.html'),nodes=new Map();
 function node(id){return {id,textContent:'',value:'',disabled:false,hidden:false,dataset:{},attrs:{},events:{},setAttribute(k,v){this.attrs[k]=v;},addEventListener(k,fn){this.events[k]=fn;},closest(){return box;}};}
 const box=node('box');
 for(const m of html.matchAll(/\bid="([^"]+)"/g))nodes.set(m[1],node(m[1]));
 const methods=['PIX','CARD'].map(v=>Object.assign(node(v),{dataset:{method:v}})),presets=['50','100','250','500'].map(v=>Object.assign(node(v),{dataset:{value:v}}));
 return {get:id=>nodes.get(id),methods,presets,box,document:{getElementById:id=>nodes.get(id),querySelectorAll:s=>s==='[data-method]'?methods:presets}};
}
test('UI selects payment method and amount, displays honest estimate and never enables payment',async()=>{
 const d=fakeDom(),calls=[],sandbox={document:d.document,localStorage:{getItem:()=> 'token-ficticio'},location:{replace(){}},AbortSignal,fetch:async(url,options)=>{calls.push([url,options]);return {ok:true,status:200,json:async()=>({success:true,account:'Conta de teste',deposits:D.realDepositStatus()})}}};
 vm.runInNewContext(read('publico/js/depositos.js'),sandbox);await new Promise(resolve=>setImmediate(resolve));
 assert.equal(calls.length,1);assert.equal(calls[0][0],'/api/exchange-platform/real/deposits/status');assert.equal(d.get('dpAccount').textContent,'Conta de teste');
 d.methods[1].events.click();assert.equal(d.get('dpSelectedMethod').textContent,'Cartão de crédito');assert.equal(d.get('dpPixInfo').hidden,true);assert.equal(d.get('dpCardInfo').hidden,false);
 d.presets[1].events.click();assert.match(d.get('dpValue').textContent,/100,00/);assert.equal(d.get('dpTotal').textContent,'—');assert.equal(d.get('dpNet').textContent,'—');assert.equal(d.get('dpContinue').disabled,true);
 d.get('dpAmount').value='-50';d.get('dpAmount').events.input();assert.equal(d.get('dpAmount').attrs['aria-invalid'],'true');assert.equal(d.get('dpContinue').disabled,true);assert.equal(calls.length,1);
});
test('unexpected enabled status cannot activate a payment on this version',async()=>{
 const d=fakeDom(),data=D.realDepositStatus();data.available=true;data.methods.forEach(x=>x.enabled=true);
 vm.runInNewContext(read('publico/js/depositos.js'),{document:d.document,localStorage:{getItem:()=> 'test'},location:{replace(){}},AbortSignal,fetch:async()=>({ok:true,status:200,json:async()=>({success:true,deposits:data})})});
 await new Promise(resolve=>setImmediate(resolve));assert.equal(d.get('dpContinue').disabled,true);
});
