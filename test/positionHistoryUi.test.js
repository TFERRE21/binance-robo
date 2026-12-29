'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('publico/js/position-history.js','utf8'),page=fs.readFileSync('publico/index.html','utf8');
function setup(apiFetch){
 const nodes=new Map();
 function node(){return {textContent:'',value:'',disabled:false,children:[],classList:{remove(){},add(){}},append(...x){this.children.push(...x);},replaceChildren(...x){this.children=x;}};}
 const document={getElementById(id){if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);},createElement:node,addEventListener(){}};
 const window={cpDashboardPage:'posicoes',addEventListener(){}};
 const ctx=vm.createContext({window,document,apiFetch,selectedAccountId:'1',operationChartFx:()=>5,Date,console});vm.runInContext(source,ctx);
 return {ctx,window,document,nodes};
}
const data=id=>({success:true,account:{id,name:'Conta '+id},start:Date.now()-15*86400000,end:Date.now(),rows:[],pending:[],summary:{gain:5,loss:-2,net:3,roi:1,buys:4,sells:2,matched:2,unmatched:0,otherFeeOrders:0},coverage:{queried:1,discovered:1,failed:[],skipped:[],truncated:[],invalid:[],ordersAvailable:true,balancesAvailable:true,journalAvailable:true,catalogAvailable:true}});
test('position history is in the positions section and loads read-only from the selected account',async()=>{
 const a=setup(async url=>{assert.equal(url,'/api/panel/position-history/1');return data('1');});
 await a.window.cpPositionHistory.load('1');
 assert.match(a.nodes.get('phNet').textContent,/R\$ 15,00/);
 assert.match(a.nodes.get('phAccount').textContent,/Conta 1/);
 assert.match(page,/id="positionHistory"/);
 assert.ok(page.indexOf('id="positionHistory"')>page.indexOf('id="operationChartTV"'));
 assert.ok(page.indexOf('id="positionHistory"')<page.indexOf('id="quickRobotPanel"'));
});
test('account switch clears cards and ignores stale responses',async()=>{
 let resolve;const a=setup(()=>new Promise(r=>{resolve=r;}));
 const req=a.window.cpPositionHistory.load('1');
 a.ctx.selectedAccountId='2';a.window.cpPositionHistory.reset('2');
 resolve(data('1'));await req;assert.equal(a.nodes.get('phNet').textContent,'—');
});
