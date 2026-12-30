'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const rules=require('../backend/services/controlRules');
const src=fs.readFileSync(require.resolve('../backend/services/proactiveAlerts'),'utf8');
const settle=()=>new Promise(r=>setImmediate(r));
function harness(){
 const data=[
  {id:'a',symbol:'PEPEUSDT',direction:'above',target:'0.0000038',user_id:7},
  {id:'b',symbol:'BTCUSDT',direction:'below',target:'50000',user_id:8},
  {id:'c',symbol:'ETHUSDT',direction:'above',target:'2000',user_id:7},
  {id:'d',symbol:'MISSINGUSDT',direction:'below',target:'1',user_id:7}
 ],inbox=new Map(),requests=[],notifications=[],timers=[];
 const query=async(sql,args=[])=>{
  requests.push([sql,args]);const result=(rows=[],rowCount=rows.length)=>({rows,rowCount});
  if(sql.includes('pg_try_advisory_lock'))return result([{yes:true}]);
  if(sql.includes('SELECT a.* FROM cp_price_alerts'))return result(data.filter(a=>!a.triggered_at));
  if(sql.includes('UPDATE cp_price_alerts SET triggered_at=')){const a=data.find(a=>a.id===args[0]&&a.user_id===args[1]&&!a.triggered_at);if(!a)return result();Object.assign(a,{triggered_at:'now',last_price:args[2]});return result([{id:a.id}]);}
  if(sql.includes('INSERT INTO notification_inbox')){const [user,title,body,event_key]=args;inbox.set(event_key,{user_id:user,title,body,event_key,push_state:'pending',id:event_key.slice(6)});return result([],1);}
  if(sql.includes('UPDATE cp_price_alerts SET checked_at')){const a=data.find(a=>a.id===args[0]);a.last_price=args[2];return result([],1);}
  if(sql.includes('SELECT n.user_id,n.event_key'))return result([...inbox.values()].filter(n=>n.push_state==='pending'));
  if(sql.includes('UPDATE cp_price_alerts SET delivery_started_at')){const a=data.find(a=>a.id===args[1]&&!a.delivery_started_at);if(!a)return result();a.delivery_started_at=true;return result([{id:a.id}]);}
  if(sql.includes("SET push_state='sending'")){const x=inbox.get(args[1]);if(!x||x.push_state!=='pending')return result();x.push_state='sending';return result([{id:x.id}]);}
  if(sql.includes('SELECT a.*,n.push_state'))return result(data.filter(a=>a.user_id===args[0]).map(a=>({...a,push_state:inbox.get('price:'+a.id)?.push_state,native_state:'accepted'})));
  if(sql.includes('SELECT * FROM cp_price_alerts WHERE user_id'))return result(data.filter(a=>a.user_id===args[0]&&a.symbol===args[1]&&a.direction===args[2]&&Number(a.target)===args[3]&&!a.triggered_at));
  if(sql.includes('COUNT(*)::int AS total'))return result([{total:0}]);
  if(sql.includes('INSERT INTO cp_price_alerts')){const [id,user_id,symbol,direction,target]=args;const a={id,user_id,symbol,direction,target};data.push(a);return result([a]);}
  return result();
 };
 const db={query,connect:async()=>({query,release(){}})};
 const mods={'./db':db,'node:crypto':require('node:crypto'),'./controlRules':rules,'./spotMarketData':{createMarketData:()=>({market:async()=>({quote:'USDT'}),catalog:async()=>[{id:'PEPEUSDT',ticker:{last:'0.0000038'}},{id:'BTCUSDT',ticker:{last:'49999'}},{id:'ETHUSDT',ticker:{last:'1900'}}]})},'./accessPolicy':{accessStateSql:()=>"'PLANO_ATIVO'"},'./trialRegistry':{ensureTrialRegistry:async()=>{}},'./portfolioInsights':{connectionIssue:()=>null},'./exchangeAccounts':{ensureSchema:async()=>{}},'./notificationService':{ensureSchema:async()=>{},notifyUser:async(...args)=>{notifications.push(args);inbox.get(args[4].eventKey).push_state='accepted';return {push:{sent:true}};}}};
 const module={exports:{}},context=vm.createContext({module,require:id=>{if(!(id in mods))throw Error(id);return mods[id];},console,setInterval:(fn,ms)=>{timers.push({fn,ms});return {unref(){return this;}};}});
 vm.runInContext(src,context);return {service:module.exports,data,requests,notifications,timers,inbox};
}
test('Worker checks exact marked price in both directions, claims one notification per user/rule and does not trade',async()=>{
 const x=harness();x.service.run();assert.deepEqual(x.timers.map(t=>t.ms),[15000,60000]);await x.timers[0].fn();await settle();
 assert.equal(x.notifications.length,2);assert.equal(x.notifications[0][0],7);assert.equal(x.notifications[1][0],8);
 assert.match(x.notifications[0][3],/alvo 0.0000038 USDT.*observado 0.0000038 USDT/);
 assert.equal(x.notifications[0][4].priceAlert,true);assert.equal(x.notifications[0][4].url,'/mercado.html#cpChartAlerts');
 assert.equal(x.data[2].triggered_at,undefined);assert.equal(x.data[3].triggered_at,undefined);assert.equal(x.data[3].last_price,null);
 await x.timers[0].fn();await settle();assert.equal(x.notifications.length,2);
 const own=await x.service.list(7);assert.equal(own.length,3);assert.equal(own.find(a=>a.id==='a').pushState,'accepted');assert.ok(!own.some(a=>a.id==='b'));
});
test('Duplicate identical active alert for a user is idempotent; price may be set again after trigger',async()=>{
 const x=harness();const first=await x.service.create(7,{symbol:'ETHUSDT',direction:'above',target:2000});assert.equal(first.id,'c');
 const next=await x.service.create(8,{symbol:'ETHUSDT',direction:'above',target:2000});assert.notEqual(next.id,'c');
 x.data.find(a=>a.id==='c').triggered_at='now';const newRule=await x.service.create(7,{symbol:'ETHUSDT',direction:'above',target:2000});assert.notEqual(newRule.id,'c');
});
test('Both chart pages provide alert history and a link to enable/test mobile delivery',()=>{
 for(const f of ['publico/index.html','publico/mercado.html']){
  const html=fs.readFileSync(f,'utf8');for(const id of ['cpChartAlerts','cpChartAlertActive','cpChartAlertHit','cpChartAlertFilter','cpChartAlertDevice','cpChartAlertList'])assert.match(html,new RegExp('id="'+id+'"'));
  assert.match(html,/\/index.html#notificationsCard/);assert.match(html,/price-alert-panel\.js/);
 }
 const js=fs.readFileSync('publico/js/price-alert-panel.js','utf8');assert.match(js,/\/api\/panel\/controls\/alerts/);assert.match(js,/method:'DELETE'/);assert.match(js,/Push aceito pelo provedor/);
 const native=fs.readFileSync('backend/services/nativePush.js','utf8');assert.match(native,/kind==='market'&&payload/);assert.match(native,/notification:\{title,body\}/);
});
