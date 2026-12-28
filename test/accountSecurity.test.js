'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const dbPath=require.resolve('../backend/services/db');require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:{}};
const s=require('../backend/services/accountSecurity');
test('TOTP matches RFC 6238 SHA-1 59-second vector (six-digit truncation), window and replay protection',()=>{
  const secret=s.base32(Buffer.from('12345678901234567890'));
  assert.equal(secret,'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.equal(s.otp(secret,1),'287082');
  assert.equal(s.matchStep(secret,'287082',-1,59000),1);
  assert.equal(s.matchStep(secret,'287082',1,59000),null);
  assert.equal(s.matchStep(secret,'287082',-1,120000),null);
  assert.equal(s.matchStep(secret,'garbage',-1,59000),null);
});
test('recovery codes are random, single-use hash comparisons; no plaintext stored',async()=>{
  const codes=s.recoveryCodes(),code=codes[0],digest=s.sha(s.normalizeCode(code));
  assert.equal(codes.length,10);assert.equal(new Set(codes).size,10);assert.match(code,/^[A-F0-9]{5}(?:-[A-F0-9]{5}){3}$/);
  const old=process.env.ENCRYPTION_KEY;process.env.ENCRYPTION_KEY=crypto.randomBytes(32).toString('hex');
  try{
    const row={user_id:1,mfa_secret:s.encrypt(s.secret()),last_step:-1,recovery_hashes:[digest]};
    const c={query:async(sql,params)=>{assert.match(sql,/array_remove/);assert.equal(params[1],digest);row.recovery_hashes=[];}};
    assert.equal(await s.validateFactor(c,row,code),true);
    assert.equal(await s.validateFactor(c,row,code),false);
  }finally{if(old===undefined)delete process.env.ENCRYPTION_KEY;else process.env.ENCRYPTION_KEY=old;}
});
test('legacy sessions cannot bypass newly enabled factor or session cutoff',()=>{
  const cutoff=new Date('2026-12-28T12:00:00Z');
  assert.equal(s.legacyAllowed({},{}),true);
  assert.equal(s.legacyAllowed({mfa_secret:true},{iat:9999999999}),false);
  assert.equal(s.legacyAllowed({revoked_before:cutoff},{iat:cutoff.getTime()/1000}),false);
  assert.equal(s.legacyAllowed({revoked_before:cutoff},{}),false);
  assert.equal(s.legacyAllowed({revoked_before:cutoff},{iat:cutoff.getTime()/1000+1}),true);
});
test('device labels do not return arbitrary user agent strings or identify exact location',()=>{
  assert.equal(s.deviceName('Mozilla Android Chrome/100'),'Android · Chrome');
  assert.equal(s.deviceName('<script>alert(1)</script>'),'Dispositivo · Navegador/app');
});
test('pending enrollment may resume only in the original session before expiration',()=>{
  const now=Date.now(),expires=new Date(now+120123),sid='session-1';
  const pending={pending_secret:'encrypted',pending_session:sid,pending_expires:expires};
  assert.equal(s.pendingExpiry(pending,sid,now),expires.getTime());
  assert.equal(s.pendingExpiry(pending,'different-session',now),null);
  assert.equal(s.pendingExpiry(pending,null,now),null);
  assert.equal(s.pendingExpiry(pending,sid,expires.getTime()),null);
  assert.equal(s.pendingExpiry({...pending,mfa_secret:'enabled'},sid,now),null);
  assert.equal(s.pendingExpiry({...pending,pending_secret:null},sid,now),null);
  assert.equal(s.pendingExpiry({...pending,pending_expires:'invalid'},sid,now),null);
});
