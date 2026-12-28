'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync(require.resolve('../publico/index.html'),'utf8'),src=fs.readFileSync(require.resolve('../publico/js/dashboard-pages.js'),'utf8');
const css=fs.readFileSync(require.resolve('../publico/css/dashboard-v3.css'),'utf8');
function route(path){
  const location=new URL(path,'https://criptopro.example'),dataset={},win={addEventListener(){}},doc={documentElement:{dataset},addEventListener(){}};
  let replaced=null;const history={state:null,replaceState:(_a,_b,url)=>replaced=url};
  vm.runInNewContext(src,{location,window:win,document:doc,history,URL,Object,encodeURIComponent});
  return {page:win.cpDashboardPage,dataset,replaced,url:win.cpDashboardUrl};
}
test('each menu opens a distinct page URL and existing deep links resolve to the correct page',()=>{
  for(const page of ['robos','saude','carteira','posicoes','rapidas','relatorios','saldos','conta','apis','noticias']){
    const r=route('/index.html?pagina='+page);assert.equal(r.page,page);assert.equal(r.url(page),'/index.html?pagina='+page);
    assert.ok(html.includes('href="/index.html?pagina='+page+'"'));assert.ok(css.includes('data-cp-page="'+page+'"'));
  }
  assert.equal(route('/index.html').page,'overview');
  assert.equal(route('/index.html#operationSection').page,'posicoes');
  assert.equal(route('/index.html#notificationsCard').page,'conta');
  const deep=route('/index.html?manageApis=external#dashboardAccount');assert.equal(deep.page,'apis');assert.match(deep.replaced,/manageApis=external/);
  assert.equal(route('/index.html?pagina=unknown').page,'overview');
});
test('overview contains only introduction, API selector and summary of wallet values; all detail areas assigned elsewhere',()=>{
  assert.match(html,/id="dashboardOverview" data-cp-pages="overview"/);
  assert.match(html,/<section class="stats" data-cp-pages="overview"/);
  for(const id of ['robotControlCard','cpRobotHealth','cpInsights','operationSection','quickRobotPanel','marketChartCard','dashboardNews','dashboardResources','smallBalancesCard','accountPhoneCard']){
    const m=html.match(new RegExp('id="'+id+'" data-cp-pages="([^"]+)"'));
    assert.ok(m,id);assert.ok(!m[1].split(' ').includes('overview'),id);
  }
  assert.match(html,/if\(page==="posicoes"\)operationRealtimeTimer/);
  assert.match(html,/if\(page==="robos"\|\|page==="rapidas"\)robotLogTimer/);
  assert.match(html,/if\(page==="noticias"\)\{await loadBtcChart/);
});
