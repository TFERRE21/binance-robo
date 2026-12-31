'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../publico/js/spot-market.js'),'utf8');
const page=fs.readFileSync(path.join(__dirname,'../publico/mercado.html'),'utf8');
const part=(begin,end)=>source.slice(source.indexOf(begin),source.indexOf(end,source.indexOf(begin)));
function setup(){
 const nodes=new Map(),calls=[],presets=[];
 function el(tag,cls='',text=''){return {tag,cls,textContent:String(text),value:'',dataset:{},children:[],attrs:{},checked:false,hidden:false,
  append(...items){this.children.push(...items)},replaceChildren(...items){this.children=items},setAttribute(k,v){this.attrs[k]=v},
  querySelector(tag){return this.children.find(n=>n.tag===tag)},querySelectorAll(){return this.children},addEventListener(){},scrollIntoView(){}};}
 function $(id){if(!nodes.has(id))nodes.set(id,el('div'));return nodes.get(id);}
 for(const h of [24,48,72,168]){const b=el('button');b.dataset.lowHours=String(h);b.append(el('strong'),el('small'));presets.push(b);}
 $('smOpportunityTargetPicker').replaceChildren(...presets);
 const now=Date.now(),p={id:'XRPUSDT',base:'XRP',quote:'USDT',ticker:{last:'0.7377',low:'0.7323'}},q={id:'BTCUSDT',base:'BTC',quote:'USDT',ticker:{last:'51000',low:'50000'}};
 const state={exchange:'binance',account:'a',pair:p,pairs:[p,q],quote:p.ticker,lastSnapshot:now,lowCatalogAt:now,catalogEpoch:1,lowWindows:new Map([[p.id,{levels:{48:{low:'0.729',updatedAt:now},72:{low:'0.710',updatedAt:now},168:{low:'0.700',updatedAt:now}}}]])};
 const opp={key:'a',loaded:true,busy:false,draft:[],groups:[],draftGroup:null,linked:null,eligibleLoaded:true,fundingFetchedAt:now};
 const context={state,opp,$,el,selectedAccount:()=>({name:'Conta'}),show:(id,v)=>$(id).textContent=v,showBrl:(id,v)=>$(id).textContent=v,brl:v=>'R$ '+v,fmt:String,pct:v=>v.toFixed(2)+'%',
   syncOpportunityAccount(){},revealOpportunitySettings(){},reconcileOpportunityDraft(){},renderOpportunityDraft(){calls.push('draft')},loadEligibleOrders(){calls.push('funding')},notice:(id,msg)=>$(id).textContent=msg,renderNearLows(){},nearLowRows:()=>[{p,levels:[{h:24,level:{raw:p.ticker.low}}]}],selectPair(pair){state.pair=pair;state.quote=null;},api(){calls.push('API');throw Error('unexpected API');}
 };
 vm.createContext(context);
 vm.runInContext(part('  const LOW_WINDOWS=','  // Stablecoins,')+part('  function lowLevel(','  function lowDistance(')+part('  const oppKey=','  const fundingBasis=')+'\nconst activeFundingEditor=()=>!!opp.fundingGroup;'+part('  function fundingUnits(','  function fundingText(')+part('  function validTargetPrice(','  function renderOpportunityDraft(')+part('  function addOpportunityTarget(','  function renderOpportunityGroups(')+'\nthis.fn={validTargetPrice,validOpportunityDraft,addOpportunityTarget,selectRadarOpportunity,renderOpportunityPicker,targetBlockReason,opportunityTargetTicker};',context);
 return {p,q,state,opp,presets,$,calls,...context.fn};
}
test('each quick minimum has the exact displayed independent price and reflects the pending selection',()=>{
 const x=setup();x.renderOpportunityPicker();
 assert.deepEqual(x.presets.map(b=>b.dataset.price),['0.7323','0.729','0.710','0.700']);
 assert.ok(x.presets.every(b=>!b.disabled));
 assert.equal(x.addOpportunityTarget(x.p,x.presets[1].dataset.price,{scroll:false,presetHour:48}),true);
 assert.equal(x.opp.draft[0].price,'0.729');x.renderOpportunityPicker();
 assert.equal(x.presets[1].attrs['aria-pressed'],'true');
 assert.equal(x.presets[0].attrs['aria-pressed'],'false');
 assert.ok(!x.calls.includes('API'));
});
test('same-price minima keep one selected button and one pending target',()=>{
 const x=setup();x.state.lowWindows.get(x.p.id).levels[48].low='0.7323';x.renderOpportunityPicker();
 x.addOpportunityTarget(x.p,x.presets[1].dataset.price,{presetHour:48});x.renderOpportunityPicker();
 assert.equal(x.opp.draft.length,1);assert.equal(x.presets[0].attrs['aria-pressed'],'false');assert.equal(x.presets[1].attrs['aria-pressed'],'true');
});
test('changing a pending target updates one entry, retains other coins and clears confirmation',()=>{
 const x=setup();
 x.addOpportunityTarget(x.p,'0.7323');x.addOpportunityTarget(x.q,'50000');x.$('smOpportunityConsent').checked=true;
 x.addOpportunityTarget(x.p,'0,729');
 assert.equal(x.opp.draft.length,2);assert.equal(x.opp.draft[0].price,'0.729');assert.equal(x.opp.draft[1].price,'50000');
 assert.equal(x.$('smOpportunityConsent').checked,false);
 for(const bad of ['0','-1','invalid','1e-8',''])assert.equal(x.addOpportunityTarget(x.p,bad),false);
 assert.equal(x.opp.draft[0].price,'0.729');assert.ok(x.validOpportunityDraft());assert.ok(!x.calls.includes('API'));
});
test('already active, linked, pending, expired, and mismatched account states cannot silently replace real targets',()=>{
 const x=setup(),g={id:'g',state:'ARMED',expiresAt:new Date(Date.now()+600000).toISOString(),targets:[{symbol:x.p.id,price:'0.7323'}]};
 x.opp.groups=[g];assert.equal(x.addOpportunityTarget(x.p,'0.729'),false);
 assert.equal(x.addOpportunityTarget(x.q,'50000'),true);assert.equal(x.opp.draftGroup,'g');assert.equal(g.targets[0].price,'0.7323');
 x.opp.draft=[];g.linkedOrder={symbol:x.q.id};assert.equal(x.addOpportunityTarget(x.q,'49000'),false);
 g.state='SWITCHING';assert.equal(x.addOpportunityTarget(x.q,'49000'),false);
 g.state='ARMED';g.expiresAt=new Date(Date.now()-1000).toISOString();assert.equal(x.addOpportunityTarget(x.q,'49000'),false);
 x.opp.groups=[];x.opp.loaded=false;assert.equal(x.addOpportunityTarget(x.q,'49000'),false);
 x.opp.loaded=true;x.state.account='other';assert.equal(x.addOpportunityTarget(x.q,'49000'),false);assert.ok(!x.calls.includes('API'));
});
test('expired price windows and stale quotes are disabled, pair switching clears custom price',()=>{
 const x=setup();x.renderOpportunityPicker();x.$('smOpportunityCustomPrice').value='0.7';
 x.state.pair=x.q;x.state.quote=null;x.renderOpportunityPicker();assert.equal(x.$('smOpportunityCustomPrice').value,'');
 assert.equal(x.presets[0].dataset.price,'50000');assert.ok(x.presets.slice(1).every(b=>b.disabled));
 x.state.lowCatalogAt=Date.now()-61000;x.renderOpportunityPicker();assert.ok(x.presets.every(b=>b.disabled));
});
test('radar does not silently substitute a changed minimum or an old catalog epoch',()=>{
 const x=setup();
 x.selectRadarOpportunity(x.p.id,24,'0.7323',1);assert.equal(x.opp.draft[0].price,'0.7323');
 x.p.ticker.low='0.7300';x.selectRadarOpportunity(x.p.id,24,'0.7323',1);assert.equal(x.opp.draft[0].price,'0.7323');assert.match(x.$('smNearLowStatus').textContent,/mudou/);
 x.selectRadarOpportunity(x.p.id,24,'0.7300',0);assert.equal(x.opp.draft[0].price,'0.7323');
 x.selectRadarOpportunity(x.p.id,24,'0.7300',1);assert.equal(x.opp.draft[0].price,'0.7300');assert.ok(!x.calls.includes('API'));
});
test('UI keeps one explicit real consent and advanced risk disclosure separate from quick selection',()=>{
 assert.equal((page.match(/data-low-hours="\d+"/g)||[]).length,4);
 assert.match(page,/id="smOpportunityConsent"/);assert.match(page,/id="smOpportunityArm" disabled/);
 assert.match(page,/alvo já atingido pode disparar imediatamente/);assert.match(page,/Como funciona · execução e riscos/);
 assert.match(page,/id="smOpportunityLinkSettings"/);assert.match(page,/spot-opportunity-picker\.css\?v=/);
});
