const test=require('node:test');
const assert=require('node:assert/strict');
const {allocate,spotBalances}=require('../publico/js/robot-capital');
const calc=(input={})=>allocate({freeUsdt:1000,operations:2,entryPercent:99,...input});
test('divide 99% do capital em parcelas iguais e preserva 1%',()=>{
  let a=calc();assert.equal(a.budget,990);assert.equal(a.perOperation,495);assert.equal(a.nextOrder,495);assert.equal(a.feeReserve,10);
  a=calc({operations:3});assert.equal(a.perOperation,330);
});
test('apos compra, mantém tamanho da próxima entrada, inclusive após reinício',()=>{
  const a=calc({freeUsdt:670,openExposure:330,openCount:1,operations:3});
  assert.equal(a.capital,1000);assert.equal(a.nextOrder,330);
});
test('limita orçamento percentual total e não abre além da quantidade selecionada',()=>{
  assert.equal(calc({entryPercent:100}).budget,990);
  assert.equal(calc({freeUsdt:10,openExposure:990,openCount:1}).nextOrder,0);
  assert.equal(calc({openCount:2}).nextOrder,0);
  assert.equal(calc({operations:0}).nextOrder,0);
});
test('valor de outras moedas, LDUSDT e USDT bloqueado não são USDT livre',()=>{
  const b=spotBalances([{asset:'USDT',free:'0.08982840',locked:0},{asset:'LDUSDT',free:90,locked:1},{asset:'BTC',free:2,locked:0}]);
  assert.equal(b.freeUsdt,0.0898284);assert.equal(b.ldUsdt,91);
  const a=calc({...b});assert.ok(a.nextOrder<0.05);
});
test('reserva ativa de outros robôs e orçamento rápido limitam a entrada',()=>{
  const a=calc({freeUsdt:100,reservedOtherUsdt:40,operations:3});
  assert.equal(a.eligibleUsdt,60);assert.equal(a.perOperation,19.8);
  assert.equal(calc({freeUsdt:100,reservedOtherUsdt:100}).nextOrder,0);
  assert.equal(calc({freeUsdt:900,capitalLimit:100,operations:2}).nextOrder,49.5);
  assert.equal(calc({freeUsdt:900,capitalLimit:100,openExposure:49.5,openCount:1}).nextOrder,49.5);
});
test('arredonda para baixo conforme precisão de cotação',()=>{
  const a=calc({freeUsdt:99.34,operations:3,precision:2});
  assert.equal(a.perOperation,32.78);assert.ok(3*a.perOperation<=a.budget);
});
