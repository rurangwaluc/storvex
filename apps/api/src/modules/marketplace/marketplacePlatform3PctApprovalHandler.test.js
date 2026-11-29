"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPlatform3PctApprovalHandler } = require("./marketplacePlatform3PctApprovalHandler");
const POLICY = "svx_rw_platform_3pct_v1";
const owner = { platformUser: { id: "platform-owner-1", role: "PLATFORM_OWNER", isActive: true },
  marketplaceCommissionApprovalActor: { platformUserId: "platform-owner-1", role: "PLATFORM_OWNER", transactionRevalidationRequired: true, approvalAuthorized: false },
  params: { policyId: POLICY }, body: { policyId: POLICY, confirmation: "APPROVE_STORVEX_RW_RWF_3_PERCENT" } };
function response(){ return { statusCode: 200, set(){return this;},status(s){this.statusCode=s;return this;},json(b){this.body=b;return this;} }; }
function req(){return structuredClone(owner);}
test("default disabled cannot touch database", async()=>{
  delete process.env.STORVEX_PLATFORM_3PCT_APPROVAL_HTTP_ENABLED;
  let called=0;
  const r=response(); await createPlatform3PctApprovalHandler({makeProvider:()=>{called++;throw Error("unsafe");}})(req(),r);
  assert.equal(r.statusCode,503);assert.equal(called,0);
});
test("owner and exact confirmation required",async()=>{
  process.env.STORVEX_PLATFORM_3PCT_APPROVAL_HTTP_ENABLED="true";
  const r=response();const q=req();q.platformUser.role="MANAGER";q.marketplaceCommissionApprovalActor.role="MANAGER";
  await createPlatform3PctApprovalHandler({makeProvider:()=>{throw Error("unsafe");}})(q,r);
  assert.equal(r.statusCode,403);
  const r2=response();const q2=req();q2.body.tenantId="another";
  await createPlatform3PctApprovalHandler({makeProvider:()=>{throw Error("unsafe");}})(q2,r2);
  assert.equal(r2.statusCode,400);
  delete process.env.STORVEX_PLATFORM_3PCT_APPROVAL_HTTP_ENABLED;
});
test("restricted role and signed proof are checked before approval",async()=>{
  process.env.STORVEX_PLATFORM_3PCT_APPROVAL_HTTP_ENABLED="true";
  process.env.STORVEX_COMMISSION_APPROVAL_PROOF_KEY_HEX="ab".repeat(32);
  let count=0,queries=0;
  const db = {async $transaction(fn){ return fn({ $queryRaw: async()=>{
    queries++;
    if(queries===1) return [{dbRole:"storvex_marketplace_approval_http",sessionRole:"storvex_marketplace_approval_http",databaseName:"storvex_local",superuser:false,bypassRls:false,canExecute:true}];
    return [{policyId:POLICY}]; }}); }, async $disconnect(){count++;}};
  const r=response();await createPlatform3PctApprovalHandler({makeProvider:async()=>db})(req(),r);
  assert.equal(r.statusCode,200);assert.equal(queries,2);assert.equal(count,1);
  const denied=response();const roleDb={...db,$transaction:async(fn)=>fn({$queryRaw:async()=>[{dbRole:"postgres",sessionRole:"postgres",databaseName:"storvex_local",superuser:true,bypassRls:true,canExecute:true}]})};
  await createPlatform3PctApprovalHandler({makeProvider:async()=>roleDb})(req(),denied);
  assert.equal(denied.statusCode,503);
  delete process.env.STORVEX_PLATFORM_3PCT_APPROVAL_HTTP_ENABLED;
  delete process.env.STORVEX_COMMISSION_APPROVAL_PROOF_KEY_HEX;
});
