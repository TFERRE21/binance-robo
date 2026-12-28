// Telemetry is observational only. Failures here never alter orders or strategy.
const db=require('./db');
let schema;
function ensure(){
  if(!schema)schema=db.query(`CREATE TABLE IF NOT EXISTS cp_robot_health(
    user_id BIGINT NOT NULL,account_id BIGINT NOT NULL,robot_id INTEGER NOT NULL,
    observed_at TIMESTAMPTZ NOT NULL,phase TEXT NOT NULL,scan_at TIMESTAMPTZ,
    monitor_at TIMESTAMPTZ,PRIMARY KEY(user_id,account_id,robot_id)
  )`).catch(e=>{schema=null;throw e;});return schema;
}
function pulse(runner,userId,accountId,robotId,phase,force=false){
  const now=Date.now();
  if(!force&&now-(runner.healthAt||0)<45000)return;
  if(phase==='error'&&runner.healthPhase==='error'&&now-(runner.healthAt||0)<45000)return;
  runner.healthAt=now;runner.healthPhase=phase;
  const observed=new Date(now).toISOString();
  // An observation of the monitoring routine returning is not a confirmation of all fills.
  void ensure().then(()=>db.query(`INSERT INTO cp_robot_health(user_id,account_id,robot_id,observed_at,phase,scan_at,monitor_at)
    VALUES($1,$2,$3,$4,$5,CASE WHEN $5='scan_complete' THEN $4::timestamptz END,CASE WHEN $5='monitor' THEN $4::timestamptz END)
    ON CONFLICT(user_id,account_id,robot_id) DO UPDATE SET observed_at=EXCLUDED.observed_at,phase=EXCLUDED.phase,
      scan_at=COALESCE(EXCLUDED.scan_at,cp_robot_health.scan_at),monitor_at=COALESCE(EXCLUDED.monitor_at,cp_robot_health.monitor_at)
      WHERE cp_robot_health.observed_at<=EXCLUDED.observed_at`,[userId,accountId,robotId,observed,phase])).catch(()=>{});
}
function healthState(row,now=Date.now()){
  if(row.account_active!==true)return 'api_inactive';
  if(!row.running)return Number(row.open_count)>0?'stopped_with_positions':'stopped';
  const at=row.observed_at?Date.parse(row.observed_at):NaN,age=now-at;
  if(!Number.isFinite(age)||age< -60000)return 'awaiting';
  if(age>180000)return 'stale';
  if(row.phase==='error')return 'attention';
  if(row.phase==='blocked_plan')return 'blocked';
  if(row.phase==='scan')return 'scanning';
  if(row.error_at&&Date.parse(row.error_at)>now-300000)return 'attention';
  return 'observed';
}
function reconciliationState(status,updated,now=Date.now()){
  if(status==='REVIEW')return 'review';
  const age=updated?now-Date.parse(updated):NaN;
  if(!Number.isFinite(age)||age>180000||age< -60000)return 'stale';
  return status==='STOPPING'?'stopping':'observed';
}
module.exports={ensure,pulse,healthState,reconciliationState};
