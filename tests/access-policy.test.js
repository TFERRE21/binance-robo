const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { DatabaseSync } = require('node:sqlite');

const dbPath = require.resolve('../backend/services/db');
let currentAccess;
const pg = { query: async () => ({ rows: currentAccess ? [currentAccess] : [] }) };
require.cache[dbPath] = { id:dbPath,filename:dbPath,loaded:true,exports:pg };
const policy = require('../backend/services/accessPolicy');
const registry = require('../backend/services/trialRegistry');
const originalLoad = Module._load;
Module._load = function(name,...args){
  if(name === 'jsonwebtoken') return {verify: token => {
    if(token !== 'valid')throw new Error('invalid');
    return {id:1};
  }};
  return originalLoad.call(this,name,...args);
};
const auth = require('../backend/middleware/auth');
Module._load=originalLoad;

test('registration cutoff and paid subscriptions determine access (SQL expression)',()=>{
  // SQLite fixture with equivalent fixed UTC interval and clock expressions.
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY, active BOOLEAN, created_at TEXT, email TEXT);
    CREATE TABLE subscriptions(user_id INT, status TEXT, expires_at TEXT, payment_provider TEXT);
    INSERT INTO users(id,active,created_at) VALUES
      (1,1,'2026-12-13 10:00:01'), (2,1,'2026-12-13 10:00:00'),
      (3,1,'2026-10-22 09:00:00'), (4,1,'2026-10-22 09:00:00'),
      (5,1,'2026-10-22 09:00:00'), (6,1,'2026-10-22 09:00:00'),
      (7,1,'2026-10-22 09:00:00'), (8,0,'2026-12-16 09:00:00'),
      (9,1,'2026-10-22 09:00:00'), (10,1,NULL);
    UPDATE users SET email='client'||id||'@example.org';
    CREATE TABLE trial_email_registry(email_key TEXT PRIMARY KEY, first_user_id INT, first_registered_at TEXT);
    INSERT INTO trial_email_registry SELECT email,id,created_at FROM users;
    INSERT INTO subscriptions VALUES
      (3,'ACTIVE','2027-01-01 00:00:00','TRIAL'),
      (4,'PENDING','2027-01-01 00:00:00','STRIPE'),
      (5,'ACTIVE','2026-12-16 09:00:00','STRIPE'),
      (6,'ACTIVE','2026-12-17 09:00:00','STRIPE'),
      (7,'ACTIVE',NULL,'ASAAS'),
      (8,'ACTIVE','2027-01-01 00:00:00','STRIPE'),
      (9,'ACTIVE','2027-01-01 00:00:00','trial'),
      (9,'CANCELLED','2027-01-01 00:00:00','STRIPE');
  `);
  const sql = policy.accessStateSql()
    .replaceAll(policy.trialEndSql(), `datetime(${registry.firstRegistrationSql()}, '+72 hours')`)
    .replaceAll("BTRIM(", "TRIM(")
    .replaceAll('NOW()', "'2026-12-16 10:00:00'");
  assert.deepEqual(db.prepare(`SELECT ${sql} AS state FROM users u ORDER BY id`).all().map(r=>r.state),
    ['TESTE_GRATIS','BLOQUEADA','BLOQUEADA','BLOQUEADA','BLOQUEADA','PLANO_ATIVO','PLANO_ATIVO','INATIVA','BLOQUEADA','BLOQUEADA']);
  // A mesma identidade de e-mail continua vinculada à primeira conta,
  // mesmo se a nova conta tiver sido criada instantes atrás.
  db.exec("INSERT INTO users VALUES (11,1,'2026-12-16 09:59:59','client2@example.org'),(12,1,'2026-12-16 09:59:59','client1@example.org')");
  assert.deepEqual(db.prepare(`SELECT ${sql} AS state FROM users u WHERE id IN (11,12) ORDER BY id`).all().map(r=>r.state),['BLOQUEADA','BLOQUEADA']);
  db.close();
});

test('old authenticated sessions are blocked from operating, but can pay and access authorized admin routes',async()=>{
  async function check(state,path,token='valid'){
    currentAccess=state?{access_state:state,trial_ends_at:'2026-12-13T10:00:00Z'}:null;
    const req={headers:{authorization:'Bearer '+token},originalUrl:path};
    let status=200, body, next=false;
    const res={status(code){status=code;return this},json(data){body=data;return this}};
    await auth(req,res,()=>{next=true});
    return {status,code:body?.code,next};
  }
  for(const route of ['/api/binance/accounts','/api/panel/report','/api/robot/start','/API/ROBOT/config']){
    assert.deepEqual(await check('BLOQUEADA',route),{status:403,code:'PLAN_REQUIRED',next:false});
    assert.equal((await check('PLANO_ATIVO',route)).next,true);
    assert.equal((await check('TESTE_GRATIS',route)).next,true);
  }
  assert.equal((await check('BLOQUEADA','/api/subscription/select')).next,true);
  assert.equal((await check('BLOQUEADA','/api/admin/dashboard')).next,true); // admin route has independent admin-ID authorization
  assert.equal((await check('INATIVA','/api/binance/accounts')).status,403);
  assert.equal((await check(null,'/api/binance/accounts')).status,403);
  assert.equal((await check('PLANO_ATIVO','/api/binance/accounts','invalid')).status,401);
});
