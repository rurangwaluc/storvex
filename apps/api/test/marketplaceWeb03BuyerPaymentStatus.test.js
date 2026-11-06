"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {buyerPaymentStatus} = require("../src/modules/marketplace/marketplaceBuyerPaymentStatus");
const {serializeTrackedOrder} = require("../src/modules/marketplace/marketplace.tracking.service").__private;

test("missing verification never implies paid", () => {
 const s=buyerPaymentStatus(null);
 assert.equal(s.status,"UNAVAILABLE"); assert.equal(s.verified,false);
});
test("rejects browser-only, unscoped or malformed success", () => {
 for(const x of [{status:"SUCCESS"},{source:"BROWSER_REDIRECT",status:"SUCCESS"},
 {source:"INDEPENDENTLY_VERIFIED_BACKEND",status:"SUCCESS",tenantAuthorized:true,requestAuthorized:true},
 {source:"INDEPENDENTLY_VERIFIED_BACKEND",status:"SUCCESS",tenantAuthorized:false,requestAuthorized:true,verifiedTransaction:true},
 {source:"INDEPENDENTLY_VERIFIED_BACKEND",status:"SUCCESS",tenantAuthorized:true,requestAuthorized:false,verifiedTransaction:true},
 {source:"INDEPENDENTLY_VERIFIED_BACKEND",status:"PAID",tenantAuthorized:true,requestAuthorized:true,verifiedTransaction:true}]){
  assert.equal(buyerPaymentStatus(x).status,"UNAVAILABLE");
 }
});
test("verified states have explicit messages without permitting actions", () => {
 for(const status of ["PENDING","SUCCESS","FAILED","CANCELLED"]){
  const s=buyerPaymentStatus({source:"INDEPENDENTLY_VERIFIED_BACKEND",tenantAuthorized:true,requestAuthorized:true,verifiedTransaction:status==="SUCCESS",status});
  assert.equal(s.status,status); assert.equal(s.verified,status==="SUCCESS");assert.ok(s.message);
  assert.equal(Object.hasOwn(s,"paymentAuthorized"),false);
 }
});
test("public tracking never converts a completed order into confirmed payment",()=>{
 const o=serializeTrackedOrder({requestNumber:"SVX-TEST-01",status:"COMPLETED",fulfilmentMethod:"PICKUP",paymentMethod:"SELLER_APPROVED_OTHER",currency:"RWF",subtotal:100,deliveryFee:0,total:100,items:[],sellerNameSnapshot:"Demo Store",fulfilmentBranch:null,sale:{receiptNumber:"DEMO"}});
 assert.equal(o.paymentStatus.status,"UNAVAILABLE");assert.equal(o.paymentStatus.verified,false);
 assert.equal(Object.hasOwn(o.paymentStatus,"providerTransactionId"),false);
});
