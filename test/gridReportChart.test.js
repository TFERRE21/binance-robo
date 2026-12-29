'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const Report=require('../publico/js/grid-report'),Chart=require('../publico/js/pepe-chart'),Preview=require('../publico/js/grid-preview');
const t=Date.parse('2026-12-29T11:00:00Z'),px=.000004;
const session={id:'secret-session',accountName:'PRIVATE_ACCOUNT',fingerprint:'secret-fingerprint',config:{symbol:'PEPEUSDT',mode:'real',capital:100,fee:.001,accountId:'private-id',lab:{fx:5.7}},status:'RUNNING',price:px,lower:.000003,upper:.000005,startedAt:t,lastTime:t+60000,realized:1,pnl:-2,roi:-2,equity:98,gridProfit:1,drawdown:3,buys:2,sells:1,fees:.1,tradeCount:3,lab:{released:false,trigger:.0000031},slots:[
 {index:0,budget:25,cash:15,qty:2500000,cost:10,phase:'WAIT_SELL',buyPrice:'0.000004',sellPrice:'0.0000043',order:{id:'private-order',clientId:'private-client',side:'SELL',price:'0.0000043',quantity:'2400000',status:'NEW',filled:0}},
 {index:1,budget:25,cash:25,qty:0,cost:0,phase:'WAIT_BUY',buyPrice:'0.0000037',sellPrice:'0.0000039',order:{side:'BUY',price:'0.0000037',quantity:'5000000',status:'SENDING',clientId:'another-private-client'}},
 {index:2,budget:25,cash:25,qty:0,cost:0,tranche:'reserve',phase:'WAIT_BUY',buyPrice:'0.0000031',sellPrice:'0.0000033'}],events:[{side:'BUY',price:.000004,qty:2500000,time:t+30000,orderId:'private-order',profit:null}],points:[{time:t,price:px,equity:100},{time:t+60000,price:px,equity:98}]};
test('share report uses selected session, redacted fields and explicit real vs virtual mode',()=>{
 const r=Report.build(session,{fx:5.7,orderRows:Preview.realOrderRows(session),generatedAt:t});
 assert.equal(r.modeLabel,'OPERAÇÃO REAL');assert.match(r.title,/PEPE\/USDT/);assert.match(r.metrics[1].value,/11,40/);assert.equal(r.metrics[1].tone,'loss');assert.match(Report.summary(r),/Lucro \/ prejuízo total/);
 assert.doesNotMatch(JSON.stringify(r)+Report.summary(r),/PRIVATE_ACCOUNT|secret-session|secret-fingerprint|private-id|private-order|private-client/);
 assert.equal(Report.build(session,{backtest:true}).modeLabel,'BACKTEST HISTÓRICO');assert.equal(Report.build({...session,config:{...session.config,mode:'paper'}}).modeLabel,'SIMULAÇÃO VIRTUAL');
 assert.equal(Report.build(null),null);
});
test('report does not fabricate BRL or per-level allocation after global exit',()=>{
 const r=Report.build({...session,exit:{qty:1}},{lab:true});assert.equal(r.metrics[1].value,'—');assert.equal(r.rows[0][1],'—');assert.equal(Report.levelResult(session,session.slots[1]),null);assert.ok(Report.levelResult(session,session.slots[0]).value<0);
});
test('chart uses recorded limit, weighted cost, pending status, and actual timestamped events',()=>{
 const m=Chart.model(session,[{time:t,open:px,high:.0000041,low:.0000038,close:px},{time:t+300000,open:px,high:.0000042,low:.0000039,close:.0000041}],{price:.0000042,time:t+310000});
 assert.equal(m.entry.price,.000004);assert.equal(m.sell.price,.0000043);assert.equal(m.sell.confirmed,true);assert.equal(m.buy.confirmed,false);assert.equal(m.buy.status,'Aguardando confirmação');
 assert.equal(m.reserve.price,.0000031);assert.equal(m.eventsInView.length,1);assert.equal(m.eventsInView[0].time,t+30000);assert.ok(m.rows[0].open);assert.equal(m.rows.at(-1).quote,true);
 const historical=Chart.model(session,[],null,'session');assert.equal(historical.reference,px);assert.equal(historical.rows.length,2);
});
test('no fake sales: conditional target has no open order, blocked reserve is not recommended, closed sessions remove active target',()=>{
 const empty={...session,slots:[session.slots[1],session.slots[2]]};const m=Chart.levels(empty,px);
 assert.equal(m.entry,null);assert.equal(m.buy.price,.0000037);assert.equal(m.sell.label,'Alvo após compra');assert.equal(m.sell.confirmed,false);
 const ended=Chart.levels({...session,status:'STOPPED'},px);assert.equal(ended.buy,null);assert.equal(ended.sell,null);assert.equal(ended.reserve,null);
 assert.equal(Chart.levels(null,px).events.length,0);
});
test('page controls and report styles load before page scripts; no unbound IDs',()=>{
 const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
 const h=read('publico/admin-pepe.html'),js=read('publico/js/admin-pepe.js');
 const ids=[...h.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);assert.equal(ids.length,new Set(ids).size);
 for(const [,id] of js.matchAll(/\$\('([^']+)'\)/g))assert.ok(ids.includes(id),'Missing '+id);
 assert.ok(h.indexOf('/js/pepe-chart.js')<h.indexOf('/js/admin-pepe.js'));assert.match(h,/id="themeToggle"/);assert.match(h,/id="pepeReport"/);
 assert.match(read('publico/grid-spot.html'),/id="gsReport"/);assert.match(read('publico/admin.html'),/id="pepeLauncher"/);
});
