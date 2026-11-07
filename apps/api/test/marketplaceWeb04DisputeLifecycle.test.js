"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {createBuyerDispute}=require("../src/modules/marketplace/marketplace.buyerDisputes");
const id="00000000-0000-4000-8000-000000000001";
const buyer="buyer-identity-from-session";
test("disabled means zero database calls",async()=>{
 let n=0;const r=await createBuyerDispute({db:{$queryRaw:async()=>{n++}},customerId:buyer,orderId:id,reason:"OTHER",enabled:false});
 assert.equal(r.code,"DISABLED");assert.equal(n,0);
});
test("invalid IDs and reasons fail before database calls",async()=>{
 let n=0;for(const args of [{orderId:"bad",reason:"OTHER"},{orderId:id,reason:"PAID"},{orderId:id,reason:"OTHER",customerId:""}]){
  const r=await createBuyerDispute({db:{$queryRaw:async()=>{n++}},customerId:buyer,...args,enabled:true});
  assert.notEqual(r.code,"RECORDED");
 }assert.equal(n,0);
});
test("server-side parameter binding and authoritative states only",async()=>{
 let n=0;const r=await createBuyerDispute({db:{$queryRaw:async()=>{n++;return [{status:"OPEN"}]}},customerId:buyer,orderId:id,reason:"ITEM_ISSUE",enabled:true});
 assert.equal(r.code,"RECORDED");assert.equal(r.status,"OPEN");assert.equal(n,1);
});
test("unknown and database failures never imply opened case",async()=>{
 for(const rows of [null,[],[{status:"REFUNDED"}],[{status:"OPEN"},{status:"OPEN"}]]){
  const r=await createBuyerDispute({db:{$queryRaw:async()=>rows},customerId:buyer,orderId:id,reason:"OTHER",enabled:true});
  assert.notEqual(r.code,"RECORDED");
 }
 const r=await createBuyerDispute({db:{$queryRaw:async()=>{throw Error("PRIVATE_DB_FAILURE")}},customerId:buyer,orderId:id,reason:"OTHER",enabled:true});
 assert.equal(r.code,"UNAVAILABLE");assert.doesNotMatch(JSON.stringify(r),/PRIVATE_DB_FAILURE/);
});
test("review-only SQL requires tenant-bound owner and append-only audit",()=>{
 const s=fs.readFileSync("apps/api/prisma/review-proposals/marketplace-web04-dispute-lifecycle-review.sql","utf8");
 for(const str of ["REVIEW ONLY","FORCE ROW LEVEL SECURITY","ON CONFLICT (\"requestId\",\"tenantId\") DO NOTHING","marketplaceCustomerId","ON CONFLICT","DISPUTE_HISTORY_IMMUTABLE","REVOKE ALL ON FUNCTION public.\"marketplaceBuyerOpenDispute\""]){
  assert.ok(s.includes(str),str);
 }
});
test("buyer route requires marketplace customer authentication",()=>{
 const s=fs.readFileSync("apps/api/src/modules/marketplace/marketplace.public.routes.js","utf8");
 assert.match(s,/"\/customer\/orders\/:orderId\/disputes"[\s\S]*?authenticateMarketplaceCustomer,[\s\S]*?postBuyerDispute/);
});
