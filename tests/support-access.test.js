const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const dbPath = require.resolve('../backend/services/db');
require.cache[dbPath] = {id:dbPath,filename:dbPath,loaded:true,exports:{}};
const support = require('../backend/services/supportAccess');
const policy = require('../backend/services/accessPolicy');
const registry = require('../backend/services/trialRegistry');
const fixedClock = sql => sql
  .replaceAll(policy.trialEndSql(), `datetime(${registry.firstRegistrationSql()}, '+72 hours')`)
  .replaceAll("BTRIM(", "TRIM(")
  .replaceAll('NOW()', "'2026-12-16 10:00:00'");

test('only current trial and paid clients appear; inactive cases are closed without deleting history', ()=>{
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY, active BOOLEAN, created_at TEXT, email TEXT);
    CREATE TABLE subscriptions(user_id INT, status TEXT, payment_provider TEXT, expires_at TEXT);
    CREATE TABLE support_tickets(id INTEGER PRIMARY KEY, user_id INT, status TEXT, closed_at TEXT, updated_at TEXT);
    CREATE TABLE support_messages(id INTEGER PRIMARY KEY, ticket_id INT, message TEXT);
    INSERT INTO users(id,active,created_at) VALUES
       (1,1,'2026-12-16 09:00:00'),(2,1,'2026-10-22 09:00:00'),
       (3,1,'2026-12-13 10:00:00'),(4,1,'2026-10-22 09:00:00'),
       (5,0,'2026-12-16 09:00:00'),(6,1,'2026-10-22 09:00:00');
    UPDATE users SET email='client'||id||'@example.org';
    CREATE TABLE trial_email_registry(email_key TEXT PRIMARY KEY, first_user_id INT, first_registered_at TEXT);
    INSERT INTO trial_email_registry SELECT email,id,created_at FROM users;
    INSERT INTO subscriptions VALUES
       (2,'ACTIVE','STRIPE','2027-01-01 00:00:00'),
       (3,'ACTIVE','TRIAL','2027-01-01 00:00:00'),
       (4,'PENDING','STRIPE',NULL),
       (5,'ACTIVE','STRIPE','2027-01-01 00:00:00'),
       (6,'ACTIVE','ASAAS','2026-12-16 09:59:59');
    INSERT INTO support_tickets VALUES
       (1,1,'ABERTO',NULL,NULL),(2,2,'RESPONDIDO',NULL,NULL),
       (3,3,'ABERTO',NULL,NULL),(4,4,'EM_ATENDIMENTO',NULL,NULL),
       (5,5,'RESPONDIDO',NULL,NULL),(6,6,'ABERTO',NULL,NULL),
       (7,4,'FECHADO','2026-11-01 00:00:00',NULL);
    INSERT INTO support_messages VALUES (1,3,'Histórico preservado');
  `);
  const list = fixedClock(`SELECT t.id FROM support_tickets t JOIN users u ON u.id=t.user_id WHERE ${support.eligibleSupportSql()} ORDER BY t.id`);
  assert.deepEqual(db.prepare(list).all().map(r=>r.id),[1,2]);
  const cleanup = fixedClock(support.closeInactiveTicketsSql());
  assert.equal(db.prepare(cleanup).run().changes,4);
  assert.equal(db.prepare(cleanup).run().changes,0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM support_tickets').get().n,7);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM support_messages').get().n,1);
  assert.equal(db.prepare('SELECT closed_at FROM support_tickets WHERE id=7').get().closed_at,'2026-11-01 00:00:00');
  assert.deepEqual(db.prepare('SELECT id FROM support_tickets WHERE status <> \'FECHADO\' ORDER BY id').all().map(r=>r.id),[1,2]);
  db.close();
});

test('ticket creation and replies only accept current clients',()=>{
  for(const state of ['PLANO_ATIVO','TESTE_GRATIS','BLOQUEADA','INATIVA',undefined]){
    let next=false, status=200, result;
    const res={status(code){status=code;return this;},json(body){result=body;return this;}};
    support.requireActiveSupport({userAccess:state?{access_state:state}:undefined},res,()=>{next=true});
    assert.equal(next,['PLANO_ATIVO','TESTE_GRATIS'].includes(state));
    if(!next){assert.equal(status,403);assert.equal(result.code,'PLAN_REQUIRED');}
  }
});
