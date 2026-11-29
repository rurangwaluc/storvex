"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {
  createSellerFinancialReadBoundary, formatVerifiedSellerFinancialEvidence,
} = require("../src/modules/marketplace/marketplaceWeb05SellerFinancialBoundary");

const VALID = Object.freeze({
  tenantId: "tenant-a", currency: "RWF", source: "RESTRICTED_FINANCIAL_READER",
  authoritativeEvidenceVerified: true, paymentVerified: true,
  ledgerBalanced: true, ledgerPosted: true, accountRegistryVerified: true,
  settlementReconciled: true, storvexFee: "500", netPayable: "9500",
  settlementAmount: "0", settlementStatus: "PENDING",
});
const fmt = (change={}) => formatVerifiedSellerFinancialEvidence({...VALID,...change}, "tenant-a");

test("disabled boundary does not access database",async()=>{
  let calls=0;
  const x=createSellerFinancialReadBoundary({restrictedReader:async()=>{calls++;return VALID;}});
  assert.equal((await x.read({tenantId:"tenant-a",requestId:"order-a"})).verified,false);
  assert.equal(calls,0);
});
test("missing identifiers rejected",async()=>{
  await assert.rejects(()=>createSellerFinancialReadBoundary().read({tenantId:"tenant-a"}),TypeError);
});
test("draft evidence never becomes verified",()=>{
  assert.equal(fmt({authoritativeEvidenceVerified:false}).verified,false);
  assert.equal(fmt({source:"PRISMA_TRANSACTION_READ"}).verified,false);
});
test("cross tenant evidence is rejected",()=>{
  assert.equal(fmt({tenantId:"tenant-b"}).verified,false);
});
test("missing payment ledger or registry proof is rejected",()=>{
  for(const key of ["paymentVerified","ledgerBalanced","ledgerPosted","accountRegistryVerified","settlementReconciled"])
    assert.equal(fmt({[key]:false}).verified,false,key);
});
test("float malformed negative and unsafe integers rejected",()=>{
  for(const value of [12.5,"12.5","-1","01","1e3","9223372036854775808"])
    assert.equal(fmt({netPayable:value}).verified,false,String(value));
});
test("invalid settlement states and amounts rejected",()=>{
  assert.equal(fmt({settlementStatus:"SENT"}).verified,false);
  assert.equal(fmt({settlementAmount:"9600"}).verified,false);
  assert.equal(fmt({settlementAmount:"100",settlementStatus:"PENDING"}).verified,false);
});
test("completed transfer requires independent transfer verification",()=>{
  assert.equal(fmt({settlementStatus:"COMPLETED",settlementAmount:"500",transferVerified:false}).verified,false);
  assert.equal(fmt({settlementStatus:"COMPLETED",settlementAmount:"500",transferVerified:true,transferCompletedAt:"2026-11-09T00:00:00Z"}).verified,true);
});
test("exact amounts retained as strings without payout action",()=>{
  const out=fmt();
  assert.equal(out.verified,true);
  assert.equal(out.netPayable,"9500");
  assert.equal(out.canRequestPayout,false);
  assert.equal(out.canApproveSettlement,false);
});
test("reader error fails closed",async()=>{
  const out=await createSellerFinancialReadBoundary({enabled:true,restrictedReader:async()=>{throw Error("private DB error");}}).read({tenantId:"tenant-a",requestId:"order-a"});
  assert.equal(out.verified,false);
  assert.equal(out.netPayable,null);
});
test("unverified response never exposes money",()=>{
  const out=fmt({source:"DRAFT"});
  assert.equal(out.netPayable,null);
  assert.equal(out.storvexFee,null);
  assert.equal(out.settlementAmount,null);
});
