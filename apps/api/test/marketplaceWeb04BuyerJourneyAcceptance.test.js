"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { readBuyerOrderDocument } = require("../src/modules/marketplace/marketplace.buyerDocuments");
const { readBuyerAuthorizedPaymentStatus } = require("../src/modules/marketplace/marketplaceBuyerAuthorizedPaymentRead");
const { readBuyerAuthorizedRefundProgress } = require("../src/modules/marketplace/marketplaceBuyerAuthorizedRefundRead");
const { readBuyerAuthorizedDisputeProgress } = require("../src/modules/marketplace/marketplaceBuyerAuthorizedDisputeRead");
const id = "00000000-0000-4000-8000-000000000001";
const token = "ThisIsPrivateOrderToken_12345678";
const sample = (overrides={}) => ({
 id, tenantId:"private-tenant-marker", marketplaceCustomerId:"buyer-one", trackingToken:token,
 requestNumber:"ORD-1001", status:"COMPLETED", fulfilmentMethod:"DELIVERY",
 sellerNameSnapshot:"Test Store", sellerPhoneSnapshot:"+250700000000", submittedAt:new Date("2026-11-01T10:00:00Z"),
 currency:"RWF",subtotal:5000,deliveryFee:500,total:5500,
 items:[{id:"item-a",productTitleSnapshot:"Keyboard",quantity:1,unitPrice:5000,lineTotal:5000,createdAt:new Date()}],
 sale:{receiptNumber:"STORE-REF-101"},...overrides
});
async function journey({buyer="buyer-one",order=sample(),payment="PENDING",refund="NONE_RECORDED",dispute="NONE_RECORDED",broken=false}={}) {
 let where, reads=0;
 const db={marketplaceRequest:{findFirst:async args=>{where=args.where;reads++;return buyer === "buyer-one"? order:null;}}};
 const map={
  readPaymentStatus:async t=>{assert.equal(t,token);if(broken)throw Error("PRIVATE_FAILURE");return payment==="SUCCESS"?{status:"SUCCESS",verified:true,label:"Payment confirmed",message:"Verified by server"}:{status:payment,verified:false,label:payment,message:"Server status"};},
  readRefundProgress:async t=>{assert.equal(t,token);return {status:refund,label:refund,message:"Server refund status"};},
  readDisputeProgress:async t=>{assert.equal(t,token);return {status:dispute,label:dispute,message:"Server dispute status"};}
 };
 const document=await readBuyerOrderDocument({db,customerId:buyer,orderId:id,...map});
 return {document,where,reads};
}
for(const status of ["PENDING","SUCCESS","FAILED","CANCELLED","UNAVAILABLE"]) {
 test(`buyer document keeps authoritative ${status} payment status`,async()=>{
  const {document,where,reads}=await journey({payment:status});
  assert.equal(reads,1);
  assert.deepEqual(where,{id,marketplaceCustomerId:"buyer-one"});
  assert.equal(document.paymentStatus.status,status);
  assert.equal(document.paymentStatus.verified,status==="SUCCESS");
  assert.equal(document.orderNumber,"ORD-1001");
  assert.equal(document.total,5500);
  assert.equal(document.items[0].name,"Keyboard");
  assert.equal(document.receiptNumber,"STORE-REF-101");
  assert.doesNotMatch(JSON.stringify(document),/private-tenant-marker|ThisIsPrivateOrderToken/);
 });
}
test("an existing POS receipt never proves payment",async()=>{
 const d=(await journey({payment:"UNAVAILABLE"})).document;
 assert.equal(d.documentType,"STORE_RECEIPT_REFERENCE");
 assert.equal(d.paymentStatus.verified,false);
});
test("a submitted but uncompleted order is only a summary",async()=>{
 const d=(await journey({order:sample({status:"REQUESTED"}),payment:"PENDING"})).document;
 assert.equal(d.receiptNumber,null);assert.equal(d.documentType,"ORDER_SUMMARY");
});
test("buyer ownership must be in DB predicate and deny a different buyer",async()=>{
 const {document,where,reads}=await journey({buyer:"buyer-two"});
 assert.equal(document,null);assert.equal(reads,1);assert.deepEqual(where,{id,marketplaceCustomerId:"buyer-two"});
});
test("recorded refund and dispute are separate from payment confirmation",async()=>{
 const d=(await journey({payment:"SUCCESS",refund:"PROCESSING",dispute:"UNDER_REVIEW"})).document;
 assert.equal(d.paymentStatus.verified,true);
 assert.equal(d.refundDispute.refund.status,"PROCESSING");
 assert.equal(d.refundDispute.dispute.status,"UNDER_REVIEW");
 assert.equal(d.support.disputeCaseAvailable,true);
 assert.equal(d.refundDispute.status,"UNAVAILABLE");
});
test("unknown dispute status must not invent a case",async()=>{
 const d=(await journey({dispute:"APPROVED_AND_REFUNDED"})).document;
 assert.equal(d.support.disputeCaseAvailable,false);
 assert.equal(d.refundDispute.dispute.status,"UNAVAILABLE");
});
test("disabled financial readers must not execute SQL",async()=>{
 let calls=0;const db={$queryRaw:async()=>{calls++;throw Error("MUST_NOT_READ")}};
 const p=await readBuyerAuthorizedPaymentStatus(token,{db,enabled:false});
 const r=await readBuyerAuthorizedRefundProgress(token,{db,enabled:false});
 const d=await readBuyerAuthorizedDisputeProgress(token,{db,enabled:false});
 assert.equal(calls,0);assert.equal(p.verified,false);assert.equal(r.status,"UNAVAILABLE");assert.equal(d.status,"UNAVAILABLE");
});
test("the only supported financial success comes from the server function",async()=>{
 const db={$queryRaw:async()=>[{status:"SUCCESS"}]};
 const result=await readBuyerAuthorizedPaymentStatus(token,{db,enabled:true});
 assert.equal(result.status,"SUCCESS");assert.equal(result.verified,true);
});
test("financial failures and unsupported statuses fail closed",async()=>{
 const db={$queryRaw:async()=>{throw Error("INTERNAL_PRIVATE_ERROR")}};
 const results=await Promise.all([
  readBuyerAuthorizedPaymentStatus(token,{db,enabled:true}),
  readBuyerAuthorizedRefundProgress(token,{db,enabled:true}),
  readBuyerAuthorizedDisputeProgress(token,{db,enabled:true})
 ]);
 for(const r of results){assert.equal(r.status,"UNAVAILABLE");assert.doesNotMatch(JSON.stringify(r),/INTERNAL_PRIVATE_ERROR/);}
});
test("buyer UI exposes retry, print, clear payment/refund/dispute sections and accessible dialog",()=>{
 const s=fs.readFileSync("apps/web/src/legacy-pages/marketplace/MarketplaceCustomerOrders.jsx","utf8");
 for(const item of ["Retry order summary","Print summary","Payment status","Refunds and disputes","Need help with an order or dispute?",'role="dialog"','aria-modal="true"']) assert.ok(s.includes(item),item);
});
test("buyer document and dispute routes are authenticated",()=>{
 const s=fs.readFileSync("apps/api/src/modules/marketplace/marketplace.public.routes.js","utf8");
 assert.match(s,/"\/customer\/orders\/:orderId\/disputes"[\s\S]*?authenticateMarketplaceCustomer,[\s\S]*?postBuyerDispute/);
 assert.match(s,/"\/customer\/orders\/:orderId\/document"[\s\S]*?authenticateMarketplaceCustomer/);
});
