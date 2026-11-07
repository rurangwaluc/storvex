"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { readBuyerOrderDocument } = require("../src/modules/marketplace/marketplace.buyerDocuments");

const id = "00000000-0000-4000-8000-000000000001";
function fixture(overrides = {}) {
  return {
    id, tenantId: "tenant-A", trackingToken: "abcDEF_1234567890-token",
    requestNumber: "SVX-100", status: "COMPLETED", fulfilmentMethod: "DELIVERY",
    sellerNameSnapshot: "Store", sellerPhoneSnapshot: "250700000000", currency: "RWF",
    subtotal: 5000, deliveryFee: 0, total: 5000, items: [{
      id: "item1", productTitleSnapshot: "Item", quantity: 1, unitPrice: 5000, lineTotal: 5000,
    }], sale: {receiptNumber:"POS-123"}, ...overrides,
  };
}
test("rejects invalid order IDs before DB reads", async () => {
  let count=0;
  const result=await readBuyerOrderDocument({customerId:"buyer",orderId:"bad",db:{marketplaceRequest:{findFirst:async()=>{count++;}}}});
  assert.equal(result,null);assert.equal(count,0);
});
test("always constrains query to authenticated buyer", async () => {
  let where;
  const doc=await readBuyerOrderDocument({customerId:"buyer-A",orderId:id,
    db:{marketplaceRequest:{findFirst:async args=>{where=args.where;return null;}}},
    readPaymentStatus:async()=>{throw Error("must not run");}});
  assert.equal(doc,null);assert.deepEqual(where,{id,marketplaceCustomerId:"buyer-A"});
});
test("never claims payment verified from a store receipt", async () => {
  const doc=await readBuyerOrderDocument({customerId:"buyer-A",orderId:id,
    db:{marketplaceRequest:{findFirst:async()=>fixture()}},
    readPaymentStatus:async()=>({status:"UNAVAILABLE",verified:false,label:"Unavailable",message:"Not verified"})});
  assert.equal(doc.receiptNumber,"POS-123");assert.equal(doc.paymentStatus.verified,false);
  assert.equal(doc.refundDispute.status,"UNAVAILABLE");
  assert.equal(JSON.stringify(doc).includes("tenant-A"),false);
  assert.equal(JSON.stringify(doc).includes("abcDEF_1234567890-token"),false);
});
test("only completed orders may show an existing sale receipt reference", async () => {
  const doc=await readBuyerOrderDocument({customerId:"buyer-A",orderId:id,
    db:{marketplaceRequest:{findFirst:async()=>fixture({status:"REQUESTED"})}},
    readPaymentStatus:async()=>({status:"UNAVAILABLE"})});
  assert.equal(doc.receiptNumber,null);assert.equal(doc.documentType,"ORDER_SUMMARY");
});
test("unknown and malformed status cannot become paid", async () => {
  const doc=await readBuyerOrderDocument({customerId:"buyer-A",orderId:id,
    db:{marketplaceRequest:{findFirst:async()=>fixture()}},
    readPaymentStatus:async()=>({status:"SUCCESS",verified:false,label:"Untrusted"})});
  assert.equal(doc.paymentStatus.verified,false);
});

test("provides only order-snapshot support information; never claims a dispute case", async () => {
  const doc=await readBuyerOrderDocument({customerId:"buyer-A",orderId:id,
    db:{marketplaceRequest:{findFirst:async()=>fixture({sellerPhoneSnapshot:" +250 700 000 000 "})}},
    readPaymentStatus:async()=>({status:"UNAVAILABLE",verified:false}),
    readRefundProgress:async()=>({status:"NONE_RECORDED",label:"No recorded refund",message:"Not recorded"})});
  assert.equal(doc.support.disputeCaseAvailable,false);
  assert.equal(doc.support.storePhone,"+250 700 000 000");
  assert.equal(doc.refundDispute.dispute.status,"UNAVAILABLE");
  assert.equal(doc.refundDispute.refund.status,"NONE_RECORDED");
  assert.equal(JSON.stringify(doc).includes("tenant-A"),false);
});
test("missing store phone provides no fabricated contact", async () => {
  const doc=await readBuyerOrderDocument({customerId:"buyer-A",orderId:id,
    db:{marketplaceRequest:{findFirst:async()=>fixture({sellerPhoneSnapshot:null})}},
    readPaymentStatus:async()=>({status:"UNAVAILABLE",verified:false}),
    readRefundProgress:async()=>({status:"UNAVAILABLE"})});
  assert.equal(doc.support.storePhone,null);
  assert.equal(doc.support.disputeCaseAvailable,false);
});

test("only authoritative dispute reader result can mark recorded case", async () => {
  const doc=await readBuyerOrderDocument({customerId:"buyer-A",orderId:id,
    db:{marketplaceRequest:{findFirst:async()=>fixture()}},
    readPaymentStatus:async()=>({status:"UNAVAILABLE",verified:false}),
    readRefundProgress:async()=>({status:"UNAVAILABLE"}),
    readDisputeProgress:async()=>({status:"UNDER_REVIEW",label:"Under review",message:"The recorded dispute is under review."})});
  assert.equal(doc.support.disputeCaseAvailable,true);
  assert.equal(doc.refundDispute.dispute.status,"UNDER_REVIEW");
  assert.equal(JSON.stringify(doc).includes("tenant-A"),false);
});
test("unavailable dispute reader never creates a case", async () => {
  const doc=await readBuyerOrderDocument({customerId:"buyer-A",orderId:id,
    db:{marketplaceRequest:{findFirst:async()=>fixture()}},
    readPaymentStatus:async()=>({status:"UNAVAILABLE",verified:false}),
    readRefundProgress:async()=>({status:"UNAVAILABLE"}),
    readDisputeProgress:async()=>({status:"SOMETHING_ELSE",label:"Approved"})});
  assert.equal(doc.support.disputeCaseAvailable,false);
  assert.equal(doc.refundDispute.dispute.status,"UNAVAILABLE");
});
