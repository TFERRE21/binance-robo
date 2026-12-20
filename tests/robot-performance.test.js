const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mapMetric,reportCsv,parseDays}=require('../backend/services/robotPerformance');
test('gross result and return preserve incomplete data',()=>{
 const a=mapMetric({closed_count:3,known_count:2,wins:1,losses:1,gross_pnl:'5',rated_count:2,cost_usdt:'200',rated_pnl:'5'});
 assert.equal(a.unknown,1);assert.equal(a.grossPnl,5);assert.equal(a.grossReturn,2.5);assert.equal(a.winRate,50);
 assert.equal(mapMetric({closed_count:2}).grossPnl,null);assert.equal(mapMetric({closed_count:0}).grossPnl,0);
 assert.equal(parseDays(999999),30);
});
test('CSV escapes account names and formulas',()=>{
 const csv=reportCsv([{id:1,account_name:'=HYPERLINK("x")',robot_id:1,symbol:'ETHUSDT',result_usdt:'-2'}]);
 assert.match(csv,/"'=HYPERLINK\(""x""\)"/);assert.match(csv,/"-2"/);
});
