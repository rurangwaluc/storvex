"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { advanceDispute } = require("../src/modules/marketplace/marketplaceWeb04OperatorTransition");
const owner = { accountId: "account-a", membershipId: "membership-a", tenantId: "tenant-a" };
const sessionToken = "a".repeat(64);
const caseId = "00000000-0000-4000-8000-000000000001";
const calls = () => { let n=0; return {db:{$transaction:async fn => fn({$queryRaw:async()=>{n++;return [{status:"UNDER_REVIEW"}]}})},count:()=>n}; };
test("disabled means no SQL or transaction", async()=>{
 let n=0; const r=await advanceDispute({db:{$transaction:async()=>{n++;}},owner,sessionToken,caseId,status:"UNDER_REVIEW",enabled:false});
 assert.equal(r.code,"DISABLED"); assert.equal(n,0);
});
test("rejects role, IDs, session and operator status before transaction", async()=>{
 const f=calls();
 for(const a of [{owner:null},{caseId:"invalid"},{sessionToken:"x"},{status:"REFUNDED"},{status:"OPEN"},{owner:{...owner,accountId:"a;DROP"}}]){
  const r=await advanceDispute({db:f.db,owner,sessionToken,caseId,status:"UNDER_REVIEW",enabled:true,...a});
  assert.notEqual(r.code,"RECORDED");
 }assert.equal(f.count(),0);
});
test("operator path delegates authorization exclusively to protected SQL",async()=>{
 let calls=0;
 const db={$transaction:async fn=>fn({$queryRaw:async()=>{calls++;return [{status:"UNDER_REVIEW"}]}})};
 const r=await advanceDispute({db,owner,sessionToken,caseId,status:"UNDER_REVIEW",enabled:true});
 assert.deepEqual(r,{code:"RECORDED",status:"UNDER_REVIEW"}); assert.equal(calls,1);
});
test("unknown and unexpected SQL statuses fail closed",async()=>{
 for(const rows of [[],[{status:"PAID"}],null,[{status:"OPEN"}],[{status:"RESOLVED"}]]){
  const r=await advanceDispute({db:{$transaction:async f=>f({$queryRaw:async()=>rows})},owner,sessionToken,caseId,status:"UNDER_REVIEW",enabled:true});
  assert.equal(r.code,"UNAVAILABLE");
 }
 const r=await advanceDispute({db:{$transaction:async()=>{throw Error("PRIVATE_DB_MESSAGE")}},owner,sessionToken,caseId,status:"UNDER_REVIEW",enabled:true});
 assert.deepEqual(r,{code:"UNAVAILABLE"});
});
test("authorization row locks occur inside SECURITY DEFINER function",()=>{
 const sql=fs.readFileSync("apps/api/prisma/review-proposals/marketplace-web04-operator-transitions-review.sql","utf8");
 for(const t of ['StorvexAccount','StorvexAccountSession','StorvexBusinessMembership','Tenant'])
  assert.match(sql,new RegExp('"'+t+'"[^;]+FOR UPDATE;','s'));
});
test("SQL proposal denies public execution and validates account session tenant case",()=>{
 const sql=fs.readFileSync("apps/api/prisma/review-proposals/marketplace-web04-operator-transitions-review.sql","utf8");
 for(const part of ["REVIEW ONLY","SECURITY DEFINER","SECURITY INVOKER","REVOKE ALL ON FUNCTION",'"StorvexAccountSession"','"StorvexBusinessMembership"',"DISPUTE_INVALID_TRANSITION","DISPUTE_IMMUTABLE_IDENTITY", "FOR UPDATE"]) assert.ok(sql.includes(part),part);
});
test("route uses active cookie membership owner and strict body chain",()=>{
 const s=fs.readFileSync("apps/api/src/modules/marketplace/marketplaceWeb04OperatorRouter.js","utf8");
 for(const x of ["createBusinessAccessGuard", "requireMarketplaceFinancialOwner", "createPostDisputeTransition", "express.json"]) assert.ok(s.includes(x));
});
