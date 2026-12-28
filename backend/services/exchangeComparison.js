'use strict';
function comparison(calendar){
 const rows=[...calendar.ranking,...calendar.unranked],groups=new Map();
 for(const r of rows){
  const e=String(r.exchange),g=groups.get(e)||{exchange:e,closed:0,known:0,missing:0,cost:0,result:0,wins:0,losses:0,robots:0};
  g.closed+=r.closed;g.known+=r.known;g.missing+=r.feeUnknown;g.wins+=r.wins;g.losses+=r.losses;g.robots++;
  if(r.feeUnknown===0&&Number.isFinite(r.estimatedNet)&&Number.isFinite(r.capitalCost)&&r.capitalCost>0){g.cost+=r.capitalCost;g.result+=r.estimatedNet;}else if(!r.feeUnknown)g.missing+=r.closed;
  groups.set(e,g);
 }
 return [...groups.values()].map(g=>({...g,result:g.closed&&g.missing===0?g.result:null,returnPercent:g.closed&&g.missing===0&&g.cost>0?g.result/g.cost*100:null,cost:g.closed&&g.missing===0?g.cost:null}));
}
module.exports={comparison};
