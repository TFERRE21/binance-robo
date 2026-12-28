"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {createSupportChatGuard}=require("../backend/services/supportChatGuard");
test("public support chat bounds input and rejects invalid requests without taking capacity",()=>{
 const g=createSupportChatGuard({maxChars:10,maxPerMinute:1});
 for(const v of [null,{},[],0,"   ","12345678901"])assert.equal(g.acquire(v).status,400);
 const permit=g.acquire("  Olá  ");assert.equal(permit.ok,true);assert.equal(permit.message,"Olá");permit.release();
 assert.equal(g.acquire("Teste").status,429);
});
test("support guard enforces both concurrency and rolling allowance, releases once, and recovers",()=>{
 let time=10000;const g=createSupportChatGuard({maxConcurrent:1,maxPerMinute:2,now:()=>time});
 const a=g.acquire("a");assert.equal(g.acquire("b").status,429);a.release();a.release();
 const b=g.acquire("b");assert.equal(g.acquire("c").status,429);b.release();
 const limited=g.acquire("c");assert.equal(limited.retryAfter,60);
 time+=60001;const c=g.acquire("c");assert.equal(c.ok,true);c.release();
});
