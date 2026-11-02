"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {createMarketplaceCommissionPolicyDraftHttp} = require("../src/modules/marketplace/marketplaceCommissionPolicyDraftHttp");
const actor={platformUserId:"owner1",role:"PLATFORM_OWNER",transactionRevalidationRequired:true,approvalAuthorized:false};
const body={tenantId:"tenant1",countryCode:"RW",currency:"RWF",commissionBase:"ITEM_SUBTOTAL",rateBps:250};
const req=()=>({params:{tenantId:"tenant1"},body:{...body},platformUser:{id:"owner1",role:"PLATFORM_OWNER",isActive:true},marketplaceCommissionApprovalActor:{...actor}});
function response(){return {statusCode:0,headers:{},set(k,v){this.headers[k]=v;return this;},status(n){this.statusCode=n;return this;},json(v){this.body=v;return this;}};}
test("disabled by default even with provider",async()=>{let calls=0; const h=createMarketplaceCommissionPolicyDraftHttp({transactionProvider:{$transaction(){calls++}}});const r=response();await h(req(),r);assert.equal(r.statusCode,503);assert.equal(calls,0);assert.equal(r.headers['Cache-Control'],'no-store');});
test("untrusted user and tenant mismatch never reach persistence",async()=>{let calls=0;const h=createMarketplaceCommissionPolicyDraftHttp({enabled:true,transactionProvider:{$transaction(){calls++}}});let q=req();q.platformUser.role='PLATFORM_ADMIN';let r=response();await h(q,r);assert.equal(r.statusCode,403);q=req();q.params.tenantId='other';r=response();await h(q,r);assert.equal(r.statusCode,400);assert.equal(calls,0);});
test("verified request passes through protected transaction and yields draft",async()=>{
 let calls=0;
 const tx={protectedCommissionDraftRole:true,async $queryRaw(strings,...values){
  assert.match(strings.join("?"),/marketplaceCreateCommissionPolicyDraft/);
  return [{id:values[3],tenantId:values[1],rateBps:values[2],version:3,
   status:"DRAFT",countryCode:"RW",currency:"RWF",commissionBase:"ITEM_SUBTOTAL"}];
 }};
 const provider={protectedCommissionDraftRole:true,async $transaction(fn){calls++;return fn(tx);}};
 const h=createMarketplaceCommissionPolicyDraftHttp({enabled:true,transactionProvider:provider});
 const r=response();await h(req(),r);
 assert.equal(r.statusCode,201);assert.equal(r.body.policy.version,3);
 assert.equal(r.body.policy.status,"DRAFT");
 assert.equal(r.body.policy.financialOperationsEnabled,false);
 assert.equal(calls,1);
});
test("ordinary Prisma provider cannot create draft even if enabled",async()=>{
 let calls=0;
 const h=createMarketplaceCommissionPolicyDraftHttp({enabled:true,transactionProvider:{async $transaction(){calls++;}}});
 const r=response();await h(req(),r);
 assert.equal(r.statusCode,403);assert.equal(calls,0);
});

test("database rejection fails closed",async()=>{const h=createMarketplaceCommissionPolicyDraftHttp({enabled:true,transactionProvider:{$transaction:async()=>{throw Error('database details');}}});const r=response();await h(req(),r);assert.equal(r.statusCode,403);assert.equal(JSON.stringify(r.body).includes('database details'),false);});
