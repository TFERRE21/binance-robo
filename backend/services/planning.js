'use strict';
const db=require('./db'),{monthRange,localMonth,validateGoal,safeRank}=require('./controlRules');
const {metricsSql,mapMetric,feeRate}=require('./robotPerformance');
const {createMarketData}=require('./spotMarketData'),market=createMarketData();
let schema;
function ensure(){if(!schema)schema=db.query(`CREATE TABLE IF NOT EXISTS cp_profit_goals (
 user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,month DATE NOT NULL,scope TEXT NOT NULL CHECK(scope IN ('binance','external-live','external-paper')),currency TEXT NOT NULL CHECK(currency IN ('BRL','USDT')),target NUMERIC NOT NULL CHECK(target>0),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(user_id,month,scope))`).catch(e=>{schema=null;throw e;});return schema;}
function scope(value='binance'){if(!['binance','external-live','external-paper'].includes(value))throw Object.assign(Error('Origem do resultado inválida.'),{safe:true,status:400});return value;}
async function goal(user,month,source='binance'){await ensure();const r=(await db.query('SELECT currency,target FROM cp_profit_goals WHERE user_id=$1 AND month=$2 AND scope=$3',[user,monthRange(month).start,scope(source)])).rows[0];return r?{currency:r.currency,target:Number(r.target)}:null;}
async function saveGoal(user,month,b){await ensure();const g=validateGoal(b);await db.query(`INSERT INTO cp_profit_goals(user_id,month,scope,currency,target) VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_id,month,scope) DO UPDATE SET currency=EXCLUDED.currency,target=EXCLUDED.target,updated_at=NOW()`,[user,monthRange(month).start,scope(b.scope),g.currency,g.target]);return g;}
async function removeGoal(user,month,source='binance'){await ensure();await db.query('DELETE FROM cp_profit_goals WHERE user_id=$1 AND month=$2 AND scope=$3',[user,monthRange(month).start,scope(source)]);}
const where=`o.user_id=$1 AND UPPER(o.status)='CLOSED' AND o.closed_at >= ($2::date::timestamp AT TIME ZONE 'America/Sao_Paulo') AND o.closed_at < ($3::date::timestamp AT TIME ZONE 'America/Sao_Paulo') AND o.closed_at<=NOW()`;
const externalValid='o.spent>0 AND o.proceeds IS NOT NULL AND o.proceeds>=0';
const externalMetrics=`COUNT(o.id)::int AS closed_count,COUNT(*) FILTER(WHERE ${externalValid})::int AS known_count,
 COUNT(*) FILTER(WHERE ${externalValid} AND o.proceeds>o.spent)::int AS wins,COUNT(*) FILTER(WHERE ${externalValid} AND o.proceeds<o.spent)::int AS losses,
 SUM(o.proceeds-o.spent) FILTER(WHERE ${externalValid}) AS recorded_pnl,SUM(o.spent) FILTER(WHERE ${externalValid}) AS cost`;
function mapExternal(r){const closed=Number(r.closed_count||0),known=Number(r.known_count||0),result=known&&r.recorded_pnl!=null?Number(r.recorded_pnl):null,cost=known&&r.cost!=null?Number(r.cost):null;return {closed,known,unknown:closed-known,feeUnknown:closed-known,grossPnl:null,estimatedNet:result,estimatedReturn:cost>0&&result!==null?result/cost*100:null,capitalCost:cost,wins:Number(r.wins),losses:Number(r.losses)};}
async function calendar(user,month=localMonth(),fee=.1,source='binance'){
 const m=monthRange(month),s=scope(source),native=s==='binance';
 if(native)await require('./robotEngine').ensureSchema();else await require('./externalRobotEngine').ensure();
 const args=[user,m.start,m.next],rate=feeRate(fee);
 const table=native?'robot_operations':'external_robot_positions',accountTable=native?'binance_accounts':'external_exchange_accounts',metrics=native?metricsSql:externalMetrics,condition=where+(native?'':s==='external-live'?" AND o.mode='live'":" AND o.mode='paper'"),map=native?(r=>mapMetric(r,rate)):mapExternal;
 const [daily,robots,total,g,fx]=await Promise.all([
  db.query(`SELECT TO_CHAR(o.closed_at AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS day,${metrics} FROM ${table} o WHERE ${condition} GROUP BY 1 ORDER BY 1`,args),
  db.query(`SELECT o.account_id,o.robot_id,COALESCE(a.name,'Conta removida #'||o.account_id::text) AS account_name,${native?"'binance'":"COALESCE(a.exchange,'external')"} AS exchange,${metrics} FROM ${table} o LEFT JOIN ${accountTable} a ON a.id=o.account_id AND a.user_id=o.user_id WHERE ${condition} GROUP BY o.account_id,o.robot_id,a.name${native?'':',a.exchange'}`,args),
  db.query(`SELECT ${metrics} FROM ${table} o WHERE ${condition}`,args),
  goal(user,m.month,s),market.ticker('binance','USDTBRL').then(t=>{const n=Number(t.last);return Number.isFinite(n)&&n>0?n:null;}).catch(()=>null)
 ]);
 const all=robots.rows.map(r=>({accountId:String(r.account_id),accountName:r.account_name,exchange:r.exchange,robotId:r.robot_id,...map(r)}));
 return {scope:s,month:m.month,days:m.days,feePercent:native?rate:null,brlRate:fx,asOf:new Date().toISOString(),goal:g,total:map(total.rows[0]),daily:daily.rows.map(r=>({day:r.day,...map(r)})),ranking:safeRank(all),unranked:all.filter(r=>r.feeUnknown>0),coverage:native?'Robôs Binance, operações fechadas registradas; não inclui Grid ou operações manuais.':(s==='external-live'?'Robôs reais':'Robôs simulados')+' das outras corretoras: recebimentos menos custo registrados pelo motor. Taxas em outros ativos não são valorizadas; não foram subtraídas taxas hipotéticas adicionais. Não inclui Grid ou operações manuais.'};
}
module.exports={ensure,goal,saveGoal,removeGoal,calendar,market,scope,mapExternal};
