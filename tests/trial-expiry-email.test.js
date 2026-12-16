const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const dbPath=require.resolve('../backend/services/db');
require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:{}};
const notices=require('../backend/services/trialExpiryEmail');

test('professional HTML and plain-text versions include the real plans URL and escape names',()=>{
  const email=notices.makeTrialExpiryEmail('<script>','2026-12-16T10:00:00Z');
  assert.match(email.subject,/período gratuito terminou/i);
  assert.match(email.html,/&lt;script&gt;/);
  assert.doesNotMatch(email.html,/<script>/i);
  assert.match(email.html,/https:\/\/criptoprobot\.com\.br\/planos\.html/);
  assert.match(email.text,/teste gratuito é único por e-mail/);
  assert.match(email.html,/<html lang="pt-BR" dir="ltr"/);
});
test('obvious noncustomer and disposable addresses are excluded',()=>{
  for(const [email,name] of [['qa.teste@maxxspace.com','QA Tester'],['user@example.org','Teste'],['mbx@mailinator.com','Pessoa'],['sq1@maxxspace.com','SQL'],['foo','Pessoa']]){
    assert.equal(notices.isDeliverableCustomer(email,name),false);
  }
  assert.equal(notices.isDeliverableCustomer('cliente.real@gmail.com','Pessoa Cliente'),true);
});
test('notice only targets an expired first trial without a valid paid subscription',()=>{
  const db=new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users(id INT, email TEXT, active BOOLEAN);
    CREATE TABLE trial_email_registry(email_key TEXT,first_user_id INT,first_registered_at TEXT);
    CREATE TABLE subscriptions(user_id INT,payment_provider TEXT,status TEXT,started_at TEXT,expires_at TEXT);
    INSERT INTO users VALUES(1,'a@gmail.com',1),(2,'b@gmail.com',1),(3,'c@gmail.com',1),(4,'d@gmail.com',0),(5,'e@gmail.com',1),(6,'f@gmail.com',1);
    INSERT INTO trial_email_registry VALUES
      ('a@gmail.com',1,'2026-12-13 10:00:00'),('b@gmail.com',2,'2026-12-13 10:00:01'),
      ('c@gmail.com',3,'2026-12-01 10:00:00'),('d@gmail.com',4,'2026-12-01 10:00:00'),
      ('e@gmail.com',5,'2026-12-01 10:00:00'),('f@gmail.com',6,'2026-12-01 10:00:00');
    INSERT INTO subscriptions VALUES(1,'TRIAL','ACTIVE','2026-12-13 10:00:00','2026-12-16 10:00:00'),(3,'STRIPE','ACTIVE','2026-12-02 10:00:00','2027-01-02 10:00:00'),(5,'ASAAS','EXPIRED','2026-12-02 10:00:00','2026-12-03 10:00:00'),(6,'ASAAS','PENDING',NULL,NULL);
  `);
  const predicate=notices.eligibleNoticeSql().replaceAll("r.first_registered_at + INTERVAL '72 hours'","datetime(r.first_registered_at, '+72 hours')").replaceAll('NOW()',"'2026-12-16 10:00:00'").replaceAll('BTRIM(','TRIM(');
  assert.deepEqual(db.prepare(`SELECT u.id FROM trial_email_registry r JOIN users u ON u.id=r.first_user_id WHERE ${predicate} ORDER BY u.id`).all().map(x=>x.id),[1,5,6]);
  db.close();
});

test('reactivation email does not mislabel an expired paying customer as trial-only',()=>{const email=notices.makeTrialExpiryEmail('Cliente','2026-12-01T10:00:00Z',true);assert.match(email.subject,/Reative/);assert.match(email.text,/sem um plano vigente/);assert.doesNotMatch(email.text,/período gratuito de 3 dias na CriptoPro terminou/);});
