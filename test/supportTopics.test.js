'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const support=require('../publico/js/support');
const html=fs.readFileSync(require.resolve('../publico/index.html'),'utf8');
test('all five broker guides answer offline and point to existing guide anchors',()=>{
 for(const name of ['Binance','Bybit','OKX','KuCoin','Bitget']){
  const answer=support.answerQuestion('Como conectar a '+name+'?');assert.ok(answer);assert.match(answer.text,/Não habilite saques/);
  const guide=answer.links[0].url.split('#')[1];assert.ok(html.includes('id="'+guide+'"'));
 }
});
test('general support answers without AI; failures go to generic support instead of pretend diagnosis',()=>{
 for(const q of ['Qual a diferença dos robôs?','Como funciona o pagamento?','Como configurar 2FA?','Como funciona o calendário?','Como funciona o Grid Spot?'])assert.ok(support.answerQuestion(q),q);
 assert.equal(support.answerQuestion('Erro na API Binance'),null);
 assert.equal(support.answerQuestion('Por que a ordem não executou?'),null);
 assert.ok(support.fallback().links.some(l=>l.url==='/suporte.html'));
});
